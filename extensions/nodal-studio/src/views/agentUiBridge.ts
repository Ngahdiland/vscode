/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as vscode from 'vscode';
import {
	NODAL_CORE_TOOLS,
	NodalConversationMessage,
	NodalToolResult
} from '../agent/agentTypes';
import {
	GatewayAuthError,
	GatewayCreditsError,
	GatewayRateLimitError,
	GatewayUnreachableError,
	streamGatewayTurn
} from '../agent/gatewayClient';
import { NodalLocalToolRunner } from '../agent/localToolRunner';
import { buildSanitizedShellEnv, NodalSafetyWall } from '../agent/safetyWall';
import { NodalSnapshotManager } from '../agent/snapshotManager';
import { NodalTierCoordinator, TIER_CLASSIFICATION_PROMPT } from '../agent/tierCoordinator';
import { DacdraftAuthService } from '../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { DEFAULT_NODAL_MODEL_ID, NODAL_MODELS } from '../models/nodalModels';
import { NodalCanvasPanel } from './canvasPanel';

const execAsync = promisify(exec);

export async function runConfirmedWebviewTerminalCommand(params: {
	command: string;
	cwd: string;
	confirm: (command: string) => Promise<boolean>;
	execImpl?: (command: string, options: { cwd: string; timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>;
}): Promise<{ command: string; output: string; exitCode: number; cancelled?: boolean }> {
	const approved = await params.confirm(params.command);
	if (!approved) {
		return {
			command: params.command,
			output: 'Command cancelled by user.',
			exitCode: 1,
			cancelled: true
		};
	}
	const runner = params.execImpl ?? ((cmd, opts) => execAsync(cmd, opts));
	try {
		const { stdout, stderr } = await runner(params.command, {
			cwd: params.cwd,
			timeout: 30000,
			maxBuffer: 512 * 1024,
			env: buildSanitizedShellEnv()
		});
		return {
			command: params.command,
			output: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim() || '(completed with no output)',
			exitCode: 0
		};
	} catch (err) {
		const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
		return {
			command: params.command,
			output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`.trim(),
			exitCode: typeof e.code === 'number' ? e.code : 1
		};
	}
}

export interface UiChatMessage {
	id: string;
	role: 'user' | 'assistant' | 'system';
	content: string;
	timestamp: number;
	narration?: string[];
	modifiedFiles?: string[];
	runId?: string;
}

export interface UiConversation {
	id: string;
	title: string;
	workspaceName: string;
	updatedAt: number;
	messages: UiChatMessage[];
}

export interface UiPendingPermission {
	id: string;
	title: string;
	detail: string;
	kind: 'command' | 'delete';
}

export interface UiChecklistStep {
	title: string;
	status: 'pending' | 'in_progress' | 'done';
}

/**
 * Shared controller powering BOTH the full-screen Agent Mode workspace
 * and the IDE Mode right-hand Nodal Agent panel.
 */
export class NodalAgentUiController {
	private readonly webviews = new Set<vscode.Webview>();
	private conversations: UiConversation[] = [];
	private activeConversationId: string;
	private activeRunCts: vscode.CancellationTokenSource | null = null;
	private isRunning = false;
	private checklist: UiChecklistStep[] = [];
	private pendingPermission: UiPendingPermission | null = null;
	private permissionResolver: ((decision: 'once' | 'session' | 'deny') => void) | null = null;
	private sessionAllowedCommands = false;
	private creditsRemaining: number | null = null;

	constructor(
		_context: vscode.ExtensionContext,
		private readonly authService: DacdraftAuthService,
		private readonly snapshots: NodalSnapshotManager,
		private readonly safetyWall: NodalSafetyWall,
		private readonly tierCoordinator: NodalTierCoordinator
	) {
		const initial: UiConversation = {
			id: `conv_${Date.now().toString(36)}`,
			title: 'New Conversation',
			workspaceName: vscode.workspace.name ?? 'Workspace',
			updatedAt: Date.now(),
			messages: []
		};
		this.conversations = [initial];
		this.activeConversationId = initial.id;

		this.authService.onDidChangeSession(() => {
			void this.refreshCredits();
			this.broadcastState();
		});
		void this.refreshCredits();
	}

	public attachWebview(webview: vscode.Webview): vscode.Disposable {
		this.webviews.add(webview);
		const msgSub = webview.onDidReceiveMessage(msg => {
			void this.handleMessage(webview, msg);
		});
		this.postState(webview);
		return new vscode.Disposable(() => {
			msgSub.dispose();
			this.webviews.delete(webview);
		});
	}

	private getActiveConversation(): UiConversation {
		const found = this.conversations.find(c => c.id === this.activeConversationId);
		if (found) {
			return found;
		}
		return this.conversations[0];
	}

	public async refreshCredits(): Promise<void> {
		const session = this.authService.getSession();
		if (!session) {
			this.creditsRemaining = null;
			return;
		}
		try {
			const endpoints = getDacdraftCloudEndpoints();
			const res = await fetch(endpoints.meApiUrl, {
				headers: { Authorization: `Bearer ${session.token}` }
			});
			if (res.ok) {
				const data = await res.json() as { user?: { credits?: number } };
				if (typeof data.user?.credits === 'number') {
					this.creditsRemaining = data.user.credits;
					this.broadcastState();
				}
			}
		} catch {
			// Ignore offline check
		}
	}

	private buildStatePayload() {
		const config = vscode.workspace.getConfiguration('nodal');
		const session = this.authService.getSession();
		const active = this.getActiveConversation();
		const snaps = this.snapshots.getSnapshots().filter(s => Object.keys(s.files).length > 0);
		const diffs = snaps.slice(-10).flatMap(s =>
			Object.entries(s.files).map(([filePath, entry]) => ({
				snapshotId: s.id,
				stepTitle: s.stepTitle,
				path: filePath,
				diff: entry.diff || ''
			}))
		);

		return {
			type: 'state',
			session: session
				? {
						name: session.displayName,
						email: session.email,
						provider: session.provider,
						credits: this.creditsRemaining
					}
				: null,
			workspaceName: vscode.workspace.name ?? 'No Folder Opened',
			model: config.get<string>('agent.model', DEFAULT_NODAL_MODEL_ID),
			models: NODAL_MODELS,
			mode: config.get<string>('agent.mode', 'large'),
			isRunning: this.isRunning,
			conversations: this.conversations.map(c => ({
				id: c.id,
				title: c.title,
				workspaceName: c.workspaceName,
				updatedAt: c.updatedAt
			})),
			activeConversation: active,
			checklist: this.checklist,
			pendingPermission: this.pendingPermission,
			diffs
		};
	}

	private postState(webview: vscode.Webview): void {
		void webview.postMessage(this.buildStatePayload());
	}

	public broadcastState(): void {
		const payload = this.buildStatePayload();
		for (const wv of this.webviews) {
			void wv.postMessage(payload);
		}
	}

	private async handleMessage(webview: vscode.Webview, msg: Record<string, unknown>): Promise<void> {
		const type = String(msg.type ?? '');
		switch (type) {
			case 'ready':
				this.postState(webview);
				break;
			case 'signIn':
				await vscode.commands.executeCommand('nodal.openSetupWizard');
				break;
			case 'signInDirect': {
				const provider = String(msg.provider ?? 'github');
				const endpoints = getDacdraftCloudEndpoints();
				const callbackUri = await vscode.env.asExternalUri(
					vscode.Uri.parse(`${vscode.env.uriScheme}://nodal.nodal-studio/auth`)
				);
				const redirectStr = callbackUri.toString(true);
				const url = provider === 'github'
					? `${endpoints.siteUrl}/api/auth/oauth/github?redirect=${encodeURIComponent(redirectStr)}`
					: `${endpoints.loginUrl}?redirect=${encodeURIComponent(redirectStr)}`;
				await vscode.env.openExternal(vscode.Uri.parse(url));
				break;
			}
			case 'signOut':
				await this.authService.signOut();
				break;
			case 'openIde':
				await vscode.commands.executeCommand('nodal.enterIdeMode');
				break;
			case 'openAgentMode':
				await vscode.commands.executeCommand('nodal.enterAgentMode');
				break;
			case 'openTemplateStore':
				await vscode.commands.executeCommand('nodal.templateStoreView.focus');
				break;
			case 'openExtensions':
				await vscode.commands.executeCommand('workbench.view.extensions');
				break;
			case 'openGeneralSettings':
				await vscode.commands.executeCommand('workbench.action.openSettings');
				break;
			case 'voiceDictate':
				await vscode.commands.executeCommand('nodal.voiceDictate');
				break;
			case 'liveVoiceChat':
				await vscode.commands.executeCommand('nodal.liveVoiceChat');
				break;
			case 'setModel': {
				const modelId = String(msg.model ?? DEFAULT_NODAL_MODEL_ID);
				await vscode.workspace.getConfiguration('nodal').update('agent.model', modelId, vscode.ConfigurationTarget.Global);
				this.broadcastState();
				break;
			}
			case 'setMode': {
				const mode = msg.mode === 'small' ? 'small' : 'large';
				await vscode.workspace.getConfiguration('nodal').update('agent.mode', mode, vscode.ConfigurationTarget.Global);
				this.broadcastState();
				break;
			}
			case 'newConversation': {
				const conv: UiConversation = {
					id: `conv_${Date.now().toString(36)}`,
					title: 'New Conversation',
					workspaceName: vscode.workspace.name ?? 'Workspace',
					updatedAt: Date.now(),
					messages: []
				};
				this.conversations.unshift(conv);
				this.activeConversationId = conv.id;
				this.checklist = [];
				this.broadcastState();
				break;
			}
			case 'selectConversation': {
				const id = String(msg.id ?? '');
				if (this.conversations.some(c => c.id === id)) {
					this.activeConversationId = id;
					this.broadcastState();
				}
				break;
			}
			case 'stopRun':
				this.activeRunCts?.cancel();
				break;
			case 'permissionDecision': {
				const decision = String(msg.decision ?? 'deny') as 'once' | 'session' | 'deny';
				if (this.permissionResolver) {
					const resolve = this.permissionResolver;
					this.permissionResolver = null;
					this.pendingPermission = null;
					this.broadcastState();
					resolve(decision);
				}
				break;
			}
			case 'undoRun': {
				const runId = typeof msg.runId === 'string' ? msg.runId : undefined;
				await vscode.commands.executeCommand('nodal.undoLastRun', runId);
				this.broadcastState();
				break;
			}
			case 'listWorkspaceFiles': {
				const folder = vscode.workspace.workspaceFolders?.[0];
				if (!folder) {
					void webview.postMessage({ type: 'workspaceFiles', files: [] });
					return;
				}
				const files = this.listTopFiles(folder.uri.fsPath, 150);
				void webview.postMessage({ type: 'workspaceFiles', files });
				break;
			}
			case 'openWorkspaceFile': {
				const relPath = String(msg.path ?? '');
				const folder = vscode.workspace.workspaceFolders?.[0];
				if (folder && relPath) {
					const safe = this.safetyWall.resolveSafeWorkspacePath(folder.uri.fsPath, relPath);
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(safe.absPath));
					await vscode.window.showTextDocument(doc, { preview: false });
				}
				break;
			}
			case 'runTerminalCommand': {
				const command = String(msg.command ?? '').trim();
				const folder = vscode.workspace.workspaceFolders?.[0];
				if (!folder || !command) {
					return;
				}
				const result = await runConfirmedWebviewTerminalCommand({
					command,
					cwd: folder.uri.fsPath,
					confirm: async cmd => {
						const choice = await vscode.window.showWarningMessage(
							'Run terminal command in workspace?',
							{ modal: true, detail: cmd },
							'Run Command'
						);
						return choice === 'Run Command';
					}
				});
				void webview.postMessage({
					type: 'terminalOutput',
					command: result.command,
					output: result.output,
					exitCode: result.exitCode
				});
				break;
			}
			case 'loadTemplates': {
				const endpoints = getDacdraftCloudEndpoints();
				try {
					const res = await fetch(endpoints.templatesApiUrl);
					const data = await res.json() as { templates?: unknown[] };
					void webview.postMessage({ type: 'templatesData', templates: data.templates ?? [] });
				} catch {
					void webview.postMessage({ type: 'templatesData', templates: [] });
				}
				break;
			}
			case 'sendPrompt': {
				const prompt = String(msg.prompt ?? '').trim();
				if (prompt) {
					await this.runPrompt(prompt);
				}
				break;
			}
		}
	}

	private listTopFiles(root: string, limit: number): string[] {
		const results: string[] = [];
		const ignored = new Set(['node_modules', '.git', '.next', 'out', 'dist', '.build', '.nodal']);
		const walk = (dir: string) => {
			if (results.length >= limit) {
				return;
			}
			let entries: fs.Dirent[];
			try {
				entries = fs.readdirSync(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (results.length >= limit) {
					return;
				}
				if (entry.isDirectory()) {
					if (!ignored.has(entry.name)) {
						walk(path.join(dir, entry.name));
					}
				} else if (entry.isFile()) {
					results.push(path.relative(root, path.join(dir, entry.name)).replace(/\\/g, '/'));
				}
			}
		};
		walk(root);
		return results;
	}

	private async askInlinePermission(kind: 'command' | 'delete', title: string, detail: string): Promise<boolean> {
		if (kind === 'command' && this.sessionAllowedCommands) {
			return true;
		}
		this.pendingPermission = {
			id: `perm_${Date.now().toString(36)}`,
			kind,
			title,
			detail
		};
		this.broadcastState();

		const decision = await new Promise<'once' | 'session' | 'deny'>(resolve => {
			this.permissionResolver = resolve;
		});

		if (decision === 'session' && kind === 'command') {
			this.sessionAllowedCommands = true;
		}
		return decision === 'once' || decision === 'session';
	}

	private async runPrompt(rawPrompt: string): Promise<void> {
		const config = vscode.workspace.getConfiguration('nodal');
		const model = config.get<string>('agent.model', DEFAULT_NODAL_MODEL_ID);
		const session = this.authService.getSession();
		if (!session?.token) {
			const msg = 'You are not signed in to Nodal. Please sign in to use the AI agent.';
			const conv = this.getActiveConversation();
			conv.messages.push({
				id: `a_${Date.now().toString(36)}`,
				role: 'assistant',
				content: msg,
				timestamp: Date.now()
			});
			this.broadcastState();
			await this.authService.handleSessionExpired(msg);
			return;
		}

		// Interrupt any currently running agent loop (Milestone A5)
		if (this.activeRunCts) {
			this.activeRunCts.cancel();
			this.activeRunCts.dispose();
		}

		const cts = new vscode.CancellationTokenSource();
		this.activeRunCts = cts;
		this.isRunning = true;

		const conv = this.getActiveConversation();
		if (conv.messages.length === 0) {
			conv.title = rawPrompt.slice(0, 48);
		}
		conv.updatedAt = Date.now();
		conv.messages.push({
			id: `u_${Date.now().toString(36)}`,
			role: 'user',
			content: rawPrompt,
			timestamp: Date.now()
		});

		const assistantMsg: UiChatMessage = {
			id: `a_${Date.now().toString(36)}`,
			role: 'assistant',
			content: '',
			timestamp: Date.now(),
			narration: [],
			modifiedFiles: []
		};
		conv.messages.push(assistantMsg);

		this.checklist = [
			{ title: 'Analyze request and workspace', status: 'in_progress' },
			{ title: 'Execute tools and verify changes', status: 'pending' }
		];
		this.broadcastState();

		const folder = vscode.workspace.workspaceFolders?.[0];
		const endpoints = getDacdraftCloudEndpoints();
		const runId = `run_${Date.now().toString(36)}`;
		const modifiedSet = new Set<string>();

		// Custom safety wall using inline chat permission card (Image 4 Box 5)
		const inlineWall = Object.create(this.safetyWall) as NodalSafetyWall;
		inlineWall.requestCommandApproval = async (command: string) =>
			this.askInlinePermission('command', 'Allow command execution?', command);
		inlineWall.requestDeleteApproval = async (relPath: string, reason?: string) =>
			this.askInlinePermission('delete', `Allow deleting ${relPath}?`, reason || relPath);

		const toolRunner = folder
			? new NodalLocalToolRunner({
					workspaceRoot: folder.uri.fsPath,
					snapshots: this.snapshots,
					safetyWall: inlineWall,
					getHighlightedElement: () => NodalCanvasPanel.getHighlightedElement(),
					onNarrate: line => {
						assistantMsg.narration?.push(line);
						this.broadcastState();
					},
					onFileEdited: relPath => {
						modifiedSet.add(relPath);
						assistantMsg.modifiedFiles = Array.from(modifiedSet);
						NodalCanvasPanel.refreshPreview();
						this.broadcastState();
					}
				})
			: null;

		const resolved = this.tierCoordinator.resolvePendingFromPrompt(rawPrompt);
		const history: NodalConversationMessage[] = conv.messages
			.slice(-10, -1)
			.filter(m => m.role === 'user' || m.role === 'assistant')
			.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }));
		history[history.length - 1] = { role: 'user', content: resolved.resolvedPrompt };

		const systemPrompt = [
			'You are Nodal Agent, a live AI coding teammate inside Nodal IDE.',
			'Never use emojis anywhere. Be concise, honest, and verify edits.',
			TIER_CLASSIFICATION_PROMPT
		].join('\n');

		try {
			let creditsSpent = 0;
			for (let step = 0; step < this.safetyWall.limits.maxSteps; step++) {
				if (cts.token.isCancellationRequested) {
					assistantMsg.content += '\n\nStopped current step.';
					break;
				}
				this.safetyWall.assertWithinRunLimits(step, creditsSpent);

				const turn = await streamGatewayTurn({
					gatewayUrl: endpoints.agentGatewayUrl,
					token: session?.token ?? '',
					model,
					systemPrompt,
					messages: history,
					tools: folder ? NODAL_CORE_TOOLS : [],
					workspaceName: folder?.name ?? 'untitled',
					onDelta: delta => {
						assistantMsg.content += delta;
						for (const wv of this.webviews) {
							void wv.postMessage({ type: 'streamDelta', messageId: assistantMsg.id, delta });
						}
					},
					onFallback: info => {
						assistantMsg.narration?.push(`Model fallback: switched to ${info.provider}/${info.model}.`);
						this.broadcastState();
					},
					onAuthExpired: msg => this.authService.handleSessionExpired(msg),
					cancellationToken: cts.token
				});

				creditsSpent += turn.creditsUsed;
				if (typeof turn.creditsRemaining === 'number') {
					this.creditsRemaining = turn.creditsRemaining;
				}

				history.push({
					role: 'assistant',
					content: turn.assistantText,
					toolCalls: turn.toolCalls.length > 0 ? turn.toolCalls : undefined,
					geminiRawParts: turn.geminiRawParts
				});

				if (turn.toolCalls.length === 0 || turn.stopReason !== 'tool_use' || !toolRunner) {
					break;
				}

				this.checklist = [
					{ title: 'Analyze request and workspace', status: 'done' },
					{ title: `Running step ${step + 1} (${turn.toolCalls.map(t => t.name).join(', ')})`, status: 'in_progress' }
				];
				this.broadcastState();

				const snap = this.snapshots.beginStepSnapshot(runId, step + 1, `Step ${step + 1}`);
				const results: NodalToolResult[] = [];
				for (const call of turn.toolCalls) {
					if (cts.token.isCancellationRequested) {
						break;
					}
					const res = await toolRunner.execute(call, snap.id);
					results.push(res);
				}

				history.push({ role: 'tool', content: '', toolResults: results });
			}

			if (modifiedSet.size > 0 && folder) {
				this.snapshots.persistRunSnapshots(folder.uri.fsPath, runId);
				assistantMsg.runId = runId;
			}
			this.checklist = [
				{ title: 'Analyze request and workspace', status: 'done' },
				{ title: 'Execute tools and verify changes', status: 'done' }
			];
		} catch (error) {
			if (!cts.token.isCancellationRequested) {
				if (error instanceof GatewayAuthError) {
					assistantMsg.content += `\n\nSign-in required: ${error.message}`;
				} else if (error instanceof GatewayCreditsError) {
					assistantMsg.content += `\n\nOut of AI credits: ${error.message}`;
					void vscode.window.showWarningMessage(error.message, 'Manage Credits').then(choice => {
						if (choice === 'Manage Credits') {
							void vscode.env.openExternal(vscode.Uri.parse(endpoints.creditsUrl));
						}
					});
				} else if (error instanceof GatewayRateLimitError) {
					const waitHint = error.retryAfterSeconds ? ` (retry in ~${error.retryAfterSeconds}s)` : '';
					assistantMsg.content += `\n\nRate limited: ${error.message}${waitHint}`;
				} else if (error instanceof GatewayUnreachableError) {
					assistantMsg.content += `\n\nCloud gateway unreachable: ${error.message}`;
					void vscode.window.showWarningMessage(error.message, 'Retry Health Check', 'Gateway Settings').then(choice => {
						if (choice === 'Retry Health Check') {
							void vscode.commands.executeCommand('nodal.checkGatewayHealth');
						} else if (choice === 'Gateway Settings') {
							void vscode.commands.executeCommand('workbench.action.openSettings', 'nodal.cloud');
						}
					});
				} else {
					const detail = error instanceof Error ? error.message : String(error);
					assistantMsg.content += `\n\n${detail}`;
				}
			}
		} finally {
			this.isRunning = false;
			if (this.activeRunCts === cts) {
				this.activeRunCts = null;
			}
			cts.dispose();
			this.broadcastState();
		}
	}
}
