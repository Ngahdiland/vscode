/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import {
	CommandResult,
	RunId,
	Session,
	SessionId,
	SimpleCancellationTokenSource,
	SubagentCommand,
	SubagentCommandSchema,
	SubagentSettingsSchema
} from '../types';
import { EventBus } from '../store/eventBus';
import { RunStore } from '../store/runStore';
import { SubagentStore } from './subagentStore';
import { SubagentOrchestrator } from '../runtime/orchestrator';

export interface MockRunLauncher {
	startMockRun(params: {
		sessionId: SessionId;
		request: string;
		stepDelayMs: number;
		cancellationToken: SimpleCancellationTokenSource['token'];
	}): Promise<RunId>;
}

export interface CommandRouterOptions {
	readonly runStore: RunStore;
	readonly eventBus: EventBus;
	readonly store: SubagentStore;
	readonly defaultWorkspaceRoot: string;
	readonly mockRunLauncher?: MockRunLauncher;
	readonly orchestrator?: SubagentOrchestrator;
}

/**
 * Validates every UI/IPC command with Zod (Section 11.2) and routes it to the runtime.
 * Never accepts raw filesystem execution paths or shell commands from the renderer.
 */
export class SubagentCommandRouter {
	private readonly runStore: RunStore;
	private readonly eventBus: EventBus;
	private readonly store: SubagentStore;
	private readonly defaultWorkspaceRoot: string;
	private readonly mockRunLauncher?: MockRunLauncher;
	private readonly orchestrator?: SubagentOrchestrator;
	private readonly activeCtsByRun = new Map<RunId, SimpleCancellationTokenSource>();

	constructor(options: CommandRouterOptions) {
		this.runStore = options.runStore;
		this.eventBus = options.eventBus;
		this.store = options.store;
		this.defaultWorkspaceRoot = options.defaultWorkspaceRoot;
		this.mockRunLauncher = options.mockRunLauncher;
		this.orchestrator = options.orchestrator;
	}

