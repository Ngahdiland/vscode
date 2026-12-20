/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import {
	AgentEvent,
	AgentId,
	AgentState,
	DEFAULT_RUN_BUDGET,
	DEFAULT_SUBAGENT_SETTINGS,
	Run,
	RunId,
	Session,
	SessionId,
	SubagentSettings,
	Task
} from '../types';

export interface PendingApproval {
	readonly id: string;
	readonly runId: RunId;
	readonly taskId?: string;
	readonly kind: string;
	readonly detail: string;
	readonly requestedAt: number;
}

export interface FileTouchRecord {
	readonly path: string;
	readonly agentId: AgentId;
	readonly role: string;
	readonly mode: 'read' | 'write';
	readonly at: number;
}

export interface SubagentStoreState {
	readonly activeSessionId: SessionId | null;
	readonly sessions: Record<SessionId, Session>;
	readonly runs: Record<RunId, Run>;
	readonly agents: Record<AgentId, AgentState>;
	readonly eventsByRun: Record<RunId, readonly AgentEvent[]>;
	readonly filesByRun: Record<RunId, Record<string, FileTouchRecord>>;
	readonly pendingApprovals: Record<string, PendingApproval>;
	readonly settings: SubagentSettings;
}

export type StoreListener = (state: SubagentStoreState) => void;

/**
 * Shared reactive state store (replaces Zustand natively in VS Code / Nodal).
 * Both the Overview section and the IDE section read from this single store,
 * reduced purely from batched AgentEvent streams and persisted state hydration.
 */
export class SubagentStore {
	private state: SubagentStoreState = {
		activeSessionId: null,
		sessions: {},
		runs: {},
		agents: {},
		eventsByRun: {},
		filesByRun: {},
		pendingApprovals: {},
		settings: { ...DEFAULT_SUBAGENT_SETTINGS }
	};

	private readonly listeners = new Set<StoreListener>();

	public getState(): SubagentStoreState {
		return this.state;
	}

	public subscribe(listener: StoreListener): { dispose(): void } {
		this.listeners.add(listener);
		return {
			dispose: () => {
				this.listeners.delete(listener);
			}
		};
	}

	public hydrate(params: {
		sessions: readonly Session[];
		runs: readonly Run[];
		eventsByRun?: Record<RunId, readonly AgentEvent[]>;
		settings?: SubagentSettings;
		activeSessionId?: SessionId | null;
	}): void {
		const sessionsMap: Record<SessionId, Session> = {};
		for (const s of params.sessions) {
			sessionsMap[s.id] = s;
		}
		const runsMap: Record<RunId, Run> = {};
		for (const r of params.runs) {
			runsMap[r.id] = r;
		}

		const nextActive =
			params.activeSessionId && sessionsMap[params.activeSessionId]
				? params.activeSessionId
				: params.sessions[0]?.id ?? null;

		this.state = {
			...this.state,
			activeSessionId: nextActive,
			sessions: sessionsMap,
			runs: runsMap,
			eventsByRun: params.eventsByRun ? { ...params.eventsByRun } : {},
			settings: params.settings ? { ...params.settings } : this.state.settings
		};
		this.notify();
	}

	public setActiveSession(sessionId: SessionId | null): void {
		if (sessionId !== null && !this.state.sessions[sessionId]) {
			return;
		}
		this.state = { ...this.state, activeSessionId: sessionId };
		this.notify();
	}

	public upsertSession(session: Session): void {
		const sessions = { ...this.state.sessions, [session.id]: session };
		const activeSessionId = this.state.activeSessionId ?? session.id;
		this.state = { ...this.state, sessions, activeSessionId };
		this.notify();
	}

	public removeSession(sessionId: SessionId): void {
		const existing = this.state.sessions[sessionId];
		if (!existing) {
			return;
		}
		const sessions = { ...this.state.sessions };
		delete sessions[sessionId];

		const runs = { ...this.state.runs };
		const eventsByRun = { ...this.state.eventsByRun };
		for (const runId of existing.runIds) {
			delete runs[runId];
			delete eventsByRun[runId];
		}

		const remainingIds = Object.keys(sessions);
		const activeSessionId =
			this.state.activeSessionId === sessionId ? (remainingIds[0] ?? null) : this.state.activeSessionId;

		this.state = { ...this.state, sessions, runs, eventsByRun, activeSessionId };
		this.notify();
	}

	public updateSettings(settings: SubagentSettings): void {
		this.state = { ...this.state, settings: { ...settings } };
		this.notify();
	}

	public applyEvents(events: readonly AgentEvent[]): void {
		if (events.length === 0) {
			return;
		}
		let next = this.state;
		for (const event of events) {
			next = reduceEvent(next, event);
		}
		this.state = next;
		this.notify();
	}

	private notify(): void {
		for (const listener of Array.from(this.listeners)) {
			listener(this.state);
		}
	}
}

