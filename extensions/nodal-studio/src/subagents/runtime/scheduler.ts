/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import {
	AgentRole,
	Handoff,
	Run,
	SubagentCancellationToken,
	Task,
	TaskId
} from '../types';
import { EventBus } from '../store/eventBus';
import { doOwnedPathsOverlap } from '../tools/fileOwnership';
import { AppConcurrencyPool } from './concurrencyPool';
import { SubagentRunner } from './subagentRunner';

export interface DagSchedulerOptions {
	readonly runner: SubagentRunner;
	readonly eventBus: EventBus;
	readonly resolveModelForRole: (role: AgentRole, taskOverride?: string) => string;
	readonly onPersistRun: (run: Run) => void;
	readonly concurrencyPool?: AppConcurrencyPool;
}

export type SequentialSchedulerOptions = DagSchedulerOptions;

/**
 * Computes critical-path depth (longest chain of downstream dependents) for each task.
 * Higher depth = higher scheduling priority (Section 6.1).
 */
export function computeCriticalPathDepths(tasks: Record<TaskId, Task>): Record<TaskId, number> {
	const children = new Map<TaskId, TaskId[]>();
	for (const id of Object.keys(tasks)) {
		children.set(id, []);
	}
	for (const task of Object.values(tasks)) {
		for (const dep of task.dependsOn) {
			if (children.has(dep)) {
				children.get(dep)!.push(task.id);
			}
		}
	}

	const memo = new Map<TaskId, number>();
	const visiting = new Set<TaskId>();

	const depthOf = (id: TaskId): number => {
		if (memo.has(id)) {
			return memo.get(id)!;
		}
		if (visiting.has(id)) {
			return 0;
		}
		visiting.add(id);
		let best = 0;
		for (const childId of children.get(id) ?? []) {
			best = Math.max(best, 1 + depthOf(childId));
		}
		visiting.delete(id);
		memo.set(id, best);
		return best;
	};

	const result: Record<TaskId, number> = {};
	for (const id of Object.keys(tasks)) {
		result[id] = depthOf(id);
	}
	return result;
}

/**
 * Milestone S2 Parallel DAG Scheduler (Section 6).
 * - Maintains a ready queue sorted by critical-path priority, then creation order.
 * - Enforces per-run concurrency cap (default 3) and runtime owned-path non-overlap.
 * - Updates `waitingOn` live as dependencies finish and propagates failures to dependents.
 */
export class DagScheduler {
	private paused = false;
	private resumeWaiters: Array<() => void> = [];

	constructor(private readonly options: DagSchedulerOptions) { }

	public pause(): void {
		this.paused = true;
	}

	public resume(): void {
		this.paused = false;
		const waiters = this.resumeWaiters;
		this.resumeWaiters = [];
		for (const w of waiters) {
			w();
		}
	}

	private async waitIfPaused(token: SubagentCancellationToken): Promise<boolean> {
		if (!this.paused) {
			return !token.isCancellationRequested;
		}
		return new Promise(resolve => {
			if (token.isCancellationRequested) {
				resolve(false);
				return;
			}
			const sub = token.onCancellationRequested(() => {
				sub.dispose();
				resolve(false);
			});
			this.resumeWaiters.push(() => {
				sub.dispose();
				resolve(!token.isCancellationRequested);
			});
		});
	}

