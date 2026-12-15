/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { HighlightedElementContext } from '../agent/agentTypes';

export type CanvasViewMode = 'code' | 'split' | 'preview';

/**
 * Nodal 3-Mode Visual Canvas WebviewPanel.
 * Supports Code / Split / Preview switching plus a Canvas Edit toggle for
 * direct on-screen styling and element-targeted AI prompting.
 */
export class NodalCanvasPanel {
	private static instance: NodalCanvasPanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private viewMode: CanvasViewMode;
	private canvasEditEnabled = false;
	private previewUrl = 'http://localhost:3000';
	private highlightedElement: HighlightedElementContext | null = null;

	private static sharedHighlightedElement: HighlightedElementContext | null = null;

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
			NodalCanvasPanel.instance.render();
		}
	}

	public static show(context: vscode.ExtensionContext, initialMode?: CanvasViewMode): NodalCanvasPanel {
		if (NodalCanvasPanel.instance) {
			if (initialMode) {
				NodalCanvasPanel.instance.setViewMode(initialMode);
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

		NodalCanvasPanel.instance = new NodalCanvasPanel(panel, defaultMode, context);
		return NodalCanvasPanel.instance;
	}

	private constructor(
		panel: vscode.WebviewPanel,
		initialMode: CanvasViewMode,
		context: vscode.ExtensionContext
	) {
		this.panel = panel;
		this.viewMode = initialMode;
		this.render();

		this.panel.onDidDispose(() => {
			NodalCanvasPanel.instance = undefined;
		}, undefined, context.subscriptions);

		this.panel.webview.onDidReceiveMessage(async message => {
			switch (message.type) {
				case 'setMode':
					this.setViewMode(message.mode as CanvasViewMode);
					break;
				case 'toggleCanvasEdit':
					this.canvasEditEnabled = Boolean(message.enabled);
					this.render();
					break;
				case 'setUrl':
					if (typeof message.url === 'string' && message.url.trim()) {
						this.previewUrl = message.url.trim();
						this.render();
					}
					break;
				case 'elementSelected':
					if (message.element && typeof message.element === 'object') {
						this.highlightedElement = {
							...(message.element as HighlightedElementContext),
							capturedAt: Date.now()
						};
					}
					break;
				case 'elementPrompt': {
					const promptText = String(message.prompt ?? '').trim();
					if (promptText) {
						void vscode.commands.executeCommand('workbench.action.chat.open', {
							query: `@nodal ${promptText}`
						});
					}
					break;
				}
			}
		});
	}

	public setViewMode(mode: CanvasViewMode): void {
		this.viewMode = mode;
		this.render();
	}

	private render(): void {
		const safeUrl = escapeHtml(this.previewUrl);
		this.panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
	* { box-sizing: border-box; }
	body { margin: 0; font-family: var(--vscode-font-family); background: #0B0F0C; color: #E6EDE8; height: 100vh; display: flex; flex-direction: column; }
	.toolbar { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #121A14; border-bottom: 1px solid #1F2A22; flex-wrap: wrap; }
	.group { display: flex; align-items: center; gap: 4px; background: #0B0F0C; padding: 3px; border-radius: 6px; border: 1px solid #1F2A22; }
	.icon-btn { display: inline-flex; align-items: center; gap: 6px; background: transparent; color: #8FA396; border: none; border-radius: 4px; padding: 6px 10px; cursor: pointer; font-size: 12px; }
	.icon-btn.active { background: #22C55E; color: #0B0F0C; font-weight: 600; }
	.url-input { flex: 1; min-width: 180px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 6px 10px; font-size: 12px; }
	.help-strip { padding: 8px 12px; background: #0E1510; border-bottom: 1px solid #1F2A22; color: #8FA396; font-size: 12px; line-height: 1.4; }
	.stage { flex: 1; display: flex; flex-direction: column; position: relative; overflow: hidden; }
	iframe { flex: 1; width: 100%; border: none; background: #FFFFFF; }
	.prompt-bar { display: ${this.canvasEditEnabled ? 'flex' : 'none'}; gap: 8px; padding: 10px 12px; background: #121A14; border-top: 1px solid #22C55E; }
	.prompt-bar input { flex: 1; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 7px 10px; font-size: 12px; }
	.prompt-bar button { background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 7px 14px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body>
	<div class="toolbar">
		<div class="group" role="group" aria-label="View Modes">
			<button class="icon-btn ${this.viewMode === 'code' ? 'active' : ''}" onclick="setMode('code')" title="Code Only">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
				Code
			</button>
			<button class="icon-btn ${this.viewMode === 'split' ? 'active' : ''}" onclick="setMode('split')" title="Split Code and Preview">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
				Split
			</button>
			<button class="icon-btn ${this.viewMode === 'preview' ? 'active' : ''}" onclick="setMode('preview')" title="Preview Only">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="12" cy="12" r="3"/></svg>
				Preview
			</button>
		</div>

		<button class="icon-btn ${this.canvasEditEnabled ? 'active' : ''}" onclick="toggleCanvas()" title="Toggle On-Screen Canvas Edit">
			<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
			Canvas
		</button>

		<input id="url" class="url-input" value="${safeUrl}" onkeydown="if(event.key==='Enter') applyUrl()" />
		<button class="icon-btn" onclick="applyUrl()" title="Reload Preview">
			<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
		</button>
	</div>

	<div class="help-strip">
		${this.canvasEditEnabled
			? 'Canvas Edit is active: select any section or button on the preview to adjust styles directly (free, zero credits) or send an element-targeted prompt to the Nodal Agent below.'
			: 'Switch between Code, Split, and Preview modes using the icons above, or enable Canvas to edit styling directly on screen.'}
	</div>

	<div class="stage">
		<iframe src="${safeUrl}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
	</div>

	<div class="prompt-bar">
		<input id="elPrompt" placeholder="Describe a change or action for the selected canvas element..." onkeydown="if(event.key==='Enter') sendPrompt()" />
		<button onclick="sendPrompt()">Run on Element</button>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function setMode(mode) { vscode.postMessage({ type: 'setMode', mode }); }
		function toggleCanvas() { vscode.postMessage({ type: 'toggleCanvasEdit', enabled: ${!this.canvasEditEnabled} }); }
		function applyUrl() { vscode.postMessage({ type: 'setUrl', url: document.getElementById('url').value }); }
		function sendPrompt() {
			const input = document.getElementById('elPrompt');
			if (!input.value.trim()) return;
			vscode.postMessage({ type: 'elementPrompt', prompt: input.value.trim() });
			input.value = '';
		}
	</script>
</body>
</html>`;
	}
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}
