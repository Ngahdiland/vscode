/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as path from 'path';
import { z } from 'zod';
import {
	AgentRole,
	AgentRoleSchema,
	Contract,
	ContractSchema,
	DEFAULT_RUN_BUDGET,
	Run,
	RunBudget,
	RunId,
	RunMode,
	RunModeSchema,
	Session,
	SimpleCancellationTokenSource,
	Task,
	TaskEdit,
	TaskId,
	WorkspaceRef
} from '../types';
import { EventBus } from '../store/eventBus';
import { RunStore } from '../store/runStore';
import { SubagentStore } from '../ui/subagentStore';
import { ModelGateway } from '../gateway/modelGateway';
import { ToolExecutor } from '../tools/toolExecutor';
import { doOwnedPathsOverlap, isSharedProtectedFile } from '../tools/fileOwnership';
import { MergeWorkspaceResult, WorkspaceManager } from '../workspace/workspaceManager';
import { AppConcurrencyPool } from './concurrencyPool';
import { SubagentRunner } from './subagentRunner';
import { DagScheduler } from './scheduler';

const PlannedTaskInputSchema = z.object({
	id: z.string().min(1).max(64),
	title: z.string().min(1).max(200),
	goal: z.string().min(1).max(2000),
	role: AgentRoleSchema.refine(r => r !== 'orchestrator', 'Subagent tasks must not be assigned to orchestrator'),
	dependsOn: z.array(z.string().min(1)).default([]),
	ownedPaths: z.array(z.string().min(1)).default([]),
	readPaths: z.array(z.string().min(1)).default([]),
	expectedOutputs: z.array(z.string().min(1)).default([])
});

const OrchestratorPlanOutputSchema = z.object({
	mode: RunModeSchema,
	rationale: z.string().min(1).max(2000),
	contract: ContractSchema.optional(),
	tasks: z.array(PlannedTaskInputSchema).min(1).max(20)
});

type OrchestratorPlanOutput = z.infer<typeof OrchestratorPlanOutputSchema>;

function isReachable(tasksById: Map<TaskId, { dependsOn: TaskId[] }>, from: TaskId, target: TaskId): boolean {
	const visited = new Set<TaskId>();
	const stack = [from];
	while (stack.length > 0) {
		const cur = stack.pop()!;
		if (cur === target) {
			return true;
		}
		if (visited.has(cur)) {
			continue;
		}
		visited.add(cur);
		const deps = tasksById.get(cur)?.dependsOn ?? [];
		for (const d of deps) {
			stack.push(d);
		}
	}
	return false;
}

/**
 * Plan-time guard (Section 5.2 & 8.3):
 * Ensures no two tasks that can run in parallel share overlapping ownedPaths
 * or both write to a shared protected file (package.json, lockfiles, configs).
 */
export function enforceNonOverlappingOwnedPaths(
	tasks: Array<{ id: TaskId; dependsOn: TaskId[]; ownedPaths: string[] }>,
	order: readonly TaskId[]
): void {
	const byId = new Map(tasks.map(t => [t.id, t]));
	for (let i = 0; i < order.length; i++) {
		const a = byId.get(order[i]);
		if (!a) {
			continue;
		}
		const aTouchesShared = a.ownedPaths.some(p => isSharedProtectedFile(p));
		for (let j = i + 1; j < order.length; j++) {
			const b = byId.get(order[j]);
			if (!b) {
				continue;
			}
			// Already ordered?
			if (isReachable(byId, b.id, a.id)) {
				continue;
			}
			const bTouchesShared = b.ownedPaths.some(p => isSharedProtectedFile(p));
			if (doOwnedPathsOverlap(a.ownedPaths, b.ownedPaths) || (aTouchesShared && bTouchesShared)) {
				b.dependsOn.push(a.id);
			}
		}
	}
}

/**
 * Validates DAG acyclicity and returns topological order (Kahn's algorithm).
 * Returns error string if any dependency is unknown or forms a cycle.
 */
