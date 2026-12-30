/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { MemoryScope, UserMemoryItem, UserMemoryStore } from '../agent/userMemory';
import { DacdraftAuthService } from '../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { DEFAULT_NODAL_MODEL_ID, NODAL_MODELS } from '../models/nodalModels';

export interface NodalSettingsRenderParams {
	readonly startTab: string;
	readonly model: string;
	readonly mode: string;
	readonly viewMode: string;
	readonly sendShortcut: string;
	readonly queueBehavior: string;
	readonly autoOpenAgent: boolean;
	readonly currentTheme: string;
	readonly fontSize: number;
	readonly notifyComplete: boolean;
	readonly notifyApproval: boolean;
	readonly approvalMode: string;
	readonly previewUrl: string;
	readonly memData: { readonly global: readonly UserMemoryItem[]; readonly project: readonly UserMemoryItem[] };
	readonly displayName: string;
	readonly displayEmail: string;
	readonly sessionProvider?: string;
	readonly gatewayUrl: string;
	readonly isLocalOverride: boolean;
	readonly siteUrl: string;
}

export function renderNodalSettingsHtml(p: NodalSettingsRenderParams): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	const initials = (p.displayName || 'G').slice(0, 1).toUpperCase();

	const modelRosterHtml = NODAL_MODELS.map(m => `
			<div class="setting-row">
				<div class="setting-info">
					<div class="setting-title">${escapeHtml(m.label)} <span class="badge">${escapeHtml(m.badge)}</span></div>
					<div class="setting-desc">${escapeHtml(m.bestFor)}</div>
				</div>
				<button type="button" class="${p.model === m.id ? 'btn-primary' : 'btn-secondary'}" data-select-model="${escapeHtml(m.id)}">${p.model === m.id ? 'Active' : 'Use'}</button>
			</div>
		`).join('');

	const renderMemList = (items: readonly UserMemoryItem[], scope: MemoryScope) => items.length === 0
		? '<div class="empty-note">No items saved yet.</div>'
		: items.map(item => `
				<div class="setting-row">
					<div class="setting-info">
						<div class="setting-title">${escapeHtml(item.text)}</div>
						<div class="setting-desc">${escapeHtml(item.status)} · seen ${Number(item.seenCount) || 0}x</div>
					</div>
					<div class="btn-group">
						<button type="button" class="btn-secondary" data-action="editMemory" data-mem-id="${escapeHtml(item.id)}" data-mem-scope="${scope}" data-mem-text="${escapeHtml(item.text)}">Edit</button>
						<button type="button" class="btn-danger" data-action="deleteMemory" data-mem-id="${escapeHtml(item.id)}" data-mem-scope="${scope}">Delete</button>
					</div>
				</div>
			`).join('');

	const safeStartTab = JSON.stringify(p.startTab).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Nodal Settings</title>
