/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { NodalCanvasPanel } from './canvasPanel';

const SHARED_STYLE = `
	body { font-family: var(--vscode-font-family); color: #E6EDE8; background: transparent; padding: 12px; margin: 0; font-size: 12px; }
	.card { background: #121A14; border: 1px solid #1F2A22; border-radius: 8px; padding: 12px; margin-bottom: 12px; }
	.btn-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
	button { display: inline-flex; align-items: center; gap: 6px; background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 7px 11px; font-weight: 600; cursor: pointer; font-size: 12px; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
	p.explain { color: #8FA396; font-size: 11.5px; line-height: 1.45; margin: 4px 0 0 0; }
	.badge { display: inline-block; padding: 2px 6px; border-radius: 4px; background: #1F2A22; color: #22C55E; font-size: 10.5px; font-weight: 600; }
	textarea { width: 100%; min-height: 68px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 12px; resize: vertical; box-sizing: border-box; }
`;

/**
 * Plan-first, permission-gated Nodal Agent sidebar view.
 */
export class NodalAgentViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.agentView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${SHARED_STYLE}</style></head>
<body>
	<div class="card">
		<div class="btn-row">
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><polygon points="12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9 12 2"/></svg>
			<strong>Nodal Agent</strong>
			<span class="badge">Plan First</span>
		</div>
		<textarea id="prompt" placeholder="Describe what you want Nodal to plan and build..."></textarea>
		<div class="btn-row" style="margin-top:8px;">
			<button onclick="submitPrompt()">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
				Draft Plan
			</button>
			<button class="secondary" onclick="send('switchMode')">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
				Switch Mode
			</button>
		</div>
		<p class="explain">Before editing files or running commands, Nodal drafts an implementation plan for your approval, tracks every step on a live checklist, and asks permission before accessing external CLIs or services.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
			<button class="secondary" onclick="send('openSettings')">Settings</button>
		</div>
		<p class="explain">Choose between Nodal Settings (account, AI credits, models, and preference rules) and General Settings (editor themes, fonts, and shortcuts).</p>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(type, value) { vscode.postMessage({ type, value }); }
		function submitPrompt() {
			const el = document.getElementById('prompt');
			if (!el.value.trim()) return;
			send('draftPlan', el.value.trim());
			el.value = '';
		}
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(async message => {
			if (message.type === 'openSettings') {
				await vscode.commands.executeCommand('nodal.openSettings');
			} else if (message.type === 'switchMode') {
				await vscode.commands.executeCommand('nodal.switchMode');
			} else if (message.type === 'draftPlan') {
				void vscode.window.showInformationMessage(`Nodal Agent queued plan request: "${String(message.value ?? '')}"`);
			}
		});
	}
}

/**
 * Icon-first Canvas and Preview controls with explanatory paragraphs underneath each action.
 */
export class NodalCanvasControlsViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.canvasControlsView';

	constructor(private readonly context: vscode.ExtensionContext) { }

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${SHARED_STYLE}</style></head>
<body>
	<div class="card">
		<div class="btn-row">
			<button onclick="send('split')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
				Split Canvas
			</button>
		</div>
		<p class="explain">Opens your code editor alongside the live preview so you can inspect edits in real time without switching to an external browser.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button class="secondary" onclick="send('preview')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="12" cy="12" r="3"/></svg>
				Full Preview
			</button>
		</div>
		<p class="explain">Maximizes the built-in preview screen and gives one-click access to the Canvas Edit toggle for direct on-screen styling and element prompts.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button class="secondary" onclick="send('code')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
				Code View
			</button>
		</div>
		<p class="explain">Focuses the workspace on your source files while keeping the canvas connection ready whenever you switch back to Split or Preview.</p>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(mode) { vscode.postMessage({ mode }); }
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(message => {
			if (message.mode === 'code' || message.mode === 'split' || message.mode === 'preview') {
				NodalCanvasPanel.show(this.context, message.mode);
			}
		});
	}
}

/**
 * Image-to-Design Template Store sidebar view.
 */
export class NodalTemplateStoreViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.templateStoreView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${SHARED_STYLE}</style></head>
<body>
	<div class="card">
		<div class="btn-row">
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
			<strong>Image-to-Design Templates</strong>
		</div>
		<p class="explain">Select a free, licence-verified UI design image or upload a screenshot. Nodal extracts its colour palette, typography, spacing, and layout tokens into a design specification so the agent builds your app faithfully.</p>
		<div class="btn-row" style="margin-top:10px;">
			<button onclick="send('browse')">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
				Browse Templates
			</button>
		</div>
		<p class="explain">All UI templates are free to use with owner attribution. Only AI generation uses DACdraft credits.</p>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(action) { vscode.postMessage({ action }); }
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(async message => {
			if (message.action === 'browse') {
				await vscode.commands.executeCommand('nodal.openTemplateStore');
			}
		});
	}
}
