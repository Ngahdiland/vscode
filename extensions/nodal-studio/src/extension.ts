/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { exec, execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as vscode from 'vscode';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
import { NodalLocalToolRunner } from './agent/localToolRunner';
import { NodalConversationMessage, HighlightedElementContext } from './agent/agentTypes';
import { runNodalAgentLoop } from './agent/nodalAgentLoop';
import { checkGatewayHealth, ModelUnreachableError, streamGatewayTurn } from './agent/gatewayClient';
import { NodalProcessManager } from './agent/processManager';
import {
	getProjectMemoryPaths,
	getSharedProjectMemory,
	readProjectState,
	resetProjectMemory
} from './agent/projectMemory';
import { getSharedRunLog } from './agent/runLog';
import { classifyUserMessage } from './agent/multiAgent/orchestrator';
import { MemoryScope, UserMemoryStore } from './agent/userMemory';
import { resolveElementSource } from './agent/sourceMapper';
import { NodalSafetyWall, PermissionDecision } from './agent/safetyWall';
import { NodalSnapshotManager } from './agent/snapshotManager';
import { NodalTierCoordinator } from './agent/tierCoordinator';
import { DacdraftAuthService } from './auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from './cloudConfig';
import { openNodalSettingsPicker } from './settings/nodalSettings';
import { NodalUpdaterService } from './updater/nodalUpdater';
import { NodalAgentUiController } from './views/agentUiBridge';
import { NodalAgentModePanel, NodalAgentSidebarProvider } from './views/agentWorkspaceViews';
import { NodalCanvasPanel } from './views/canvasPanel';
import { fetchNodalTemplates, NodalStoreEditorPanel, NodalStoreTabState, NodalTemplateStoreViewProvider } from './views/sidebarViews';
import { NodalVoiceController } from './voice/nodalVoice';
import { transcribeAudioWithGateway } from './voice/voiceTranscriber';
import { SubagentsFoundationRuntime } from './subagents/ui/subagentsRuntime';
import { NodalSubagentsPanel } from './subagents/ui/subagentsPanel';
import { NodalSubagentsCompactViewProvider } from './subagents/ui/subagentsCompactView';
import { SubagentFileDecorationProvider } from './subagents/ui/fileDecorations';
import { DacdraftGatewayAdapter } from './subagents/gateway/dacdraftAdapter';

export function activate(context: vscode.ExtensionContext): void {
	const authService = new DacdraftAuthService(context);
	const userMemoryStore = new UserMemoryStore(context.globalStorageUri.fsPath);
	const updaterService = new NodalUpdaterService(context);
	const voiceController = new NodalVoiceController(context);
	const snapshotManager = new NodalSnapshotManager();
	const safetyWall = new NodalSafetyWall();
	const tierCoordinator = new NodalTierCoordinator();
	const runLogChannel = vscode.window.createOutputChannel('Nodal Run Log');
	const sharedRunLog = getSharedRunLog();
	sharedRunLog.attachSink({ appendLine: line => runLogChannel.appendLine(line) });
	const processManager = new NodalProcessManager(sharedRunLog);
	const agentUiController = new NodalAgentUiController(
		context,
		authService,
		snapshotManager,
		safetyWall,
		tierCoordinator
	);
	const subagentsStorageDir = path.join(context.globalStorageUri.fsPath, 'subagents');
	const defaultWorkspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? context.globalStorageUri.fsPath;
	const subagentsRuntime = new SubagentsFoundationRuntime({
		storageDir: subagentsStorageDir,
		defaultWorkspaceRoot,
		modelProvider: new DacdraftGatewayAdapter(authService),
		getKnownSecrets: () => [],
		isolateWorkspaces: true,
		onNotification: note => {
			if (!note.isBackgroundSession && note.kind === 'completed') {
				return;
			}
			const show = note.kind === 'failed'
				? vscode.window.showWarningMessage
				: vscode.window.showInformationMessage;
			void show(`Nodal Subagents: ${note.message}`, 'View Pipeline').then(choice => {
				if (choice === 'View Pipeline') {
					void subagentsRuntime.router.dispatch({ command: 'session.switch', sessionId: note.sessionId });
					NodalSubagentsPanel.show(subagentsRuntime);
				}
			});
		}
	});

	const subagentsFileDecorations = new SubagentFileDecorationProvider(subagentsRuntime.store);

	const runStartupHealthCheck = async (interactive = false): Promise<boolean> => {
		const endpoints = getDacdraftCloudEndpoints();
		try {
			const health = await checkGatewayHealth(endpoints.aiHealthUrl);
			if (!health.ok) {
				throw new Error('Nodal Cloud service reported an unhealthy status.');
			}
			if (interactive) {
				const count = health.configuredCount ?? health.configuredProviders?.length ?? 0;
				void vscode.window.showInformationMessage(
					`Nodal Cloud gateway is reachable (${endpoints.siteUrl}, ${count} provider${count === 1 ? '' : 's'} configured).`
				);
			}
			return true;
		} catch {
			const choice = await vscode.window.showWarningMessage(
				`Nodal Cloud service is unreachable (${endpoints.siteUrl}). Check your internet connection or gateway URL setting.`,
				'Retry',
				'Gateway Settings'
			);
			if (choice === 'Retry') {
				return runStartupHealthCheck(true);
			}
			if (choice === 'Gateway Settings') {
				await vscode.commands.executeCommand('workbench.action.openSettings', 'nodal.cloud');
			}
			return false;
		}
	};

	void runStartupHealthCheck(false);

	context.subscriptions.push(
		authService,
		updaterService,
		voiceController,
		subagentsFileDecorations,
		{ dispose: () => subagentsRuntime.dispose() },
		{ dispose: () => processManager.stopAll() },
		{
			dispose: () => {
				const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
				if (root) {
					void getSharedProjectMemory(root).markRunningTasksInterrupted();
				}
			}
		},
		runLogChannel,
		vscode.commands.registerCommand('nodal.openRunLog', () => runLogChannel.show(true)),
		vscode.commands.registerCommand('nodal.generateCommitMessage', async (scmSourceControl?: { rootUri?: vscode.Uri }) => {
			type GitRepo = { rootUri: vscode.Uri; inputBox: { value: string } };
			type GitApi = { repositories: GitRepo[] };
			const gitExt = vscode.extensions.getExtension<{ getAPI(version: number): GitApi }>('vscode.git');
			const gitApi = gitExt ? (gitExt.isActive ? gitExt.exports : await gitExt.activate())?.getAPI(1) : undefined;
			const targetRoot = scmSourceControl?.rootUri?.fsPath
				?? gitApi?.repositories?.[0]?.rootUri?.fsPath
				?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!targetRoot) {
				void vscode.window.showWarningMessage('Open a Git repository first to generate a commit message.');
				return;
			}
			const repo = gitApi?.repositories?.find(r => r.rootUri.fsPath.toLowerCase() === targetRoot.toLowerCase())
				?? gitApi?.repositories?.[0];

			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.SourceControl, title: 'Generating commit message with Nodal...' },
				async (_progress, token) => {
					let diffText = '';
					let statText = '';
					try {
						const staged = await execAsync('git diff --cached', { cwd: targetRoot, maxBuffer: 2 * 1024 * 1024 });
						diffText = staged.stdout.trim();
						const stagedStat = await execAsync('git diff --cached --stat', { cwd: targetRoot, maxBuffer: 512 * 1024 });
						statText = stagedStat.stdout.trim();
						if (!diffText) {
							const unstaged = await execAsync('git diff', { cwd: targetRoot, maxBuffer: 2 * 1024 * 1024 });
							diffText = unstaged.stdout.trim();
							const statusOut = await execAsync('git status --short', { cwd: targetRoot, maxBuffer: 512 * 1024 });
							statText = statusOut.stdout.trim();
						}
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						void vscode.window.showWarningMessage(`Could not read git diff: ${msg}`);
						return;
					}

					if (!diffText && !statText) {
						void vscode.window.showInformationMessage('No staged or modified changes found to summarize.');
						return;
					}

					let generated = '';
					try {
						const session = authService.getSession();
						const endpoints = getDacdraftCloudEndpoints();
						const res = await streamGatewayTurn({
							gatewayUrl: endpoints.agentGatewayUrl,
							token: session?.token ?? '',
							model: 'nodal',
							role: 'summarizer',
							systemPrompt: 'You write concise Git Conventional Commit messages. Output ONLY the single commit message (subject line <= 72 chars, optional short body if needed). No quotes, no markdown fences, no emojis.',
							messages: [{
								role: 'user',
								content: `Write a commit message for these changes:\n\nSummary:\n${statText.slice(0, 1500)}\n\nDiff:\n${diffText.slice(0, 5000)}`
							}],
							tools: [],
							workspaceName: path.basename(targetRoot),
							onDelta: () => { },
							onAuthExpired: msg => authService.handleSessionExpired(msg),
							cancellationToken: token
						});
						generated = res.assistantText.replace(/^```[\w-]*\n?|\n?```$/g, '').replace(/^["']|["']$/g, '').trim();
					} catch {
						// Clean deterministic fallback if all AI providers are temporarily unavailable
						const changedNames = statText
							.split(/\r?\n/)
							.map(l => l.trim().replace(/^[A-Z?]{1,2}\s+/, '').split('|')[0].trim())
							.filter(Boolean)
							.slice(0, 3)
							.map(f => path.basename(f));
						generated = changedNames.length > 0
							? `chore: update ${changedNames.join(', ')}`
							: 'chore: update workspace files';
					}

					if (generated) {
						if (repo?.inputBox) {
							repo.inputBox.value = generated;
						} else {
							await vscode.env.clipboard.writeText(generated);
							void vscode.window.showInformationMessage(`Commit message copied: ${generated}`);
						}
					}
				}
			);
		}),
		vscode.commands.registerCommand('nodal.internal.applyThemeSync', async (payload?: { colorTheme?: string; accent?: string }) => {
			if (!payload) {
				return;
			}
			const wbConfig = vscode.workspace.getConfiguration('workbench');
			if (payload.colorTheme) {
				await wbConfig.update('colorTheme', payload.colorTheme, vscode.ConfigurationTarget.Global);
			}
			if (payload.accent) {
				const cur = wbConfig.get<Record<string, unknown>>('colorCustomizations', {});
				await wbConfig.update('colorCustomizations', {
					...cur,
					'focusBorder': payload.accent,
					'button.background': payload.accent,
					'activityBarBadge.background': payload.accent,
					'textLink.foreground': payload.accent
				}, vscode.ConfigurationTarget.Global);
			}
		}),
		vscode.window.onDidChangeActiveColorTheme(theme => {
			const wbConfig = vscode.workspace.getConfiguration('workbench');
			const colorTheme = wbConfig.get<string>('colorTheme', 'Nodal Dark');
			const custom = wbConfig.get<Record<string, string>>('colorCustomizations', {});
			const kind = theme.kind === vscode.ColorThemeKind.Light ? 'light' : 'dark';
			void vscode.commands.executeCommand('nodal.workbench.syncThemeState', {
				colorTheme,
				kind,
				accent: custom['button.background'] || custom['focusBorder'] || ''
			});
		}),
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('workbench.colorTheme') || e.affectsConfiguration('workbench.colorCustomizations')) {
				const wbConfig = vscode.workspace.getConfiguration('workbench');
				const colorTheme = wbConfig.get<string>('colorTheme', 'Nodal Dark');
				const custom = wbConfig.get<Record<string, string>>('colorCustomizations', {});
				const kind = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light ? 'light' : 'dark';
				void vscode.commands.executeCommand('nodal.workbench.syncThemeState', {
					colorTheme,
					kind,
					accent: custom['button.background'] || custom['focusBorder'] || ''
				});
			}
		}),
		vscode.commands.registerCommand('nodal.projectMemory.openState', async (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				void vscode.window.showWarningMessage('Open a workspace folder first to view .nodal/state.json.');
				return;
			}
			const { statePath } = getProjectMemoryPaths(root);
			if (!fs.existsSync(statePath)) {
				await getSharedProjectMemory(root).updateAfterTask({
					state: {
						goalOrSpec: path.basename(root),
						tasks: [],
						keyDecisions: [],
						openQuestions: [],
						commands: {},
						lastChecks: {},
						nextStep: 'Describe your task in Nodal chat to begin.',
						updatedAt: new Date().toISOString()
					},
					changedFiles: [],
					createGitCheckpoint: false
				});
			}
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(statePath));
			await vscode.window.showTextDocument(doc, { preview: false });
		}),
		vscode.commands.registerCommand('nodal.projectMemory.openHandoff', async (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				void vscode.window.showWarningMessage('Open a workspace folder first to view .nodal/handoff.md.');
				return;
			}
			const { handoffPath } = getProjectMemoryPaths(root);
			if (!fs.existsSync(handoffPath)) {
				await getSharedProjectMemory(root).updateAfterTask({
					state: readProjectState(root) ?? {
						goalOrSpec: path.basename(root),
						tasks: [],
						keyDecisions: [],
						openQuestions: [],
						commands: {},
						lastChecks: {},
						nextStep: 'Describe your task in Nodal chat to begin.',
						updatedAt: new Date().toISOString()
					},
					changedFiles: [],
					createGitCheckpoint: false
				});
			}
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(handoffPath));
			await vscode.window.showTextDocument(doc, { preview: false });
		}),
		vscode.commands.registerCommand('nodal.projectMemory.resume', async (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				return { hasState: false, whereWeLeftOff: 'No workspace folder open.' };
			}
			const report = await getSharedProjectMemory(root).resumeProject();
			runLogChannel.appendLine(report.whereWeLeftOff);
			return report;
		}),
		vscode.commands.registerCommand('nodal.projectMemory.reset', async (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				return false;
			}
			const choice = await vscode.window.showWarningMessage(
				'Start fresh? This will clear .nodal/state.json, .nodal/map.json, and .nodal/handoff.md for this project.',
				{ modal: true },
				'Start Fresh'
			);
			if (choice !== 'Start Fresh') {
				return false;
			}
			resetProjectMemory(root);
			void vscode.window.showInformationMessage('Project memory cleared. Ready to start fresh.');
			return true;
		}),
		vscode.window.registerFileDecorationProvider(subagentsFileDecorations),
		vscode.window.registerWebviewViewProvider(
			NodalSubagentsCompactViewProvider.viewId,
			new NodalSubagentsCompactViewProvider(subagentsRuntime),
			{ webviewOptions: { retainContextWhenHidden: true } }
		),
		vscode.commands.registerCommand('nodal.openSubagents', () => NodalSubagentsPanel.show(subagentsRuntime)),
		vscode.commands.registerCommand('nodal.internal.subagentCommand', (rawCommand: unknown) =>
			subagentsRuntime.router.dispatch(rawCommand)
		),
		vscode.commands.registerCommand('nodal.internal.getSubagentState', () =>
			subagentsRuntime.store.getState()
		),
		vscode.commands.registerCommand('nodal.internal.copyToClipboard', async (text?: string) => {
			if (typeof text === 'string') {
				await vscode.env.clipboard.writeText(text);
			}
		}),
		vscode.commands.registerCommand('nodal.internal.transcribeAudio', async (payload?: { audioBase64?: string; mimeType?: string; language?: string }) => {
			if (!payload || typeof payload.audioBase64 !== 'string') {
				return { ok: false, text: '', error: 'Missing audio payload.' };
			}
			const endpoints = getDacdraftCloudEndpoints();
			return transcribeAudioWithGateway(
				{
					audioBase64: payload.audioBase64,
					mimeType: payload.mimeType || 'audio/webm',
					language: payload.language || 'en'
				},
				{
					transcribeUrl: endpoints.aiTranscribeUrl,
					token: authService.getSession()?.token ?? '',
					onAuthExpired: msg => authService.handleSessionExpired(msg)
				}
			);
		}),
		vscode.commands.registerCommand('nodal.internal.gitStatusAndLog', async (workspacePath?: string) => {
			const cwd = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!cwd) {
				return { isGitRepo: false, branch: '', changes: [], commits: [] };
			}
			try {
				const branchRes = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 8000 });
				const branch = branchRes.stdout.trim();
				const statusRes = await execFileAsync('git', ['status', '--porcelain'], { cwd, timeout: 8000 });
				const changes = statusRes.stdout
					.split(/\r?\n/)
					.filter(line => line.trim().length > 0)
					.map(line => ({
						status: line.slice(0, 2).trim() || 'M',
						path: line.slice(3).trim()
					}));
				let commits: Array<{ hash: string; shortHash: string; subject: string; author: string; relativeDate: string }> = [];
				try {
					const logRes = await execFileAsync(
						'git',
						['log', '-n', '20', '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ar'],
						{ cwd, timeout: 8000 }
					);
					commits = logRes.stdout
						.split(/\r?\n/)
						.filter(Boolean)
						.map(line => {
							const [hash, shortHash, subject, author, relativeDate] = line.split('\x1f');
							return { hash: hash || '', shortHash: shortHash || '', subject: subject || '', author: author || '', relativeDate: relativeDate || '' };
						});
				} catch {
					// Repo may have no commits yet
				}
				return { isGitRepo: true, branch, changes, commits };
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				const notRepo = msg.toLowerCase().includes('not a git repository');
				return { isGitRepo: false, branch: '', changes: [], commits: [], error: notRepo ? undefined : msg };
			}
		}),
		vscode.commands.registerCommand('nodal.internal.gitCommit', async (workspacePath: string | undefined, message: string) => {
			const cwd = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!cwd) {
				return { ok: false, error: 'No workspace folder open.' };
			}
			const trimmed = (message || '').trim();
			if (!trimmed) {
				return { ok: false, error: 'Commit message cannot be empty.' };
			}
			try {
				await execFileAsync('git', ['add', '-A'], { cwd, timeout: 15000 });
				const commitRes = await execFileAsync('git', ['commit', '-m', trimmed], { cwd, timeout: 15000 });
				return { ok: true, output: commitRes.stdout.trim() };
			} catch (err) {
				const e = err as { stderr?: string; stdout?: string; message?: string };
				return { ok: false, error: (e.stderr || e.stdout || e.message || String(err)).trim() };
			}
		}),
		vscode.window.registerWebviewViewProvider(NodalTemplateStoreViewProvider.viewId, new NodalTemplateStoreViewProvider()),
		vscode.window.registerWebviewViewProvider(
			NodalAgentSidebarProvider.viewId,
			new NodalAgentSidebarProvider(context, agentUiController),
			{ webviewOptions: { retainContextWhenHidden: true } }
		),
		vscode.commands.registerCommand('nodal.enterAgentMode', () => NodalAgentModePanel.enter(context, agentUiController)),
		vscode.commands.registerCommand('nodal.enterIdeMode', () => NodalAgentModePanel.exitToIde()),

		vscode.commands.registerCommand('nodal.openSettings', (initialTab?: string) => openNodalSettingsPicker(context, authService, userMemoryStore, initialTab)),
		vscode.commands.registerCommand('nodal.checkGatewayHealth', () => runStartupHealthCheck(true)),
		vscode.commands.registerCommand('nodal.internal.getMemory', (workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			return userMemoryStore.loadAll(root);
		}),
		vscode.commands.registerCommand('nodal.internal.updateMemoryItem', (id: string, scope: MemoryScope, text: string, workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			return userMemoryStore.updateItem(id, scope, text, root);
		}),
		vscode.commands.registerCommand('nodal.internal.deleteMemoryItem', (id: string, scope: MemoryScope, workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			return userMemoryStore.deleteItem(id, scope, root);
		}),
		vscode.commands.registerCommand('nodal.internal.clearMemory', (scope: MemoryScope | 'all', workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			userMemoryStore.clearScope(scope, root);
			return true;
		}),
		vscode.commands.registerCommand('nodal.openCanvas', () => NodalCanvasPanel.show(context)),
		vscode.commands.registerCommand('nodal.openCanvasPreview', (target?: { filePath?: string; url?: string }) =>
			NodalCanvasPanel.show(context, 'split', target)
		),
		vscode.commands.registerCommand('nodal.voiceDictate', () => voiceController.startVoiceDictation()),
		vscode.commands.registerCommand('nodal.liveVoiceChat', () => voiceController.startLiveVoiceChat()),
		vscode.commands.registerCommand('nodal.openTemplateStore', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.nodal-templates');
			NodalStoreEditorPanel.show({ mode: 'all' });
		}),
		vscode.commands.registerCommand('nodal.openTemplateStoreTab', (state?: NodalStoreTabState) => {
			NodalStoreEditorPanel.show(state ?? { mode: 'all' });
		}),
		vscode.commands.registerCommand('nodal.switchMode', async () => {
			const picked = await vscode.window.showQuickPick(
				[
					{
						label: '$(sparkle) Agent Mode',
						description: 'Focus on the native right-hand Nodal Agent chat panel and live preview',
						id: 'agent'
					},
					{
						label: '$(code) IDE Mode',
						description: 'Show full file explorer, editor tabs, terminal, and source control',
						id: 'ide'
					}
				],
				{ title: 'Switch Nodal Workspace Mode' }
			);
			if (picked?.id === 'agent') {
				await NodalAgentModePanel.enter(context, agentUiController);
			} else if (picked?.id === 'ide') {
				await NodalAgentModePanel.exitToIde();
			}
		}),
		vscode.commands.registerCommand('nodal.signOut', () => authService.signOut()),
		vscode.commands.registerCommand('nodal.checkForUpdates', () => updaterService.checkForUpdates(false)),
		vscode.commands.registerCommand('nodal.undoLastRun', async (runId?: string) => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				void vscode.window.showWarningMessage('No project folder is open.');
				return;
			}
			const targetRunId = runId || snapshotManager.getLatestRunId();
			if (!targetRunId) {
				void vscode.window.showInformationMessage('There is no recent Nodal Agent run to undo.');
				return;
			}
			const runner = new NodalLocalToolRunner({
				workspaceRoot: folder.uri.fsPath,
				snapshots: snapshotManager,
				safetyWall,
				onFileEdited: () => NodalCanvasPanel.refreshPreview()
			});
			const result = await snapshotManager.restoreRun(targetRunId, runner.createRestoreHost());
			const total = result.restoredFiles.length + result.deletedFiles.length;
			if (total > 0) {
				userMemoryStore.recordUndoSignal([...result.restoredFiles, ...result.deletedFiles].join(', '));
			}
			void vscode.window.showInformationMessage(
				total > 0
					? `Undid last Nodal Agent run (${result.restoredFiles.length} restored, ${result.deletedFiles.length} removed).`
					: 'No file changes were reverted.'
			);
		}),
		vscode.commands.registerCommand('nodal.undoStep', async () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				void vscode.window.showWarningMessage('No project folder is open.');
				return;
			}
			const snaps = snapshotManager.getSnapshots().filter(s => Object.keys(s.files).length > 0).reverse();
			if (snaps.length === 0) {
				void vscode.window.showInformationMessage('No Nodal Agent step snapshots are available to undo.');
				return;
			}
			const picked = await vscode.window.showQuickPick(
				snaps.map(s => ({
					label: s.stepTitle,
					description: `${Object.keys(s.files).length} file(s)`,
					detail: Object.keys(s.files).join(', '),
					snapshotId: s.id
				})),
				{ title: 'Undo a Nodal Agent Step' }
			);
			if (!picked) {
				return;
			}
			const runner = new NodalLocalToolRunner({
				workspaceRoot: folder.uri.fsPath,
				snapshots: snapshotManager,
				safetyWall,
				onFileEdited: () => NodalCanvasPanel.refreshPreview()
			});
			const res = await snapshotManager.restoreSnapshot(picked.snapshotId, runner.createRestoreHost());
			void vscode.window.showInformationMessage(
				`Reverted step "${picked.label}" (${res.restoredFiles.length} restored, ${res.deletedFiles.length} removed).`
			);
		}),
		vscode.commands.registerCommand('nodal.approvePlan', async (planId?: string) => {
			await vscode.commands.executeCommand('workbench.action.chat.open', {
				query: `@nodal Approve plan ${planId ?? ''}`.trim()
			});
		}),
		vscode.commands.registerCommand('nodal.chooseDiagnosisOption', async (_diagId?: string, optionId?: string, optionTitle?: string) => {
			const label = optionTitle || optionId || 'Option 1';
			await vscode.commands.executeCommand('workbench.action.chat.open', {
				query: `@nodal Choose ${label}`
			});
		}),
		vscode.commands.registerCommand('nodal.internal.getWorkspaceInfo', () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			return {
				name: folder?.name ?? 'Nodal Workspace',
				path: folder?.uri.fsPath ?? ''
			};
		}),
		vscode.commands.registerCommand('nodal.internal.listFiles', () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				return [];
			}
			const root = folder.uri.fsPath;
			const ignored = new Set(['node_modules', '.git', '.next', 'out', 'dist', '.build', '.nodal']);
			const files: string[] = [];
			const walk = (dir: string) => {
				if (files.length >= 160) {
					return;
				}
				let entries: fs.Dirent[];
				try {
					entries = fs.readdirSync(dir, { withFileTypes: true });
				} catch {
					return;
				}
				for (const entry of entries) {
					if (files.length >= 160) {
						return;
					}
					if (entry.isDirectory()) {
						if (!ignored.has(entry.name)) {
							walk(path.join(dir, entry.name));
						}
					} else if (entry.isFile()) {
						files.push(path.relative(root, path.join(dir, entry.name)).replace(/\\/g, '/'));
					}
				}
			};
			walk(root);
			return files;
		}),
		vscode.commands.registerCommand('nodal.internal.runTerminal', async (command: string, customCwd?: string) => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			const cwd = (customCwd && fs.existsSync(customCwd)) ? customCwd : folder?.uri.fsPath;
			if (!cwd || !command?.trim()) {
				return { output: 'No project folder path available.', exitCode: 1, cwd: cwd ?? '' };
			}
			const trimmed = command.trim();
			// Long-running dev servers (e.g. npm run dev / next dev / vite) never exit under execAsync
			const isDevServerCmd = /\b(npm\s+run\s+dev|pnpm\s+(run\s+)?dev|yarn\s+dev|npx\s+next\s+dev|next\s+dev|vite(\s|$)|npm\s+start)\b/i.test(trimmed);
			if (isDevServerCmd) {
				const term = vscode.window.createTerminal({
					name: `Nodal: ${path.basename(cwd)}`,
					cwd
				});
				term.show(true);
				term.sendText(trimmed, true);
				return {
					output: `Started dev server in IDE Terminal: ${trimmed}\nWorking directory: ${cwd}\nTip: Open the Preview / Web tab once the server is listening (e.g. http://localhost:3000).`,
					exitCode: 0,
					cwd
				};
			}
			try {
				const { stdout, stderr } = await execAsync(trimmed, {
					cwd,
					timeout: 30000,
					maxBuffer: 512 * 1024
				});
				return {
					output: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim() || '(completed with no output)',
					exitCode: 0,
					cwd
				};
			} catch (err) {
				const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
				return {
					output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`.trim(),
					exitCode: e.code ?? 1,
					cwd
				};
			}
		}),
		vscode.commands.registerCommand('nodal.internal.getMachineCommandHistory', () => {
			const candidates: string[] = [];
			if (process.env.APPDATA) {
				candidates.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'PowerShell', 'PSReadLine', 'ConsoleHost_history.txt'));
			}
			if (process.env.USERPROFILE) {
				candidates.push(path.join(process.env.USERPROFILE, '.bash_history'));
			}
			for (const file of candidates) {
				try {
					if (fs.existsSync(file)) {
						const lines = fs.readFileSync(file, 'utf8')
							.split(/\r?\n/)
							.map(l => l.trim())
							.filter(Boolean);
						// Return newest unique commands first (up to 80)
						const seen = new Set<string>();
						const recent: string[] = [];
						for (let i = lines.length - 1; i >= 0 && recent.length < 80; i--) {
							if (!seen.has(lines[i])) {
								seen.add(lines[i]);
								recent.push(lines[i]);
							}
						}
						return recent;
					}
				} catch {
					// Try next candidate
				}
			}
			return [];
		}),
		vscode.commands.registerCommand('nodal.internal.openFile', async (relPath: string, customRoot?: string) => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			const root = (typeof customRoot === 'string' && customRoot.trim() && fs.existsSync(customRoot.trim()))
				? customRoot.trim()
				: folder?.uri.fsPath;
			if (!root || !relPath) {
				return;
			}
			const safe = safetyWall.resolveSafeWorkspacePath(root, relPath);
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(safe.absPath));
			await vscode.window.showTextDocument(doc, { preview: false });
		}),
		vscode.commands.registerCommand('nodal.internal.listFileTree', (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				return null;
			}
			const folderName = path.basename(root) || root;
			const ignored = new Set(['node_modules', '.git', '.next', 'out', 'dist', '.build', '.nodal', '.turbo']);
			interface TreeNode {
				name: string;
				path: string;
				kind: 'directory' | 'file';
				children?: TreeNode[];
			}
			const buildTree = (dir: string, depth: number): TreeNode[] => {
				if (depth > 4) {
					return [];
				}
				let entries: fs.Dirent[];
				try {
					entries = fs.readdirSync(dir, { withFileTypes: true });
				} catch {
					return [];
				}
				const dirs: TreeNode[] = [];
				const files: TreeNode[] = [];
				for (const entry of entries) {
					if (ignored.has(entry.name)) {
						continue;
					}
					const full = path.join(dir, entry.name);
					const rel = path.relative(root, full).replace(/\\/g, '/');
					if (entry.isDirectory()) {
						dirs.push({
							name: entry.name,
							path: rel,
							kind: 'directory',
							children: buildTree(full, depth + 1)
						});
					} else if (entry.isFile()) {
						files.push({ name: entry.name, path: rel, kind: 'file' });
					}
				}
				dirs.sort((a, b) => a.name.localeCompare(b.name));
				files.sort((a, b) => a.name.localeCompare(b.name));
				return [...dirs, ...files].slice(0, 80);
			};
			return {
				name: folderName,
				path: '',
				kind: 'directory' as const,
				children: buildTree(root, 0)
			};
		}),
		vscode.commands.registerCommand('nodal.internal.searchOpenVsx', async (query: string) => {
			const q = (query || '').trim();
			const url = q
				? `https://open-vsx.org/api/-/search?query=${encodeURIComponent(q)}&size=15`
				: `https://open-vsx.org/api/-/search?sortBy=downloadCount&size=15`;
			try {
				const res = await fetch(url, { headers: { Accept: 'application/json' } });
				if (!res.ok) {
					return [];
				}
				const data = await res.json() as {
					extensions?: Array<{
						namespace?: string;
						name?: string;
						displayName?: string;
						description?: string;
						version?: string;
						files?: { icon?: string };
						downloadCount?: number;
					}>;
				};
				return (data.extensions ?? []).map(ext => ({
					id: `${ext.namespace}.${ext.name}`,
					name: ext.displayName || ext.name || 'Extension',
					publisher: ext.namespace || '',
					description: ext.description || '',
					version: ext.version || '',
					iconUrl: ext.files?.icon || '',
					downloads: ext.downloadCount || 0,
					url: `https://open-vsx.org/extension/${ext.namespace}/${ext.name}`
				}));
			} catch {
				return [];
			}
		}),
		vscode.commands.registerCommand('nodal.internal.installExtension', async (extId: string) => {
			if (!extId) {
				return false;
			}
			try {
				await vscode.commands.executeCommand('workbench.extensions.installExtension', extId);
				void vscode.window.showInformationMessage(`Installed extension ${extId} from Open VSX.`);
				return true;
			} catch (err) {
				void vscode.window.showWarningMessage(`Could not install ${extId}: ${err instanceof Error ? err.message : String(err)}`);
				return false;
			}
		}),
		vscode.commands.registerCommand('nodal.internal.readFilePreview', (relPath: string, targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root || !relPath) {
				return null;
			}
			try {
				const safe = safetyWall.resolveSafeWorkspacePath(root, relPath);
				if (safetyWall.isSecretFile(safe.relPath)) {
					return { path: safe.relPath, content: '(Protected secret file hidden from preview)' };
				}
				const content = fs.readFileSync(safe.absPath, 'utf8');
				return { path: safe.relPath, content: content.slice(0, 25000) };
			} catch {
				return null;
			}
		}),
		vscode.commands.registerCommand('nodal.internal.revealInExplorer', async (targetRoot?: string) => {
			const root = (typeof targetRoot === 'string' && targetRoot.trim() && fs.existsSync(targetRoot.trim()))
				? targetRoot.trim()
				: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (root) {
				await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(root));
			}
		}),
		vscode.commands.registerCommand('nodal.internal.pickFolderDialog', async (initialDir?: string) => {
			const defaultUri = (typeof initialDir === 'string' && initialDir.trim() && fs.existsSync(initialDir.trim()))
				? vscode.Uri.file(initialDir.trim())
				: vscode.workspace.workspaceFolders?.[0]?.uri;
			const uris = await vscode.window.showOpenDialog({
				canSelectFiles: false,
				canSelectFolders: true,
				canSelectMany: false,
				defaultUri,
				openLabel: 'Select Folder',
				title: 'Open Folder'
			});
			const picked = uris?.[0]?.fsPath;
			if (!picked) {
				return { cancelled: true };
			}
			return { cancelled: false, path: picked };
		}),
		vscode.commands.registerCommand('nodal.internal.cloneGithubRepo', async (repoUrl: string, parentDir?: string) => {
			const cleanUrl = (repoUrl || '').trim();
			if (!/^https?:\/\/(www\.)?github\.com\/[^\s]+/i.test(cleanUrl) && !/^git@github\.com:[^\s]+/i.test(cleanUrl)) {
				return { ok: false, error: 'Enter a valid GitHub repository URL (e.g. https://github.com/owner/repo).' };
			}
			const baseDir = (parentDir && parentDir.trim() && fs.existsSync(parentDir.trim()))
				? parentDir.trim()
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ? path.dirname(vscode.workspace.workspaceFolders[0].uri.fsPath) : require('os').homedir());
			const repoName = cleanUrl.replace(/\.git$/i, '').split('/').filter(Boolean).pop() || `repo-${Date.now().toString(36)}`;
			const targetDir = path.join(baseDir, repoName);
			try {
				if (fs.existsSync(targetDir)) {
					return { ok: true, name: repoName, path: targetDir, existed: true };
				}
				await execAsync(`git clone "${cleanUrl}" "${targetDir}"`, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
				return { ok: true, name: repoName, path: targetDir };
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return { ok: false, error: `Git clone failed: ${msg.slice(0, 240)}` };
			}
		}),
		vscode.commands.registerCommand('nodal.internal.createProjectFolder', async (parentDir: string, folderName: string) => {
			const cleanName = (folderName || '').trim().replace(/[<>:"/\\|?*]+/g, '-');
			const baseDir = (parentDir || '').trim() || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '';
			if (!cleanName || !baseDir) {
				return null;
			}
			try {
				const target = path.join(baseDir, cleanName);
				fs.mkdirSync(target, { recursive: true });
				return { name: cleanName, path: target };
			} catch (err) {
				console.error('[nodal-studio] createProjectFolder error:', err);
				return null;
			}
		}),
		vscode.commands.registerCommand('nodal.internal.setHighlightedElement', (payload: {
			tagName?: string;
			label?: string;
			className?: string;
			textContent?: string;
			domPath?: string;
			computedStyles?: Record<string, string>;
			pageLayoutSummary?: string;
			screenshotBase64?: string;
			workspacePath?: string;
		} | null) => {
			if (!payload) {
				NodalCanvasPanel.setHighlightedElement(null);
				return null;
			}
			const root = (payload.workspacePath && fs.existsSync(payload.workspacePath))
				? payload.workspacePath
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
			const mapped = root ? resolveElementSource(root, {
				tagName: payload.tagName,
				className: payload.className,
				textContent: payload.textContent
			}) : null;
			const full: HighlightedElementContext = {
				tagName: payload.tagName || 'div',
				label: payload.label,
				className: payload.className,
				textContent: payload.textContent,
				domPath: payload.domPath,
				sourceFile: mapped?.sourceFile,
				startLine: mapped?.startLine,
				endLine: mapped?.endLine,
				computedStyles: payload.computedStyles,
				pageLayoutSummary: payload.pageLayoutSummary,
				screenshotBase64: payload.screenshotBase64,
				capturedAt: Date.now()
			};
			NodalCanvasPanel.setHighlightedElement(full);
			return full;
		}),
		vscode.commands.registerCommand('nodal.internal.listTemplates', async (category?: string, query?: string) => {
			return await fetchNodalTemplates(category, query);
		}),
		vscode.commands.registerCommand('nodal.internal.readAgentsRulebook', (workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
			const defaultTemplate = [
				'# AGENTS.md — Nodal Project Rulebook',
				'',
				'## Priorities',
				'- UI craft and responsiveness come first. Backend support follows cleanly.',
				'- Never use Unicode emojis in code, comments, or UI copy. Use crisp SVG icons or Codicons.',
				'',
				'## Honesty & Safety',
				'- Never claim a file was edited, a command ran, or a build passed unless actually executed via tools.',
				'- Every file edit must go through Nodal snapshots so 1-click Undo always works.',
				'- Ask permission before deleting files, installing packages, or running destructive commands.',
				'',
				'## Templates & Licences',
				'- Always credit template owner and licence. Pause for user approval before generating from a template.'
			].join('\n');
			if (!root) {
				return { exists: false, path: '', content: defaultTemplate };
			}
			const filePath = path.join(root, 'AGENTS.md');
			try {
				if (fs.existsSync(filePath)) {
					return { exists: true, path: filePath, content: fs.readFileSync(filePath, 'utf8') };
				}
			} catch {
				// Fall through to default template
			}
			return { exists: false, path: filePath, content: defaultTemplate };
		}),
		vscode.commands.registerCommand('nodal.internal.saveAgentsRulebook', (workspacePath: string, content: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
			if (!root || typeof content !== 'string') {
				return { ok: false, error: 'Open a project folder first.' };
			}
			try {
				const filePath = path.join(root, 'AGENTS.md');
				fs.writeFileSync(filePath, content, 'utf8');
				return { ok: true, path: filePath };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}),
		vscode.commands.registerCommand('nodal.internal.completeWebAuth', async (payload: { token: string; provider?: string; email?: string; name?: string }) => {
			await authService.setSessionFromWebHandoff(payload);
		}),
		vscode.commands.registerCommand('nodal.internal.checkGitPushed', async (workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
			if (!root) {
				return { isGitRepo: false, hasRemote: false, isPushed: false };
			}
			try {
				await execAsync('git rev-parse --is-inside-work-tree', { cwd: root, timeout: 4000 });
				let hasRemote = false;
				let ahead = 0;
				try {
					await execAsync('git rev-parse --abbrev-ref --symbolic-full-name @{u}', { cwd: root, timeout: 4000 });
					hasRemote = true;
					const { stdout: aheadOut } = await execAsync('git rev-list --count @{u}..HEAD', { cwd: root, timeout: 4000 });
					ahead = parseInt((aheadOut || '0').trim(), 10) || 0;
				} catch {
					hasRemote = false;
				}
				const { stdout: statusOut } = await execAsync('git status --porcelain', { cwd: root, timeout: 4000 });
				const hasDirty = Boolean((statusOut || '').trim());
				// If a remote upstream exists and HEAD is already pushed (ahead === 0 and no local dirty edits), prompt before local rewind
				return { isGitRepo: true, hasRemote, isPushed: hasRemote && ahead === 0 && !hasDirty };
			} catch {
				return { isGitRepo: false, hasRemote: false, isPushed: false };
			}
		}),
		vscode.commands.registerCommand('nodal.internal.rewindRuns', async (runIds: string[], workspacePath?: string) => {
			const root = (workspacePath && fs.existsSync(workspacePath))
				? workspacePath
				: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
			if (!root || !Array.isArray(runIds) || runIds.length === 0) {
				return { restoredCount: 0, deletedCount: 0 };
			}
			const runner = new NodalLocalToolRunner({
				workspaceRoot: root,
				snapshots: snapshotManager,
				safetyWall,
				onFileEdited: () => NodalCanvasPanel.refreshPreview()
			});
			let restoredCount = 0;
			let deletedCount = 0;
			for (let i = runIds.length - 1; i >= 0; i--) {
				const rid = runIds[i];
				if (!rid) { continue; }
				const res = await snapshotManager.restoreRun(rid, runner.createRestoreHost());
				restoredCount += res.restoredFiles.length;
				deletedCount += res.deletedFiles.length;
			}
			if (restoredCount + deletedCount > 0) {
				userMemoryStore.recordUndoSignal(`${restoredCount} restored, ${deletedCount} removed`);
			}
			return { restoredCount, deletedCount };
		}),
		vscode.commands.registerCommand('nodal.internal.getRunDiffs', (runId?: string) => {
			const targetRunId = runId || snapshotManager.getLatestRunId();
			if (!targetRunId) {
				return { runId: null, files: [] };
			}
			const snaps = snapshotManager.getSnapshots().filter(s => s.runId === targetRunId);
			const byFile = new Map<string, { path: string; existedBefore: boolean; diff: string }>();
			for (const snap of snaps) {
				for (const [relPath, entry] of Object.entries(snap.files)) {
					byFile.set(relPath, {
						path: relPath,
						existedBefore: entry.existedBefore,
						diff: entry.diff || '(modified)'
					});
				}
			}
			return { runId: targetRunId, files: Array.from(byFile.values()) };
		})
	);

	const activeOverlayRuns = new Map<string, vscode.CancellationTokenSource>();
	const activeFollowUpQueues = new Map<string, string[]>();
	const pendingPermissions = new Map<string, (decision: PermissionDecision) => void>();
	context.subscriptions.push(
		vscode.commands.registerCommand('nodal.internal.resolvePermission', (permId: string, decision: PermissionDecision) => {
			const resolver = pendingPermissions.get(permId);
			if (resolver) {
				pendingPermissions.delete(permId);
				resolver(decision || 'deny');
			}
		}),
		vscode.commands.registerCommand('nodal.internal.injectUserFollowUp', (chatId: string, prompt: string) => {
			if (!chatId || !prompt?.trim()) {
				return false;
			}
			if (!activeOverlayRuns.has(chatId)) {
				return false;
			}
			const q = activeFollowUpQueues.get(chatId) ?? [];
			q.push(prompt.trim());
			activeFollowUpQueues.set(chatId, q);
			return true;
		}),
		vscode.commands.registerCommand('nodal.internal.openExternalUrl', async (rawUrl: string) => {
			if (typeof rawUrl !== 'string') {
				return;
			}
			try {
				const parsed = new URL(rawUrl.trim());
				if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
					await vscode.env.openExternal(vscode.Uri.parse(parsed.toString()));
				}
			} catch {
				// Ignore invalid URL
			}
		}),
		vscode.commands.registerCommand('nodal.internal.cancelAgentTurn', (chatId?: string) => {
			if (chatId) {
				const cts = activeOverlayRuns.get(chatId);
				cts?.cancel();
				activeOverlayRuns.delete(chatId);
				activeFollowUpQueues.delete(chatId);
				return;
			}
			for (const cts of activeOverlayRuns.values()) {
				cts.cancel();
			}
			activeOverlayRuns.clear();
			activeFollowUpQueues.clear();
		}),
		vscode.commands.registerCommand('nodal.internal.runAgentTurn', async (payload: {
			chatId: string;
			messageId: string;
			prompt: string;
			model?: string;
			token?: string;
			workspacePath?: string;
			history?: Array<{ role: 'user' | 'assistant'; content: string }>;
		}) => {
			if (!payload?.prompt || !payload?.chatId) {
				return;
			}
			const existing = activeOverlayRuns.get(payload.chatId);
			existing?.cancel();
			existing?.dispose();
			const cts = new vscode.CancellationTokenSource();
			activeOverlayRuns.set(payload.chatId, cts);

			const folder = vscode.workspace.workspaceFolders?.[0];
			const workspaceRoot = (payload.workspacePath && fs.existsSync(payload.workspacePath))
				? payload.workspacePath
				: (folder?.uri.fsPath || defaultWorkspaceRoot);
			const workspaceName = folder?.name || (workspaceRoot ? path.basename(workspaceRoot) : 'Nodal Workspace');
			const session = authService.getSession();
			const effectiveToken = (session?.token || payload.token || '').trim();
			if (!session?.token && effectiveToken) {
				await authService.setSessionFromWebHandoff({ token: effectiveToken });
			}
			const endpoints = getDacdraftCloudEndpoints();
			const model = payload.model || 'nodal';

			const emit = (ev: Record<string, unknown>) => {
				void vscode.commands.executeCommand('nodal.workbench.agentEvent', {
					chatId: payload.chatId,
					messageId: payload.messageId,
					...ev
				});
			};

			// Stage 6 #5: Casual remarks ("ok nice", "thanks", etc.) never trigger file edits or tool calls
			const msgClass = classifyUserMessage(payload.prompt);
			if (msgClass.kind === 'casual' && !/\?/.test(payload.prompt)) {
				emit({ type: 'delta', text: msgClass.reply });
				emit({ type: 'done', modifiedFiles: [], durationMs: 1, creditsSpent: 0 });
				activeOverlayRuns.delete(payload.chatId);
				cts.dispose();
				return;
			}

			emit({ type: 'status', status: 'thinking', text: model === 'nodal' ? 'Connecting to Nodal...' : `Connecting to ${model}...` });

			const overlayStream = {
				markdown(value: string | vscode.MarkdownString) {
					const text = typeof value === 'string' ? value : value.value;
					if (text) {
						emit({ type: 'delta', text });
					}
				},
				progress(value: string) {
					if (value) {
						const lower = value.toLowerCase();
						const phase = lower.includes('running command') || lower.includes('executing')
							? 'running_cmd'
							: lower.includes('waiting') || lower.includes('approval') || lower.includes('permission')
								? 'awaiting_approval'
								: 'thinking';
						emit({ type: 'status', status: phase, text: value });
						emit({ type: 'narration', text: value });
					}
				},
				button(cmd: vscode.Command) {
					emit({ type: 'status', status: 'awaiting_approval', text: `Waiting for approval: ${cmd.title}` });
					emit({
						type: 'button',
						title: cmd.title,
						command: cmd.command,
						args: cmd.arguments ?? []
					});
					if (cmd.command === 'nodal.approvePlan' || cmd.command === 'nodal.chooseDiagnosisOption') {
						void vscode.window.showInformationMessage(`Nodal needs your input: ${cmd.title}`);
					}
				}
			} as unknown as vscode.ChatResponseStream;

			const history: NodalConversationMessage[] = (payload.history ?? []).slice(-10).map(m => ({
				role: m.role,
				content: m.content
			}));

			try {
				const result = await runNodalAgentLoop({
					prompt: payload.prompt,
					history,
					gatewayUrl: endpoints.agentGatewayUrl,
					token: effectiveToken,
					model,
					workspaceRoot,
					workspaceName,
					stream: overlayStream,
					cancellationToken: cts.token,
					snapshots: snapshotManager,
					safetyWall,
					tierCoordinator,
					onAuthExpired: msg => authService.handleSessionExpired(msg),
					getHighlightedElement: () => NodalCanvasPanel.getHighlightedElement(),
					getPreviewDiagnostics: () => NodalCanvasPanel.getPreviewDiagnostics(),
					onRequestPermission: req => new Promise<PermissionDecision>(resolve => {
						if (cts.token.isCancellationRequested) {
							resolve('deny');
							return;
						}
						const cancelSub = cts.token.onCancellationRequested(() => {
							pendingPermissions.delete(req.id);
							cancelSub.dispose();
							resolve('deny');
						});
						pendingPermissions.set(req.id, decision => {
							cancelSub.dispose();
							resolve(decision);
						});
						emit({ type: 'permission_request', permission: req });
						void vscode.window.showInformationMessage(`Nodal needs permission: ${req.title}`);
					}),
					userMemory: userMemoryStore,
					onMemorySaved: items => {
						emit({ type: 'memory_saved', items });
						const first = items[0];
						if (first) {
							void vscode.window.showInformationMessage(
								`Nodal saved preference: "${first.text}"`,
								'Undo'
							).then(choice => {
								if (choice === 'Undo') {
									userMemoryStore.deleteItem(first.id, first.scope, workspaceRoot);
								}
							});
						}
					},
					consumeFollowUps: () => {
						const q = activeFollowUpQueues.get(payload.chatId);
						if (!q || q.length === 0) {
							return [];
						}
						activeFollowUpQueues.set(payload.chatId, []);
						return q;
					},
					onPreviewRefresh: (relPath) => {
						emit({ type: 'file_edited', path: relPath });
						NodalCanvasPanel.refreshPreview();
					},
					onChecklistUpdate: (steps) => {
						emit({ type: 'plan_steps', steps });
					}
				});

				if (result.modifiedFiles.length > 0 && workspaceRoot && fs.existsSync(workspaceRoot)) {
					const existing = readProjectState(workspaceRoot);
					const nextTasks = [...(existing?.tasks ?? [])];
					nextTasks.push({
						id: result.runId.slice(-6).toUpperCase(),
						title: payload.prompt.trim().slice(0, 120),
						status: result.interrupted ? 'interrupted' : 'done',
						evidence: [`Modified ${result.modifiedFiles.length} file(s): ${result.modifiedFiles.slice(0, 5).join(', ')}`],
						files: result.modifiedFiles
					});
					void getSharedProjectMemory(workspaceRoot).updateAfterTask({
						state: {
							goalOrSpec: existing?.goalOrSpec || payload.prompt.trim().slice(0, 200),
							tasks: nextTasks,
							completedSummary: existing?.completedSummary,
							keyDecisions: existing?.keyDecisions ?? [],
							openQuestions: existing?.openQuestions ?? [],
							commands: existing?.commands ?? {},
							lastChecks: existing?.lastChecks ?? {},
							lastCheckpointCommit: existing?.lastCheckpointCommit,
							nextStep: result.interrupted ? 'Inspect interrupted files and continue.' : 'Review changes or send next instruction.',
							updatedAt: new Date().toISOString()
						},
						changedFiles: result.modifiedFiles,
						finishedTaskLabel: payload.prompt.trim().slice(0, 60)
					});
				}

				emit({
					type: 'done',
					runId: result.runId,
					modifiedFiles: result.modifiedFiles,
					linesAdded: result.linesAdded,
					linesRemoved: result.linesRemoved,
					durationMs: result.durationMs,
					creditsSpent: result.creditsSpent,
					creditsRemaining: result.creditsRemaining,
					interrupted: result.interrupted
				});

				if (!result.interrupted) {
					const count = result.modifiedFiles.length;
					const note = count > 0
						? `Nodal completed your task (${count} file${count === 1 ? '' : 's'} updated).`
						: 'Nodal finished your request.';
					void vscode.window.showInformationMessage(note);
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				if (cts.token.isCancellationRequested || msg.toLowerCase().includes('cancelled by user') || msg.toLowerCase().includes('model call cancelled')) {
					emit({
						type: 'done',
						interrupted: true,
						text: 'Cancelled by user.'
					});
				} else if (err instanceof ModelUnreachableError || msg.toLowerCase().includes('could not reach')) {
					emit({
						type: 'done',
						interrupted: true,
						text: msg
					});
				} else {
					emit({ type: 'error', message: msg });
				}
			} finally {
				if (activeOverlayRuns.get(payload.chatId) === cts) {
					activeOverlayRuns.delete(payload.chatId);
					activeFollowUpQueues.delete(payload.chatId);
				}
				cts.dispose();
			}
		})
	);

	const syncOverlayAuth = async () => {
		const session = authService.getSession();
		if (!session) {
			return;
		}

		let credits = 100;
		let plan = 'Free';
		let modelUsage: Array<{ modelId: string; creditsUsed: number; requests: number }> = [];

		try {
			const endpoints = getDacdraftCloudEndpoints();
			const res = await fetch(endpoints.meApiUrl, {
				headers: { Authorization: `Bearer ${session.token}` }
			});
			if (res.ok) {
				const data = await res.json() as {
					user?: { credits?: number; plan?: string };
					recentUsage?: Array<{ modelId?: string; creditsUsed?: number }>;
				};
				if (typeof data.user?.credits === 'number') {
					credits = data.user.credits;
				}
				if (typeof data.user?.plan === 'string' && data.user.plan) {
					plan = data.user.plan;
				}
				if (Array.isArray(data.recentUsage)) {
					const byModel = new Map<string, { creditsUsed: number; requests: number }>();
					for (const row of data.recentUsage) {
						const mid = row.modelId || 'claude-sonnet-4-6';
						const cur = byModel.get(mid) ?? { creditsUsed: 0, requests: 0 };
						cur.creditsUsed += Number(row.creditsUsed || 0);
						cur.requests += 1;
						byModel.set(mid, cur);
					}
					modelUsage = Array.from(byModel.entries()).map(([modelId, v]) => ({
						modelId,
						creditsUsed: v.creditsUsed,
						requests: v.requests
					}));
				}
			}
		} catch {
			// Fall back to cached session details when offline
		}

		void vscode.commands.executeCommand('nodal.workbench.syncAuthState', {
			signedIn: true,
			name: session.displayName,
			email: session.email,
			provider: session.provider,
			credits,
			plan,
			modelUsage
		});
	};
	context.subscriptions.push(authService.onDidChangeSession(() => { void syncOverlayAuth(); }));
	const syncOverlayWorkspace = () => {
		const folder = vscode.workspace.workspaceFolders?.[0];
		if (folder) {
			void vscode.commands.executeCommand('nodal.workbench.syncWorkspace', {
				name: folder.name,
				path: folder.uri.fsPath
			});
		}
	};
	context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => syncOverlayWorkspace()));
	setTimeout(() => {
		void syncOverlayAuth();
		syncOverlayWorkspace();
		// Keep the IDE right-hand Agent sidebar active by default on startup unless user explicitly set hidden
		const secVis = vscode.workspace.getConfiguration().get<string>('workbench.secondarySideBar.defaultVisibility', 'visible');
		if (secVis !== 'hidden') {
			void vscode.commands.executeCommand('nodal.workbench.ensureIdeAgentVisible');
		}
	}, 800);
}

export function deactivate(): void {
	// Resources are cleaned up via context.subscriptions
}
