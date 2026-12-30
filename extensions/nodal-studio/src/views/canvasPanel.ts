/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { HighlightedElementContext } from '../agent/agentTypes';
import { PreviewDiagnostics } from '../agent/finishGate';
import { resolveElementSource } from '../agent/sourceMapper';
import { CanvasPreviewProxy } from '../canvas/canvasProxyServer';
import { DetectedProjectInfo, detectWorkspaceProject, probeLocalServer } from '../canvas/projectDetector';
import { VisualStylePatch, applyVisualPatchToSource } from '../canvas/canvasStyleWriter';
import { sanitizePreviewUrl } from './agentUiHtml';

export interface CanvasPanelRenderParams {
	readonly viewMode: CanvasViewMode;
	readonly viewport: CanvasViewport;
	readonly canvasEditEnabled: boolean;
	readonly promptPickerEnabled: boolean;
	readonly previewUrl: string;
	readonly proxiedUrl: string;
	readonly activeStaticFile: string | null;
	readonly detectedProject: DetectedProjectInfo | null;
	readonly serverReachable: boolean;
	readonly serverStarting: boolean;
	readonly highlightedElement: HighlightedElementContext | null;
	readonly reloadNonce: number;
}

function safeJsonForScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

export type CanvasViewMode = 'code' | 'split' | 'preview';
export type CanvasViewport = 'desktop' | 'tablet' | 'mobile';

export interface CanvasPreviewTarget {
	readonly filePath?: string;
	readonly url?: string;
}

/**
 * Nodal 3-Mode Visual Canvas WebviewPanel.
 * - Real Code / Split / Preview workbench layout switching
 * - Responsive Desktop / Tablet / Mobile viewport frames
 * - Localhost inspector proxy for live hover/click element selection + source mapping
 * - Direct Visual Style Inspector (free, 0 credits) with atomic code write-back
 * - Element-targeted AI prompt handoff to Nodal Agent
 */
export class NodalCanvasPanel {
	private static instance: NodalCanvasPanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private readonly proxy = new CanvasPreviewProxy();
	private viewMode: CanvasViewMode;
	private viewport: CanvasViewport = 'desktop';
	private canvasEditEnabled = false;
	private promptPickerEnabled = false;
	private previewUrl = 'http://localhost:3000';
	private proxiedUrl = '';
	private activeStaticFile: string | null = null;
	private detectedProject: DetectedProjectInfo | null = null;
	private serverReachable = false;
	private serverStarting = false;
	private highlightedElement: HighlightedElementContext | null = null;
	private reloadNonce = 0;

	private static sharedHighlightedElement: HighlightedElementContext | null = null;
	private static latestPreviewDiagnostics: PreviewDiagnostics | null = null;

	public static getPreviewDiagnostics(): PreviewDiagnostics | null {
		return NodalCanvasPanel.latestPreviewDiagnostics;
	}

	public static setPreviewDiagnostics(diag: PreviewDiagnostics | null): void {
		NodalCanvasPanel.latestPreviewDiagnostics = diag;
	}

	public static getHighlightedElement(): HighlightedElementContext | null {
		return NodalCanvasPanel.instance?.highlightedElement ?? NodalCanvasPanel.sharedHighlightedElement;
	}

	public static setHighlightedElement(el: HighlightedElementContext | null): void {
		NodalCanvasPanel.sharedHighlightedElement = el;
		if (NodalCanvasPanel.instance) {
			NodalCanvasPanel.instance.highlightedElement = el;
		}
	}

	public static refreshPreview(): void {
		if (NodalCanvasPanel.instance) {
			NodalCanvasPanel.instance.reloadNonce += 1;
			void NodalCanvasPanel.instance.updateProxyAndRender();
		}
	}

	public static show(context: vscode.ExtensionContext, initialMode?: CanvasViewMode, target?: CanvasPreviewTarget): NodalCanvasPanel {
		if (NodalCanvasPanel.instance) {
			if (initialMode) {
				void NodalCanvasPanel.instance.setViewMode(initialMode);
			}
			if (target) {
				void NodalCanvasPanel.instance.openTarget(target);
			} else {
				void NodalCanvasPanel.instance.autoDetectAndRender();
			}
			NodalCanvasPanel.instance.panel.reveal(vscode.ViewColumn.Beside);
			return NodalCanvasPanel.instance;
		}

		const defaultMode = initialMode ?? vscode.workspace.getConfiguration('nodal.canvas').get<CanvasViewMode>('defaultViewMode', 'split');
		const panel = vscode.window.createWebviewPanel(
			'nodal.visualCanvas',
			'Nodal Visual Canvas',
			vscode.ViewColumn.Beside,
			{
				enableScripts: true,
				retainContextWhenHidden: true
			}
		);

		NodalCanvasPanel.instance = new NodalCanvasPanel(panel, defaultMode, context, target);
		return NodalCanvasPanel.instance;
	}