function reduceEvent(state: SubagentStoreState, event: AgentEvent): SubagentStoreState {
	const prevRunEvents = state.eventsByRun[event.runId] ?? [];
	const eventsByRun: Record<RunId, readonly AgentEvent[]> = {
		...state.eventsByRun,
		[event.runId]: [...prevRunEvents, event]
	};

	const base: SubagentStoreState = { ...state, eventsByRun };

	switch (event.type) {
		case 'run.created': {
			const existingRun = base.runs[event.runId];
			const newRun: Run = existingRun ?? {
				id: event.runId,
				sessionId: event.sessionId,
				request: event.request ?? 'Untitled run',
				mode: event.mode ?? 'pipeline',
				status: 'planning',
				plan: { version: 1, rationale: '', taskOrder: [], approvedByUser: false },
				tasks: {},
				budget: { ...DEFAULT_RUN_BUDGET },
				usage: { tokensIn: 0, tokensOut: 0, credits: 0, perAgent: {} },
				createdAt: event.at
			};
			const runs = { ...base.runs, [event.runId]: newRun };
			const session = base.sessions[event.sessionId];
			const sessions = session
				? {
					...base.sessions,
					[session.id]: {
						...session,
						activeRunId: event.runId,
						updatedAt: event.at,
						runIds: session.runIds.includes(event.runId) ? session.runIds : [...session.runIds, event.runId]
					}
				}
				: base.sessions;
			return { ...base, runs, sessions };
		}

		case 'run.status': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			const isTerminal = event.status === 'completed' || event.status === 'failed' || event.status === 'cancelled';
			const updatedRun: Run = {
				...run,
				status: event.status,
				pauseReason: event.status === 'paused' ? event.reason : undefined,
				finishedAt: isTerminal ? event.at : run.finishedAt
			};
			return { ...base, runs: { ...base.runs, [run.id]: updatedRun } };
		}

		case 'plan.proposed': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			const tasks: Record<string, Task> = {};
			for (const t of event.tasks) {
				tasks[t.id] = t;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, mode: event.mode ?? run.mode, plan: event.plan, tasks }
				}
			};
		}

		case 'plan.approved': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, plan: { ...run.plan, approvedByUser: true } }
				}
			};
		}

		case 'plan.revised': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			const tasks = event.tasks
				? Object.fromEntries(event.tasks.map(t => [t.id, t]))
				: run.tasks;
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, mode: event.mode ?? run.mode, plan: event.plan, tasks }
				}
			};
		}

		case 'contract.created': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, contract: event.contract }
				}
			};
		}

		case 'task.status': {
			const run = base.runs[event.runId];
			const task = run?.tasks[event.taskId];
			if (!run || !task) {
				return base;
			}
			const updatedTask: Task = {
				...task,
				status: event.status,
				waitingOn: event.waitingOn,
				blockedReason: event.blockedReason,
				attempts: event.status === 'running' ? task.attempts + 1 : task.attempts,
				startedAt: event.status === 'running' && !task.startedAt ? event.at : task.startedAt,
				finishedAt:
					event.status === 'done' || event.status === 'failed' || event.status === 'skipped' || event.status === 'cancelled'
						? event.at
						: task.finishedAt
			};
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: {
						...run,
						tasks: { ...run.tasks, [task.id]: updatedTask }
					}
				}
			};
		}

		case 'agent.status': {
			return {
				...base,
				agents: {
					...base.agents,
					[event.agentId]: event.state
				}
			};
		}

		case 'agent.action': {
			const existing = base.agents[event.agentId];
			if (!existing) {
				return base;
			}
			return {
				...base,
				agents: {
					...base.agents,
					[event.agentId]: {
						...existing,
						currentAction: event.description,
						lastEventAt: event.at
					}
				}
			};
		}

		case 'file.touched': {
			const agent = base.agents[event.agentId];
			const prevForRun = base.filesByRun[event.runId] ?? {};
			const existing = prevForRun[event.path];
			// Keep 'write' mode sticky over later 'read' touches for file markers
			const nextMode: 'read' | 'write' = existing?.mode === 'write' ? 'write' : event.mode;
			return {
				...base,
				filesByRun: {
					...base.filesByRun,
					[event.runId]: {
						...prevForRun,
						[event.path]: {
							path: event.path,
							agentId: event.agentId,
							role: agent?.role ?? 'ui',
							mode: nextMode,
							at: event.at
						}
					}
				}
			};
		}

		case 'handoff.created': {
			const run = base.runs[event.runId];
			const task = run?.tasks[event.taskId];
			if (!run || !task) {
				return base;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: {
						...run,
						tasks: {
							...run.tasks,
							[task.id]: { ...task, handoff: event.handoff }
						}
					}
				}
			};
		}

		case 'approval.requested': {
			const id = event.approvalId ?? `${event.runId}:${event.kind}:${event.at}`;
			return {
				...base,
				pendingApprovals: {
					...base.pendingApprovals,
					[id]: {
						id,
						runId: event.runId,
						taskId: event.taskId,
						kind: event.kind,
						detail: event.detail,
						requestedAt: event.at
					}
				}
			};
		}

		case 'approval.resolved': {
			const pendingApprovals = { ...base.pendingApprovals };
			if (event.approvalId && pendingApprovals[event.approvalId]) {
				delete pendingApprovals[event.approvalId];
			} else {
				for (const [id, item] of Object.entries(pendingApprovals)) {
					if (item.runId === event.runId && item.kind === event.kind) {
						delete pendingApprovals[id];
						break;
					}
				}
			}
			return { ...base, pendingApprovals };
		}

		case 'usage.updated': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, usage: event.usage }
				}
			};
		}

		case 'run.summary': {
			const run = base.runs[event.runId];
			if (!run) {
				return base;
			}
			return {
				...base,
				runs: {
					...base.runs,
					[run.id]: { ...run, summary: event.summary }
				}
			};
		}

		default:
			return base;
	}
}
