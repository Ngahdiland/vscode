/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';

export type NodalUiLayoutMode = 'agentMode' | 'ideSidebar';

export const DEFAULT_PREVIEW_URL = 'http://localhost:3000';

export function escapeHtml(str: unknown): string {
	return String(str ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export function sanitizePreviewUrl(raw: unknown, fallback = DEFAULT_PREVIEW_URL): string {
	const trimmed = String(raw ?? '').trim();
	if (!trimmed) {
		return fallback;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
			return parsed.toString();
		}
	} catch {
		// Invalid URL
	}
	return fallback;
}

/**
 * Generates the unified Nodal Agent UI HTML for both:
 * - 'agentMode': Full-screen 3-pane Agent Mode (Left Rail + Center Chat + Right Utility Pane + Settings Modal + Borderless Signed-Out Gradient)
 * - 'ideSidebar': Clean IDE Mode right-hand Nodal Agent sidebar (Animated Signed-Out Gradient + Chat + Composer with Voice & Live Chat)
 */
export function renderNodalAgentUiHtml(layout: NodalUiLayoutMode, logoUri?: string, cspSource?: string): string {
	const isAgentMode = layout === 'agentMode';
	const nonce = crypto.randomBytes(16).toString('base64');
	const imgSrc = cspSource ? `${cspSource} https: data:` : 'https: data:';
	const csp = `default-src 'none'; img-src ${imgSrc}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-src http: https:;`;
	const safeLogoUri = logoUri ? escapeHtml(logoUri) : '';
	const logoImg = safeLogoUri
		? `<img src="${safeLogoUri}" alt="Nodal" class="nodal-logo-img" />`
		: `<span class="nodal-logo-mark">N</span>`;

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>Nodal Agent</title>
<style nonce="${nonce}">
:root {
	--bg: #0B0F0C;
	--surface: #121A14;
	--surface-2: #162019;
	--border: #1F2A22;
	--text: #E6EDE8;
	--muted: #8FA396;
	--accent: #22C55E;
	--accent-hover: #16A34A;
	--danger: #EF4444;
	--warn: #F59E0B;
}
* { box-sizing: border-box; }
html, body {
	margin: 0;
	padding: 0;
	width: 100%;
	height: 100%;
	background: var(--bg);
	color: var(--text);
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
	font-size: 13px;
	overflow: hidden;
}

/* --- Animated Nodal Green/Dark Gradient for Signed-Out State --- */
@keyframes nodalGradientShift {
	0% { background-position: 0% 50%; }
	50% { background-position: 100% 50%; }
	100% { background-position: 0% 50%; }
}
@keyframes nodalPulseGlow {
	0%, 100% { opacity: 0.45; transform: scale(1); }
	50% { opacity: 0.78; transform: scale(1.08); }
}
.signed-out-screen {
	position: relative;
	width: 100%;
	height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	background: linear-gradient(135deg, #070B08 0%, #0D1C12 35%, #0B0F0C 65%, #112A1A 100%);
	background-size: 260% 260%;
	animation: nodalGradientShift 12s ease infinite;
	overflow: hidden;
}
.signed-out-orb {
	position: absolute;
	width: 420px;
	height: 420px;
	border-radius: 50%;
	background: radial-gradient(circle, rgba(34, 197, 94, 0.24) 0%, rgba(22, 163, 74, 0.06) 48%, transparent 72%);
	filter: blur(28px);
	animation: nodalPulseGlow 7s ease-in-out infinite;
	pointer-events: none;
}
.signed-out-content {
	position: relative;
	z-index: 2;
	width: 100%;
	max-width: 340px;
	padding: 28px 24px;
	text-align: center;
	/* Borderless as requested for Agent Mode & clean in IDE sidebar */
	border: none;
	background: transparent;
}
.signed-out-logo {
	width: 52px;
	height: 52px;
	margin: 0 auto 14px;
	display: flex;
	align-items: center;
	justify-content: center;
}
.nodal-logo-img {
	width: 100%;
	height: 100%;
	object-fit: contain;
	border-radius: 10px;
}
.nodal-logo-mark {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
	border-radius: 10px;
	background: var(--accent);
	color: #0B0F0C;
	font-weight: 800;
	font-size: 20px;
}
.signed-out-title {
	margin: 0 0 6px;
	font-size: 22px;
	font-weight: 600;
	letter-spacing: -0.02em;
}
.signed-out-sub {
	margin: 0 0 22px;
	color: var(--muted);
	font-size: 13px;
	line-height: 1.45;
}
.auth-stack {
	display: flex;
	flex-direction: column;
	gap: 10px;
}
.btn-auth-primary {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 9px;
	width: 100%;
	padding: 10px 14px;
	border: none;
	border-radius: 8px;
	background: var(--accent);
	color: #071009;
	font-weight: 600;
	font-size: 13px;
	cursor: pointer;
}
.btn-auth-primary:hover { background: var(--accent-hover); }
.btn-auth-secondary {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 9px;
	width: 100%;
	padding: 10px 14px;
	border: 1px solid rgba(230, 237, 232, 0.16);
	border-radius: 8px;
	background: rgba(18, 26, 20, 0.72);
	color: var(--text);
	font-weight: 500;
	font-size: 13px;
	cursor: pointer;
}
.btn-auth-secondary:hover { border-color: var(--accent); }
.signed-out-footer {
	margin-top: 16px;
}
.link-muted {
	background: transparent;
	border: none;
	color: var(--muted);
	font-size: 12px;
	cursor: pointer;
	text-decoration: underline;
}
.link-muted:hover { color: var(--text); }

/* --- Main Workspace Layout --- */
.app-shell {
	display: flex;
	width: 100%;
	height: 100%;
	overflow: hidden;
}

/* Left Rail (Agent Mode only) */
.left-rail {
	width: 240px;
	min-width: 240px;
	background: #0D130F;
	border-right: 1px solid var(--border);
	display: flex;
	flex-direction: column;
	padding: 10px;
	gap: 10px;
}
.left-rail.collapsed { display: none; }
.rail-top {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 2px 4px;
}
.rail-brand {
	display: flex;
	align-items: center;
	gap: 8px;
	font-weight: 600;
	font-size: 14px;
}
.rail-brand-icon {
	width: 22px;
	height: 22px;
}
.rail-nav-btn {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 7px 10px;
	border: 1px solid transparent;
	border-radius: 7px;
	background: transparent;
	color: var(--text);
	font-size: 13px;
	cursor: pointer;
	text-align: left;
}
.rail-nav-btn:hover { background: var(--surface); }
.rail-nav-btn.primary {
	background: var(--surface);
	border-color: var(--border);
}
.rail-section-label {
	font-size: 11px;
	color: var(--muted);
	text-transform: uppercase;
	letter-spacing: 0.05em;
	padding: 6px 8px 2px;
}
.conv-list {
	flex: 1;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 2px;
}
.conv-item {
	padding: 7px 10px;
	border-radius: 6px;
	border: none;
	background: transparent;
	color: var(--muted);
	text-align: left;
	cursor: pointer;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	font-size: 12.5px;
}
.conv-item:hover { background: var(--surface); color: var(--text); }
.conv-item.active { background: var(--surface-2); color: var(--text); font-weight: 500; }
.rail-footer {
	border-top: 1px solid var(--border);
	padding-top: 8px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

/* Center Chat Column */
.center-col {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	background: var(--bg);
}
.top-bar {
	height: 44px;
	min-height: 44px;
	padding: 0 12px;
	border-bottom: 1px solid var(--border);
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}
.top-bar-left {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}
.top-bar-title {
	font-weight: 600;
	font-size: 13px;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.top-bar-actions {
	display: flex;
	align-items: center;
	gap: 6px;
}
.pill-btn {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 5px 10px;
	border-radius: 6px;
	border: 1px solid var(--border);
	background: var(--surface);
	color: var(--text);
	font-size: 12px;
	font-weight: 500;
	cursor: pointer;
}
.pill-btn:hover { border-color: var(--accent); }
.pill-btn.green {
	background: var(--accent);
	border-color: var(--accent);
	color: #071009;
	font-weight: 600;
}
.icon-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 28px;
	height: 28px;
	border-radius: 6px;
	border: 1px solid transparent;
	background: transparent;
	color: var(--muted);
	cursor: pointer;
}
.icon-btn:hover { background: var(--surface); color: var(--text); }
.icon-btn.active { background: var(--surface-2); color: var(--accent); border-color: var(--border); }

/* Messages & Cards */
.chat-scroll {
	flex: 1;
	overflow-y: auto;
	padding: 14px 16px;
	display: flex;
	flex-direction: column;
	gap: 12px;
}
.empty-state {
	margin: auto;
	text-align: center;
	max-width: 360px;
	color: var(--muted);
}
.empty-state h2 {
	margin: 0 0 6px;
	color: var(--text);
	font-size: 16px;
}
.msg-user {
	align-self: flex-end;
	max-width: 85%;
	padding: 9px 13px;
	border-radius: 10px;
	background: var(--surface-2);
	border: 1px solid var(--border);
	white-space: pre-wrap;
	line-height: 1.45;
}
.msg-assistant {
	align-self: stretch;
	display: flex;
	flex-direction: column;
	gap: 6px;
	line-height: 1.5;
}
.msg-body {
	white-space: pre-wrap;
	word-break: break-word;
}
.narration-list {
	display: flex;
	flex-direction: column;
	gap: 3px;
	font-size: 12px;
	color: var(--muted);
	border-left: 2px solid var(--border);
	padding-left: 10px;
}
.changed-bar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 7px 10px;
	border-radius: 7px;
	background: var(--surface);
	border: 1px solid var(--border);
	font-size: 12px;
}

/* Progress Checklist Card (Image 4 Box 6) */
.checklist-card {
	border: 1px solid var(--border);
	background: var(--surface);
	border-radius: 9px;
	padding: 10px 12px;
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.checklist-row {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 12.5px;
}
.dot {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	background: var(--border);
	flex-shrink: 0;
}
.dot.done { background: var(--accent); }
.dot.in_progress { background: var(--warn); }

/* Inline Permission Card (Image 4 Box 5) */
.perm-card {
	border: 1px solid rgba(34, 197, 94, 0.4);
	background: #101A13;
	border-radius: 10px;
	padding: 12px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.perm-title { font-weight: 600; font-size: 13px; }
.perm-detail {
	font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
	font-size: 12px;
	padding: 6px 8px;
	border-radius: 6px;
	background: var(--bg);
	border: 1px solid var(--border);
	color: var(--text);
}
.perm-options {
	display: flex;
	flex-direction: column;
	gap: 5px;
}
.perm-opt {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 7px 10px;
	border-radius: 6px;
	border: 1px solid var(--border);
	background: var(--surface);
	color: var(--text);
	cursor: pointer;
	text-align: left;
	font-size: 12.5px;
}
.perm-opt:hover { border-color: var(--accent); }

/* Composer (Image 4 Box 4 / Image 5 Box 4) */
.composer-wrap {
	padding: 10px 14px 12px;
	border-top: 1px solid var(--border);
}
.composer-box {
	border: 1px solid var(--border);
	background: var(--surface);
	border-radius: 10px;
	padding: 8px 10px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.composer-box:focus-within { border-color: rgba(34, 197, 94, 0.55); }
.composer-input {
	width: 100%;
	min-height: 36px;
	max-height: 120px;
	resize: none;
	border: none;
	background: transparent;
	color: var(--text);
	font-family: inherit;
	font-size: 13px;
	outline: none;
}
.composer-toolbar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 6px;
}
.composer-left, .composer-right {
	display: flex;
	align-items: center;
	gap: 5px;
}
.model-select {
	background: var(--bg);
	color: var(--text);
	border: 1px solid var(--border);
	border-radius: 6px;
	padding: 3px 7px;
	font-size: 11.5px;
	outline: none;
	max-width: 150px;
}
.send-btn {
	width: 28px;
	height: 28px;
	border-radius: 7px;
	border: none;
	background: var(--accent);
	color: #071009;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	cursor: pointer;
}
.send-btn.stop { background: var(--danger); color: #fff; }

/* Right Utility Pane (Agent Mode — Image 2 Box 1 / Image 3 Box 1 & 2 / Image 4 Box 3) */
.right-pane {
	width: 42%;
	min-width: 300px;
	max-width: 640px;
	border-left: 1px solid var(--border);
	background: #0D120E;
	display: flex;
	flex-direction: column;
}
.right-pane.hidden { display: none; }
.right-tabs {
	height: 44px;
	min-height: 44px;
	border-bottom: 1px solid var(--border);
	display: flex;
	align-items: center;
	gap: 4px;
	padding: 0 10px;
	overflow-x: auto;
}
.right-tab {
	padding: 5px 9px;
	border-radius: 6px;
	border: none;
	background: transparent;
	color: var(--muted);
	font-size: 12px;
	cursor: pointer;
	white-space: nowrap;
}
.right-tab:hover { color: var(--text); background: var(--surface); }
.right-tab.active { background: var(--surface-2); color: var(--accent); font-weight: 600; }
.right-content {
	flex: 1;
	overflow-y: auto;
	padding: 12px;
	display: flex;
	flex-direction: column;
	gap: 10px;
}
.overview-item {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 9px 11px;
	border-radius: 7px;
	border: 1px solid var(--border);
	background: var(--surface);
	color: var(--text);
	cursor: pointer;
	font-size: 13px;
}
.overview-item:hover { border-color: var(--accent); }
.terminal-log {
	flex: 1;
	background: #070A08;
	border: 1px solid var(--border);
	border-radius: 7px;
	padding: 10px;
	font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
	font-size: 12px;
	white-space: pre-wrap;
	overflow-y: auto;
	min-height: 220px;
}
.terminal-form {
	display: flex;
	gap: 6px;
}
.text-input {
	flex: 1;
	padding: 7px 10px;
	border-radius: 6px;
	border: 1px solid var(--border);
	background: var(--surface);
	color: var(--text);
	font-size: 12.5px;
	outline: none;
}
.diff-block {
	background: #070A08;
	border: 1px solid var(--border);
	border-radius: 7px;
	padding: 8px;
	font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
	font-size: 11.5px;
	white-space: pre-wrap;
	overflow-x: auto;
}
.preview-frame {
	width: 100%;
	flex: 1;
	min-height: 360px;
	border: 1px solid var(--border);
	border-radius: 7px;
	background: #fff;
}

/* Settings Modal Pop-up (Image 1) */
.modal-backdrop {
	position: fixed;
	inset: 0;
	background: rgba(5, 8, 6, 0.72);
	backdrop-filter: blur(4px);
	display: none;
	align-items: center;
	justify-content: center;
	z-index: 50;
	padding: 20px;
}
.modal-backdrop.open { display: flex; }
.settings-modal {
	width: 100%;
	max-width: 760px;
	height: 520px;
	max-height: 88vh;
	background: #0F1511;
	border: 1px solid var(--border);
	border-radius: 12px;
	display: flex;
	overflow: hidden;
	box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
}
.modal-nav {
	width: 200px;
	background: #0B100C;
	border-right: 1px solid var(--border);
	padding: 14px 10px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}
.modal-nav-item {
	padding: 8px 10px;
	border-radius: 6px;
	border: none;
	background: transparent;
	color: var(--muted);
	text-align: left;
	cursor: pointer;
	font-size: 13px;
}
.modal-nav-item:hover { color: var(--text); background: var(--surface); }
.modal-nav-item.active { color: var(--text); background: var(--surface-2); font-weight: 600; }
.modal-user {
	margin-top: auto;
	padding-top: 10px;
	border-top: 1px solid var(--border);
	font-size: 12px;
}
.modal-body {
	flex: 1;
	padding: 20px 24px;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 16px;
}
.modal-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}
.layout-cards {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 10px;
}
.layout-card {
	padding: 12px;
	border-radius: 8px;
	border: 1px solid var(--border);
	background: var(--surface);
	color: var(--text);
	text-align: left;
	cursor: pointer;
}
.layout-card.active, .layout-card:hover { border-color: var(--accent); }
.setting-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 10px 12px;
	border-radius: 8px;
	border: 1px solid var(--border);
	background: var(--surface);
	gap: 12px;
}
#root { width: 100%; height: 100%; }
.u-loading { padding: 20px; color: var(--muted); }
.u-muted { color: var(--muted); }
.u-muted-sm { font-size: 12px; color: var(--muted); }
.u-muted-xs { font-size: 11.5px; color: var(--muted); }
.u-muted-xxs { font-size: 11px; color: var(--muted); }
.u-muted-ellipsis { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
.u-bold { font-weight: 600; }
.u-bold-mb4 { font-weight: 600; margin-bottom: 4px; }
.u-bold-mb8 { font-weight: 600; margin-bottom: 8px; }
.u-col-gap4 { display: flex; flex-direction: column; gap: 4px; }
.u-row-gap6 { display: flex; gap: 6px; }
.u-diff-title { font-weight: 600; font-size: 12px; }
.u-diff-step { color: var(--muted); font-weight: 400; }
.u-file-item { padding: 6px 9px; font-size: 12px; }
.u-tpl-item { flex-direction: column; align-items: flex-start; gap: 4px; }
.u-modal-title { margin: 0; font-size: 17px; }
.u-modal-section { font-size: 11px; color: var(--muted); padding: 4px 10px 6px; text-transform: uppercase; }
.u-right { text-align: right; }
.u-credits-val { font-size: 18px; font-weight: 700; color: var(--accent); }
.u-btn-danger { border-color: rgba(239,68,68,0.5); color: #FCA5A5; }
.u-nodal-badge { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; cursor: default; }
.u-nodal-dot { width: 7px; height: 7px; border-radius: 50%; background: #22C55E; display: inline-block; }
</style>
</head>
<body>
<div id="root"></div>

<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const LAYOUT_MODE = ${JSON.stringify(layout)};
const IS_AGENT_MODE = ${isAgentMode ? 'true' : 'false'};
const LOGO_HTML = ${JSON.stringify(logoImg)};
const DEFAULT_PREVIEW_URL = ${JSON.stringify(DEFAULT_PREVIEW_URL)};

let state = null;
let leftRailOpen = true;
let rightPaneOpen = IS_AGENT_MODE;
let rightTab = 'overview';
let settingsOpen = false;
let settingsTab = 'general';
let workspaceFiles = [];
let templatesList = [];
let terminalHistory = 'Nodal Terminal ready. Run a command inside your project folder.\\n';
let previewUrl = DEFAULT_PREVIEW_URL;

function esc(str) {
	return String(str ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function sanitizePreviewUrl(raw) {
	const trimmed = String(raw ?? '').trim();
	if (!trimmed) return DEFAULT_PREVIEW_URL;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
			return parsed.toString();
		}
	} catch {
		// Invalid URL
	}
	return DEFAULT_PREVIEW_URL;
}

function renderSignedOut() {
	return \`
		<div class="signed-out-screen">
			<div class="signed-out-orb"></div>
			<div class="signed-out-content">
				<div class="signed-out-logo">\${LOGO_HTML}</div>
				<h1 class="signed-out-title">Nodal</h1>
				<p class="signed-out-sub">Sign in to continue building with Nodal Agent, Visual Canvas, and Template Store.</p>
				<div class="auth-stack">
					<button class="btn-auth-primary" data-action="signInDirect" data-provider="github">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2.02c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.06 11.06 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>
						Continue with GitHub
					</button>
					<button class="btn-auth-secondary" data-action="signInDirect" data-provider="email">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>
						Continue with Email
					</button>
				</div>
				\${IS_AGENT_MODE ? '<div class="signed-out-footer"><button class="link-muted" data-action="post" data-type="openIde">Return to IDE Mode</button></div>' : ''}
			</div>
		</div>
	\`;
}

function renderRightPaneContent() {
	if (rightTab === 'overview') {
		return \`
			<div class="overview-item" data-action="openRightTab" data-tab="review"><span>Review Changes</span><span class="u-muted">\${state.diffs.length}</span></div>
			<div class="overview-item" data-action="openRightTab" data-tab="files"><span>Files</span><span class="u-muted">Open</span></div>
			<div class="overview-item" data-action="openRightTab" data-tab="terminal"><span>Terminal</span><span class="u-muted">Shell</span></div>
			<div class="overview-item" data-action="openRightTab" data-tab="browser"><span>Browser &amp; Visual Canvas</span><span class="u-muted">Preview</span></div>
			<div class="overview-item" data-action="openRightTab" data-tab="templates"><span>Template Store</span><span class="u-muted">Browse</span></div>
		\`;
	}
	if (rightTab === 'review') {
		if (!state.diffs.length) {
			return '<div class="u-muted">No file changes recorded in this session yet.</div>';
		}
		return state.diffs.map(d => \`
			<div class="u-col-gap4">
				<div class="u-diff-title">\${esc(d.path)} <span class="u-diff-step">(\${esc(d.stepTitle)})</span></div>
				<div class="diff-block">\${esc(d.diff || '(updated)')}</div>
			</div>
		\`).join('');
	}
	if (rightTab === 'files') {
		if (!workspaceFiles.length) {
			return '<div class="u-muted">No workspace files loaded. <button class="pill-btn" data-action="post" data-type="listWorkspaceFiles">Refresh</button></div>';
		}
		return workspaceFiles.map(f => \`
			<button class="overview-item u-file-item" data-action="openWorkspaceFile" data-path="\${esc(f)}">\${esc(f)}</button>
		\`).join('');
	}
	if (rightTab === 'terminal') {
		return \`
			<div class="terminal-log" id="termLog">\${esc(terminalHistory)}</div>
			<form class="terminal-form" data-form="terminal">
				<input id="termInput" class="text-input" placeholder="Run command in workspace (e.g. git status)" />
				<button type="submit" class="pill-btn green">Run</button>
			</form>
		\`;
	}
	if (rightTab === 'browser') {
		const safeUrl = sanitizePreviewUrl(previewUrl);
		return \`
			<form class="terminal-form" data-form="previewUrl">
				<input id="previewUrlInput" class="text-input" value="\${esc(safeUrl)}" />
				<button type="submit" class="pill-btn">Go</button>
			</form>
			<iframe class="preview-frame" src="\${esc(safeUrl)}"></iframe>
		\`;
	}
	if (rightTab === 'templates') {
		if (!templatesList.length) {
			return '<div class="u-muted">No published templates in the store yet. <button class="pill-btn" data-action="post" data-type="loadTemplates">Refresh</button></div>';
		}
		return templatesList.map(t => \`
			<div class="overview-item u-tpl-item">
				<strong>\${esc(t.title)}</strong>
				<span class="u-muted-xs">\${esc(t.category)} · \${esc(t.framework)} · Owner: \${esc(t.owner)} (\${esc(t.licence)})</span>
			</div>
		\`).join('');
	}
	return '';
}

function renderSettingsModal() {
	if (!settingsOpen || !state) return '';
	let body = '';
	if (settingsTab === 'general') {
		body = \`
			<div class="modal-header">
				<h2 class="u-modal-title">General</h2>
				<button class="icon-btn" data-action="toggleSettings" data-open="false">X</button>
			</div>
			<div>
				<div class="u-bold-mb8">Interface Layout</div>
				<div class="layout-cards">
					<button class="layout-card \${IS_AGENT_MODE ? 'active' : ''}" data-action="post" data-type="openAgentMode">
						<div class="u-bold-mb4">Agent Mode</div>
						<div class="u-muted-sm">Focused 3-pane agent workspace with live chat, progress, and right utility drawer.</div>
					</button>
					<button class="layout-card \${!IS_AGENT_MODE ? 'active' : ''}" data-action="post" data-type="openIde">
						<div class="u-bold-mb4">IDE Mode</div>
						<div class="u-muted-sm">Full code editor with file explorer, extensions, and right-hand Nodal Agent sidebar.</div>
					</button>
				</div>
			</div>
			<div class="setting-row">
				<div>
					<div class="u-bold">Execution Mode</div>
					<div class="u-muted-sm">Large mode plans before editing; Small mode runs direct fixes.</div>
				</div>
				<select class="model-select" data-change="setMode">
					<option value="large" \${state.mode === 'large' ? 'selected' : ''}>Large (Plan First)</option>
					<option value="small" \${state.mode === 'small' ? 'selected' : ''}>Small (Direct)</option>
				</select>
			</div>
			<div class="setting-row">
				<div>
					<div class="u-bold">VS Code General Settings</div>
					<div class="u-muted-sm">Open editor font, keybindings, and theme preferences.</div>
				</div>
				<button class="pill-btn" data-action="post" data-type="openGeneralSettings">Open General</button>
			</div>
		\`;
	} else if (settingsTab === 'models') {
		body = \`
			<div class="modal-header">
				<h2 class="u-modal-title">Models</h2>
				<button class="icon-btn" data-action="toggleSettings" data-open="false">X</button>
			</div>
			\${state.models.map(m => \`
				<div class="setting-row">
					<div>
						<div class="u-bold">\${esc(m.label)}</div>
						<div class="u-muted-sm">\${esc(m.bestFor)}</div>
					</div>
					<button class="pill-btn \${state.model === m.id ? 'green' : ''}" data-action="setModel" data-model="\${esc(m.id)}">
						\${state.model === m.id ? 'Active' : 'Select'}
					</button>
				</div>
			\`).join('')}
		\`;
	} else {
		body = \`
			<div class="modal-header">
				<h2 class="u-modal-title">Account &amp; Credits</h2>
				<button class="icon-btn" data-action="toggleSettings" data-open="false">X</button>
			</div>
			<div class="setting-row">
				<div>
					<div class="u-bold">\${esc(state.session.name)}</div>
					<div class="u-muted-sm">\${esc(state.session.email)} (\${esc(state.session.provider)})</div>
				</div>
				<div class="u-right">
					<div class="u-muted-xxs">AI Credits</div>
					<div class="u-credits-val">\${esc(state.session.credits ?? '—')}</div>
				</div>
			</div>
			<div>
				<button class="pill-btn u-btn-danger" data-action="post" data-type="signOut">Sign Out</button>
			</div>
		\`;
	}

	return \`
		<div class="modal-backdrop open" data-action="closeSettingsBackdrop">
			<div class="settings-modal">
				<div class="modal-nav">
					<div class="u-modal-section">Settings</div>
					<button class="modal-nav-item \${settingsTab==='general'?'active':''}" data-action="setSettingsTab" data-settings-tab="general">General</button>
					<button class="modal-nav-item \${settingsTab==='models'?'active':''}" data-action="setSettingsTab" data-settings-tab="models">Models</button>
					<button class="modal-nav-item \${settingsTab==='account'?'active':''}" data-action="setSettingsTab" data-settings-tab="account">Account &amp; Credits</button>
					<div class="modal-user">
						<div class="u-bold">\${esc(state.session.name)}</div>
						<div class="u-muted-ellipsis">\${esc(state.session.email)}</div>
					</div>
				</div>
				<div class="modal-body">\${body}</div>
			</div>
		</div>
	\`;
}

function render() {
	const root = document.getElementById('root');
	if (!state) {
		root.innerHTML = '<div class="u-loading">Loading Nodal Agent...</div>';
		return;
	}
	if (!state.session) {
		root.innerHTML = renderSignedOut();
		return;
	}

	const conv = state.activeConversation;
	const msgsHtml = conv.messages.length === 0
		? \`<div class="empty-state"><h2>Nodal Agent</h2><p>Ask anything, highlight an element in Visual Canvas, or use voice to start building.</p></div>\`
		: conv.messages.map(m => {
			if (m.role === 'user') {
				return \`<div class="msg-user">\${esc(m.content)}</div>\`;
			}
			const narr = (m.narration && m.narration.length)
				? \`<div class="narration-list">\${m.narration.map(n => \`<div>\${esc(n)}</div>\`).join('')}</div>\`
				: '';
			const changed = (m.modifiedFiles && m.modifiedFiles.length)
				? \`<div class="changed-bar">
					<span>\${m.modifiedFiles.length} file(s) changed</span>
					<div class="u-row-gap6">
						\${IS_AGENT_MODE ? '<button class="pill-btn" data-action="openRightTab" data-tab="review">Review</button>' : ''}
						<button class="pill-btn" data-action="undoRun" data-run-id="\${esc(m.runId || '')}">Undo</button>
					</div>
				</div>\`
				: '';
			return \`<div class="msg-assistant">\${narr}<div class="msg-body" data-msg-id="\${esc(m.id)}">\${esc(m.content || (state.isRunning ? 'Thinking...' : ''))}</div>\${changed}</div>\`;
		}).join('');

	const checklistHtml = state.checklist && state.checklist.length
		? \`<div class="checklist-card">\${state.checklist.map(s => \`<div class="checklist-row"><span class="dot \${esc(s.status)}"></span><span>\${esc(s.title)}</span></div>\`).join('')}</div>\`
		: '';

	const permHtml = state.pendingPermission
		? \`<div class="perm-card">
			<div class="perm-title">\${esc(state.pendingPermission.title)}</div>
			<div class="perm-detail">\${esc(state.pendingPermission.detail)}</div>
			<div class="perm-options">
				<button class="perm-opt" data-action="permissionDecision" data-decision="once">1. Yes, allow this time</button>
				<button class="perm-opt" data-action="permissionDecision" data-decision="session">2. Yes, always allow in this conversation</button>
				<button class="perm-opt" data-action="permissionDecision" data-decision="deny">3. No, cancel this step</button>
			</div>
		</div>\`
		: '';

	const leftRailHtml = IS_AGENT_MODE ? \`
		<aside class="left-rail \${leftRailOpen ? '' : 'collapsed'}">
			<div class="rail-top">
				<div class="rail-brand"><span class="rail-brand-icon">\${LOGO_HTML}</span> Nodal</div>
				<button class="icon-btn" title="Toggle sidebar" data-action="setLeftRail" data-open="false">
					<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
				</button>
			</div>
			<button class="rail-nav-btn primary" data-action="post" data-type="newConversation">+ New Conversation</button>
			<button class="rail-nav-btn" data-action="openRightTab" data-tab="templates">Template Store</button>
			<button class="rail-nav-btn" data-action="post" data-type="openExtensions">Plugins</button>
			<div class="rail-section-label">Conversations</div>
			<div class="conv-list">
				\${state.conversations.map(c => \`<button class="conv-item \${c.id===conv.id?'active':''}" data-action="selectConversation" data-conv-id="\${esc(c.id)}">\${esc(c.title)}</button>\`).join('')}
			</div>
			<div class="rail-footer">
				<button class="rail-nav-btn" data-action="toggleSettings" data-open="true">Settings</button>
			</div>
		</aside>
	\` : '';

	const rightPaneHtml = IS_AGENT_MODE ? \`
		<aside class="right-pane \${rightPaneOpen ? '' : 'hidden'}">
			<div class="right-tabs">
				<button class="right-tab \${rightTab==='overview'?'active':''}" data-action="openRightTab" data-tab="overview">Overview</button>
				<button class="right-tab \${rightTab==='review'?'active':''}" data-action="openRightTab" data-tab="review">Review</button>
				<button class="right-tab \${rightTab==='files'?'active':''}" data-action="openRightTab" data-tab="files">Files</button>
				<button class="right-tab \${rightTab==='terminal'?'active':''}" data-action="openRightTab" data-tab="terminal">Terminal</button>
				<button class="right-tab \${rightTab==='browser'?'active':''}" data-action="openRightTab" data-tab="browser">Browser</button>
				<button class="right-tab \${rightTab==='templates'?'active':''}" data-action="openRightTab" data-tab="templates">Templates</button>
			</div>
			<div class="right-content">\${renderRightPaneContent()}</div>
		</aside>
	\` : '';

	root.innerHTML = \`
		<div class="app-shell">
			\${leftRailHtml}
			<section class="center-col">
				<header class="top-bar">
					<div class="top-bar-left">
						\${IS_AGENT_MODE && !leftRailOpen ? '<button class="icon-btn" data-action="setLeftRail" data-open="true">=</button>' : ''}
						<span class="top-bar-title">\${esc(state.workspaceName)} / \${esc(conv.title)}</span>
					</div>
					<div class="top-bar-actions">
						\${IS_AGENT_MODE
							? '<button class="pill-btn" data-action="post" data-type="openIde">Open IDE</button><button class="icon-btn ' + (rightPaneOpen ? 'active' : '') + '" title="Toggle Right Pane" data-action="toggleRightPane"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/></svg></button>'
							: '<button class="pill-btn" data-action="post" data-type="newConversation">+</button><button class="pill-btn" data-action="post" data-type="openAgentMode">Agent Mode</button><button class="icon-btn" title="Nodal Settings" data-action="toggleSettings" data-open="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>'
						}
					</div>
				</header>

				<div class="chat-scroll" id="chatScroll">
					\${checklistHtml}
					\${msgsHtml}
					\${permHtml}
				</div>

				<div class="composer-wrap">
					<div class="composer-box">
						<textarea id="promptInput" class="composer-input" rows="2" placeholder="Ask anything, @ to mention, / for actions"></textarea>
						<div class="composer-toolbar">
							<div class="composer-left">
								<span class="model-select u-nodal-badge" title="Nodal automatically routes and switches across available providers (Gemini, Groq, Mistral, OpenRouter)">
									<span class="u-nodal-dot"></span>
									Nodal
								</span>
							</div>
							<div class="composer-right">
								<button class="icon-btn" title="Voice Record to Text" data-action="post" data-type="voiceDictate">
									<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
								</button>
								<button class="icon-btn" title="Live Voice Chat" data-action="post" data-type="liveVoiceChat">
									<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>
								</button>
								\${state.isRunning
									? '<button class="send-btn stop" title="Stop" data-action="post" data-type="stopRun"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg></button>'
									: '<button class="send-btn" title="Send" data-action="sendPrompt"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></button>'
								}
							</div>
						</div>
					</div>
				</div>
			</section>
			\${rightPaneHtml}
		</div>
		\${renderSettingsModal()}
	\`;

	const scrollEl = document.getElementById('chatScroll');
	if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
}

function post(msg) { vscode.postMessage(msg); }
function signInDirect(provider) { post({ type: 'signInDirect', provider }); }
function toggleSettings(open) { settingsOpen = open; render(); }
function setSettingsTab(tab) { settingsTab = tab; render(); }
function openRightTab(tab) {
	rightPaneOpen = true;
	rightTab = tab;
	if (tab === 'files') post({ type: 'listWorkspaceFiles' });
	if (tab === 'templates') post({ type: 'loadTemplates' });
	render();
}
function sendPrompt() {
	const el = document.getElementById('promptInput');
	if (!el) return;
	const text = el.value.trim();
	if (!text) return;
	el.value = '';
	post({ type: 'sendPrompt', prompt: text });
}
function submitTerminal() {
	const el = document.getElementById('termInput');
	if (!el || !el.value.trim()) return;
	const cmd = el.value.trim();
	el.value = '';
	terminalHistory += '$ ' + cmd + '\\n';
	render();
	post({ type: 'runTerminalCommand', command: cmd });
}
function updatePreviewUrl() {
	const el = document.getElementById('previewUrlInput');
	if (el && el.value.trim()) {
		previewUrl = sanitizePreviewUrl(el.value.trim());
		render();
	}
}

const rootEl = document.getElementById('root');
if (rootEl) {
	rootEl.addEventListener('click', event => {
		const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
		if (!target) return;
		const action = target.getAttribute('data-action');
		if (action === 'closeSettingsBackdrop') {
			if (event.target === target) toggleSettings(false);
			return;
		}
		switch (action) {
			case 'signInDirect':
				signInDirect(target.getAttribute('data-provider') || 'github');
				break;
			case 'openRightTab':
				openRightTab(target.getAttribute('data-tab') || 'overview');
				break;
			case 'openWorkspaceFile':
				post({ type: 'openWorkspaceFile', path: target.getAttribute('data-path') || '' });
				break;
			case 'toggleSettings':
				toggleSettings(target.getAttribute('data-open') === 'true');
				break;
			case 'setSettingsTab':
				setSettingsTab(target.getAttribute('data-settings-tab') || 'general');
				break;
			case 'setModel':
				post({ type: 'setModel', model: target.getAttribute('data-model') || '' });
				break;
			case 'undoRun':
				post({ type: 'undoRun', runId: target.getAttribute('data-run-id') || '' });
				break;
			case 'permissionDecision':
				post({ type: 'permissionDecision', decision: target.getAttribute('data-decision') || 'deny' });
				break;
			case 'setLeftRail':
				leftRailOpen = target.getAttribute('data-open') === 'true';
				render();
				break;
			case 'toggleRightPane':
				rightPaneOpen = !rightPaneOpen;
				render();
				break;
			case 'selectConversation':
				post({ type: 'selectConversation', id: target.getAttribute('data-conv-id') || '' });
				break;
			case 'sendPrompt':
				sendPrompt();
				break;
			case 'post': {
				const type = target.getAttribute('data-type');
				if (type) post({ type });
				break;
			}
		}
	});

	rootEl.addEventListener('submit', event => {
		const form = event.target instanceof HTMLFormElement ? event.target : null;
		if (!form) return;
		const formType = form.getAttribute('data-form');
		if (formType === 'terminal') {
			event.preventDefault();
			submitTerminal();
		} else if (formType === 'previewUrl') {
			event.preventDefault();
			updatePreviewUrl();
		}
	});

	rootEl.addEventListener('change', event => {
		const target = event.target instanceof HTMLSelectElement ? event.target : null;
		if (!target) return;
		if (target.getAttribute('data-change') === 'setMode') {
			post({ type: 'setMode', mode: target.value });
		}
	});

	rootEl.addEventListener('keydown', event => {
		const target = event.target;
		if (target instanceof HTMLTextAreaElement && target.id === 'promptInput') {
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				sendPrompt();
			}
		}
	});
}

window.addEventListener('message', event => {
	const msg = event.data;
	if (!msg || typeof msg !== 'object') return;
	if (msg.type === 'state') {
		state = msg;
		render();
	} else if (msg.type === 'streamDelta') {
		const nodes = document.querySelectorAll('[data-msg-id]');
		const targetId = String(msg.messageId ?? '');
		for (const el of nodes) {
			if (el.getAttribute('data-msg-id') === targetId) {
				el.textContent += msg.delta;
				const scrollEl = document.getElementById('chatScroll');
				if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
				break;
			}
		}
	} else if (msg.type === 'workspaceFiles') {
		workspaceFiles = msg.files || [];
		render();
	} else if (msg.type === 'templatesData') {
		templatesList = msg.templates || [];
		render();
	} else if (msg.type === 'terminalOutput') {
		terminalHistory += msg.output + '\\n\\n';
		render();
	}
});

post({ type: 'ready' });
</script>
</body>
</html>`;
}