	private constructor(
		panel: vscode.WebviewPanel,
		initialMode: CanvasViewMode,
		context: vscode.ExtensionContext,
		initialTarget?: CanvasPreviewTarget
	) {
		this.panel = panel;
		this.viewMode = initialMode;
		if (initialTarget) {
			void this.openTarget(initialTarget);
		} else {
			void this.autoDetectAndRender();
		}

		this.panel.onDidDispose(() => {
			this.proxy.dispose();
			NodalCanvasPanel.instance = undefined;
		}, undefined, context.subscriptions);

		this.panel.webview.onDidReceiveMessage(async message => {
			if (!message || typeof message !== 'object') {
				return;
			}
			switch (message.type) {
				case 'setMode':
					await this.setViewMode(message.mode as CanvasViewMode);
					break;
				case 'setViewport':
					if (message.viewport === 'desktop' || message.viewport === 'tablet' || message.viewport === 'mobile') {
						this.viewport = message.viewport;
						this.postUiSync();
					}
					break;
				case 'toggleCanvasEdit':
					this.canvasEditEnabled = Boolean(message.enabled);
					if (this.canvasEditEnabled) {
						this.promptPickerEnabled = false;
					}
					this.postUiSync();
					break;
				case 'togglePromptPicker':
					this.promptPickerEnabled = Boolean(message.enabled);
					if (this.promptPickerEnabled) {
						this.canvasEditEnabled = false;
					}
					this.postUiSync();
					break;
				case 'setUrl':
					if (typeof message.url === 'string' && message.url.trim()) {
						const raw = message.url.trim();
						if (/^https?:\/\//i.test(raw)) {
							this.activeStaticFile = null;
							this.previewUrl = raw;
						} else {
							const rel = raw.replace(/^file:\/\//i, '').replace(/^\/+/, '');
							this.activeStaticFile = rel;
							this.previewUrl = rel;
						}
						this.reloadNonce += 1;
						await this.updateProxyAndRender();
					}
					break;
				case 'selectHtmlFile':
					if (typeof message.filePath === 'string' && message.filePath.trim()) {
						const rel = message.filePath.trim();
						this.activeStaticFile = rel;
						this.previewUrl = rel;
						this.reloadNonce += 1;
						await this.updateProxyAndRender();
					}
					break;
				case 'detectProject':
					await this.autoDetectAndRender();
					break;
				case 'runDevServer':
					await this.launchDetectedDevServer();
					break;
				case 'reload':
					this.reloadNonce += 1;
					await this.updateProxyAndRender();
					break;
				case 'elementSelected':
					if (message.element && typeof message.element === 'object') {
						const raw = message.element as {
							tagName?: string;
							id?: string;
							className?: string;
							textContent?: string;
							domPath?: string;
							computedStyles?: Record<string, string>;
							pageLayoutSummary?: string;
						};
						const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
						const mapped = wsRoot ? resolveElementSource(wsRoot, raw) : null;
						const tag = raw.tagName || 'div';
						const firstCls = typeof raw.className === 'string' ? raw.className.trim().split(/\s+/)[0] : '';
						const resolved: HighlightedElementContext = {
							tagName: tag,
							label: raw.id ? `${tag}#${raw.id}` : (firstCls ? `${tag}.${firstCls}` : tag),
							className: raw.className,
							textContent: raw.textContent,
							domPath: raw.domPath,
							sourceFile: mapped?.sourceFile,
							startLine: mapped?.startLine,
							endLine: mapped?.endLine,
							computedStyles: raw.computedStyles,
							pageLayoutSummary: raw.pageLayoutSummary,
							capturedAt: Date.now()
						};
						NodalCanvasPanel.setHighlightedElement(resolved);
						this.postUiSync();
					}
					break;
				case 'openSource': {
					const el = this.highlightedElement;
					const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
					if (wsRoot && el?.sourceFile) {
						const abs = path.resolve(wsRoot, el.sourceFile);
						try {
							const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
							const line = Math.max(0, (el.startLine ?? 1) - 1);
							await vscode.window.showTextDocument(doc, {
								viewColumn: vscode.ViewColumn.One,
								selection: new vscode.Range(line, 0, line, 0)
							});
						} catch {
							void vscode.window.showWarningMessage(`Could not open ${el.sourceFile}`);
						}
					}
					break;
				}
				case 'applyVisualPatch': {
					const el = this.highlightedElement;
					const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
					if (!wsRoot || !el?.sourceFile || !el.startLine) {
						void this.panel.webview.postMessage({
							type: 'patchStatus',
							ok: false,
							message: 'Element could not be mapped to a workspace source file. Use the AI prompt below instead.'
						});
						return;
					}
					const patch = (message.patch ?? {}) as VisualStylePatch;
					const res = applyVisualPatchToSource(wsRoot, el.sourceFile, el.startLine, {
						...patch,
						originalTextContent: el.textContent
					});
					void this.panel.webview.postMessage({
						type: 'patchStatus',
						ok: res.ok && res.changed,
						message: res.ok
							? (res.changed ? `Applied visual edit to ${res.filePath}:${el.startLine} (0 credits)` : 'No matching source line changed.')
							: (res.error || 'Failed to apply edit.')
					});
					if (res.ok && res.changed) {
						this.reloadNonce += 1;
						await this.updateProxyAndRender();
					}
					break;
				}
				case 'transcribeAudio': {
					if (typeof message.audioBase64 === 'string') {
						const res = await vscode.commands.executeCommand<{ ok: boolean; text: string; error?: string }>(
							'nodal.internal.transcribeAudio',
							{
								audioBase64: message.audioBase64,
								mimeType: typeof message.mimeType === 'string' ? message.mimeType : 'audio/webm',
								language: 'en'
							}
						);
						void this.panel.webview.postMessage({
							type: 'pinpointTranscription',
							...(res ?? { ok: false, text: '', error: 'Transcription failed.' })
						});
					}
					break;
				}
				case 'elementPrompt': {
					const promptText = String(message.prompt ?? '').trim();
					if (promptText) {
						const el = this.highlightedElement;
						const targetPrefix = el?.sourceFile
							? `[Target: <${el.tagName}> in ${el.sourceFile}:${el.startLine ?? 1}] `
							: el ? `[Target: <${el.tagName}> "${(el.textContent || '').slice(0, 40)}"] ` : '';
						const fullPrompt = `${targetPrefix}${promptText}`;
						try {
							await vscode.commands.executeCommand('nodal.internal.submitFromStore', fullPrompt);
						} catch {
							await vscode.commands.executeCommand('workbench.action.chat.open', {
								query: `@nodal ${fullPrompt}`
							});
						}
					}
					break;
				}
			}
		});
	}

	public async setViewMode(mode: CanvasViewMode): Promise<void> {
		this.viewMode = mode;
		if (mode === 'code') {
			await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
		} else if (mode === 'preview') {
			this.panel.reveal(vscode.ViewColumn.Active);
			await vscode.commands.executeCommand('workbench.action.maximizeEditorGroup');
		} else {
			await vscode.commands.executeCommand('workbench.action.evenEditorWidths');
			this.panel.reveal(vscode.ViewColumn.Beside);
		}
		this.postUiSync();
	}

	public async openTarget(target: CanvasPreviewTarget): Promise<void> {
		const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
		this.detectedProject = wsRoot ? detectWorkspaceProject(wsRoot, target.filePath) : null;
		if (target.filePath) {
			const rel = wsRoot && path.isAbsolute(target.filePath)
				? path.relative(wsRoot, target.filePath).replace(/\\/g, '/')
				: target.filePath.replace(/\\/g, '/');
			this.activeStaticFile = rel;
			this.previewUrl = rel;
		} else if (target.url) {
			this.activeStaticFile = null;
			this.previewUrl = target.url;
		}
		this.reloadNonce += 1;
		await this.updateProxyAndRender();
	}

	private async autoDetectAndRender(): Promise<void> {
		const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
		const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
		const info = detectWorkspaceProject(wsRoot, activeFile);
		this.detectedProject = info;

		if (info.kind === 'static-html' && info.entryHtmlFile) {
			this.activeStaticFile = info.entryHtmlFile;
			this.previewUrl = info.entryHtmlFile;
		} else if (info.kind === 'dev-server' && info.previewUrl) {
			this.activeStaticFile = null;
			this.previewUrl = info.previewUrl;
		} else {
			this.activeStaticFile = null;
			this.previewUrl = info.previewUrl || '';
		}
		this.reloadNonce += 1;
		await this.updateProxyAndRender();
	}

	private async launchDetectedDevServer(): Promise<void> {
		const info = this.detectedProject;
		const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!info?.devCommand || !wsRoot) {
			return;
		}
		const terminal = vscode.window.createTerminal({
			name: `Nodal Preview (${info.framework})`,
			cwd: wsRoot
		});
		terminal.show(true);
		terminal.sendText(info.devCommand, true);

		if (info.kind !== 'dev-server' || !info.previewUrl) {
			return;
		}

		this.serverStarting = true;
		this.render();

		const targetUrl = info.previewUrl;
		for (let attempt = 0; attempt < 25; attempt++) {
			await new Promise(r => setTimeout(r, 1000));
			if (!NodalCanvasPanel.instance) {
				return;
			}
			const ready = await probeLocalServer(targetUrl, 900);
			if (ready) {
				this.serverStarting = false;
				this.serverReachable = true;
				this.previewUrl = targetUrl;
				this.activeStaticFile = null;
				this.reloadNonce += 1;
				await this.updateProxyAndRender();
				return;
			}
		}

		this.serverStarting = false;
		this.render();
	}