export function validateAndOrderDag(tasks: readonly { id: string; dependsOn: string[] }[]): { ok: true; order: TaskId[] } | { ok: false; error: string } {
	const ids = new Set(tasks.map(t => t.id));
	const inDegree = new Map<string, number>();
	const dependents = new Map<string, string[]>();

	for (const t of tasks) {
		inDegree.set(t.id, 0);
		dependents.set(t.id, []);
	}

	for (const t of tasks) {
		for (const dep of t.dependsOn) {
			if (!ids.has(dep)) {
				return { ok: false, error: `Task "${t.id}" depends on unknown task "${dep}".` };
			}
			if (dep === t.id) {
				return { ok: false, error: `Task "${t.id}" cannot depend on itself.` };
			}
			inDegree.set(t.id, (inDegree.get(t.id) ?? 0) + 1);
			dependents.get(dep)!.push(t.id);
		}
	}

	const queue: string[] = [];
	for (const t of tasks) {
		if ((inDegree.get(t.id) ?? 0) === 0) {
			queue.push(t.id);
		}
	}

	const order: string[] = [];
	while (queue.length > 0) {
		const id = queue.shift()!;
		order.push(id);
		for (const next of dependents.get(id) ?? []) {
			const deg = (inDegree.get(next) ?? 1) - 1;
			inDegree.set(next, deg);
			if (deg === 0) {
				queue.push(next);
			}
		}
	}

	if (order.length !== tasks.length) {
		return { ok: false, error: 'Dependency cycle detected in plan.' };
	}

	return { ok: true, order };
}

function extractJsonObject(text: string): unknown {
	const trimmed = text.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = fenced?.[1]?.trim() ?? trimmed;
	const start = candidate.indexOf('{');
	const end = candidate.lastIndexOf('}');
	const slice = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
	return JSON.parse(slice);
}

interface ActiveRunControl {
	run: Run;
	cts: SimpleCancellationTokenSource;
	scheduler: DagScheduler;
	approvalResolver?: (decision: { approved: boolean; edits?: TaskEdit[]; feedback?: string }) => void;
	completionPromise: Promise<void>;
}

export interface RunNotification {
	readonly sessionId: string;
	readonly runId: RunId;
	readonly kind: 'approval_needed' | 'completed' | 'failed';
	readonly message: string;
	readonly isBackgroundSession: boolean;
}

export interface OrchestratorOptions {
	readonly gateway: ModelGateway;
	readonly toolExecutor: ToolExecutor;
	readonly eventBus: EventBus;
	readonly runStore: RunStore;
	readonly store: SubagentStore;
	readonly concurrencyPool?: AppConcurrencyPool;
	readonly workspaceManager?: WorkspaceManager;
	readonly isolateWorkspaces?: boolean;
	readonly onNotification?: (note: RunNotification) => void;
	readonly defaultModel?: string;
}

/**
 * Milestone S1-S5 Orchestrator (Section 5 & 9).
 * Plans and coordinates subagents across multiple concurrent sessions; never writes feature code itself.
 */
export class SubagentOrchestrator {
	private readonly runner: SubagentRunner;
	private readonly activeRuns = new Map<RunId, ActiveRunControl>();
	private readonly runWorkspaces = new Map<RunId, { ref: WorkspaceRef; baseRoot: string }>();
	private readonly defaultModel: string;

	constructor(private readonly options: OrchestratorOptions) {
		this.runner = new SubagentRunner(options.gateway, options.toolExecutor, options.eventBus);
		this.defaultModel = options.defaultModel ?? 'claude-sonnet-4-6';
	}

	public resolveModelForRole(role: AgentRole, taskOverride?: string): string {
		if (taskOverride) {
			return taskOverride;
		}
		const configured = this.options.store.getState().settings.roleModels[role];
		if (configured) {
			return configured;
		}
		if (role === 'orchestrator') {
			return 'claude-opus-4-6';
		}
		if (role === 'tester' || role === 'docs' || role === 'explorer') {
			return 'gemini-2.5-flash';
		}
		return this.defaultModel;
	}

