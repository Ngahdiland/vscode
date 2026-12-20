/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import * as vscode from 'vscode';
import { NODAL_MODELS } from '../../models/nodalModels';
import { ROLE_VISUAL_METADATA } from '../types';
import { SubagentsFoundationRuntime } from './subagentsRuntime';

/**
 * Milestone S4 Overview Subagents Pipeline Board (Section 13.1).
 * - Left session list with live status badges and active agent counts
 * - Run header with progress bar, cost/tokens, concurrency cap, privacy mode, and controls
 * - Left-to-right DAG Pipeline Board with rich Agent Cards (role colour, status, currentAction,
 *   waiting-on chips, elapsed time, model selector, skip/retry/kill)
 * - Bottom tabs: Event Stream, Per-Agent Diff & Files Review, and Context Inspector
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
			void this.panel.webview.postMessage({
				type: 'state',
				state,
				inspector: this.runtime.getContextInspector()
			});
		});
		this.disposables.push({ dispose: () => storeSub.dispose() });

		this.disposables.push(
			this.panel.webview.onDidReceiveMessage(async (msg: unknown) => {
				if (!msg || typeof msg !== 'object') {
					return;
				}
				const record = msg as { type?: string; payload?: unknown; path?: string };
				if (record.type === 'ready') {
					void this.panel.webview.postMessage({
						type: 'state',
						state: this.runtime.store.getState(),
						inspector: this.runtime.getContextInspector()
					});
					return;
				}
				if (record.type === 'openFile' && typeof record.path === 'string') {
					const state = this.runtime.store.getState();
					const activeSess = state.activeSessionId ? state.sessions[state.activeSessionId] : undefined;
					const root = activeSess?.workspace.rootPath || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
					if (root) {
						const abs = path.resolve(root, record.path);
						try {
							const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
							await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
						} catch {
							void vscode.window.showWarningMessage(`Could not open file: ${record.path}`);
						}
					}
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
			'Nodal Subagents — Overview',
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
		const modelsJson = JSON.stringify(NODAL_MODELS.map(m => ({ id: m.id, label: m.label })));
		return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Nodal Subagents</title>
<style>
  :root {
    --bg: var(--vscode-editor-background, #090d0b);
    --surface: var(--vscode-sideBar-background, #0f1411);
    --surface-2: var(--vscode-editorWidget-background, #151c18);
    --border: var(--vscode-panel-border, #223028);
    --text: var(--vscode-foreground, #e6efe9);
    --muted: var(--vscode-descriptionForeground, #8ea396);
    --accent: #22c55e;
    --accent-dim: rgba(34, 197, 94, 0.14);
    --warn: #facc15;
    --danger: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 12.5px;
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
    min-width: 0;
  }
  main {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 14px 16px;
    gap: 12px;
    min-width: 0;
  }
  h2, h3 { margin: 0; font-weight: 600; }
  .header-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  button, select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 10px;
    cursor: pointer;
    font-size: 11.5px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  button.primary { background: var(--accent); color: #051109; border-color: var(--accent); font-weight: 600; }
  button.danger { border-color: rgba(248,113,113,0.45); color: var(--danger); }
  button:hover { opacity: 0.9; }
  .session-list { display: flex; flex-direction: column; gap: 5px; overflow-y: auto; flex: 1; }
  .session-item {
    padding: 8px 10px; border-radius: 7px; border: 1px solid transparent;
    cursor: pointer; display: flex; flex-direction: column; gap: 4px;
    transition: background 140ms ease, border-color 140ms ease;
  }
  .session-item:hover { background: rgba(255,255,255,0.04); }
  .session-item.active { background: var(--accent-dim); border-color: rgba(34,197,94,0.5); }
  .badge {
    font-size: 10.5px; padding: 2px 7px; border-radius: 999px;
    background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
    white-space: nowrap;
  }
  .badge.running { border-color: rgba(34,197,94,0.5); color: #4ade80; }
  .badge.awaiting { border-color: rgba(250,204,21,0.5); color: var(--warn); }
  .badge.failed { border-color: rgba(248,113,113,0.5); color: var(--danger); }
  .progress-bar { height: 4px; border-radius: 99px; background: var(--surface-2); overflow: hidden; margin-top: 6px; }
  .progress-fill { height: 100%; background: var(--accent); transition: width 260ms ease; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }

  /* Left-to-right DAG Pipeline Board */
  .board-wrap {
    overflow-x: auto;
    overflow-y: auto;
    padding: 6px 2px;
    min-height: 190px;
    max-height: 46vh;
  }
  .board-columns {
    display: flex;
    align-items: flex-start;
    gap: 22px;
    min-width: max-content;
  }
  .board-col {
    width: 265px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    position: relative;
  }
  .col-label {
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    padding: 0 2px;
  }
  .agent-card {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-left-width: 3px;
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    transition: border-color 180ms ease, transform 160ms ease;
  }
  .agent-card.running { box-shadow: 0 0 0 1px rgba(34,197,94,0.35); }
  .role-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; }
  .role-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  @keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  .role-dot.live { animation: pulseDot 1.2s ease-in-out infinite; }
  @media (prefers-reduced-motion: reduce) { .role-dot.live { animation: none; } }
  .wait-chip {
    display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px;
    padding: 2px 7px; border-radius: 5px; background: rgba(250,204,21,0.1);
    color: var(--warn); border: 1px solid rgba(250,204,21,0.28);
  }
  .action-text { font-size: 11.5px; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-footer { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-top: 4px; border-top: 1px solid rgba(255,255,255,0.06); font-size: 10.5px; color: var(--muted); }
  .events-list {
    flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px;
  }
  .event-row { display: flex; gap: 10px; padding: 6px 8px; background: var(--surface-2); border-radius: 5px; border: 1px solid var(--border); }
  .event-type { color: var(--accent); min-width: 132px; flex-shrink: 0; }
  .event-time { color: var(--muted); min-width: 72px; flex-shrink: 0; }
  .muted { color: var(--muted); }
  .file-link { color: #38bdf8; cursor: pointer; text-decoration: underline; background: none; border: none; padding: 0; font-family: inherit; font-size: 11.5px; }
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
      <div style="min-width:0;flex:1;">
        <div style="display:flex;align-items:center;gap:8px;">
          <h2 id="sessionTitle">Nodal Subagents</h2>
          <select id="privacySelect" title="Privacy Mode">
            <option value="standard">standard</option>
            <option value="strict">strict</option>
            <option value="local_only">local_only</option>
          </select>
        </div>
        <div id="runMeta" class="muted" style="margin-top:2px;">No active run yet.</div>
        <div class="progress-bar"><div id="progressFill" class="progress-fill" style="width:0%;"></div></div>
      </div>
      <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
        <label style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:5px;">
          Concurrency
          <select id="concurrencySelect">
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3" selected>3</option>
            <option value="4">4</option>
            <option value="6">6</option>
          </select>
        </label>
        <button id="btnApprovePlan" class="primary" style="display:none;">Approve Plan</button>
        <button id="btnRejectPlan" class="danger" style="display:none;">Reject</button>
        <button id="btnPauseRun" style="display:none;">Pause</button>
        <button id="btnResumeRun" class="primary" style="display:none;">Resume</button>
        <button id="btnCancelRun" class="danger" style="display:none;">Cancel</button>
        <button id="btnMockRun">Mock Pipeline</button>
      </div>
    </div>

    <form id="runForm" style="display:flex; gap:8px;">
      <input id="runPromptInput" type="text" placeholder="Describe a feature or task for the Orchestrator..." style="flex:1; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:7px; padding:7px 11px; font-size:12.5px; outline:none;" />
      <button type="submit" class="primary">Start Run</button>
    </form>

    <div class="card">
      <div class="header-row" style="margin-bottom:6px;">
        <h3>Pipeline Board</h3>
        <span id="usageMeta" class="muted"></span>
      </div>
      <div id="boardWrap" class="board-wrap"></div>
    </div>

    <div class="card" style="flex:1; display:flex; flex-direction:column; overflow:hidden; min-height:140px;">
      <div class="header-row" style="margin-bottom:8px;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <button id="tabEvents" class="primary">Event Stream</button>
          <button id="tabTimeline">Timeline</button>
          <button id="tabFindings">Findings</button>
          <button id="tabDiffs">Per-Agent Files</button>
          <button id="tabInspector">Context Inspector</button>
        </div>
        <span id="eventCount" class="badge">0 events</span>
      </div>
      <div id="eventsList" class="events-list"></div>
      <div id="timelineList" class="events-list" style="display:none;"></div>
      <div id="findingsList" class="events-list" style="display:none;"></div>
      <div id="diffsList" class="events-list" style="display:none;"></div>
      <div id="inspectorList" class="events-list" style="display:none;"></div>
    </div>
  </main>
<script>
  const vscode = acquireVsCodeApi();
  const ROLE_META = ${roleMetaJson};
  const MODELS = ${modelsJson};
  let currentState = null;
  let currentInspector = [];
  let activeBottomTab = 'events';

  function sendCommand(payload) {
    vscode.postMessage({ type: 'command', payload });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function computeColumns(tasks, order) {
    const ids = order && order.length ? order : Object.keys(tasks || {});
    const memo = {};
    const visiting = new Set();
    function layerOf(id) {
      if (memo[id] !== undefined) return memo[id];
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const t = tasks[id];
      let d = 0;
      if (t && t.dependsOn) {
        for (const dep of t.dependsOn) {
          if (tasks[dep]) d = Math.max(d, 1 + layerOf(dep));
        }
      }
      visiting.delete(id);
      memo[id] = d;
      return d;
    }
    const cols = {};
    for (const id of ids) {
      if (!tasks[id]) continue;
      const d = layerOf(id);
      if (!cols[d]) cols[d] = [];
      cols[d].push(id);
    }
    return Object.keys(cols).map(Number).sort((a,b) => a - b).map(d => ({ depth: d, taskIds: cols[d] }));
  }

  function formatElapsed(t) {
    if (!t.startedAt) return '';
    const end = t.finishedAt || Date.now();
    const sec = Math.max(0, Math.round((end - t.startedAt) / 1000));
    return sec + 's';
  }

  function formatEventDetail(ev) {
    switch (ev.type) {
      case 'run.created': return 'Run ' + ev.runId + ' (' + (ev.mode || 'pipeline') + ')';
      case 'run.status': return 'Status -> ' + ev.status + (ev.reason ? ' (' + ev.reason + ')' : '');
      case 'plan.proposed': return 'Proposed ' + ev.tasks.length + ' tasks (v' + ev.plan.version + ', ' + (ev.mode || 'pipeline') + ')';
      case 'plan.approved': return 'Plan approved';
      case 'contract.created': return 'Contract v' + ev.contract.version;
      case 'task.status': return ev.taskId + ' -> ' + ev.status + (ev.waitingOn && ev.waitingOn.length ? ' (waiting on ' + ev.waitingOn.join(', ') + ')' : '');
      case 'agent.status': return ev.agentId + ' [' + ev.state.role + ']: ' + (ev.state.currentAction || ev.state.status);
      case 'file.touched': return ev.mode.toUpperCase() + ' ' + ev.path;
      case 'handoff.created': return ev.taskId + ': ' + ev.handoff.summary;
      case 'tool.result': return ev.tool + ': ' + ev.summary;
      case 'security.blocked': return 'BLOCKED [' + ev.rule + '] ' + ev.target;
      case 'usage.updated': return ev.usage.tokensIn + ' in / ' + ev.usage.tokensOut + ' out (' + ev.usage.credits + ' credits)';
      case 'run.summary': return ev.summary;
      default: return JSON.stringify(ev);
    }
  }

  function getActiveRunId() {
    if (!currentState || !currentState.activeSessionId) return null;
    const s = currentState.sessions[currentState.activeSessionId];
    return s && s.activeRunId ? s.activeRunId : null;
  }

  function render() {
    if (!currentState) return;
    const sessions = Object.values(currentState.sessions || {});
    const activeSession = currentState.activeSessionId ? currentState.sessions[currentState.activeSessionId] : null;
    const activeRun = activeSession && activeSession.activeRunId ? currentState.runs[activeSession.activeRunId] : null;
    const allAgents = Object.values(currentState.agents || {});

    // Session list with live badges & running agent counts
    const sessionListEl = document.getElementById('sessionList');
    sessionListEl.innerHTML = sessions.map(s => {
      const run = s.activeRunId ? currentState.runs[s.activeRunId] : null;
      const runningAgents = run ? allAgents.filter(a => a.runId === run.id && (a.status === 'thinking' || a.status === 'calling_tool')).length : 0;
      const statusLabel = !run ? 'idle' : (run.status === 'running' && runningAgents > 0 ? 'running (' + runningAgents + ')' : run.status.replace('_', ' '));
      const badgeCls = !run ? '' : (run.status === 'running' ? 'running' : run.status === 'awaiting_approval' ? 'awaiting' : run.status === 'failed' ? 'failed' : '');
      const activeCls = s.id === currentState.activeSessionId ? ' active' : '';
      return '<div class="session-item' + activeCls + '" data-sid="' + escapeHtml(s.id) + '">'
        + '<div class="header-row"><strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(s.title) + '</strong>'
        + '<span class="badge ' + badgeCls + '">' + escapeHtml(statusLabel) + '</span></div>'
        + '<span class="muted" style="font-size:10.5px;">' + (s.runIds ? s.runIds.length : 0) + ' run(s)</span>'
        + '</div>';
    }).join('');
    sessionListEl.querySelectorAll('.session-item').forEach(el => {
      el.addEventListener('click', () => sendCommand({ command: 'session.switch', sessionId: el.getAttribute('data-sid') }));
    });

    document.getElementById('sessionTitle').textContent = activeSession ? activeSession.title : 'Nodal Subagents';
    document.getElementById('privacySelect').value = (currentState.settings && currentState.settings.defaultPrivacyMode) || (activeSession ? activeSession.privacyMode : 'standard');
    document.getElementById('concurrencySelect').value = String((currentState.settings && currentState.settings.maxConcurrentAgentsPerRun) || 3);

    const tasksArr = activeRun ? Object.values(activeRun.tasks || {}) : [];
    const doneCount = tasksArr.filter(t => t.status === 'done' || t.status === 'skipped').length;
    const pct = tasksArr.length > 0 ? Math.round((doneCount / tasksArr.length) * 100) : 0;
    document.getElementById('progressFill').style.width = pct + '%';

    document.getElementById('runMeta').textContent = activeRun
      ? 'Run ' + activeRun.id + ' | Mode: ' + activeRun.mode + ' | Status: ' + activeRun.status + ' (' + doneCount + '/' + tasksArr.length + ' tasks)'
      : 'No active run in this session.';
    document.getElementById('usageMeta').textContent = activeRun
      ? 'Tokens: ' + (activeRun.usage.tokensIn + activeRun.usage.tokensOut) + ' | Credits: ' + activeRun.usage.credits
      : '';

    const showEl = (id, visible) => { const el = document.getElementById(id); if (el) el.style.display = visible ? 'inline-flex' : 'none'; };
    showEl('btnApprovePlan', Boolean(activeRun && activeRun.status === 'awaiting_approval'));
    showEl('btnRejectPlan', Boolean(activeRun && activeRun.status === 'awaiting_approval'));
    showEl('btnPauseRun', Boolean(activeRun && activeRun.status === 'running'));
    showEl('btnResumeRun', Boolean(activeRun && activeRun.status === 'paused'));
    showEl('btnCancelRun', Boolean(activeRun && (activeRun.status === 'running' || activeRun.status === 'paused' || activeRun.status === 'planning' || activeRun.status === 'awaiting_approval')));

    // Pipeline DAG Board columns
    const boardWrap = document.getElementById('boardWrap');
    if (activeRun && tasksArr.length > 0) {
      const cols = computeColumns(activeRun.tasks, activeRun.plan.taskOrder);
      boardWrap.innerHTML = '<div class="board-columns">' + cols.map(col =>
        '<div class="board-col">'
        + '<div class="col-label">Stage ' + (col.depth + 1) + '</div>'
        + col.taskIds.map(id => {
          const t = activeRun.tasks[id];
          const meta = ROLE_META[t.role] || { label: t.role, colorHex: '#94A3B8' };
          const agent = t.assignedAgentId ? currentState.agents[t.assignedAgentId] : allAgents.find(a => a.runId === activeRun.id && a.taskId === t.id);
          const isRunning = t.status === 'running';
          const waitingTitles = (t.waitingOn || []).map(wid => (activeRun.tasks[wid] && activeRun.tasks[wid].title) || wid);
          const waitingHtml = waitingTitles.length
            ? '<div style="display:flex;flex-wrap:wrap;gap:4px;">' + waitingTitles.map(w => '<span class="wait-chip">Waiting on: ' + escapeHtml(w) + '</span>').join('') + '</div>'
            : '';
          const actionText = (agent && agent.currentAction) ? agent.currentAction : (t.blockedReason || t.goal);
          const agentUsage = agent && activeRun.usage && activeRun.usage.perAgent && activeRun.usage.perAgent[agent.id];
          const tokText = agentUsage ? (agentUsage.tokensIn + agentUsage.tokensOut) + ' tok' : '';
          const elapsed = formatElapsed(t);
          return '<div class="agent-card ' + (isRunning ? 'running' : '') + '" style="border-left-color:' + meta.colorHex + ';">'
            + '<div class="header-row">'
            + '<span class="role-pill"><span class="role-dot ' + (isRunning ? 'live' : '') + '" style="background:' + meta.colorHex + ';"></span>' + escapeHtml(meta.label) + '</span>'
            + '<span class="badge ' + (isRunning ? 'running' : t.status === 'failed' ? 'failed' : '') + '">' + escapeHtml(t.status) + '</span>'
            + '</div>'
            + '<div style="font-weight:600;">' + escapeHtml(t.title) + '</div>'
            + '<div class="action-text" title="' + escapeHtml(actionText) + '">' + escapeHtml(actionText) + '</div>'
            + waitingHtml
            + '<div class="card-footer">'
            + '<span>' + escapeHtml([elapsed, tokText].filter(Boolean).join(' · ') || (agent ? agent.model : 'queued')) + '</span>'
            + '<div style="display:flex;gap:4px;">'
            + (t.status === 'failed' || t.status === 'blocked' ? '<button style="padding:2px 6px;font-size:10px;" data-retry="' + escapeHtml(t.id) + '">Retry</button>' : '')
            + (t.status === 'queued' || t.status === 'ready' || t.status === 'failed' ? '<button style="padding:2px 6px;font-size:10px;" data-skip="' + escapeHtml(t.id) + '">Skip</button>' : '')
            + (isRunning && agent ? '<button class="danger" style="padding:2px 6px;font-size:10px;" data-kill="' + escapeHtml(agent.id) + '">Kill</button>' : '')
            + '</div>'
            + '</div>'
            + '</div>';
        }).join('')
        + '</div>'
      ).join('') + '</div>';

      boardWrap.querySelectorAll('[data-retry]').forEach(el => {
        el.addEventListener('click', () => sendCommand({ command: 'task.retry', runId: activeRun.id, taskId: el.getAttribute('data-retry') }));
      });
      boardWrap.querySelectorAll('[data-skip]').forEach(el => {
        el.addEventListener('click', () => sendCommand({ command: 'task.skip', runId: activeRun.id, taskId: el.getAttribute('data-skip') }));
      });
      boardWrap.querySelectorAll('[data-kill]').forEach(el => {
        el.addEventListener('click', () => sendCommand({ command: 'agent.kill', runId: activeRun.id, agentId: el.getAttribute('data-kill') }));
      });
    } else {
      boardWrap.innerHTML = '<div style="padding:14px 8px;display:flex;flex-direction:column;gap:8px;">'
        + '<div style="font-weight:600;color:var(--text);">Welcome to Nodal Subagents</div>'
        + '<div class="muted" style="line-height:1.5;">1. Enter a request above — the Orchestrator proposes a validated DAG plan with disjoint file ownership.<br/>2. Approve the plan to launch UI, Backend, Tester, Reviewer, Docs, and Explorer agents in parallel.<br/>3. Inspect live actions, Timeline, Findings, Per-Agent Files, and post-redaction payloads in Context Inspector.<br/>Shortcuts: Alt+P pauses/resumes the active run; Alt+1..9 switches sessions.</div>'
        + '</div>';
    }

    // Bottom tabs
    const events = activeRun ? (currentState.eventsByRun[activeRun.id] || []) : [];
    const runInspector = activeRun ? currentInspector.filter(e => e.runId === activeRun.id) : currentInspector;
    const runFiles = activeRun && currentState.filesByRun ? Object.values(currentState.filesByRun[activeRun.id] || {}) : [];
    const findings = [];
    if (activeRun) {
      for (const t of tasksArr) {
        if (t.handoff && t.handoff.openIssues) {
          for (const issue of t.handoff.openIssues) {
            findings.push({ severity: t.role === 'reviewer' ? 'High' : 'Medium', role: t.role, task: t.title, text: issue });
          }
        }
        if (t.handoff && t.handoff.verification) {
          for (const v of t.handoff.verification) {
            if (!v.passed) {
              findings.push({ severity: 'High', role: t.role, task: t.title, text: v.command + ' failed: ' + v.outputExcerpt });
            }
          }
        }
      }
    }

    document.getElementById('eventCount').textContent =
      activeBottomTab === 'events' ? (events.length + ' events')
      : activeBottomTab === 'timeline' ? (tasksArr.length + ' tasks')
      : activeBottomTab === 'findings' ? (findings.length + ' findings')
      : activeBottomTab === 'diffs' ? (runFiles.length + ' files touched')
      : (runInspector.length + ' model requests');

    document.getElementById('eventsList').style.display = activeBottomTab === 'events' ? 'flex' : 'none';
    document.getElementById('timelineList').style.display = activeBottomTab === 'timeline' ? 'flex' : 'none';
    document.getElementById('findingsList').style.display = activeBottomTab === 'findings' ? 'flex' : 'none';
    document.getElementById('diffsList').style.display = activeBottomTab === 'diffs' ? 'flex' : 'none';
    document.getElementById('inspectorList').style.display = activeBottomTab === 'inspector' ? 'flex' : 'none';
    document.getElementById('tabEvents').className = activeBottomTab === 'events' ? 'primary' : '';
    document.getElementById('tabTimeline').className = activeBottomTab === 'timeline' ? 'primary' : '';
    document.getElementById('tabFindings').className = activeBottomTab === 'findings' ? 'primary' : '';
    document.getElementById('tabDiffs').className = activeBottomTab === 'diffs' ? 'primary' : '';
    document.getElementById('tabInspector').className = activeBottomTab === 'inspector' ? 'primary' : '';

    const timelineList = document.getElementById('timelineList');
    if (!activeRun || tasksArr.length === 0) {
      timelineList.innerHTML = '<div class="muted">No timeline data yet.</div>';
    } else {
      const runStart = activeRun.createdAt || Date.now();
      const runEnd = Math.max(activeRun.finishedAt || Date.now(), runStart + 1000);
      const totalSpan = Math.max(1, runEnd - runStart);
      timelineList.innerHTML = tasksArr.map(t => {
        const meta = ROLE_META[t.role] || { label: t.role, colorHex: '#94A3B8' };
        const s = t.startedAt ? Math.max(0, t.startedAt - runStart) : 0;
        const e = t.finishedAt ? Math.max(s + 50, t.finishedAt - runStart) : (t.startedAt ? (runEnd - runStart) : 0);
        const leftPct = Math.min(95, Math.round((s / totalSpan) * 100));
        const widthPct = t.startedAt ? Math.max(4, Math.min(100 - leftPct, Math.round(((e - s) / totalSpan) * 100))) : 0;
        return '<div class="event-row" style="flex-direction:column;gap:4px;">'
          + '<div style="display:flex;justify-content:space-between;"><span>' + escapeHtml(meta.label + ' — ' + t.title) + '</span><span class="muted">' + escapeHtml(t.status) + '</span></div>'
          + '<div style="height:8px;background:rgba(255,255,255,0.06);border-radius:4px;position:relative;overflow:hidden;">'
          + '<div style="position:absolute;top:0;bottom:0;left:' + leftPct + '%;width:' + widthPct + '%;background:' + meta.colorHex + ';border-radius:4px;"></div>'
          + '</div>'
          + '</div>';
      }).join('');
    }

    const findingsList = document.getElementById('findingsList');
    if (findings.length === 0) {
      findingsList.innerHTML = '<div class="muted">No reviewer or tester findings reported yet.</div>';
    } else {
      findingsList.innerHTML = findings.map(f =>
        '<div class="event-row">'
        + '<span class="badge ' + (f.severity === 'High' ? 'failed' : 'awaiting') + '">' + escapeHtml(f.severity) + '</span>'
        + '<span class="event-type">' + escapeHtml(f.role + ': ' + f.task) + '</span>'
        + '<span>' + escapeHtml(f.text) + '</span>'
        + '</div>'
      ).join('');
    }

    const eventsList = document.getElementById('eventsList');
    eventsList.innerHTML = events.map(ev => {
      const t = new Date(ev.at).toLocaleTimeString();
      return '<div class="event-row"><span class="event-time">' + escapeHtml(t) + '</span><span class="event-type">' + escapeHtml(ev.type) + '</span><span>' + escapeHtml(formatEventDetail(ev)) + '</span></div>';
    }).join('');
    eventsList.scrollTop = eventsList.scrollHeight;

    const diffsList = document.getElementById('diffsList');
    if (runFiles.length === 0) {
      diffsList.innerHTML = '<div class="muted">No files touched yet in this run.</div>';
    } else {
      diffsList.innerHTML = runFiles.map(f => {
        const meta = ROLE_META[f.role] || { label: f.role, colorHex: '#94A3B8' };
        return '<div class="event-row" style="align-items:center;justify-content:space-between;">'
          + '<div style="display:flex;align-items:center;gap:8px;">'
          + '<span class="role-dot" style="background:' + meta.colorHex + ';"></span>'
          + '<span class="badge">' + escapeHtml(f.mode.toUpperCase()) + '</span>'
          + '<button class="file-link" data-openpath="' + escapeHtml(f.path) + '">' + escapeHtml(f.path) + '</button>'
          + '</div>'
          + '<span class="muted">' + escapeHtml(meta.label) + '</span>'
          + '</div>';
      }).join('');
      diffsList.querySelectorAll('[data-openpath]').forEach(el => {
        el.addEventListener('click', () => vscode.postMessage({ type: 'openFile', path: el.getAttribute('data-openpath') }));
      });
    }

    const inspectorList = document.getElementById('inspectorList');
    inspectorList.innerHTML = runInspector.length === 0
      ? '<div class="muted">No outbound model requests recorded yet.</div>'
      : runInspector.map(entry => {
          const payloadPreview = escapeHtml(JSON.stringify(entry.messagesRedacted)).replace(/\\{\\{SECRET_\\d+\\}\\}/g, m => '<strong style="color:#facc15;">' + m + '</strong>');
          return '<div class="event-row" style="flex-direction:column;gap:4px;">'
            + '<div style="display:flex;justify-content:space-between;gap:8px;">'
            + '<span class="event-type">' + escapeHtml(entry.providerId + ' / ' + entry.model) + '</span>'
            + '<span class="badge">' + entry.redactionCount + ' redacted | ' + (entry.tokensIn + entry.tokensOut) + ' tok</span>'
            + '</div>'
            + '<div class="muted" style="word-break:break-all;">' + payloadPreview.slice(0, 500) + '</div>'
            + '</div>';
        }).join('');
  }

  document.getElementById('tabEvents').addEventListener('click', () => { activeBottomTab = 'events'; render(); });
  document.getElementById('tabTimeline').addEventListener('click', () => { activeBottomTab = 'timeline'; render(); });
  document.getElementById('tabFindings').addEventListener('click', () => { activeBottomTab = 'findings'; render(); });
  document.getElementById('tabDiffs').addEventListener('click', () => { activeBottomTab = 'diffs'; render(); });
  document.getElementById('tabInspector').addEventListener('click', () => { activeBottomTab = 'inspector'; render(); });

  document.getElementById('privacySelect').addEventListener('change', e => {
    sendCommand({ command: 'settings.update', patch: { defaultPrivacyMode: e.target.value } });
  });

  window.addEventListener('keydown', e => {
    if (!e.altKey || !currentState) return;
    if (e.key.toLowerCase() === 'p') {
      const id = getActiveRunId();
      if (!id) return;
      const run = currentState.runs[id];
      if (run && run.status === 'running') sendCommand({ command: 'run.pause', runId: id });
      else if (run && run.status === 'paused') sendCommand({ command: 'run.resume', runId: id });
    } else if (/^[1-9]$/.test(e.key)) {
      const sessions = Object.values(currentState.sessions || {});
      const target = sessions[Number(e.key) - 1];
      if (target) sendCommand({ command: 'session.switch', sessionId: target.id });
    }
  });

  document.getElementById('btnNewSession').addEventListener('click', () => {
    const count = currentState ? Object.keys(currentState.sessions || {}).length + 1 : 1;
    sendCommand({ command: 'session.create', title: 'Session ' + count });
  });
  document.getElementById('btnMockRun').addEventListener('click', () => {
    if (!currentState || !currentState.activeSessionId) return;
    sendCommand({ command: 'debug.startMockRun', sessionId: currentState.activeSessionId, stepDelayMs: 120 });
  });
  document.getElementById('concurrencySelect').addEventListener('change', e => {
    sendCommand({ command: 'settings.update', patch: { maxConcurrentAgentsPerRun: Number(e.target.value) } });
  });
  document.getElementById('runForm').addEventListener('submit', e => {
    e.preventDefault();
    const input = document.getElementById('runPromptInput');
    const req = (input.value || '').trim();
    if (!req || !currentState || !currentState.activeSessionId) return;
    input.value = '';
    sendCommand({ command: 'run.start', sessionId: currentState.activeSessionId, request: req });
  });
  document.getElementById('btnApprovePlan').addEventListener('click', () => { const id = getActiveRunId(); if (id) sendCommand({ command: 'run.approvePlan', runId: id }); });
  document.getElementById('btnRejectPlan').addEventListener('click', () => { const id = getActiveRunId(); if (id) sendCommand({ command: 'run.rejectPlan', runId: id, feedback: 'Rejected from Overview' }); });
  document.getElementById('btnPauseRun').addEventListener('click', () => { const id = getActiveRunId(); if (id) sendCommand({ command: 'run.pause', runId: id }); });
  document.getElementById('btnResumeRun').addEventListener('click', () => { const id = getActiveRunId(); if (id) sendCommand({ command: 'run.resume', runId: id }); });
  document.getElementById('btnCancelRun').addEventListener('click', () => { const id = getActiveRunId(); if (id) sendCommand({ command: 'run.cancel', runId: id }); });

  window.addEventListener('message', event => {
    const msg = event.data;
    if (msg && msg.type === 'state') {
      currentState = msg.state;
      currentInspector = msg.inspector || [];
      render();
    }
  });
  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
	}
}
