/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ROLE_VISUAL_METADATA } from '../types';
import { SubagentsFoundationRuntime } from './subagentsRuntime';

/**
 * Basic S0 Subagents UI panel.
 * Displays sessions, active run tasks, and the live persisted event stream
 * fed strictly by the shared SubagentStore.
 */
export class NodalSubagentsPanel {
	private static currentPanel: NodalSubagentsPanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private readonly disposables: vscode.Disposable[] = [];

	private constructor(
		panel: vscode.WebviewPanel,
		private readonly runtime: SubagentsFoundationRuntime
	) {
		this.panel = panel;
		this.panel.webview.html = this.buildHtml();

		const storeSub = this.runtime.store.subscribe(state => {
			void this.panel.webview.postMessage({ type: 'state', state });
		});
		this.disposables.push({ dispose: () => storeSub.dispose() });

		this.disposables.push(
			this.panel.webview.onDidReceiveMessage(async (msg: unknown) => {
				if (!msg || typeof msg !== 'object') {
					return;
				}
				const record = msg as { type?: string; payload?: unknown };
				if (record.type === 'ready') {
					void this.panel.webview.postMessage({
						type: 'state',
						state: this.runtime.store.getState()
					});
					return;
				}
				if (record.type === 'command') {
					const result = await this.runtime.router.dispatch(record.payload);
					void this.panel.webview.postMessage({ type: 'commandResult', result });
				}
			})
		);

		this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
	}

	public static show(runtime: SubagentsFoundationRuntime): void {
		if (NodalSubagentsPanel.currentPanel) {
			NodalSubagentsPanel.currentPanel.panel.reveal(vscode.ViewColumn.One);
			return;
		}
		const panel = vscode.window.createWebviewPanel(
			'nodal.subagentsPanel',
			'Nodal Subagents',
			vscode.ViewColumn.One,
			{
				enableScripts: true,
				retainContextWhenHidden: true
			}
		);
		NodalSubagentsPanel.currentPanel = new NodalSubagentsPanel(panel, runtime);
	}

	private dispose(): void {
		NodalSubagentsPanel.currentPanel = undefined;
		while (this.disposables.length > 0) {
			this.disposables.pop()?.dispose();
		}
	}

	private buildHtml(): string {
		const roleMetaJson = JSON.stringify(ROLE_VISUAL_METADATA);
		return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Nodal Subagents</title>
<style>
  :root {
    --bg: #0b0d0c;
    --surface: #121614;
    --surface-2: #181e1b;
    --border: #243029;
    --text: #e6efe9;
    --muted: #8ea396;
    --accent: #22c55e;
    --accent-dim: rgba(34, 197, 94, 0.14);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 13px;
    display: grid;
    grid-template-columns: 240px 1fr;
    height: 100vh;
    overflow: hidden;
  }
  aside {
    border-right: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    padding: 12px;
    gap: 10px;
  }
  main {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 16px;
    gap: 14px;
  }
  h1, h2, h3 { margin: 0; font-weight: 600; }
  .header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 10px;
    cursor: pointer;
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  button.primary {
    background: var(--accent);
    color: #06110a;
    border-color: var(--accent);
    font-weight: 600;
  }
  button:hover { opacity: 0.9; }
  .session-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
  }
  .session-item {
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid transparent;
    cursor: pointer;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .session-item.active {
    background: var(--accent-dim);
    border-color: var(--accent);
  }
  .badge {
    font-size: 11px;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
  }
  .tasks-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 10px;
  }
  .task-card {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .role-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
  }
  .role-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }
  .events-list {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
  }
  .event-row {
    display: flex;
    gap: 10px;
    padding: 6px 8px;
    background: var(--surface-2);
    border-radius: 4px;
    border: 1px solid var(--border);
  }
  .event-type { color: var(--accent); min-width: 135px; }
  .event-time { color: var(--muted); min-width: 72px; }
  .muted { color: var(--muted); }
