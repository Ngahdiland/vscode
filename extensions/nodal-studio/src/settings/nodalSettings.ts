/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { DirectProviderId, NodalProviderKeyManager } from '../agent/providerKeys';
import { MemoryScope, UserMemoryItem, UserMemoryStore } from '../agent/userMemory';
import { DacdraftAuthService } from '../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { DEFAULT_NODAL_MODEL_ID, NODAL_MODELS } from '../models/nodalModels';

/**
 * Prompts the user to choose between Nodal Settings (account, credits, AI models, rules)
 * and General Settings (standard VS Code workbench settings and themes).
 */
export async function openNodalSettingsPicker(
	context: vscode.ExtensionContext,
	authService: DacdraftAuthService,
	providerKeyManager?: NodalProviderKeyManager,
	userMemoryStore?: UserMemoryStore
): Promise<void> {
	const choice = await vscode.window.showQuickPick(
		[
			{
				label: '$(sparkle) Nodal Settings',
				description: 'DACdraft account, AI credits, default agent model, and preference rules',
				id: 'nodal'
			},
			{
				label: '$(settings-gear) General Settings',
				description: 'Editor preferences, themes, keybindings, and core workbench settings',
				id: 'general'
			}
		],
		{
			title: 'Settings',
			placeHolder: 'Choose Nodal Settings or General Settings'
		}
	);

	if (!choice) {
		return;
	}

	if (choice.id === 'general') {
		await vscode.commands.executeCommand('workbench.action.openSettings');
		return;
	}

	openNodalSettingsPanel(context, authService, providerKeyManager, userMemoryStore);
}

