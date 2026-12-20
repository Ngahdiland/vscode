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
	private readonly activeCtsByRun = new Map<RunId, SimpleCancellationTokenSource>();

	constructor(options: CommandRouterOptions) {
		this.runStore = options.runStore;
		this.eventBus = options.eventBus;
		this.store = options.store;
		this.defaultWorkspaceRoot = options.defaultWorkspaceRoot;
		this.mockRunLauncher = options.mockRunLauncher;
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

			case 'run.start':
			case 'run.approvePlan':
			case 'run.rejectPlan':
			case 'task.retry':
			case 'task.skip':
			case 'task.reassignModel':
			case 'agent.pause':
			case 'agent.kill':
			case 'approval.resolve': {
				return {
					ok: false,
					error: `Command "${cmd.command}" is validated and registered, and will be wired to the Orchestrator/Scheduler in Milestone S1.`
				};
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