	private async updateProxyAndRender(): Promise<void> {
		const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
		if (!this.detectedProject && wsRoot) {
			this.detectedProject = detectWorkspaceProject(wsRoot, vscode.window.activeTextEditor?.document.uri.fsPath);
		}

		if (this.activeStaticFile && wsRoot) {
			try {
				this.proxiedUrl = await this.proxy.startStaticWorkspace(wsRoot, this.activeStaticFile);
				this.serverReachable = true;
			} catch {
				this.proxiedUrl = '';
				this.serverReachable = false;
			}
			this.render();
			return;
		}

		if (this.previewUrl && /^https?:\/\//i.test(this.previewUrl)) {
			const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(this.previewUrl);
			this.serverReachable = isLocal ? await probeLocalServer(this.previewUrl, 1000) : true;
			if (this.serverReachable) {
				try {
					this.proxiedUrl = await this.proxy.start(this.previewUrl);
				} catch {
					this.proxiedUrl = this.previewUrl;
				}
			} else {
				this.proxiedUrl = '';
			}
		} else {
			this.serverReachable = false;
			this.proxiedUrl = '';
		}
		this.render();
	}

	private postUiSync(): void {
		void this.panel.webview.postMessage({
			type: 'sync',
			viewMode: this.viewMode,
			viewport: this.viewport,
			canvasEditEnabled: this.canvasEditEnabled,
			promptPickerEnabled: this.promptPickerEnabled,
			highlightedElement: this.highlightedElement
		});
	}

	private render(): void {
		this.panel.webview.html = renderCanvasPanelHtml({
			viewMode: this.viewMode,
			viewport: this.viewport,
			canvasEditEnabled: this.canvasEditEnabled,
			promptPickerEnabled: this.promptPickerEnabled,
			previewUrl: this.previewUrl,
			proxiedUrl: this.proxiedUrl,
			activeStaticFile: this.activeStaticFile,
			detectedProject: this.detectedProject,
			serverReachable: this.serverReachable,
			serverStarting: this.serverStarting,
			highlightedElement: this.highlightedElement,
			reloadNonce: this.reloadNonce
		});
	}
}