function openNodalSettingsPanel(
	context: vscode.ExtensionContext,
	authService: DacdraftAuthService,
	providerKeyManager?: NodalProviderKeyManager,
	userMemoryStore?: UserMemoryStore
): void {
	const panel = vscode.window.createWebviewPanel(
		'nodal.settings',
		'Nodal Settings',
		vscode.ViewColumn.Active,
		{ enableScripts: true }
	);

	const render = async () => {
		const session = authService.getSession();
		const config = vscode.workspace.getConfiguration('nodal');
		const endpoints = getDacdraftCloudEndpoints();
		const model = config.get<string>('agent.model', DEFAULT_NODAL_MODEL_ID);
		const mode = config.get<string>('agent.mode', 'large');
		const viewMode = config.get<string>('canvas.defaultViewMode', 'split');
		const keyStatuses = providerKeyManager ? await providerKeyManager.getStatus() : [];
		const validatedModels = providerKeyManager ? providerKeyManager.getValidatedModelsSnapshot() : {};
		const apiKeysHtml = keyStatuses.map(k => {
			const statusText = k.configured
				? `Configured (${k.source === 'secretStorage' ? 'SecretStorage' : k.source === 'env' ? 'Env var' : '.env.local'})`
				: `Not set (${k.envVar})`;
			const statusColor = k.configured ? '#22C55E' : '#8FA396';
			const valInfo = validatedModels[k.id];
			const modelsLine = valInfo
				? (valInfo.error
					? `<div class="meta" style="color:#F59E0B;">Model check: ${escapeHtml(valInfo.error)}</div>`
					: `<div class="meta" style="color:#94A3B8;">Valid IDs (${valInfo.validIds.length}): ${escapeHtml(valInfo.validIds.slice(0, 6).join(', '))}${valInfo.validIds.length > 6 ? ', ...' : ''}</div>`)
				: '';
			return `<div class="row" style="justify-content:space-between; padding:8px 0; border-bottom:1px solid #1F2A22;">
				<div>
					<strong>${escapeHtml(k.label)}</strong>
					<div class="meta" style="color:${statusColor};">${escapeHtml(statusText)}</div>
					${modelsLine}
				</div>
				<div class="row">
					<button onclick="send('setApiKey', '${escapeHtml(k.id)}')">${k.configured ? 'Update Key' : 'Set Key'}</button>
					${k.configured && k.source === 'secretStorage' ? `<button class="secondary" onclick="send('clearApiKey', '${escapeHtml(k.id)}')">Clear</button>` : ''}
				</div>
			</div>`;
		}).join('');
		const modelOptionsHtml = NODAL_MODELS.map(
			m => `<option value="${m.id}" ${model === m.id ? 'selected' : ''}>${escapeHtml(m.label)} (${escapeHtml(m.badge)})</option>`
		).join('');
		const modelRosterHtml = NODAL_MODELS.map(
			m => `<li style="margin-bottom:6px;"><strong>${escapeHtml(m.label)}</strong> <span class="meta">(${escapeHtml(m.badge)})</span> — <span class="meta">${escapeHtml(m.bestFor)}</span></li>`
		).join('');
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const memData = userMemoryStore ? userMemoryStore.loadAll(workspaceRoot) : { global: [] as UserMemoryItem[], project: [] as UserMemoryItem[] };
		const renderMemList = (items: UserMemoryItem[], scope: MemoryScope) => items.length === 0
			? '<div class="meta" style="padding:6px 0;">No items saved yet.</div>'
			: items.map(item => `<div class="row" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid #1F2A22;">
				<div style="flex:1; min-width:0;">
					<div>${escapeHtml(item.text)}</div>
					<div class="meta">${escapeHtml(item.status)} · seen ${item.seenCount}x</div>
				</div>
				<div class="row">
					<button class="secondary" onclick="send('editMemory', { id: '${escapeHtml(item.id)}', scope: '${scope}', text: ${JSON.stringify(item.text)} })">Edit</button>
					<button class="secondary" onclick="send('deleteMemory', { id: '${escapeHtml(item.id)}', scope: '${scope}' })">Delete</button>
				</div>
			</div>`).join('');

		panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
	body { font-family: var(--vscode-font-family); color: #E6EDE8; background: #0B0F0C; padding: 24px; margin: 0; }
	h1 { font-size: 18px; margin: 0 0 8px 0; }
	p.desc { color: #8FA396; font-size: 13px; margin: 4px 0 14px 0; line-height: 1.5; }
	.card { background: #121A14; border: 1px solid #1F2A22; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
	.row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
	button { background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 8px 14px; font-weight: 600; cursor: pointer; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
	select { background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 6px 10px; }
	.meta { color: #8FA396; font-size: 12px; }
</style>
</head>
<body>
	<h1>Nodal Settings</h1>
	<p class="desc">Manage your DACdraft account, AI credits, default agent model, and visual canvas defaults. Core editor themes and keybindings remain under General Settings.</p>

	<div class="card">
		<strong>DACdraft Account and Credits</strong>
		<p class="desc">Sign in through DACdraft (${escapeHtml(endpoints.siteUrl)}) with Google, GitHub, or Microsoft Entra ID to sync your account and AI credit balance.</p>
		<div class="row">
			${session
				? `<span class="meta">Signed in via ${escapeHtml(session.provider)} (${escapeHtml(session.displayName ?? session.email ?? 'Active session')})</span>
				   <button class="secondary" onclick="send('signOut')">Sign Out</button>`
				: `<button onclick="send('signIn')">Sign in with DACdraft</button>`}
			<button class="secondary" onclick="send('openCredits')">Manage Credits</button>
		</div>
	</div>

	<div class="card">
		<strong>Direct Provider API Keys (Testing / BYOK)</strong>
		<p class="desc">Connect Gemini, Mistral, Groq, or OpenRouter directly. Keys are stored encrypted in VS Code SecretStorage (or read from gitignored <code>.env.local</code>) and never written to source files.</p>
		${apiKeysHtml || '<div class="meta">Run "Nodal: Set Provider API Keys" from the Command Palette.</div>'}
	</div>

	<div class="card">
		<strong>AI Agent Defaults</strong>
		<p class="desc">Choose which model runs through the DACdraft AI gateway and whether the agent drafts a full multi-step plan (Large mode) or runs a single targeted edit (Small mode).</p>
		<div class="row">
			<label class="meta">Model
				<select onchange="send('setModel', this.value)">
					${modelOptionsHtml}
				</select>
			</label>
			<label class="meta">Mode
				<select onchange="send('setMode', this.value)">
					<option value="large" ${mode === 'large' ? 'selected' : ''}>Large (Plan First)</option>
					<option value="small" ${mode === 'small' ? 'selected' : ''}>Small (Single Step)</option>
				</select>
			</label>
		</div>
		<ul style="padding-left:18px; margin:12px 0 0 0; font-size:12px;">
			${modelRosterHtml}
		</ul>
	</div>

	<div class="card">
		<div class="row" style="justify-content:space-between;">
			<strong>Memory (Local Preferences)</strong>
			<button class="secondary" onclick="send('clearMemory', 'all')">Clear All</button>
		</div>
		<p class="desc">Stored locally only (never sent to any server). Global preferences apply across workspaces; Project memory lives in <code>.nodal/memory.json</code>.</p>
		<div class="row" style="justify-content:space-between; margin-top:8px;">
			<span class="meta"><strong>Global Preferences (${memData.global.length})</strong></span>
			<button class="secondary" onclick="send('clearMemory', 'global')">Clear Global</button>
		</div>
		${renderMemList(memData.global, 'global')}
		<div class="row" style="justify-content:space-between; margin-top:12px;">
			<span class="meta"><strong>Project Memory (${memData.project.length})</strong></span>
			<button class="secondary" onclick="send('clearMemory', 'project')">Clear Project</button>
		</div>
		${renderMemList(memData.project, 'project')}
	</div>

	<div class="card">
		<strong>Canvas Default Layout</strong>
		<p class="desc">Select how the Nodal Visual Canvas opens by default: Split view shows code and live preview together, Code focuses on files, and Preview maximizes the canvas.</p>
		<div class="row">
			<select onchange="send('setViewMode', this.value)">
				<option value="split" ${viewMode === 'split' ? 'selected' : ''}>Split (Code + Preview)</option>
				<option value="code" ${viewMode === 'code' ? 'selected' : ''}>Code Only</option>
				<option value="preview" ${viewMode === 'preview' ? 'selected' : ''}>Preview Only</option>
			</select>
			<button class="secondary" onclick="send('openGeneral')">Open General Settings</button>
		</div>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(type, value) { vscode.postMessage({ type, value }); }
	</script>
</body>
</html>`;
	};

	void render();

	const sub = authService.onDidChangeSession(() => { void render(); });
	const keySub = providerKeyManager?.onDidChange(() => { void render(); });
	panel.onDidDispose(() => {
		sub.dispose();
		keySub?.dispose();
	}, undefined, context.subscriptions);

	panel.webview.onDidReceiveMessage(async message => {
		const config = vscode.workspace.getConfiguration('nodal');
		switch (message.type) {
			case 'setApiKey':
				if (providerKeyManager && typeof message.value === 'string') {
					await providerKeyManager.promptSetKey(message.value as DirectProviderId);
					void render();
				}
				break;
			case 'clearApiKey':
				if (providerKeyManager && typeof message.value === 'string') {
					await providerKeyManager.deleteKey(message.value as DirectProviderId);
					void render();
				}
				break;
			case 'editMemory':
				if (userMemoryStore && message.value && typeof message.value === 'object') {
					const v = message.value as { id: string; scope: MemoryScope; text: string };
					const updated = await vscode.window.showInputBox({
						title: 'Edit Memory Preference',
						value: v.text,
						ignoreFocusOut: true
					});
					if (updated !== undefined && updated.trim()) {
						userMemoryStore.updateItem(v.id, v.scope, updated, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
						void render();
					}
				}
				break;
			case 'deleteMemory':
				if (userMemoryStore && message.value && typeof message.value === 'object') {
					const v = message.value as { id: string; scope: MemoryScope };
					userMemoryStore.deleteItem(v.id, v.scope, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
					void render();
				}
				break;
			case 'clearMemory':
				if (userMemoryStore && (message.value === 'global' || message.value === 'project' || message.value === 'all')) {
					userMemoryStore.clearScope(message.value, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
					void render();
				}
				break;
			case 'signIn':
				await vscode.commands.executeCommand('nodal.openSetupWizard');
				break;
			case 'signOut':
				await vscode.commands.executeCommand('nodal.signOut');
				break;
			case 'openCredits': {
				const endpoints = getDacdraftCloudEndpoints();
				await vscode.env.openExternal(vscode.Uri.parse(endpoints.creditsUrl));
				break;
			}
			case 'setModel':
				await config.update('agent.model', message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'setMode':
				await config.update('agent.mode', message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'setViewMode':
				await config.update('canvas.defaultViewMode', message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'openGeneral':
				await vscode.commands.executeCommand('workbench.action.openSettings');
				break;
		}
	});
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}