</style>
</head>
<body>
  <aside>
    <div class="header-row">
      <h3>Sessions</h3>
      <button id="btnNewSession">New</button>
    </div>
    <div id="sessionList" class="session-list"></div>
  </aside>
  <main>
    <div class="header-row">
      <div>
        <h2 id="sessionTitle">Nodal Subagents</h2>
        <div id="runMeta" class="muted">No active run yet.</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <button id="btnApprovePlan" class="primary" style="display:none;">Approve Plan</button>
        <button id="btnRejectPlan" style="display:none;">Reject Plan</button>
        <button id="btnPauseRun" style="display:none;">Pause</button>
        <button id="btnResumeRun" style="display:none;">Resume</button>
        <button id="btnCancelRun" style="display:none;">Cancel</button>
        <button id="btnMockRun">Run Mock Pipeline</button>
      </div>
    </div>
    <form id="runForm" style="display:flex; gap:8px;">
      <input id="runPromptInput" type="text" placeholder="Describe a multi-step task for the Orchestrator..." style="flex:1; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:7px 10px; font-size:12.5px; outline:none;" />
      <button type="submit" class="primary">Start Orchestrated Run</button>
    </form>
    <div class="card">
      <div class="header-row" style="margin-bottom:8px;">
        <h3>Tasks</h3>
        <span id="usageMeta" class="muted"></span>
      </div>
      <div id="tasksGrid" class="tasks-grid"></div>
    </div>
    <div class="card" style="flex:1; display:flex; flex-direction:column; overflow:hidden;">
      <div class="header-row" style="margin-bottom:8px;">
        <h3>Event Stream</h3>
        <span id="eventCount" class="badge">0 events</span>
      </div>
      <div id="eventsList" class="events-list"></div>
    </div>
  </main>