	public async startRun(params: {
		session: Session;
		request: string;
		autoRun?: boolean;
		maxConcurrentAgents?: number;
	}): Promise<{ runId: RunId; completion: Promise<void> }> {
		const runId: RunId = `run_${crypto.randomBytes(6).toString('hex')}`;
		const now = Date.now();
		const budget: RunBudget = {
			...DEFAULT_RUN_BUDGET,
			maxConcurrentAgents: params.maxConcurrentAgents ?? this.options.store.getState().settings.maxConcurrentAgentsPerRun
		};

		const run: Run = {
			id: runId,
			sessionId: params.session.id,
			request: params.request,
			mode: 'pipeline',
			status: 'planning',
			plan: { version: 1, rationale: '', taskOrder: [], approvedByUser: false },
			tasks: {},
			budget,
			usage: { tokensIn: 0, tokensOut: 0, credits: 0, perAgent: {} },
			createdAt: now
		};

		const cts = new SimpleCancellationTokenSource();
		const scheduler = new DagScheduler({
			runner: this.runner,
			eventBus: this.options.eventBus,
			resolveModelForRole: (role, override) => this.resolveModelForRole(role, override),
			onPersistRun: r => this.persistRun(r),
			concurrencyPool: this.options.concurrencyPool
		});

		this.options.eventBus.emit({
			type: 'run.created',
			runId,
			sessionId: params.session.id,
			request: params.request,
			mode: 'pipeline',
			at: now
		});
		this.persistRun(run);

		const control: ActiveRunControl = {
			run,
			cts,
			scheduler,
			completionPromise: Promise.resolve()
		};
		this.activeRuns.set(runId, control);

		const autoApprove = params.autoRun ?? params.session.autoRun ?? this.options.store.getState().settings.autoRunDefault;
		control.completionPromise = this.executeLifecycle(control, params.session.workspace.rootPath, autoApprove);
		return { runId, completion: control.completionPromise };
	}

	public approvePlan(runId: RunId, edits?: TaskEdit[]): boolean {
		const control = this.activeRuns.get(runId);
		if (!control?.approvalResolver) {
			return false;
		}
		const resolve = control.approvalResolver;
		control.approvalResolver = undefined;
		resolve({ approved: true, edits });
		return true;
	}

	public rejectPlan(runId: RunId, feedback: string): boolean {
		const control = this.activeRuns.get(runId);
		if (!control?.approvalResolver) {
			return false;
		}
		const resolve = control.approvalResolver;
		control.approvalResolver = undefined;
		resolve({ approved: false, feedback });
		return true;
	}

	public pauseRun(runId: RunId): boolean {
		const control = this.activeRuns.get(runId);
		if (!control) {
			return false;
		}
		control.scheduler.pause();
		this.setRunStatus(control.run, 'paused', 'Paused by user');
		return true;
	}

	public resumeRun(runId: RunId): boolean {
		const control = this.activeRuns.get(runId);
		if (!control) {
			return false;
		}
		control.scheduler.resume();
		this.setRunStatus(control.run, 'running');
		return true;
	}

	public cancelRun(runId: RunId): boolean {
		const control = this.activeRuns.get(runId);
		if (!control) {
			return false;
		}
		control.cts.cancel();
		if (control.approvalResolver) {
			const resolve = control.approvalResolver;
			control.approvalResolver = undefined;
			resolve({ approved: false, feedback: 'Cancelled by user' });
		}
		this.setRunStatus(control.run, 'cancelled', 'Cancelled by user');
		return true;
	}

	public skipTask(runId: RunId, taskId: TaskId): boolean {
		const control = this.activeRuns.get(runId);
		const task = control?.run.tasks[taskId];
		if (!control || !task) {
			return false;
		}
		task.status = 'skipped';
		this.options.eventBus.emit({
			type: 'task.status',
			runId,
			taskId,
			status: 'skipped',
			at: Date.now()
		});
		this.persistRun(control.run);
		return true;
	}