export function renderCanvasPanelHtml(p: CanvasPanelRenderParams): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-src http: https:; media-src blob:;`;
	const info = p.detectedProject;
	const safeDisplayUrl = escapeHtml(p.previewUrl || (info?.previewUrl ?? ''));
	const safeProxied = p.proxiedUrl ? sanitizePreviewUrl(p.proxiedUrl, '') : '';
	const showIframe = Boolean(p.serverReachable && safeProxied);
	const iframeSrc = showIframe
		? escapeHtml(safeProxied + (safeProxied.includes('?') ? '&' : '?') + `_nodal_r=${Number(p.reloadNonce) || 0}`)
		: '';
	const htmlFiles = info?.htmlFiles ?? [];
	const frameworkBadge = info ? `${info.framework}${info.language && info.language !== info.framework ? ` · ${info.language}` : ''}` : 'Auto-Detect';
	const emptyStateHtml = !showIframe ? (() => {
		if (p.serverStarting && info?.devCommand) {
			return `
					<div class="empty-state">
						<span class="badge">${escapeHtml(frameworkBadge)}</span>
						<h3 class="empty-title">Starting ${escapeHtml(info.framework)} Dev Server...</h3>
						<p class="empty-desc">Running <code>${escapeHtml(info.devCommand)}</code> in your terminal. Nodal Visual Canvas will connect automatically as soon as <code>${escapeHtml(info.previewUrl || p.previewUrl)}</code> is ready.</p>
					</div>
				`;
		}
		if (info?.kind === 'dev-server') {
			return `
					<div class="empty-state">
						<span class="badge">${escapeHtml(frameworkBadge)}</span>
						<h3 class="empty-title">${escapeHtml(info.framework)} Server Not Running Yet</h3>
						<p class="empty-desc empty-desc-wide">Start your project dev server first so Nodal Visual Canvas can preview <code>${escapeHtml(info.previewUrl || p.previewUrl)}</code>.</p>
						${info.devCommand ? `<div class="empty-cmd">${escapeHtml(info.devCommand)}</div>` : ''}
						<div class="empty-actions">
							${info.devCommand ? `<button type="button" class="primary-btn" data-action="runDevServer">Run Dev Server &amp; Preview</button>` : ''}
							<button type="button" class="secondary-btn" data-action="reloadPreview">Retry Connection</button>
						</div>
					</div>
				`;
		}
		return `
				<div class="empty-state">
					<span class="badge">${escapeHtml(frameworkBadge)}</span>
					<h3 class="empty-title">${escapeHtml(info?.framework || 'Project')} Detected</h3>
					<p class="empty-desc empty-desc-wide">${escapeHtml(info?.runHint || 'Open an HTML file or enter a localhost URL above to preview.')}</p>
					${info?.devCommand ? `<button type="button" class="primary-btn" data-action="runDevServer">Run in Terminal (${escapeHtml(info.devCommand)})</button>` : ''}
				</div>
			`;
	})() : '';
	const initialStateJson = safeJsonForScript({
		viewMode: p.viewMode,
		viewport: p.viewport,
		canvasEditEnabled: p.canvasEditEnabled,
		promptPickerEnabled: p.promptPickerEnabled,
		highlightedElement: p.highlightedElement
	});

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style nonce="${nonce}">
	:root {
		--bg: var(--vscode-editor-background, #0B0F0C);
		--surface: var(--vscode-sideBar-background, #111813);
		--surface-2: var(--vscode-editorWidget-background, #162019);
		--border: var(--vscode-panel-border, #223026);
		--text: var(--vscode-foreground, #E6EDE8);
		--muted: var(--vscode-descriptionForeground, #8FA396);
		--accent: #22C55E;
	}
	* { box-sizing: border-box; }
	body { margin: 0; font-family: var(--vscode-font-family, system-ui, sans-serif); background: var(--bg); color: var(--text); height: 100vh; display: flex; flex-direction: column; overflow: hidden; font-size: 12px; }
	.toolbar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--surface); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
	.group { display: inline-flex; align-items: center; gap: 2px; background: var(--bg); padding: 3px; border-radius: 7px; border: 1px solid var(--border); }
	.icon-btn { display: inline-flex; align-items: center; gap: 5px; background: transparent; color: var(--muted); border: 1px solid transparent; border-radius: 5px; padding: 5px 8px; cursor: pointer; font-size: 11.5px; transition: all 140ms ease; }
	.icon-btn:hover { color: var(--text); background: rgba(255,255,255,0.05); }
	.icon-btn.active { background: var(--accent); color: #051109; font-weight: 600; }
	.url-input { flex: 1; min-width: 150px; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 5px 10px; font-size: 12px; outline: none; font-family: Consolas, monospace; }
	.url-input:focus { border-color: rgba(34,197,94,0.55); }
	.html-select { max-width: 150px; }
	.workspace { flex: 1; display: flex; min-height: 0; overflow: hidden; }
	.stage { flex: 1; display: flex; align-items: stretch; justify-content: center; background: var(--vscode-editorGroup-emptyBackground, var(--bg)); padding: 10px; overflow: auto; }
	.frame-shell { width: 100%; height: 100%; display: flex; flex-direction: column; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); background: #FFFFFF; transition: width 220ms cubic-bezier(0.16, 1, 0.3, 1); box-shadow: 0 12px 32px rgba(0,0,0,0.45); }
	.frame-shell.tablet { width: 768px; max-width: 100%; }
	.frame-shell.mobile { width: 390px; max-width: 100%; }
	iframe { flex: 1; width: 100%; height: 100%; border: none; background: #FFFFFF; }
	.empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; padding: 32px; text-align: center; background: var(--bg); color: var(--text); gap: 12px; }
	.empty-title { margin: 0; font-size: 16px; font-weight: 600; }
	.empty-desc { margin: 0; font-size: 12.5px; color: #8FA396; max-width: 420px; line-height: 1.5; }
	.empty-desc-wide { max-width: 440px; }
	.empty-cmd { padding: 7px 14px; border-radius: 7px; background: #111813; border: 1px solid #223026; font-family: Consolas, monospace; font-size: 12px; color: #4ADE80; }
	.empty-actions { display: flex; gap: 8px; margin-top: 4px; flex-wrap: wrap; justify-content: center; }
	.inspector { width: 270px; border-left: 1px solid var(--border); background: var(--surface); display: none; flex-direction: column; padding: 12px; gap: 10px; overflow-y: auto; flex-shrink: 0; }
	.inspector.open { display: flex; }
	.inspector-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
	.inspector-title { font-size: 12.5px; }
	.inspector-empty { color: var(--muted); line-height: 1.5; }
	.inspector-controls { display: none; flex-direction: column; gap: 10px; }
	.inspector-card { padding: 8px; border-radius: 7px; background: var(--bg); border: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; }
	.inspector-card-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
	.inspector-source { font-family: Consolas, monospace; font-size: 10.5px; color: var(--muted); word-break: break-all; }
	.patch-feedback { font-size: 11px; color: #4ADE80; min-height: 14px; }
	.field { display: flex; flex-direction: column; gap: 4px; }
	.field label { font-size: 10.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
	.field input, .field select { background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 12px; outline: none; width: 100%; }
	.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.primary-btn { background: var(--accent); color: #051109; border: none; border-radius: 6px; padding: 7px 12px; font-weight: 600; font-size: 12px; cursor: pointer; }
	.secondary-btn { background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 11.5px; cursor: pointer; }
	.btn-xs { padding: 2px 8px; font-size: 10.5px; }
	.btn-banner-exit { padding: 2px 8px; font-size: 11px; }
	.badge { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; padding: 2px 7px; border-radius: 99px; background: rgba(34,197,94,0.14); color: #4ADE80; font-family: Consolas, monospace; }
	.prompt-bar { display: none; gap: 8px; padding: 8px 12px; background: var(--surface); border-top: 1px solid var(--accent); align-items: center; }
	.prompt-bar.open { display: flex; }
	.prompt-bar input { flex: 1; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px; font-size: 12px; outline: none; }
	.prompt-hint-banner {
		display: none; align-items: center; justify-content: space-between; gap: 10px;
		padding: 6px 12px; background: rgba(34, 197, 94, 0.12);
		border-bottom: 1px solid rgba(34, 197, 94, 0.35); color: var(--text); font-size: 11.5px;
	}
	.prompt-hint-banner.open { display: flex; }
	.pinpoint-popover {
		display: none; position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
		width: min(460px, calc(100vw - 32px)); z-index: 60;
		background: var(--vscode-editorWidget-background, var(--surface));
		color: var(--text);
		border: 1px solid rgba(34, 197, 94, 0.45); border-radius: 12px;
		box-shadow: 0 14px 40px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(34, 197, 94, 0.12);
		padding: 7px 9px 9px; flex-direction: column; gap: 6px;
	}
	.pinpoint-popover.open { display: flex; }
	.pinpoint-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px; }
	.pinpoint-target { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
	.pinpoint-focus-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex-shrink: 0; }
	.pinpoint-path { font-family: Consolas, monospace; font-size: 10.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.pinpoint-close { padding: 1px 5px; font-size: 11px; }
	.pinpoint-input-row { display: flex; align-items: center; gap: 6px; }
	.pinpoint-input {
		flex: 1; min-width: 0; height: 34px;
		background: var(--bg); color: var(--text); border: 1px solid var(--border);
		border-radius: 8px; padding: 0 10px; font-family: inherit; font-size: 12.5px;
		outline: none;
	}
	.pinpoint-input:focus { border-color: rgba(34, 197, 94, 0.65); }
	.pinpoint-mic-btn {
		width: 34px; height: 34px; flex-shrink: 0; padding: 0;
		display: inline-flex; align-items: center; justify-content: center;
		border-radius: 8px; border: 1px solid var(--border);
		background: var(--surface-2); color: var(--text); cursor: pointer;
	}
	.pinpoint-mic-btn:hover { border-color: rgba(34, 197, 94, 0.5); }
	.pinpoint-mic-btn.recording { background: #EF4444; border-color: #EF4444; color: #FFFFFF; }
	.pinpoint-send-btn {
		width: 34px; height: 34px; flex-shrink: 0; padding: 0;
		display: inline-flex; align-items: center; justify-content: center;
		border-radius: 8px; border: none;
		background: var(--accent); color: #051109; cursor: pointer;
	}
	.pinpoint-send-btn:hover { filter: brightness(1.08); }
	.hidden { display: none; }
</style>
</head>
<body>
	<div class="toolbar">
		<div class="group" role="group" aria-label="View Modes">
			<button type="button" id="btnModeCode" class="icon-btn" data-action="setMode" data-mode="code" title="Code Mode">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
				Code
			</button>
			<button type="button" id="btnModeSplit" class="icon-btn" data-action="setMode" data-mode="split" title="Split Code &amp; Preview">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
				Split
			</button>
			<button type="button" id="btnModePreview" class="icon-btn" data-action="setMode" data-mode="preview" title="Full Preview">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="12" cy="12" r="3"/></svg>
				Preview
			</button>
		</div>

		<div class="group" role="group" aria-label="Responsive Viewport">
			<button type="button" id="btnVpDesktop" class="icon-btn" data-action="setViewport" data-viewport="desktop" title="Desktop (100%)">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
			</button>
			<button type="button" id="btnVpTablet" class="icon-btn" data-action="setViewport" data-viewport="tablet" title="Tablet (768px)">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
			</button>
			<button type="button" id="btnVpMobile" class="icon-btn" data-action="setViewport" data-viewport="mobile" title="Mobile (390px)">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
			</button>
		</div>

		<div class="group" role="group" aria-label="Canvas Tools">
			<button type="button" id="btnCanvasEdit" class="icon-btn" data-action="toggleCanvas" title="Toggle On-Screen Visual Style Editor">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
				Canvas Edit
			</button>
			<button type="button" id="btnPromptPicker" class="icon-btn" data-action="togglePromptPicker" title="Pinpoint Prompt: click any element on the page to send a targeted prompt to Nodal Agent">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M10 9h4"/></svg>
				Prompt
			</button>
		</div>

		<span class="badge" title="Detected workspace project">${escapeHtml(frameworkBadge)}</span>
		${htmlFiles.length > 1 ? `
			<select id="htmlFileSelect" class="secondary-btn html-select" title="Switch HTML file">
				${htmlFiles.map(f => `<option value="${escapeHtml(f)}" ${f === p.activeStaticFile ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')}
			</select>
		` : ''}
		<input id="url" class="url-input" value="${safeDisplayUrl}" placeholder="index.html or http://localhost:3000" />
		<button type="button" class="icon-btn" data-action="detectProject" title="Auto-Detect Project">
			<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
		</button>
		<button type="button" class="icon-btn" data-action="reloadPreview" title="Reload Preview">
			<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
		</button>
	</div>

	<div id="promptHintBanner" class="prompt-hint-banner">
		<span><strong>Pinpoint Prompt Active:</strong> Hover and click any button, section, container, form, table, or element on the page to attach a prompt for Nodal Agent.</span>
		<button type="button" class="secondary-btn btn-banner-exit" data-action="togglePromptPicker">Exit</button>
	</div>

	<div class="workspace">
		<div class="stage">
			<div id="frameShell" class="frame-shell">
				${showIframe
					? `<iframe id="previewFrame" src="${iframeSrc}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>`
					: emptyStateHtml}
			</div>
		</div>

		<aside id="inspectorPanel" class="inspector">
			<div class="inspector-head">
				<strong class="inspector-title">Visual Inspector</strong>
				<span class="badge">FREE · 0 cr</span>
			</div>
			<div id="inspectorEmpty" class="inspector-empty">
				Hover and click any element in the live preview to inspect its styles, jump to its source file, or apply direct edits without using AI credits.
			</div>
			<div id="inspectorControls" class="inspector-controls">
				<div class="inspector-card">
					<div class="inspector-card-row">
						<span id="elTagBadge" class="badge">&lt;div&gt;</span>
						<button type="button" id="btnOpenSource" class="secondary-btn btn-xs" data-action="openSource">Open Source</button>
					</div>
					<div id="elSourcePath" class="inspector-source"></div>
				</div>

				<div class="field">
					<label>Text Content</label>
					<input id="inText" type="text" data-style-input="true" />
				</div>
				<div class="grid2">
					<div class="field">
						<label>Text Colour</label>
						<input id="inColor" type="text" placeholder="#ffffff" data-style-input="true" />
					</div>
					<div class="field">
						<label>Background</label>
						<input id="inBg" type="text" placeholder="#0f172a" data-style-input="true" />
					</div>
				</div>
				<div class="grid2">
					<div class="field">
						<label>Font Size</label>
						<input id="inFontSize" type="text" placeholder="16px" data-style-input="true" />
					</div>
					<div class="field">
						<label>Font Weight</label>
						<select id="inFontWeight" data-style-input="true">
							<option value="">Default</option>
							<option value="400">400 Normal</option>
							<option value="500">500 Medium</option>
							<option value="600">600 Semibold</option>
							<option value="700">700 Bold</option>
						</select>
					</div>
				</div>
				<div class="grid2">
					<div class="field">
						<label>Padding</label>
						<input id="inPadding" type="text" placeholder="12px 16px" data-style-input="true" />
					</div>
					<div class="field">
						<label>Radius</label>
						<input id="inRadius" type="text" placeholder="8px" data-style-input="true" />
					</div>
				</div>
				<button type="button" class="primary-btn" data-action="applyToCode">Apply Edit to Source Code</button>
				<div id="patchFeedback" class="patch-feedback"></div>
			</div>
		</aside>
	</div>

	<div id="pinpointPopover" class="pinpoint-popover" role="dialog" aria-label="Pinpoint Element Prompt">
		<div class="pinpoint-label-row">
			<div class="pinpoint-target">
				<span class="pinpoint-focus-dot"></span>
				<span id="pinpointTag" class="badge">&lt;element&gt;</span>
				<span id="pinpointPath" class="pinpoint-path"></span>
			</div>
			<button type="button" class="icon-btn pinpoint-close" data-action="closePinpointPopover" title="Clear selection (Esc)">&#x2715;</button>
		</div>
		<div class="pinpoint-input-row">
			<input type="text" id="pinpointInput" class="pinpoint-input" placeholder="Ask Nodal to edit this selection..." />
			<button type="button" id="pinpointRecBtn" class="pinpoint-mic-btn" data-action="togglePinpointMic" title="Record voice prompt">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
			</button>
			<button type="button" class="pinpoint-send-btn" data-action="sendPinpointPrompt" title="Send to Nodal Agent">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
			</button>
		</div>
	</div>

	<div id="promptBar" class="prompt-bar">
		<span id="promptTargetChip" class="badge hidden"></span>
		<input id="elPrompt" placeholder="Describe an AI change for the selected element (e.g. Make this a primary gradient button)..." />
		<button type="button" class="primary-btn" data-action="sendPrompt">Run on Element</button>
	</div>

	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		let uiState = ${initialStateJson};

		let pinpointPopoverOpen = false;
		let pinpointRecorder = null;
		let pinpointStream = null;
		let pinpointChunks = [];
		let pinpointRecording = false;
		let pinpointRecordBytes = 0;
		const MAX_PINPOINT_AUDIO_BYTES = 2800000;

		function clearIframeSelection() {
			const frame = document.getElementById('previewFrame');
			if (frame && frame.contentWindow) {
				frame.contentWindow.postMessage({ type: 'nodal-canvas:clear-selection' }, '*');
			}
		}

		function setMode(mode) { vscode.postMessage({ type: 'setMode', mode }); }
		function setViewport(viewport) { vscode.postMessage({ type: 'setViewport', viewport }); }
		function toggleCanvas() {
			pinpointPopoverOpen = false;
			vscode.postMessage({ type: 'toggleCanvasEdit', enabled: !uiState.canvasEditEnabled });
		}
		function togglePromptPicker() {
			const next = !uiState.promptPickerEnabled;
			if (!next) {
				pinpointPopoverOpen = false;
				clearIframeSelection();
			}
			vscode.postMessage({ type: 'togglePromptPicker', enabled: next });
		}
		function closePinpointPopover() {
			pinpointPopoverOpen = false;
			document.getElementById('pinpointPopover').classList.remove('open');
			clearIframeSelection();
		}
		async function togglePinpointMic() {
			const btn = document.getElementById('pinpointRecBtn');
			const input = document.getElementById('pinpointInput');
			if (pinpointRecording && pinpointRecorder) {
				pinpointRecorder.stop();
				return;
			}
			try {
				pinpointStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
				pinpointChunks = [];
				pinpointRecordBytes = 0;
				pinpointRecorder = new MediaRecorder(pinpointStream);
				pinpointRecorder.ondataavailable = (e) => {
					if (e.data && e.data.size > 0) {
						pinpointChunks.push(e.data);
						pinpointRecordBytes += e.data.size;
						if (pinpointRecordBytes >= MAX_PINPOINT_AUDIO_BYTES && pinpointRecording && pinpointRecorder && pinpointRecorder.state !== 'inactive') {
							pinpointRecorder.stop();
						}
					}
				};
				pinpointRecorder.onstop = () => {
					pinpointRecording = false;
					if (btn) btn.classList.remove('recording');
					if (pinpointStream) { pinpointStream.getTracks().forEach(t => t.stop()); pinpointStream = null; }
					const blob = new Blob(pinpointChunks, { type: (pinpointRecorder && pinpointRecorder.mimeType) || 'audio/webm' });
					if (blob.size > MAX_PINPOINT_AUDIO_BYTES) {
						if (input) input.placeholder = 'Clip too large (max ~2.8 MB). Try shorter.';
						return;
					}
					if (input) input.placeholder = 'Transcribing...';
					const reader = new FileReader();
					reader.onloadend = () => {
						const res = String(reader.result || '');
						const b64 = res.includes(',') ? res.split(',')[1] : res;
						vscode.postMessage({ type: 'transcribeAudio', audioBase64: b64, mimeType: blob.type || 'audio/webm' });
					};
					reader.readAsDataURL(blob);
				};
				pinpointRecorder.start(200);
				pinpointRecording = true;
				if (btn) btn.classList.add('recording');
				if (input) input.placeholder = 'Listening... click mic to stop';
			} catch {
				if (input) input.placeholder = 'Microphone unavailable.';
			}
		}
		function sendPinpointPrompt() {
			const input = document.getElementById('pinpointInput');
			const text = input.value.trim();
			if (!text) return;
			vscode.postMessage({ type: 'elementPrompt', prompt: text });
			input.value = '';
			closePinpointPopover();
		}
		function applyUrl() { vscode.postMessage({ type: 'setUrl', url: document.getElementById('url').value }); }
		function reloadPreview() { vscode.postMessage({ type: 'reload' }); }
		function openSource() { vscode.postMessage({ type: 'openSource' }); }

		function collectPatch() {
			return {
				textContent: document.getElementById('inText').value,
				color: document.getElementById('inColor').value.trim() || undefined,
				backgroundColor: document.getElementById('inBg').value.trim() || undefined,
				fontSize: document.getElementById('inFontSize').value.trim() || undefined,
				fontWeight: document.getElementById('inFontWeight').value.trim() || undefined,
				padding: document.getElementById('inPadding').value.trim() || undefined,
				borderRadius: document.getElementById('inRadius').value.trim() || undefined
			};
		}

		function previewStyle() {
			const frame = document.getElementById('previewFrame');
			if (frame && frame.contentWindow) {
				frame.contentWindow.postMessage({ type: 'nodal-canvas:preview-style', patch: collectPatch() }, '*');
			}
		}

		function applyToCode() {
			document.getElementById('patchFeedback').textContent = 'Writing to source...';
			vscode.postMessage({ type: 'applyVisualPatch', patch: collectPatch() });
		}

		function sendPrompt() {
			const input = document.getElementById('elPrompt');
			if (!input.value.trim()) return;
			vscode.postMessage({ type: 'elementPrompt', prompt: input.value.trim() });
			input.value = '';
		}

		function syncIframeEditMode() {
			const frame = document.getElementById('previewFrame');
			if (frame && frame.contentWindow) {
				frame.contentWindow.postMessage({
					type: 'nodal-canvas:set-edit-mode',
					enabled: Boolean(uiState.canvasEditEnabled || uiState.promptPickerEnabled)
				}, '*');
			}
		}

		function renderUi() {
			document.getElementById('btnModeCode').classList.toggle('active', uiState.viewMode === 'code');
			document.getElementById('btnModeSplit').classList.toggle('active', uiState.viewMode === 'split');
			document.getElementById('btnModePreview').classList.toggle('active', uiState.viewMode === 'preview');
			document.getElementById('btnVpDesktop').classList.toggle('active', uiState.viewport === 'desktop');
			document.getElementById('btnVpTablet').classList.toggle('active', uiState.viewport === 'tablet');
			document.getElementById('btnVpMobile').classList.toggle('active', uiState.viewport === 'mobile');
			document.getElementById('btnCanvasEdit').classList.toggle('active', uiState.canvasEditEnabled);
			document.getElementById('btnPromptPicker').classList.toggle('active', Boolean(uiState.promptPickerEnabled));
			document.getElementById('promptHintBanner').classList.toggle('open', Boolean(uiState.promptPickerEnabled));

			const shell = document.getElementById('frameShell');
			shell.className = 'frame-shell ' + (uiState.viewport === 'desktop' ? '' : uiState.viewport);

			document.getElementById('inspectorPanel').classList.toggle('open', uiState.canvasEditEnabled);
			document.getElementById('promptBar').classList.toggle('open', uiState.canvasEditEnabled);

			const popover = document.getElementById('pinpointPopover');
			const el = uiState.highlightedElement;
			if (uiState.promptPickerEnabled && pinpointPopoverOpen && el) {
				document.getElementById('pinpointTag').textContent = '<' + (el.label || el.tagName) + '>';
				document.getElementById('pinpointPath').textContent = el.sourceFile
					? (el.sourceFile + ':' + (el.startLine || 1))
					: (el.domPath || '');
				popover.classList.add('open');
				setTimeout(() => document.getElementById('pinpointInput')?.focus(), 30);
			} else {
				popover.classList.remove('open');
			}
			const emptyEl = document.getElementById('inspectorEmpty');
			const ctrlEl = document.getElementById('inspectorControls');
			const chip = document.getElementById('promptTargetChip');
			if (el) {
				emptyEl.style.display = 'none';
				ctrlEl.style.display = 'flex';
				document.getElementById('elTagBadge').textContent = '<' + (el.label || el.tagName) + '>';
				document.getElementById('elSourcePath').textContent = el.sourceFile
					? (el.sourceFile + ':' + (el.startLine || 1))
					: (el.domPath || 'Source file not mapped');
				document.getElementById('btnOpenSource').style.display = el.sourceFile ? 'inline-flex' : 'none';
				document.getElementById('inText').value = el.textContent || '';
				const cs = el.computedStyles || {};
				document.getElementById('inColor').value = cs.color || '';
				document.getElementById('inBg').value = cs.backgroundColor || '';
				document.getElementById('inFontSize').value = cs.fontSize || '';
				document.getElementById('inPadding').value = cs.padding || '';
				document.getElementById('inRadius').value = cs.borderRadius || '';
				chip.classList.remove('hidden');
				chip.style.display = 'inline-flex';
				chip.textContent = el.sourceFile ? (el.sourceFile + ':' + (el.startLine || 1)) : ('<' + el.tagName + '>');
			} else {
				emptyEl.style.display = 'block';
				ctrlEl.style.display = 'none';
				chip.style.display = 'none';
			}

			syncIframeEditMode();
		}

		function selectHtmlFile(filePath) {
			if (filePath) vscode.postMessage({ type: 'selectHtmlFile', filePath });
		}
		function detectProject() {
			vscode.postMessage({ type: 'detectProject' });
		}
		function runDevServer() {
			vscode.postMessage({ type: 'runDevServer' });
		}

		document.addEventListener('click', (event) => {
			const btn = event.target instanceof Element ? event.target.closest('[data-action]') : null;
			if (!btn) return;
			const action = btn.getAttribute('data-action');
			if (action === 'setMode') {
				const m = btn.getAttribute('data-mode');
				if (m) setMode(m);
			} else if (action === 'setViewport') {
				const vp = btn.getAttribute('data-viewport');
				if (vp) setViewport(vp);
			} else if (action === 'toggleCanvas') toggleCanvas();
			else if (action === 'togglePromptPicker') togglePromptPicker();
			else if (action === 'detectProject') detectProject();
			else if (action === 'reloadPreview') reloadPreview();
			else if (action === 'runDevServer') runDevServer();
			else if (action === 'openSource') openSource();
			else if (action === 'applyToCode') applyToCode();
			else if (action === 'closePinpointPopover') closePinpointPopover();
			else if (action === 'togglePinpointMic') void togglePinpointMic();
			else if (action === 'sendPinpointPrompt') sendPinpointPrompt();
			else if (action === 'sendPrompt') sendPrompt();
		});

		document.addEventListener('input', (event) => {
			const target = event.target;
			if (target instanceof Element && target.getAttribute('data-style-input') === 'true') {
				previewStyle();
			}
		});

		document.addEventListener('change', (event) => {
			const target = event.target;
			if (target instanceof HTMLSelectElement && target.id === 'htmlFileSelect') {
				selectHtmlFile(target.value);
			} else if (target instanceof Element && target.getAttribute('data-style-input') === 'true') {
				previewStyle();
			}
		});

		const urlEl = document.getElementById('url');
		if (urlEl) {
			urlEl.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') applyUrl();
			});
		}
		const pinpointInputEl = document.getElementById('pinpointInput');
		if (pinpointInputEl) {
			pinpointInputEl.addEventListener('keydown', (event) => {
				if (event.key === 'Enter' && !event.shiftKey) {
					event.preventDefault();
					sendPinpointPrompt();
				} else if (event.key === 'Escape') {
					closePinpointPopover();
				}
			});
		}
		const elPromptEl = document.getElementById('elPrompt');
		if (elPromptEl) {
			elPromptEl.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') sendPrompt();
			});
		}

		const previewFrameEl = document.getElementById('previewFrame');
		if (previewFrameEl) {
			previewFrameEl.addEventListener('load', () => {
				syncIframeEditMode();
			});
		}

		window.addEventListener('message', event => {
			const msg = event.data;
			if (!msg || typeof msg !== 'object') return;
			if (msg.type === 'nodal-canvas:element-selected' && msg.element) {
				if (uiState.promptPickerEnabled) {
					pinpointPopoverOpen = true;
				}
				vscode.postMessage({ type: 'elementSelected', element: msg.element });
			} else if (msg.type === 'sync') {
				uiState = {
					viewMode: msg.viewMode,
					viewport: msg.viewport,
					canvasEditEnabled: msg.canvasEditEnabled,
					promptPickerEnabled: Boolean(msg.promptPickerEnabled),
					highlightedElement: msg.highlightedElement
				};
				renderUi();
			} else if (msg.type === 'pinpointTranscription') {
				const input = document.getElementById('pinpointInput');
				if (input) {
					input.placeholder = 'Ask Nodal to edit this selection...';
					if (msg.ok && msg.text) {
						input.value = input.value.trim() ? (input.value.trim() + ' ' + msg.text) : msg.text;
						input.focus();
					} else if (msg.error) {
						input.placeholder = msg.error;
					}
				}
			} else if (msg.type === 'patchStatus') {
				const fb = document.getElementById('patchFeedback');
				fb.style.color = msg.ok ? '#4ADE80' : '#F87171';
				fb.textContent = msg.message || '';
			}
		});

		renderUi();
	</script>
</body>
</html>`;
}

function escapeHtml(text: string): string {
	return String(text ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