	public async dispatch(rawCommand: unknown): Promise<CommandResult> {
		const parsed = SubagentCommandSchema.safeParse(rawCommand);
		if (!parsed.success) {
			const issueText = parsed.error.issues.map(i => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ');
			return { ok: false, error: `Invalid command payload: ${issueText}` };
		}

		const cmd: SubagentCommand = parsed.data;

		switch (cmd.command) {
			case 'session.create': {
				const now = Date.now();
				const settings = this.store.getState().settings;
				const session: Session = {
					id: `sess_${crypto.randomBytes(6).toString('hex')}`,
					title: cmd.title ?? 'New Session',
					createdAt: now,
					updatedAt: now,
					runIds: [],
					messages: [],
					workspace: {
						kind: 'shared',
						rootPath: this.defaultWorkspaceRoot
					},
					privacyMode: cmd.privacyMode ?? settings.defaultPrivacyMode,
					autoRun: settings.autoRunDefault
				};
				this.runStore.saveSession(session);
				this.store.upsertSession(session);
				this.store.setActiveSession(session.id);
				return { ok: true, data: session };
			}

			case 'session.switch': {
				const session = this.store.getState().sessions[cmd.sessionId];
				if (!session) {
					return { ok: false, error: `Session not found: ${cmd.sessionId}` };
				}
				// View-only switch: background runs continue untouched.
				this.store.setActiveSession(session.id);
				return { ok: true, data: { activeSessionId: session.id } };
			}

			case 'session.rename': {
				const session = this.store.getState().sessions[cmd.sessionId];
				if (!session) {
					return { ok: false, error: `Session not found: ${cmd.sessionId}` };
				}
				const updated: Session = { ...session, title: cmd.title, updatedAt: Date.now() };
				this.runStore.saveSession(updated);
				this.store.upsertSession(updated);
				return { ok: true, data: updated };
			}

			case 'session.delete': {
				const session = this.store.getState().sessions[cmd.sessionId];
				if (!session) {
					return { ok: false, error: `Session not found: ${cmd.sessionId}` };
				}
				if (session.activeRunId) {
					this.activeCtsByRun.get(session.activeRunId)?.cancel();
				}
				this.runStore.deleteSession(session.id);
				this.store.removeSession(session.id);
				return { ok: true, data: { deletedSessionId: session.id } };
			}

			case 'settings.update': {
				const current = this.store.getState().settings;
				const merged = SubagentSettingsSchema.parse({
					...current,
					...cmd.patch,
					roleModels: cmd.patch.roleModels
						? { ...current.roleModels, ...cmd.patch.roleModels }
						: current.roleModels
				});
				this.runStore.saveSettings(merged);
				this.store.updateSettings(merged);
				return { ok: true, data: merged };
			}

			case 'run.cancel': {
				const run = this.store.getState().runs[cmd.runId];
				if (!run) {
					return { ok: false, error: `Run not found: ${cmd.runId}` };
				}
				if (this.orchestrator?.cancelRun(cmd.runId)) {
					return { ok: true, data: { runId: cmd.runId, status: 'cancelled' } };
				}
				this.activeCtsByRun.get(cmd.runId)?.cancel();
				this.eventBus.emit({
					type: 'run.status',
					runId: cmd.runId,
					status: 'cancelled',
					reason: 'Cancelled by user',
					at: Date.now()
				});
				this.eventBus.flush();
				const updated = this.store.getState().runs[cmd.runId];
				if (updated) {
					this.runStore.saveRun(updated);
				}
				return { ok: true, data: { runId: cmd.runId, status: 'cancelled' } };
			}

			case 'run.pause': {
				const run = this.store.getState().runs[cmd.runId];
				if (!run) {
					return { ok: false, error: `Run not found: ${cmd.runId}` };
				}
				if (this.orchestrator?.pauseRun(cmd.runId)) {
					return { ok: true, data: { runId: cmd.runId, status: 'paused' } };
				}
				this.eventBus.emit({
					type: 'run.status',
					runId: cmd.runId,
					status: 'paused',
					reason: 'Paused by user',
					at: Date.now()
				});
				this.eventBus.flush();
				const updated = this.store.getState().runs[cmd.runId];
				if (updated) {
					this.runStore.saveRun(updated);
				}
				return { ok: true, data: { runId: cmd.runId, status: 'paused' } };
			}

			case 'run.resume': {
				const run = this.store.getState().runs[cmd.runId];
				if (!run) {
					return { ok: false, error: `Run not found: ${cmd.runId}` };
				}
				if (this.orchestrator?.resumeRun(cmd.runId)) {
					return { ok: true, data: { runId: cmd.runId, status: 'running' } };
				}
				this.eventBus.emit({
					type: 'run.status',
					runId: cmd.runId,
					status: 'running',
					at: Date.now()
				});
				this.eventBus.flush();
				const updated = this.store.getState().runs[cmd.runId];
				if (updated) {
					this.runStore.saveRun(updated);
				}
				return { ok: true, data: { runId: cmd.runId, status: 'running' } };
			}

			case 'run.start': {
				const session = this.store.getState().sessions[cmd.sessionId];
				if (!session) {
					return { ok: false, error: `Session not found: ${cmd.sessionId}` };
				}
				if (!this.orchestrator) {
					return { ok: false, error: 'Orchestrator is not configured.' };
				}
				const { runId } = await this.orchestrator.startRun({
					session,
					request: cmd.request,
					autoRun: cmd.options?.autoRun,
					maxConcurrentAgents: cmd.options?.maxConcurrentAgents
				});
				return { ok: true, data: { runId } };
			}

			case 'run.approvePlan': {
				if (!this.orchestrator?.approvePlan(cmd.runId, cmd.edits)) {
					return { ok: false, error: `No pending plan approval found for run ${cmd.runId}` };
				}
				return { ok: true, data: { runId: cmd.runId, approved: true } };
			}

			case 'run.rejectPlan': {
				if (!this.orchestrator?.rejectPlan(cmd.runId, cmd.feedback)) {
					return { ok: false, error: `No pending plan approval found for run ${cmd.runId}` };
				}
				return { ok: true, data: { runId: cmd.runId, approved: false } };
			}

			case 'task.skip': {
				if (!this.orchestrator?.skipTask(cmd.runId, cmd.taskId)) {
					return { ok: false, error: `Active task ${cmd.taskId} not found in run ${cmd.runId}` };
				}
				return { ok: true, data: { runId: cmd.runId, taskId: cmd.taskId, status: 'skipped' } };
			}

			case 'task.reassignModel': {
				if (!this.orchestrator?.reassignTaskModel(cmd.runId, cmd.taskId, cmd.model)) {
					return { ok: false, error: `Active task ${cmd.taskId} not found in run ${cmd.runId}` };
				}
				return { ok: true, data: { runId: cmd.runId, taskId: cmd.taskId, model: cmd.model } };
			}

			case 'approval.resolve': {
				if (cmd.approvalId.startsWith('plan_') && this.orchestrator) {
					const ok = cmd.approved
						? this.orchestrator.approvePlan(cmd.runId)
						: this.orchestrator.rejectPlan(cmd.runId, 'Rejected by user');
					if (ok) {
						return { ok: true, data: { runId: cmd.runId, approvalId: cmd.approvalId, approved: cmd.approved } };
					}
				}
				return { ok: false, error: `No pending approval "${cmd.approvalId}" for run ${cmd.runId}` };
			}

			case 'debug.startMockRun': {
				const session = this.store.getState().sessions[cmd.sessionId];
				if (!session) {
					return { ok: false, error: `Session not found: ${cmd.sessionId}` };
				}
				if (!this.mockRunLauncher) {
					return { ok: false, error: 'Mock run launcher is not configured.' };
				}
				const cts = new SimpleCancellationTokenSource();
				const runId = await this.mockRunLauncher.startMockRun({
					sessionId: session.id,
					request: cmd.request ?? 'Add login form and auth API with tests',
					stepDelayMs: cmd.stepDelayMs ?? 120,
					cancellationToken: cts.token
				});
				this.activeCtsByRun.set(runId, cts);
				return { ok: true, data: { runId } };
			}

			case 'task.retry': {
				if (!this.orchestrator?.retryTask(cmd.runId, cmd.taskId)) {
					return { ok: false, error: `Active task ${cmd.taskId} not found in run ${cmd.runId}` };
				}
				return { ok: true, data: { runId: cmd.runId, taskId: cmd.taskId, status: 'ready' } };
			}

			case 'agent.pause': {
				if (!this.orchestrator?.pauseAgent(cmd.runId, cmd.agentId)) {
					return { ok: false, error: `Active run ${cmd.runId} not found for agent ${cmd.agentId}` };
				}
				return { ok: true, data: { runId: cmd.runId, agentId: cmd.agentId, status: 'paused' } };
			}

			case 'agent.kill': {
				if (!this.orchestrator?.killAgent(cmd.runId, cmd.agentId)) {
					return { ok: false, error: `Active run ${cmd.runId} not found for agent ${cmd.agentId}` };
				}
				return { ok: true, data: { runId: cmd.runId, agentId: cmd.agentId, status: 'killed' } };
			}
		}
	}

	public dispose(): void {
		for (const cts of this.activeCtsByRun.values()) {
			cts.cancel();
			cts.dispose();
		}
		this.activeCtsByRun.clear();
	}
}