<style nonce="${nonce}">
	:root {
		--bg: var(--vscode-editor-background, #181818);
		--sidebar-bg: var(--vscode-sideBar-background, #141414);
		--card-bg: var(--vscode-editorWidget-background, #1E1E1E);
		--border: var(--vscode-panel-border, rgba(255, 255, 255, 0.09));
		--text: var(--vscode-foreground, #E6EDE8);
		--muted: var(--vscode-descriptionForeground, #8FA396);
		--active-bg: var(--vscode-list-activeSelectionBackground, rgba(255, 255, 255, 0.08));
		--hover-bg: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.05));
		--accent: #22C55E;
		--input-bg: var(--vscode-input-background, #111413);
	}
	* { box-sizing: border-box; }
	html, body {
		margin: 0; padding: 0; width: 100%; height: 100%;
		background: var(--bg); color: var(--text);
		font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
		font-size: 14px; overflow: hidden;
	}
	.layout { display: flex; width: 100%; height: 100vh; }
	.sidebar {
		width: 260px; min-width: 260px; background: var(--sidebar-bg);
		border-right: 1px solid var(--border);
		display: flex; flex-direction: column; justify-content: space-between;
		padding: 18px 12px 14px;
	}
	.nav-scroll { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 18px; }
	.nav-group-label {
		font-size: 11px; font-weight: 600; letter-spacing: 0.06em;
		color: var(--muted); text-transform: uppercase; padding: 2px 12px 6px;
	}
	.nav-list { display: flex; flex-direction: column; gap: 3px; }
	.nav-item {
		display: flex; align-items: center; gap: 10px; width: 100%;
		padding: 9px 12px; border: none; border-radius: 7px;
		background: transparent; color: var(--muted);
		font-size: 13.5px; font-weight: 500; text-align: left; cursor: pointer;
		transition: background 120ms ease, color 120ms ease;
	}
	.nav-item:hover { background: var(--hover-bg); color: var(--text); }
	.nav-item.active { background: var(--active-bg); color: var(--text); font-weight: 600; }
	.nav-item svg { width: 16px; height: 16px; flex-shrink: 0; opacity: 0.85; }
	.sidebar-footer {
		border-top: 1px solid var(--border); padding-top: 12px;
		display: flex; flex-direction: column; gap: 6px;
	}
	.account-chip {
		display: flex; align-items: center; gap: 10px; padding: 9px 10px;
		border-radius: 8px; border: none; background: transparent;
		color: var(--text); text-align: left; cursor: pointer; width: 100%;
		transition: background 120ms ease;
	}
	.account-chip:hover { background: var(--hover-bg); }
	.avatar {
		width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0;
		background: rgba(34, 197, 94, 0.18); border: 1px solid rgba(34, 197, 94, 0.4);
		color: #4ADE80; font-weight: 700; font-size: 13.5px;
		display: inline-flex; align-items: center; justify-content: center;
	}
	.account-meta { min-width: 0; flex: 1; }
	.account-name { font-size: 13.5px; font-weight: 600; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.account-email { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

	.content { flex: 1; overflow-y: auto; padding: 34px 44px; }
	.content-inner { max-width: 920px; }
	.section { display: none; }
	.section.active { display: block; }
	h1 { font-size: 24px; font-weight: 600; margin: 0 0 8px; letter-spacing: -0.01em; }
	.subtitle { color: var(--muted); font-size: 14px; margin: 0 0 26px; line-height: 1.55; }
	.group-heading { font-size: 14.5px; font-weight: 600; color: var(--text); margin: 22px 0 10px; }
	.group-heading-row { display: flex; justify-content: space-between; align-items: center; }
	.card {
		background: var(--card-bg); border: 1px solid var(--border);
		border-radius: 10px; overflow: hidden; margin-bottom: 18px;
	}
	.setting-row {
		display: flex; align-items: center; justify-content: space-between;
		gap: 20px; padding: 17px 20px;
		border-bottom: 1px solid var(--border);
	}
	.setting-row:last-child { border-bottom: none; }
	.setting-info { flex: 1; min-width: 0; }
	.setting-title { font-size: 14.5px; font-weight: 500; color: var(--text); }
	.setting-desc { font-size: 13px; color: var(--muted); margin-top: 4px; line-height: 1.5; }
	.badge {
		display: inline-block; font-size: 11.5px; padding: 2px 8px; border-radius: 5px;
		background: rgba(34, 197, 94, 0.14); color: #4ADE80; margin-left: 6px; font-weight: 600;
	}
	.segmented {
		display: inline-flex; padding: 3px; border-radius: 7px;
		background: var(--input-bg); border: 1px solid var(--border); flex-shrink: 0;
	}
	.seg-btn {
		border: none; background: transparent; color: var(--muted);
		padding: 7px 14px; font-size: 13px; font-weight: 500; border-radius: 5px; cursor: pointer;
	}
	.seg-btn.active { background: var(--active-bg); color: var(--text); font-weight: 600; }
	select, input[type="text"], input[type="number"] {
		background: var(--input-bg); color: var(--text);
		border: 1px solid var(--border); border-radius: 7px;
		padding: 8px 12px; font-size: 13.5px; outline: none;
	}
	.input-narrow { width: 84px; }
	.input-url { width: 220px; }
	.btn-primary {
		background: var(--accent); color: #071009; border: none; border-radius: 7px;
		padding: 8px 16px; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;
	}
	.btn-secondary {
		background: var(--input-bg); color: var(--text); border: 1px solid var(--border);
		border-radius: 7px; padding: 8px 15px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap;
	}
	.btn-secondary:hover { background: var(--hover-bg); }
	.btn-danger {
		background: rgba(239, 68, 68, 0.12); color: #FCA5A5; border: 1px solid rgba(239, 68, 68, 0.35);
		border-radius: 7px; padding: 8px 15px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap;
	}
	body.vscode-light .badge { color: #15803D; background: rgba(22, 163, 74, 0.14); }
	body.vscode-light .avatar { color: #15803D; background: rgba(22, 163, 74, 0.14); border-color: rgba(22, 163, 74, 0.35); }
	body.vscode-light .btn-danger { color: #B91C1C; background: rgba(220, 38, 38, 0.08); border-color: rgba(220, 38, 38, 0.3); }
	body.vscode-light .seg-btn.active { background: var(--bg); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
	.btn-group { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
	.empty-note { padding: 14px 16px; color: var(--muted); font-size: 12px; }
</style>
</head>
<body>
<div class="layout">
	<aside class="sidebar">
		<div class="nav-scroll">
			<div>
				<div class="nav-group-label">Preferences</div>
				<div class="nav-list">
					<button type="button" class="nav-item active" data-tab="general">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
						<span>General</span>
					</button>
					<button type="button" class="nav-item" data-tab="appearance">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18V3z"/></svg>
						<span>Appearance</span>
					</button>
					<button type="button" class="nav-item" data-tab="notifications">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
						<span>Notifications</span>
					</button>
				</div>
			</div>

			<div>
				<div class="nav-group-label">Agent</div>
				<div class="nav-list">
					<button type="button" class="nav-item" data-tab="models">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"/></svg>
						<span>Models</span>
					</button>
					<button type="button" class="nav-item" data-tab="usage">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>
						<span>Usage &amp; Credits</span>
					</button>
					<button type="button" class="nav-item" data-tab="permissions">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
						<span>Permissions</span>
					</button>
					<button type="button" class="nav-item" data-tab="browser">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
						<span>Browser &amp; Canvas</span>
					</button>
				</div>
			</div>

			<div>
				<div class="nav-group-label">Workspace</div>
				<div class="nav-list">
					<button type="button" class="nav-item" data-tab="memory">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="13" y2="13"/></svg>
						<span>Memory</span>
					</button>
					<button type="button" class="nav-item" data-send-type="openGeneral">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
						<span>VS Code Settings</span>
					</button>
				</div>
			</div>
		</div>

		<div class="sidebar-footer">
			<button type="button" class="account-chip" data-tab="account">
				<span class="avatar">${escapeHtml(initials)}</span>
				<div class="account-meta">
					<div class="account-name">${escapeHtml(p.displayName)}</div>
					<div class="account-email">${escapeHtml(p.displayEmail)}</div>
				</div>
			</button>
		</div>
	</aside>

	<main class="content">
		<div class="content-inner">
			<!-- GENERAL -->
			<section class="section active" id="sec-general">
				<h1>General</h1>
				<p class="subtitle">Configure your interface layout, chat input, application behavior, and workspace defaults.</p>

				<div class="group-heading">Input Box</div>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Queued messages</div>
							<div class="setting-desc">Configure when follow-up messages are sent while an agent turn is running.</div>
						</div>
						<div class="segmented" data-seg="queueBehavior">
							<button type="button" class="seg-btn ${p.queueBehavior === 'queue' ? 'active' : ''}" data-seg-key="queueBehavior" data-seg-value="queue">Queue</button>
							<button type="button" class="seg-btn ${p.queueBehavior === 'immediate' ? 'active' : ''}" data-seg-key="queueBehavior" data-seg-value="immediate">Send Immediately</button>
						</div>
					</div>
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Send message</div>
							<div class="setting-desc">Choose which key sends a message in the chat composer.</div>
						</div>
						<div class="segmented" data-seg="sendShortcut">
							<button type="button" class="seg-btn ${p.sendShortcut === 'enter' ? 'active' : ''}" data-seg-key="sendShortcut" data-seg-value="enter">Enter</button>
							<button type="button" class="seg-btn ${p.sendShortcut === 'ctrl+enter' ? 'active' : ''}" data-seg-key="sendShortcut" data-seg-value="ctrl+enter">Ctrl+Enter</button>
						</div>
					</div>
				</div>

				<div class="group-heading">Startup &amp; Agent Mode</div>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Agent section active on startup</div>
							<div class="setting-desc">Keep the Nodal Agent panel open automatically when opening the IDE.</div>
						</div>
						<div class="segmented" data-seg="autoOpenAgent">
							<button type="button" class="seg-btn ${p.autoOpenAgent ? 'active' : ''}" data-seg-key="autoOpenAgent" data-seg-value="visible">Active</button>
							<button type="button" class="seg-btn ${!p.autoOpenAgent ? 'active' : ''}" data-seg-key="autoOpenAgent" data-seg-value="hidden">Hidden</button>
						</div>
					</div>
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Default execution mode</div>
							<div class="setting-desc">Choose whether Nodal plans multi-step edits first or runs single-step quick edits.</div>
						</div>
						<select data-change-type="setMode">
							<option value="large" ${p.mode === 'large' ? 'selected' : ''}>Large (Plan First)</option>
							<option value="small" ${p.mode === 'small' ? 'selected' : ''}>Small (Single Step)</option>
						</select>
					</div>
				</div>
			</section>

			<!-- APPEARANCE -->
			<section class="section" id="sec-appearance">
				<h1>Appearance</h1>
				<p class="subtitle">Synchronize themes, typography, and visual styling across the IDE and Agent Mode.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Color Theme</div>
							<div class="setting-desc">Applies immediately to both the editor workbench and Nodal Agent UI.</div>
						</div>
						<select data-change-type="setTheme">
							<option value="Nodal Dark" ${p.currentTheme === 'Nodal Dark' ? 'selected' : ''}>Nodal Dark</option>
							<option value="Default Dark Modern" ${p.currentTheme === 'Default Dark Modern' ? 'selected' : ''}>Dark Modern</option>
							<option value="Dark+" ${p.currentTheme === 'Dark+' ? 'selected' : ''}>Dark+</option>
							<option value="Default Light Modern" ${p.currentTheme === 'Default Light Modern' ? 'selected' : ''}>Light Modern</option>
						</select>
					</div>
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Editor Font Size</div>
							<div class="setting-desc">Controls font size (px) in code editors and terminal previews.</div>
						</div>
						<input type="number" class="input-narrow" min="10" max="26" value="${Number(p.fontSize) || 14}" data-change-type="setFontSize" />
					</div>
				</div>
			</section>

			<!-- NOTIFICATIONS -->
			<section class="section" id="sec-notifications">
				<h1>Notifications</h1>
				<p class="subtitle">Control alerts when agent runs finish or request approval.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Task completion alerts</div>
							<div class="setting-desc">Notify when a background or multi-step agent task completes.</div>
						</div>
						<div class="segmented" data-seg="notifyComplete">
							<button type="button" class="seg-btn ${p.notifyComplete ? 'active' : ''}" data-seg-key="notifyComplete" data-seg-value="true" data-seg-bool="true">On</button>
							<button type="button" class="seg-btn ${!p.notifyComplete ? 'active' : ''}" data-seg-key="notifyComplete" data-seg-value="false" data-seg-bool="true">Off</button>
						</div>
					</div>
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Approval request alerts</div>
							<div class="setting-desc">Alert when the agent pauses to ask permission for a command or destructive action.</div>
						</div>
						<div class="segmented" data-seg="notifyApproval">
							<button type="button" class="seg-btn ${p.notifyApproval ? 'active' : ''}" data-seg-key="notifyApproval" data-seg-value="true" data-seg-bool="true">On</button>
							<button type="button" class="seg-btn ${!p.notifyApproval ? 'active' : ''}" data-seg-key="notifyApproval" data-seg-value="false" data-seg-bool="true">Off</button>
						</div>
					</div>
				</div>
			</section>

			<!-- MODELS -->
			<section class="section" id="sec-models">
				<h1>Models</h1>
				<p class="subtitle">All model calls route securely through the Nodal Cloud Gateway — no API keys are stored on this device.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Nodal Cloud Model Gateway</div>
							<div class="setting-desc"><code>${escapeHtml(p.gatewayUrl)}</code> · ${p.isLocalOverride ? 'Local development override' : 'Production gateway'}</div>
						</div>
						<div class="btn-group">
							<button type="button" class="btn-secondary" data-send-type="checkGatewayHealth">Check Health</button>
							<button type="button" class="btn-secondary" data-send-type="openGatewaySettings">Gateway URL</button>
						</div>
					</div>
				</div>
				<div class="group-heading">Available Models</div>
				<div class="card">
					${modelRosterHtml}
				</div>
			</section>

			<!-- USAGE -->
			<section class="section" id="sec-usage">
				<h1>Usage &amp; Credits</h1>
				<p class="subtitle">Track your Nodal Cloud credits and view full usage history on the web console.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Nodal Cloud Console</div>
							<div class="setting-desc">View real-time credits remaining, total credits used, model breakdown, and daily consumption graphs.</div>
						</div>
						<button type="button" class="btn-primary" data-send-type="openCredits">Open Usage Console</button>
					</div>
				</div>
			</section>

			<!-- PERMISSIONS -->
			<section class="section" id="sec-permissions">
				<h1>Permissions</h1>
				<p class="subtitle">Control what commands and edits Nodal Agent can execute automatically.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Terminal &amp; tool approval policy</div>
							<div class="setting-desc">Destructive actions (file deletes, git resets, dropping data) always require explicit confirmation.</div>
						</div>
						<select data-change-type="setApprovalMode">
							<option value="risky" ${p.approvalMode === 'risky' ? 'selected' : ''}>Ask on risky actions (Default)</option>
							<option value="always" ${p.approvalMode === 'always' ? 'selected' : ''}>Always ask before commands</option>
						</select>
					</div>
				</div>
			</section>

			<!-- BROWSER & CANVAS -->
			<section class="section" id="sec-browser">
				<h1>Browser &amp; Canvas</h1>
				<p class="subtitle">Configure the Nodal Visual Canvas, live preview proxy, and Canvas Prompt Picker defaults.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Default Canvas Layout</div>
							<div class="setting-desc">Choose how the Visual Canvas opens alongside your editor.</div>
						</div>
						<select data-change-type="setViewMode">
							<option value="split" ${p.viewMode === 'split' ? 'selected' : ''}>Split (Code + Preview)</option>
							<option value="preview" ${p.viewMode === 'preview' ? 'selected' : ''}>Preview Only</option>
							<option value="code" ${p.viewMode === 'code' ? 'selected' : ''}>Code Only</option>
						</select>
					</div>
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">Default Localhost URL</div>
							<div class="setting-desc">Used when opening Visual Canvas before a dev server port is auto-detected.</div>
						</div>
						<input type="text" class="input-url" value="${escapeHtml(p.previewUrl)}" data-change-type="setPreviewUrl" />
					</div>
				</div>
			</section>

			<!-- MEMORY -->
			<section class="section" id="sec-memory">
				<h1>Memory</h1>
				<p class="subtitle">Stored locally only (never sent to any server). Global preferences apply across workspaces; project memory lives in <code>.nodal/memory.json</code>.</p>
				<div class="group-heading group-heading-row">
					<span>Global Preferences (${p.memData.global.length})</span>
					<button type="button" class="btn-secondary" data-send-type="clearMemory" data-send-value="global">Clear Global</button>
				</div>
				<div class="card">${renderMemList(p.memData.global, 'global')}</div>

				<div class="group-heading group-heading-row">
					<span>Project Memory (${p.memData.project.length})</span>
					<button type="button" class="btn-secondary" data-send-type="clearMemory" data-send-value="project">Clear Project</button>
				</div>
				<div class="card">${renderMemList(p.memData.project, 'project')}</div>
			</section>

			<!-- ACCOUNT -->
			<section class="section" id="sec-account">
				<h1>Account</h1>
				<p class="subtitle">Manage your DACdraft sign-in session and cloud synchronization.</p>
				<div class="card">
					<div class="setting-row">
						<div class="setting-info">
							<div class="setting-title">${escapeHtml(p.displayName)}</div>
							<div class="setting-desc">${p.sessionProvider ? `Signed in via ${escapeHtml(p.sessionProvider)} · ${escapeHtml(p.displayEmail)}` : `Sign in at ${escapeHtml(p.siteUrl)} to unlock cloud models and sync credits.`}</div>
						</div>
						<div class="btn-group">
							${p.sessionProvider
								? `<button type="button" class="btn-secondary" data-send-type="openCredits">Manage Credits</button><button type="button" class="btn-danger" data-send-type="signOut">Sign Out</button>`
								: `<button type="button" class="btn-primary" data-send-type="signIn">Sign in with DACdraft</button>`}
						</div>
					</div>
				</div>
			</section>
		</div>
	</main>
</div>

<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	function send(type, value) { vscode.postMessage({ type, value }); }

	function activateTab(tabId) {
		document.querySelectorAll('.nav-item[data-tab], .account-chip[data-tab]').forEach(el => {
			el.classList.toggle('active', el.getAttribute('data-tab') === tabId);
		});
		document.querySelectorAll('.section').forEach(sec => {
			sec.classList.toggle('active', sec.id === 'sec-' + tabId);
		});
	}

	function setSeg(key, val, btn) {
		const wrap = btn.closest('.segmented');
		if (wrap) {
			wrap.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
			btn.classList.add('active');
		}
		send('setSetting', { key, value: val });
	}

	function selectModel(btn, modelId) {
		document.querySelectorAll('#sec-models [data-select-model]').forEach(b => {
			b.className = 'btn-secondary';
			b.textContent = 'Use';
		});
		btn.className = 'btn-primary';
		btn.textContent = 'Active';
		send('setModel', modelId);
	}

	document.addEventListener('click', (event) => {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;

		const tabEl = target.closest('[data-tab]');
		if (tabEl) {
			const tab = tabEl.getAttribute('data-tab');
			if (tab) activateTab(tab);
			return;
		}

		const modelBtn = target.closest('[data-select-model]');
		if (modelBtn) {
			const modelId = modelBtn.getAttribute('data-select-model');
			if (modelId) selectModel(modelBtn, modelId);
			return;
		}

		const segBtn = target.closest('[data-seg-key]');
		if (segBtn) {
			const key = segBtn.getAttribute('data-seg-key');
			const rawVal = segBtn.getAttribute('data-seg-value');
			const isBool = segBtn.getAttribute('data-seg-bool') === 'true';
			if (key && rawVal !== null) {
				setSeg(key, isBool ? rawVal === 'true' : rawVal, segBtn);
			}
			return;
		}

		const actionBtn = target.closest('[data-action]');
		if (actionBtn) {
			const action = actionBtn.getAttribute('data-action');
			const id = actionBtn.getAttribute('data-mem-id') || '';
			const scope = actionBtn.getAttribute('data-mem-scope') || 'global';
			if (action === 'editMemory') {
				send('editMemory', { id, scope, text: actionBtn.getAttribute('data-mem-text') || '' });
			} else if (action === 'deleteMemory') {
				send('deleteMemory', { id, scope });
			}
			return;
		}

		const sendBtn = target.closest('[data-send-type]');
		if (sendBtn) {
			const type = sendBtn.getAttribute('data-send-type');
			const val = sendBtn.getAttribute('data-send-value');
			if (type) send(type, val !== null ? val : undefined);
		}
	});

	document.addEventListener('change', (event) => {
		const target = event.target;
		if (!(target instanceof HTMLSelectElement || target instanceof HTMLInputElement)) return;
		const type = target.getAttribute('data-change-type');
		if (!type) return;
		if (type === 'setFontSize') {
			send(type, Number(target.value));
		} else {
			send(type, target.value);
		}
	});

	window.addEventListener('message', event => {
		const msg = event.data;
		if (msg && msg.type === 'selectTab' && msg.tab) {
			activateTab(msg.tab);
		}
	});

	activateTab(${safeStartTab});
</script>
</body>
</html>`;
}

let activeSettingsPanel: vscode.WebviewPanel | undefined;

/**
 * Opens the Nodal Settings editor tab directly (classic IDE tabbed Settings experience).
 * Users can also jump to standard VS Code General Settings from inside the tab.
 */
export async function openNodalSettingsPicker(
	context: vscode.ExtensionContext,
	authService: DacdraftAuthService,
	userMemoryStore?: UserMemoryStore,
	initialTab?: string
): Promise<void> {
	openNodalSettingsPanel(context, authService, userMemoryStore, initialTab);
}

export function openNodalSettingsPanel(
	context: vscode.ExtensionContext,
	authService: DacdraftAuthService,
	userMemoryStore?: UserMemoryStore,
	initialTab?: string
): void {
	const validTabs = new Set(['general', 'appearance', 'notifications', 'models', 'usage', 'permissions', 'browser', 'memory', 'account']);
	const startTab = (initialTab && validTabs.has(initialTab)) ? initialTab : 'general';

	if (activeSettingsPanel) {
		activeSettingsPanel.reveal(vscode.ViewColumn.Active);
		if (initialTab && validTabs.has(initialTab)) {
			void activeSettingsPanel.webview.postMessage({ type: 'selectTab', tab: startTab });
		}
		return;
	}

	const panel = vscode.window.createWebviewPanel(
		'nodal.settings',
		'Nodal Settings',
		vscode.ViewColumn.Active,
		{
			enableScripts: true,
			retainContextWhenHidden: true
		}
	);
	activeSettingsPanel = panel;

	const render = async () => {
		const session = authService.getSession();
		const config = vscode.workspace.getConfiguration('nodal');
		const wbConfig = vscode.workspace.getConfiguration();
		const endpoints = getDacdraftCloudEndpoints();

		const model = config.get<string>('agent.model', DEFAULT_NODAL_MODEL_ID);
		const mode = config.get<string>('agent.mode', 'large');
		const viewMode = config.get<string>('canvas.defaultViewMode', 'split');
		const sendShortcut = config.get<string>('agent.sendShortcut', 'enter');
		const queueBehavior = config.get<string>('agent.queueBehavior', 'queue');
		const autoOpenAgent = wbConfig.get<string>('workbench.secondarySideBar.defaultVisibility', 'visible') !== 'hidden';
		const currentTheme = wbConfig.get<string>('workbench.colorTheme', 'Nodal Dark');
		const fontSize = wbConfig.get<number>('editor.fontSize', 14);
		const notifyComplete = config.get<boolean>('notifications.taskComplete', true);
		const notifyApproval = config.get<boolean>('notifications.approvalPrompt', true);
		const approvalMode = config.get<string>('agent.approvalMode', 'risky');
		const previewUrl = config.get<string>('canvas.defaultPreviewUrl', 'http://localhost:3000');

		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const memData = userMemoryStore
			? userMemoryStore.loadAll(workspaceRoot)
			: { global: [] as UserMemoryItem[], project: [] as UserMemoryItem[] };

		const displayName = session?.displayName || session?.email?.split('@')[0] || 'Guest Account';
		const displayEmail = session?.email || 'Not signed in';

		panel.webview.html = renderNodalSettingsHtml({
			startTab,
			model,
			mode,
			viewMode,
			sendShortcut,
			queueBehavior,
			autoOpenAgent,
			currentTheme,
			fontSize,
			notifyComplete,
			notifyApproval,
			approvalMode,
			previewUrl,
			memData,
			displayName,
			displayEmail,
			sessionProvider: session?.provider,
			gatewayUrl: endpoints.agentGatewayUrl,
			isLocalOverride: endpoints.isLocalOverride,
			siteUrl: endpoints.siteUrl
		});
	};

	void render();

	const sub = authService.onDidChangeSession(() => { void render(); });
	panel.onDidDispose(() => {
		sub.dispose();
		if (activeSettingsPanel === panel) {
			activeSettingsPanel = undefined;
		}
	}, undefined, context.subscriptions);

	panel.webview.onDidReceiveMessage(async message => {
		const config = vscode.workspace.getConfiguration('nodal');
		const wbConfig = vscode.workspace.getConfiguration();
		switch (message.type) {
			case 'openGatewaySettings':
				await vscode.commands.executeCommand('workbench.action.openSettings', 'nodal.cloud');
				break;
			case 'checkGatewayHealth':
				await vscode.commands.executeCommand('nodal.checkGatewayHealth');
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
			case 'setTheme':
				await wbConfig.update('workbench.colorTheme', message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'setFontSize':
				if (typeof message.value === 'number' && message.value >= 10 && message.value <= 26) {
					await wbConfig.update('editor.fontSize', message.value, vscode.ConfigurationTarget.Global);
				}
				break;
			case 'setApprovalMode':
				await config.update('agent.approvalMode', message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'setPreviewUrl':
				if (typeof message.value === 'string' && message.value.trim()) {
					await config.update('canvas.defaultPreviewUrl', message.value.trim(), vscode.ConfigurationTarget.Global);
				}
				break;
			case 'setSetting':
				if (message.value && typeof message.value === 'object') {
					const { key, value } = message.value as { key: string; value: unknown };
					if (key === 'queueBehavior') {
						await config.update('agent.queueBehavior', value, vscode.ConfigurationTarget.Global);
					} else if (key === 'sendShortcut') {
						await config.update('agent.sendShortcut', value, vscode.ConfigurationTarget.Global);
					} else if (key === 'autoOpenAgent') {
						await wbConfig.update('workbench.secondarySideBar.defaultVisibility', value, vscode.ConfigurationTarget.Global);
					} else if (key === 'notifyComplete') {
						await config.update('notifications.taskComplete', Boolean(value), vscode.ConfigurationTarget.Global);
					} else if (key === 'notifyApproval') {
						await config.update('notifications.approvalPrompt', Boolean(value), vscode.ConfigurationTarget.Global);
					}
				}
				break;
			case 'openGeneral':
				await vscode.commands.executeCommand('workbench.action.openSettings');
				break;
		}
	});
}

function escapeHtml(text: string): string {
	return String(text ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