<script>
  const vscode = acquireVsCodeApi();
  const ROLE_META = ${roleMetaJson};
  let currentState = null;

  function sendCommand(payload) {
    vscode.postMessage({ type: 'command', payload });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatEventDetail(ev) {
    switch (ev.type) {
      case 'run.created': return 'Run ' + ev.runId + ' (' + (ev.mode || 'pipeline') + ')';
      case 'run.status': return 'Status -> ' + ev.status + (ev.reason ? ' (' + ev.reason + ')' : '');
      case 'plan.proposed': return 'Proposed ' + ev.tasks.length + ' tasks (v' + ev.plan.version + ')';
      case 'plan.approved': return 'Plan approved';
      case 'contract.created': return 'Contract v' + ev.contract.version;
      case 'task.status': return ev.taskId + ' -> ' + ev.status;
      case 'agent.status': return ev.agentId + ' [' + ev.state.role + ']: ' + (ev.state.currentAction || ev.state.status);
      case 'file.touched': return ev.mode.toUpperCase() + ' ' + ev.path;
      case 'handoff.created': return ev.taskId + ': ' + ev.handoff.summary;
      case 'tool.result': return ev.tool + ': ' + ev.summary;
      case 'usage.updated': return ev.usage.tokensIn + ' in / ' + ev.usage.tokensOut + ' out (' + ev.usage.credits + ' credits)';
      case 'run.summary': return ev.summary;
      default: return JSON.stringify(ev);
    }
  }

  function render() {
    if (!currentState) return;
    const sessions = Object.values(currentState.sessions || {});
    const activeSession = currentState.activeSessionId ? currentState.sessions[currentState.activeSessionId] : null;
    const activeRun = activeSession && activeSession.activeRunId ? currentState.runs[activeSession.activeRunId] : null;

    const sessionListEl = document.getElementById('sessionList');
    sessionListEl.innerHTML = sessions.map(s => {
      const run = s.activeRunId ? currentState.runs[s.activeRunId] : null;
      const badge = run ? run.status : 'idle';
      const activeCls = s.id === currentState.activeSessionId ? ' active' : '';
      return '<div class="session-item' + activeCls + '" data-id="' + escapeHtml(s.id) + '">'
        + '<span>' + escapeHtml(s.title) + '</span>'
        + '<span class="badge">' + escapeHtml(badge) + '</span>'
        + '</div>';
    }).join('');

    sessionListEl.querySelectorAll('.session-item').forEach(el => {
      el.addEventListener('click', () => {
        sendCommand({ command: 'session.switch', sessionId: el.getAttribute('data-id') });
      });
    });

    document.getElementById('sessionTitle').textContent = activeSession ? activeSession.title : 'Nodal Subagents';
    document.getElementById('runMeta').textContent = activeRun
      ? 'Run ' + activeRun.id + ' | Mode: ' + activeRun.mode + ' | Status: ' + activeRun.status
      : 'No active run in this session.';

    document.getElementById('usageMeta').textContent = activeRun
      ? 'Tokens: ' + (activeRun.usage.tokensIn + activeRun.usage.tokensOut) + ' | Credits: ' + activeRun.usage.credits
      : '';

    const showEl = (id, visible) => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? 'inline-flex' : 'none';
    };
    showEl('btnApprovePlan', Boolean(activeRun && activeRun.status === 'awaiting_approval'));
    showEl('btnRejectPlan', Boolean(activeRun && activeRun.status === 'awaiting_approval'));
    showEl('btnPauseRun', Boolean(activeRun && activeRun.status === 'running'));
    showEl('btnResumeRun', Boolean(activeRun && activeRun.status === 'paused'));
    showEl('btnCancelRun', Boolean(activeRun && (activeRun.status === 'running' || activeRun.status === 'paused' || activeRun.status === 'planning' || activeRun.status === 'awaiting_approval')));

    const tasksGrid = document.getElementById('tasksGrid');
    if (activeRun) {
      const order = activeRun.plan.taskOrder.length ? activeRun.plan.taskOrder : Object.keys(activeRun.tasks);
      tasksGrid.innerHTML = order.map(id => {
        const t = activeRun.tasks[id];
        if (!t) return '';
        const meta = ROLE_META[t.role] || { label: t.role, colorHex: '#94A3B8' };
        const waiting = t.waitingOn && t.waitingOn.length ? '<div class="muted">Waiting on: ' + escapeHtml(t.waitingOn.join(', ')) + '</div>' : '';
        return '<div class="task-card">'
          + '<div class="header-row">'
          + '<span class="role-pill"><span class="role-dot" style="background:' + meta.colorHex + '"></span>' + escapeHtml(meta.label) + '</span>'
          + '<span class="badge">' + escapeHtml(t.status) + '</span>'
          + '</div>'
          + '<div>' + escapeHtml(t.title) + '</div>'
          + waiting
          + '</div>';
      }).join('');
    } else {
      tasksGrid.innerHTML = '<div class="muted">Start a mock pipeline to see tasks and dependency states.</div>';
    }

    const events = activeRun ? (currentState.eventsByRun[activeRun.id] || []) : [];
    document.getElementById('eventCount').textContent = events.length + ' events';
    const eventsList = document.getElementById('eventsList');
    eventsList.innerHTML = events.map(ev => {
      const t = new Date(ev.at).toLocaleTimeString();
      return '<div class="event-row">'
        + '<span class="event-time">' + escapeHtml(t) + '</span>'
        + '<span class="event-type">' + escapeHtml(ev.type) + '</span>'
        + '<span>' + escapeHtml(formatEventDetail(ev)) + '</span>'
        + '</div>';
    }).join('');
    eventsList.scrollTop = eventsList.scrollHeight;
  }

  document.getElementById('btnNewSession').addEventListener('click', () => {
    const count = currentState ? Object.keys(currentState.sessions || {}).length + 1 : 1;
    sendCommand({ command: 'session.create', title: 'Session ' + count });
  });

  document.getElementById('btnMockRun').addEventListener('click', () => {
    if (!currentState || !currentState.activeSessionId) return;
    sendCommand({ command: 'debug.startMockRun', sessionId: currentState.activeSessionId, stepDelayMs: 120 });
  });

  document.getElementById('runForm').addEventListener('submit', e => {
    e.preventDefault();
    const input = document.getElementById('runPromptInput');
    const req = (input.value || '').trim();
    if (!req || !currentState || !currentState.activeSessionId) return;
    input.value = '';
    sendCommand({ command: 'run.start', sessionId: currentState.activeSessionId, request: req });
  });

  function getActiveRunId() {
    if (!currentState || !currentState.activeSessionId) return null;
    const s = currentState.sessions[currentState.activeSessionId];
    return s && s.activeRunId ? s.activeRunId : null;
  }

  document.getElementById('btnApprovePlan').addEventListener('click', () => {
    const runId = getActiveRunId();
    if (runId) sendCommand({ command: 'run.approvePlan', runId });
  });
  document.getElementById('btnRejectPlan').addEventListener('click', () => {
    const runId = getActiveRunId();
    if (runId) sendCommand({ command: 'run.rejectPlan', runId, feedback: 'Rejected from panel' });
  });
  document.getElementById('btnPauseRun').addEventListener('click', () => {
    const runId = getActiveRunId();
    if (runId) sendCommand({ command: 'run.pause', runId });
  });
  document.getElementById('btnResumeRun').addEventListener('click', () => {
    const runId = getActiveRunId();
    if (runId) sendCommand({ command: 'run.resume', runId });
  });
  document.getElementById('btnCancelRun').addEventListener('click', () => {
    const runId = getActiveRunId();
    if (runId) sendCommand({ command: 'run.cancel', runId });
  });

  window.addEventListener('message', event => {
    const msg = event.data;
    if (msg && msg.type === 'state') {
      currentState = msg.state;
      render();
    }
  });

  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
	}
}