	public reassignTaskModel(runId: RunId, taskId: TaskId, model: string): boolean {
		const control = this.activeRuns.get(runId);
		const task = control?.run.tasks[taskId];
		if (!control || !task) {
			return false;
		}
		task.modelOverride = model;
		this.persistRun(control.run);
		return true;
	}

	public retryTask(runId: RunId, taskId: TaskId): boolean {
		const control = this.activeRuns.get(runId);
		const task = control?.run.tasks[taskId];
		if (!control || !task) {
			return false;
		}
		task.attempts = 0;
		task.status = 'ready';
		task.blockedReason = undefined;
		this.options.eventBus.emit({
			type: 'task.status',
			runId,
			taskId,
			status: 'ready',
			waitingOn: [],
			at: Date.now()
		});
		this.persistRun(control.run);
		return true;
	}

	public pauseAgent(runId: RunId, agentId: string): boolean {
		const control = this.activeRuns.get(runId);
		if (!control) {
			return false;
		}
		control.scheduler.pause();
		const existing = this.options.store.getState().agents[agentId];
		if (existing) {
			this.options.eventBus.emit({
				type: 'agent.status',
				runId,
				agentId,
				state: { ...existing, status: 'waiting', currentAction: 'Paused by user', lastEventAt: Date.now() },
				at: Date.now()
			});
		}
		return true;
	}

	public killAgent(runId: RunId, agentId: string): boolean {
		const control = this.activeRuns.get(runId);
		if (!control) {
			return false;
		}
		const existing = this.options.store.getState().agents[agentId];
		if (existing) {
			this.options.eventBus.emit({
				type: 'agent.status',
				runId,
				agentId,
				state: { ...existing, status: 'error', currentAction: 'Killed by user', lastEventAt: Date.now() },
				at: Date.now()
			});
			if (existing.taskId && control.run.tasks[existing.taskId]) {
				const task = control.run.tasks[existing.taskId];
				task.status = 'cancelled';
				this.options.eventBus.emit({
					type: 'task.status',
					runId,
					taskId: task.id,
					status: 'cancelled',
					blockedReason: 'Agent killed by user',
					at: Date.now()
				});
			}
		}
		this.persistRun(control.run);
		return true;
	}

	public getRunWorkspace(runId: RunId): WorkspaceRef | undefined {
		return this.runWorkspaces.get(runId)?.ref;
	}

	public async applyRunWorkspace(runId: RunId): Promise<MergeWorkspaceResult> {
		const entry = this.runWorkspaces.get(runId);
		if (!entry || !this.options.workspaceManager) {
			return { ok: true, mergedFiles: [] };
		}
		return this.options.workspaceManager.applyRunWorkspace(entry.ref, entry.baseRoot);
	}

	public async cleanupRunWorkspace(runId: RunId): Promise<void> {
		const entry = this.runWorkspaces.get(runId);
		if (!entry || !this.options.workspaceManager) {
			return;
		}
		await this.options.workspaceManager.cleanupRunWorkspace(entry.ref, entry.baseRoot);
		this.runWorkspaces.delete(runId);
	}

