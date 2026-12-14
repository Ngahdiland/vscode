/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as vscode from 'vscode';

const execAsync = promisify(exec);
import { NodalLocalToolRunner } from './agent/localToolRunner';
import { registerNodalChatParticipant } from './agent/nodalChatParticipant';
import { NodalSafetyWall } from './agent/safetyWall';
import { NodalSnapshotManager } from './agent/snapshotManager';
import { NodalTierCoordinator } from './agent/tierCoordinator';
import { DacdraftAuthService } from './auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from './cloudConfig';
import { openNodalSettingsPicker } from './settings/nodalSettings';
import { NodalUpdaterService } from './updater/nodalUpdater';
import { NodalAgentUiController } from './views/agentUiBridge';
import { NodalAgentModePanel, NodalAgentSidebarProvider } from './views/agentWorkspaceViews';
import { NodalCanvasPanel } from './views/canvasPanel';
import { NodalTemplateStoreViewProvider } from './views/sidebarViews';
import { NodalVoiceController } from './voice/nodalVoice';

export function activate(context: vscode.ExtensionContext): void {
	const authService = new DacdraftAuthService(context);
	const updaterService = new NodalUpdaterService(context);
	const voiceController = new NodalVoiceController(context);
	const snapshotManager = new NodalSnapshotManager();
	const safetyWall = new NodalSafetyWall();
	const tierCoordinator = new NodalTierCoordinator();
	const agentUiController = new NodalAgentUiController(
		context,
		authService,
		snapshotManager,
		safetyWall,
		tierCoordinator
	);

	context.subscriptions.push(
		authService,
		updaterService,
		voiceController,
		vscode.window.registerWebviewViewProvider(NodalTemplateStoreViewProvider.viewId, new NodalTemplateStoreViewProvider()),
		vscode.window.registerWebviewViewProvider(
			NodalAgentSidebarProvider.viewId,
			new NodalAgentSidebarProvider(context, agentUiController),
			{ webviewOptions: { retainContextWhenHidden: true } }
		),
		vscode.commands.registerCommand('nodal.enterAgentMode', () => NodalAgentModePanel.enter(context, agentUiController)),
		vscode.commands.registerCommand('nodal.enterIdeMode', () => NodalAgentModePanel.exitToIde()),

		vscode.commands.registerCommand('nodal.openSettings', () => openNodalSettingsPicker(context, authService)),
		vscode.commands.registerCommand('nodal.openCanvas', () => NodalCanvasPanel.show(context)),
		vscode.commands.registerCommand('nodal.voiceDictate', () => voiceController.startVoiceDictation()),
		vscode.commands.registerCommand('nodal.liveVoiceChat', () => voiceController.startLiveVoiceChat()),
		vscode.commands.registerCommand('nodal.openTemplateStore', async () => {
			const endpoints = getDacdraftCloudEndpoints();
			const action = await vscode.window.showQuickPick(
				[
					{ label: '$(extensions) Open Template Store Sidebar', id: 'sidebar' },
					{ label: '$(globe) Open DACdraft Template Catalogue in Browser', id: 'web' }
				],
				{ title: 'Nodal Template Store' }
			);
			if (action?.id === 'sidebar') {
				await vscode.commands.executeCommand('nodal.templateStoreView.focus');
			} else if (action?.id === 'web') {
				await vscode.env.openExternal(vscode.Uri.parse(`${endpoints.siteUrl}/applications/nodal`));
			}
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
		vscode.commands.registerCommand('nodal.signIn', () => authService.signIn()),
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
		vscode.commands.registerCommand('nodal.internal.runTerminal', async (command: string) => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder || !command?.trim()) {
				return { output: 'No workspace folder open.', exitCode: 1 };
			}
			try {
				const { stdout, stderr } = await execAsync(command.trim(), {
					cwd: folder.uri.fsPath,
					timeout: 30000,
					maxBuffer: 512 * 1024
				});
				return {
					output: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim() || '(completed with no output)',
					exitCode: 0
				};
			} catch (err) {
				const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
				return {
					output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`.trim(),
					exitCode: e.code ?? 1
				};
			}
		}),
		vscode.commands.registerCommand('nodal.internal.openFile', async (relPath: string) => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder || !relPath) {
				return;
			}
			const safe = safetyWall.resolveSafeWorkspacePath(folder.uri.fsPath, relPath);
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(safe.absPath));
			await vscode.window.showTextDocument(doc, { preview: false });
		}),
		vscode.commands.registerCommand('nodal.internal.listFileTree', () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				return null;
			}
			const root = folder.uri.fsPath;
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
				name: folder.name,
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
		})
	);

	const syncOverlayAuth = () => {
		const session = authService.getSession();
		void vscode.commands.executeCommand('nodal.workbench.syncAuthState', session
			? { signedIn: true, name: session.displayName, email: session.email, provider: session.provider }
			: { signedIn: false }
		);
	};
	context.subscriptions.push(authService.onDidChangeSession(syncOverlayAuth));
	setTimeout(syncOverlayAuth, 800);

	try {
		context.subscriptions.push(registerNodalChatParticipant(context, authService, snapshotManager, safetyWall, tierCoordinator));
	} catch (error) {
		console.warn('[nodal-studio] Chat participant registration skipped:', error);
	}
}

export function deactivate(): void {
	// Resources are cleaned up via context.subscriptions
}
