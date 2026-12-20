/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ROLE_VISUAL_METADATA } from '../types';
import { SubagentsFoundationRuntime } from './subagentsRuntime';

/**
 * Milestone S4 IDE Compact Panel (Section 13.2).
 * Reads from the EXACT same SubagentStore as the Overview Pipeline Board so both
 * always agree about what every agent is doing or waiting on.
 */
export class NodalSubagentsCompactViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.subagentsCompactView';

	constructor(private readonly runtime: SubagentsFoundationRuntime) { }

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = this.buildHtml();

		const postState = () => {
			void webviewView.webview.postMessage({
				type: 'state',
				state: this.runtime.store.getState()
			});
		};

		const storeSub = this.runtime.store.subscribe(() => postState());
		const msgSub = webviewView.webview.onDidReceiveMessage(async (msg: unknown) => {
			if (!msg || typeof msg !== 'object') {
				return;
			}
			const rec = msg as { type?: string; payload?: unknown };
			if (rec.type === 'ready') {
				postState();
			} else if (rec.type === 'openOverview') {
				await vscode.commands.executeCommand('nodal.openSubagents');
			} else if (rec.type === 'command') {
				await this.runtime.router.dispatch(rec.payload);
			}
		});

		webviewView.onDidDispose(() => {
			storeSub.dispose();
			msgSub.dispose();
		});
	}

	private buildHtml(): string {
		const roleMetaJson = JSON.stringify(ROLE_VISUAL_METADATA);
		return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 8px;
    font-family: var(--vscode-font-family, sans-serif);
    font-size: 12px; color: var(--vscode-foreground, #e6efe9);
    background: transparent;
  }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 8px; }
  button {
    background: var(--vscode-button-secondaryBackground, #18211c);
    color: var(--vscode-button-secondaryForeground, #e6efe9);
    border: 1px solid var(--vscode-panel-border, #25342b);
    border-radius: 5px; padding: 3px 8px; font-size: 11px; cursor: pointer;
  }
  .row {
    display: flex; flex-direction: column; gap: 3px;
    padding: 6px 8px; border-radius: 6px;
    border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));
    margin-bottom: 6px; cursor: pointer;
    background: var(--vscode-editorWidget-background, rgba(255,255,255,0.02));
  }
  .row-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .left { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .action { font-size: 11px; color: var(--vscode-descriptionForeground, #8ea396); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { font-size: 10px; padding: 1px 6px; border-radius: 99px; border: 1px solid var(--vscode-panel-border, #25342b); color: var(--vscode-descriptionForeground, #94a3b8); }
  .detail { margin-top: 5px; padding-top: 5px; border-top: 1px solid rgba(255,255,255,0.06); font-size: 11px; color: var(--vscode-descriptionForeground, #94a3b8); }
</style>
</head>
<body>
  <div class="top">
    <strong id="runLabel">Subagents</strong>
    <button id="btnOpenBoard">Open Board</button>
  </div>
  <div id="list"></div>
<script>
  const vscode = acquireVsCodeApi();
  const ROLE_META = ${roleMetaJson};
  let state = null;
  let expandedTaskId = null;

  function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  function render() {
    if (!state) return;
    const sess = state.activeSessionId ? state.sessions[state.activeSessionId] : null;
    const run = sess && sess.activeRunId ? state.runs[sess.activeRunId] : null;
    const agents = Object.values(state.agents || {});
    document.getElementById('runLabel').textContent = run ? ('Subagents (' + run.status + ')') : 'Subagents (idle)';

    const listEl = document.getElementById('list');
    if (!run) {
      listEl.innerHTML = '<div class="action">No active pipeline run in this session.</div>';
      return;
    }
    const order = run.plan.taskOrder.length ? run.plan.taskOrder : Object.keys(run.tasks || {});
    listEl.innerHTML = order.map(id => {
      const t = run.tasks[id];
      if (!t) return '';
      const meta = ROLE_META[t.role] || { label: t.role, colorHex: '#94A3B8' };
      const agent = t.assignedAgentId ? state.agents[t.assignedAgentId] : agents.find(a => a.runId === run.id && a.taskId === t.id);
      const waitText = t.waitingOn && t.waitingOn.length
        ? 'Waiting on: ' + t.waitingOn.map(w => (run.tasks[w] && run.tasks[w].title) || w).join(', ')
        : ((agent && agent.currentAction) || t.title);
      const isOpen = expandedTaskId === t.id;
      const detailHtml = isOpen
        ? '<div class="detail">' + esc(t.handoff ? t.handoff.summary : t.goal) + '</div>'
        : '';
      return '<div class="row" data-tid="' + esc(t.id) + '">'
        + '<div class="row-head">'
        + '<span class="left"><span class="dot" style="background:' + meta.colorHex + ';"></span><strong>' + esc(meta.label) + '</strong></span>'
        + '<span class="badge">' + esc(t.status) + '</span>'
        + '</div>'
        + '<div class="action" title="' + esc(waitText) + '">' + esc(waitText) + '</div>'
        + detailHtml
        + '</div>';
    }).join('');

    listEl.querySelectorAll('.row').forEach(el => {
      el.addEventListener('click', () => {
        const tid = el.getAttribute('data-tid');
        expandedTaskId = expandedTaskId === tid ? null : tid;
        render();
      });
    });
  }

  document.getElementById('btnOpenBoard').addEventListener('click', () => vscode.postMessage({ type: 'openOverview' }));
  window.addEventListener('message', ev => {
    if (ev.data && ev.data.type === 'state') {
      state = ev.data.state;
      render();
    }
  });
  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
	}
}