	public async executeRun(
		run: Run,
		workspaceRoot: string,
		workspaceName: string,
		token: SubagentCancellationToken
	): Promise<{ ok: boolean; failedTaskId?: TaskId; error?: string }> {
		const order = run.plan.taskOrder.length > 0 ? run.plan.taskOrder : Object.keys(run.tasks);
		const orderIndex = new Map<TaskId, number>(order.map((id, idx) => [id, idx]));
		const criticalDepth = computeCriticalPathDepths(run.tasks);
		const maxConcurrency = run.mode === 'parallel' ? Math.max(1, run.budget.maxConcurrentAgents) : 1;

		const runningPromises = new Map<TaskId, Promise<void>>();
		let firstFailure: { taskId: TaskId; error: string } | undefined;

		const refreshQueuedTasks = () => {
			for (const id of order) {
				const task = run.tasks[id];
				if (!task || (task.status !== 'queued' && task.status !== 'ready')) {
					continue;
				}
				const unmet = task.dependsOn.filter(depId => {
					const dep = run.tasks[depId];
					return !dep || (dep.status !== 'done' && dep.status !== 'skipped');
				});
				const failedDep = task.dependsOn.find(depId => {
					const dep = run.tasks[depId];
					return dep && (dep.status === 'failed' || dep.status === 'blocked');
				});

				if (failedDep) {
					this.updateTaskStatus(run, task, 'blocked', unmet, `Dependency "${failedDep}" failed or is blocked.`);
				} else if (unmet.length === 0 && task.status === 'queued') {
					this.updateTaskStatus(run, task, 'ready', []);
				} else if (unmet.length > 0) {
					const prevWaiting = task.waitingOn ?? [];
					if (prevWaiting.length !== unmet.length || prevWaiting.some((w, i) => w !== unmet[i])) {
						this.updateTaskStatus(run, task, 'queued', unmet);
					}
				}
			}
		};

		const hasOverlapWithRunning = (candidate: Task): boolean => {
			for (const runningId of runningPromises.keys()) {
				const runningTask = run.tasks[runningId];
				if (runningTask && doOwnedPathsOverlap(candidate.ownedPaths, runningTask.ownedPaths)) {
					return true;
				}
			}
			return false;
		};

		const runSingleTaskWithRetry = async (task: Task): Promise<void> => {
			let releaseAppSlot: (() => void) | undefined;
			if (this.options.concurrencyPool) {
				try {
					releaseAppSlot = await this.options.concurrencyPool.acquire(token);
				} catch {
					this.updateTaskStatus(run, task, 'cancelled');
					return;
				}
			}

			try {
				const depHandoffs: Handoff[] = task.dependsOn
					.map(depId => run.tasks[depId]?.handoff)
					.filter((h): h is Handoff => Boolean(h));

				let lastFailure: string | undefined;
				let succeeded = false;

				while (task.attempts < task.maxAttempts) {
					if (token.isCancellationRequested) {
						this.updateTaskStatus(run, task, 'cancelled');
						return;
					}

					task.attempts += 1;
					this.updateTaskStatus(run, task, 'running', []);

					const model = this.options.resolveModelForRole(task.role, task.modelOverride);
					const result = await this.options.runner.runTask({
						runId: run.id,
						task,
						model,
						workspaceRoot,
						workspaceName,
						budget: run.budget,
						contract: run.contract,
						dependencyHandoffs: depHandoffs,
						previousFailure: lastFailure,
						cancellationToken: token
					});

					task.assignedAgentId = result.agentId;

					if (token.isCancellationRequested) {
						this.updateTaskStatus(run, task, 'cancelled');
						return;
					}

					if (result.ok && result.handoff) {
						task.handoff = result.handoff;
						this.options.eventBus.emit({
							type: 'handoff.created',
							runId: run.id,
							taskId: task.id,
							handoff: result.handoff,
							at: Date.now()
						});
						this.updateTaskStatus(run, task, 'done', []);
						succeeded = true;
						break;
					}

					lastFailure = result.error ?? 'Unknown task failure';
					if (result.blockedReason) {
						this.updateTaskStatus(run, task, 'blocked', undefined, result.blockedReason);
						if (!firstFailure) {
							firstFailure = { taskId: task.id, error: lastFailure };
						}
						return;
					}
				}

				if (!succeeded) {
					this.updateTaskStatus(run, task, 'failed', undefined, lastFailure);
					if (!firstFailure) {
						firstFailure = { taskId: task.id, error: lastFailure ?? 'Task failed' };
					}
				}
			} finally {
				releaseAppSlot?.();
			}
		};

		refreshQueuedTasks();

		while (true) {
			if (token.isCancellationRequested) {
				await Promise.allSettled(runningPromises.values());
				return { ok: false, error: 'Run cancelled by user.' };
			}

			const canDispatch = await this.waitIfPaused(token);
			if (!canDispatch) {
				await Promise.allSettled(runningPromises.values());
				return { ok: false, error: 'Run cancelled by user.' };
			}

			refreshQueuedTasks();

			// Pick ready tasks sorted by critical-path depth (desc), then plan order (asc)
			const readyTasks = order
				.map(id => run.tasks[id])
				.filter((t): t is Task => Boolean(t && t.status === 'ready' && !runningPromises.has(t.id)))
				.sort((a, b) => {
					const depthDiff = (criticalDepth[b.id] ?? 0) - (criticalDepth[a.id] ?? 0);
					if (depthDiff !== 0) {
						return depthDiff;
					}
					return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
				});

			for (const task of readyTasks) {
				if (runningPromises.size >= maxConcurrency) {
					break;
				}
				if (hasOverlapWithRunning(task)) {
					continue;
				}
				const promise = runSingleTaskWithRetry(task).finally(() => {
					runningPromises.delete(task.id);
				});
				runningPromises.set(task.id, promise);
			}

			if (runningPromises.size === 0) {
				// Nothing running and nothing dispatchable — run is complete or blocked
				refreshQueuedTasks();
				break;
			}

			await Promise.race(runningPromises.values());
		}

		if (firstFailure) {
			return { ok: false, failedTaskId: firstFailure.taskId, error: firstFailure.error };
		}

		const remainingBlocked = Object.values(run.tasks).find(t => t.status === 'blocked' || t.status === 'failed');
		if (remainingBlocked) {
			return {
				ok: false,
				failedTaskId: remainingBlocked.id,
				error: remainingBlocked.blockedReason ?? `Task "${remainingBlocked.title}" could not complete.`
			};
		}

		return { ok: true };
	}

	private updateTaskStatus(
		run: Run,
		task: Task,
		status: Task['status'],
		waitingOn?: TaskId[],
		blockedReason?: string
	): void {
		task.status = status;
		task.waitingOn = waitingOn;
		task.blockedReason = blockedReason;
		const now = Date.now();
		if (status === 'running' && !task.startedAt) {
			task.startedAt = now;
		}
		if (status === 'done' || status === 'failed' || status === 'skipped' || status === 'cancelled') {
			task.finishedAt = now;
		}
		this.options.eventBus.emit({
			type: 'task.status',
			runId: run.id,
			taskId: task.id,
			status,
			waitingOn,
			blockedReason,
			at: now
		});
		this.options.onPersistRun(run);
	}
}

export { DagScheduler as SequentialScheduler };