	/**
	 * Resumes a persisted `paused` run recovered after an app restart (Section 10).
	 * Completed (`done`) tasks are never redone; only remaining `ready`/`queued` tasks execute.
	 */
	public resumePersistedRun(runId: RunId): { ok: boolean; completion?: Promise<void>; error?: string } {
		if (this.activeRuns.has(runId)) {
			this.resumeRun(runId);
			return { ok: true, completion: this.activeRuns.get(runId)?.completionPromise };
		}
		const saved = this.options.store.getState().runs[runId] ?? this.options.runStore.loadRun(runId);
		if (!saved) {
			return { ok: false, error: `Run not found: ${runId}` };
		}
		const session = this.options.store.getState().sessions[saved.sessionId];
		if (!session) {
			return { ok: false, error: `Session not found: ${saved.sessionId}` };
		}

		// Deep-clone run so scheduler mutates cleanly
		const run: Run = JSON.parse(JSON.stringify(saved)) as Run;
		this.options.gateway.seedUsage(run.id, run.usage);

		const cts = new SimpleCancellationTokenSource();
		const scheduler = new DagScheduler({
			runner: this.runner,
			eventBus: this.options.eventBus,
			resolveModelForRole: (role, override) => this.resolveModelForRole(role, override),
			onPersistRun: r => this.persistRun(r),
			concurrencyPool: this.options.concurrencyPool
		});

		const control: ActiveRunControl = {
			run,
			cts,
			scheduler,
			completionPromise: Promise.resolve()
		};
		this.activeRuns.set(run.id, control);

		control.completionPromise = (async () => {
			try {
				this.setRunStatus(run, 'running');
				const workspaceRoot = this.runWorkspaces.get(run.id)?.ref.rootPath ?? session.workspace.rootPath;
				const workspaceName = path.basename(session.workspace.rootPath) || 'Workspace';
				const execRes = await scheduler.executeRun(run, workspaceRoot, workspaceName, cts.token);
				if (cts.token.isCancellationRequested) {
					this.setRunStatus(run, 'cancelled', 'Cancelled by user');
					return;
				}
				if (!execRes.ok) {
					this.setRunStatus(run, 'failed', execRes.error ?? 'Task execution failed');
					this.notify(run, 'failed', execRes.error ?? 'Run failed');
					return;
				}
				const summary = this.composeFinalSummary(run);
				run.summary = summary;
				run.usage = this.options.gateway.getUsage(run.id);
				this.options.eventBus.emit({ type: 'run.summary', runId: run.id, summary, at: Date.now() });
				this.setRunStatus(run, 'completed');
				this.notify(run, 'completed', `Run completed in session "${session.title}".`);
			} finally {
				this.options.eventBus.flush();
				this.persistRun(run);
				cts.dispose();
				this.activeRuns.delete(run.id);
			}
		})();

		return { ok: true, completion: control.completionPromise };
	}

	private notify(run: Run, kind: RunNotification['kind'], message: string): void {
		if (!this.options.onNotification) {
			return;
		}
		const activeSessionId = this.options.store.getState().activeSessionId;
		this.options.onNotification({
			sessionId: run.sessionId,
			runId: run.id,
			kind,
			message,
			isBackgroundSession: activeSessionId !== run.sessionId
		});
	}

	private async executeLifecycle(
		control: ActiveRunControl,
		baseWorkspaceRoot: string,
		autoApprove: boolean
	): Promise<void> {
		const { run, cts, scheduler } = control;
		const workspaceName = path.basename(baseWorkspaceRoot) || 'Workspace';
		let executionRoot = baseWorkspaceRoot;

		try {
			if (this.options.isolateWorkspaces && this.options.workspaceManager) {
				const ref = await this.options.workspaceManager.prepareRunWorkspace(run.id, baseWorkspaceRoot);
				this.runWorkspaces.set(run.id, { ref, baseRoot: baseWorkspaceRoot });
				executionRoot = ref.rootPath;
			}
			// Step 1: Plan with 1 automatic repair + fallback to direct 1-task run
			const planned = await this.generateValidatedPlan(run, workspaceName, cts.token);
			if (cts.token.isCancellationRequested) {
				this.setRunStatus(run, 'cancelled', 'Cancelled during planning');
				return;
			}

			// Code guard (Section 5.2 & 8.3): serialize overlapping owned paths / shared files
			enforceNonOverlappingOwnedPaths(planned.tasks, planned.order);

			// Code guard (Section 5.2): collapse < 3 tasks to direct/pipeline
			let effectiveMode: RunMode = planned.mode;
			if (planned.tasks.length === 1) {
				effectiveMode = 'direct';
			} else if (planned.tasks.length < 3 && effectiveMode === 'parallel') {
				effectiveMode = 'pipeline';
			}
			run.mode = effectiveMode;
			run.plan = {
				version: 1,
				rationale: planned.rationale,
				taskOrder: planned.order,
				approvedByUser: autoApprove
			};
			run.tasks = {};
			for (const t of planned.tasks) {
				run.tasks[t.id] = {
					id: t.id,
					title: t.title,
					goal: t.goal,
					role: t.role,
					dependsOn: t.dependsOn,
					ownedPaths: t.ownedPaths,
					readPaths: t.readPaths,
					expectedOutputs: t.expectedOutputs,
					status: t.dependsOn.length === 0 ? 'ready' : 'queued',
					waitingOn: t.dependsOn.length > 0 ? [...t.dependsOn] : undefined,
					attempts: 0,
					maxAttempts: 2
				};
			}

			if (planned.contract) {
				run.contract = planned.contract;
				this.options.eventBus.emit({
					type: 'contract.created',
					runId: run.id,
					contract: planned.contract,
					at: Date.now()
				});
			}

			this.options.eventBus.emit({
				type: 'plan.proposed',
				runId: run.id,
				plan: run.plan,
				tasks: planned.order.map(id => run.tasks[id]),
				mode: run.mode,
				at: Date.now()
			});
			this.persistRun(run);

			// Step 2: Plan Approval Gate (Section 5.4)
			if (!autoApprove) {
				this.setRunStatus(run, 'awaiting_approval');
				const approvalId = `plan_${run.id}`;
				this.options.eventBus.emit({
					type: 'approval.requested',
					runId: run.id,
					approvalId,
					kind: 'plan',
					detail: `Approve plan (${planned.tasks.length} task${planned.tasks.length === 1 ? '' : 's'}, mode: ${run.mode}): ${run.plan.rationale}`,
					at: Date.now()
				});
				this.options.eventBus.flush();
				this.notify(run, 'approval_needed', `Plan ready for approval (${planned.tasks.length} tasks).`);

				const decision = await new Promise<{ approved: boolean; edits?: TaskEdit[]; feedback?: string }>(resolve => {
					control.approvalResolver = resolve;
				});

				this.options.eventBus.emit({
					type: 'approval.resolved',
					runId: run.id,
					approvalId,
					kind: 'plan',
					approved: decision.approved,
					at: Date.now()
				});

				if (!decision.approved || cts.token.isCancellationRequested) {
					this.setRunStatus(run, 'cancelled', decision.feedback ?? 'Plan rejected by user');
					return;
				}

				if (decision.edits?.length) {
					this.applyPlanEdits(run, decision.edits);
				}
			}

			run.plan.approvedByUser = true;
			this.options.eventBus.emit({
				type: 'plan.approved',
				runId: run.id,
				at: Date.now()
			});
			this.setRunStatus(run, 'running');

			// Step 2b: Produce a shared Contract before parallel UI + Backend work if not already defined
			const rolesInPlan = new Set(Object.values(run.tasks).map(t => t.role));
			if (!run.contract && run.mode === 'parallel' && rolesInPlan.has('ui') && rolesInPlan.has('backend')) {
				const contract = await this.generateSharedContract(run, workspaceName, cts.token);
				if (contract) {
					run.contract = contract;
					this.options.eventBus.emit({
						type: 'contract.created',
						runId: run.id,
						contract,
						at: Date.now()
					});
					this.persistRun(run);
				}
			}

			// Step 3: Parallel DAG execution with concurrency cap and 1 automatic retry per failed task
			const execRes = await scheduler.executeRun(run, executionRoot, workspaceName, cts.token);
			if (cts.token.isCancellationRequested) {
				this.setRunStatus(run, 'cancelled', 'Cancelled by user');
				return;
			}
			if (!execRes.ok) {
				this.setRunStatus(run, 'failed', execRes.error ?? 'Task execution failed');
				this.notify(run, 'failed', execRes.error ?? 'Run failed');
				return;
			}

			// Step 4: Final merged summary (Section 5.6)
			const summary = this.composeFinalSummary(run);
			run.summary = summary;
			run.usage = this.options.gateway.getUsage(run.id);
			this.options.eventBus.emit({
				type: 'run.summary',
				runId: run.id,
				summary,
				at: Date.now()
			});
			this.setRunStatus(run, 'completed');
			this.notify(run, 'completed', `Run completed (${run.mode} mode).`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.setRunStatus(run, 'failed', msg);
		} finally {
			this.options.eventBus.flush();
			this.persistRun(run);
			cts.dispose();
			this.activeRuns.delete(run.id);
		}
	}

	private async generateValidatedPlan(
		run: Run,
		workspaceName: string,
		token: SimpleCancellationTokenSource['token']
	): Promise<OrchestratorPlanOutput & { order: TaskId[] }> {
		const orchestratorModel = this.resolveModelForRole('orchestrator');
		const agentId = `agent_orchestrator_${run.id}`;
		const systemPrompt = [
			'You are the Nodal Orchestrator. You plan and coordinate subagents; you never write feature code yourself.',
			'Respond with ONLY valid JSON matching:',
			'{ "mode": "direct" | "pipeline" | "parallel", "rationale": string, "tasks": [{ "id": string, "title": string, "goal": string, "role": "ui" | "backend" | "tester" | "reviewer" | "docs" | "explorer", "dependsOn": string[], "ownedPaths": string[], "expectedOutputs": string[] }] }',
			'Rules:',
			'- Prefer the simplest mode. Single-concern changes use "direct" with 1 task.',
			'- No dependency cycles. Every dependsOn ID must reference an earlier task.',
			'- Never assign role "orchestrator" to a task.'
		].join('\n');

		const messages = [
			{ role: 'user' as const, content: `Plan the following user request for workspace "${workspaceName}":\n\n${run.request}` }
		];

		let lastValidationError = '';

		for (let attempt = 0; attempt < 2; attempt++) {
			const callMessages = attempt === 0
				? messages
				: [
					...messages,
					{
						role: 'user' as const,
						content: `Your previous plan JSON was invalid (${lastValidationError}). Return ONLY valid JSON with no cycles and valid roles.`
					}
				];

			const res = await this.options.gateway.call({
				runId: run.id,
				agentId,
				model: orchestratorModel,
				systemPrompt,
				messages: callMessages,
				tools: [],
				workspaceName,
				cancellationToken: token
			}, run.budget);

			try {
				const raw = extractJsonObject(res.assistantText);
				const parsed = OrchestratorPlanOutputSchema.safeParse(raw);
				if (!parsed.success) {
					lastValidationError = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
					continue;
				}
				const dagCheck = validateAndOrderDag(parsed.data.tasks);
				if (!dagCheck.ok) {
					lastValidationError = dagCheck.error;
					continue;
				}
				return { ...parsed.data, order: dagCheck.order };
			} catch (err) {
				lastValidationError = err instanceof Error ? err.message : 'JSON parse error';
			}
		}

		// Fallback to a single-agent direct run (Section 5.3)
		const fallbackTaskId = 'task_direct_1';
		return {
			mode: 'direct',
			rationale: `Fell back to single-agent direct run after plan validation failed (${lastValidationError}).`,
			tasks: [
				{
					id: fallbackTaskId,
					title: 'Execute Request Directly',
					goal: run.request,
					role: 'ui',
					dependsOn: [],
					ownedPaths: ['**/*'],
					readPaths: [],
					expectedOutputs: ['Completed user request']
				}
			],
			order: [fallbackTaskId]
		};
	}

	private async generateSharedContract(
		run: Run,
		workspaceName: string,
		token: SimpleCancellationTokenSource['token']
	): Promise<Contract | undefined> {
		const orchestratorModel = this.resolveModelForRole('orchestrator');
		const agentId = `agent_orchestrator_${run.id}`;
		const res = await this.options.gateway.call({
			runId: run.id,
			agentId,
			model: orchestratorModel,
			systemPrompt: [
				'You are the Nodal Orchestrator authoring a shared Contract before parallel UI and Backend work.',
				'Return ONLY valid JSON matching: { "version": 1, "routes": [{ "method": string, "path": string }], "dataModels": [{ "name": string, "fields": Record<string,string> }], "components": [{ "name": string, "props": Record<string,string> }], "envVarNames": string[], "notes": string }.',
				'envVarNames must contain UPPER_SNAKE_CASE variable NAMES only, never values.'
			].join('\n'),
			messages: [
				{
					role: 'user',
					content: `Author a concise shared contract for:\nRequest: ${run.request}\nTasks: ${Object.values(run.tasks).map(t => `${t.id} (${t.role}): ${t.title}`).join('; ')}`
				}
			],
			tools: [],
			workspaceName,
			cancellationToken: token
		}, run.budget);

		try {
			const parsed = ContractSchema.safeParse(extractJsonObject(res.assistantText));
			if (parsed.success) {
				return parsed.data;
			}
		} catch {
			// Fall back to minimal valid contract if model output was non-JSON
		}
		return {
			version: 1,
			notes: `Shared contract for: ${run.request}`
		};
	}

	private applyPlanEdits(run: Run, edits: readonly TaskEdit[]): void {
		for (const edit of edits) {
			if (edit.remove) {
				delete run.tasks[edit.taskId];
				run.plan.taskOrder = run.plan.taskOrder.filter(id => id !== edit.taskId);
				for (const t of Object.values(run.tasks)) {
					t.dependsOn = t.dependsOn.filter(dep => dep !== edit.taskId);
				}
				continue;
			}
			const task = run.tasks[edit.taskId];
			if (!task) {
				continue;
			}
			if (edit.title) {
				task.title = edit.title;
			}
			if (edit.goal) {
				task.goal = edit.goal;
			}
			if (edit.modelOverride) {
				task.modelOverride = edit.modelOverride;
			}
		}
	}

	private composeFinalSummary(run: Run): string {
		const lines: string[] = [`Run completed (${run.mode} mode):`];
		for (const taskId of run.plan.taskOrder) {
			const t: Task | undefined = run.tasks[taskId];
			if (!t) {
				continue;
			}
			if (t.status === 'skipped') {
				lines.push(`- [${t.role}] ${t.title}: skipped`);
			} else if (t.handoff) {
				const files = t.handoff.filesChanged.map(f => `${f.change} ${f.path}`).join(', ');
				lines.push(`- [${t.role}] ${t.title}: ${t.handoff.summary}${files ? ` (${files})` : ''}`);
			} else {
				lines.push(`- [${t.role}] ${t.title}: ${t.status}`);
			}
		}
		return lines.join('\n');
	}

	private setRunStatus(run: Run, status: Run['status'], reason?: string): void {
		run.status = status;
		run.pauseReason = status === 'paused' ? reason : undefined;
		const now = Date.now();
		if (status === 'completed' || status === 'failed' || status === 'cancelled') {
			run.finishedAt = now;
		}
		this.options.eventBus.emit({
			type: 'run.status',
			runId: run.id,
			status,
			reason,
			at: now
		});
		this.persistRun(run);
	}

	private persistRun(run: Run): void {
		run.usage = this.options.gateway.getUsage(run.id);
		this.options.runStore.saveRun(run);
		const session = this.options.store.getState().sessions[run.sessionId];
		if (session) {
			this.options.runStore.saveSession(session);
		}
	}

	public dispose(): void {
		for (const control of this.activeRuns.values()) {
			control.cts.cancel();
			control.cts.dispose();
		}
		this.activeRuns.clear();
	}
}
