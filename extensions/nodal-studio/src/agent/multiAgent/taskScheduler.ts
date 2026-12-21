/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { ActiveScopeLock, FileLockManager } from '../fileLockManager';
import { NodalMessageBus, TaskBriefMessage, TaskResultMessage, validateTaskResult } from './messageBus';
import { BoardTask, TaskBoard, TaskBoardState } from './taskBoard';

export type TaskExecutorFn = (brief: TaskBriefMessage, task: BoardTask) => Promise<unknown>;

export interface TaskSchedulerOptions {
	readonly board: TaskBoard;
	readonly locks: FileLockManager;
	readonly bus: NodalMessageBus;
	readonly userPreferences?: string[];
	readonly storageDir?: string;
	readonly onStatusChange?: (state: TaskBoardState) => void;
	readonly onTaskFinished?: (task: BoardTask, state: TaskBoardState) => Promise<void> | void;
}

/**
 * Stage 3 Task Scheduler:
 * - Dispatches every waiting task whose dependencies are all `done`.
 * - Runs independent tasks in parallel when their write scopes do not overlap.
 * - Acquires FileLockManager write-scope locks before starting a task and releases on finish.
 * - Validates every subagent result through NodalMessageBus (invalid results count as failures).
 * - Enforces retry limits and repeated-identical-error stops via TaskBoard.
 */
export class TaskScheduler {
	private readonly board: TaskBoard;
	private readonly locks: FileLockManager;
	private readonly bus: NodalMessageBus;
	private readonly userPreferences: string[];
	private readonly storageDir?: string;
	private readonly onStatusChange?: (state: TaskBoardState) => void;
	private readonly onTaskFinished?: (task: BoardTask, state: TaskBoardState) => Promise<void> | void;

	constructor(options: TaskSchedulerOptions) {
		this.board = options.board;
		this.locks = options.locks;
		this.bus = options.bus;
		this.userPreferences = options.userPreferences ?? [];
		this.storageDir = options.storageDir;
		this.onStatusChange = options.onStatusChange;
		this.onTaskFinished = options.onTaskFinished;
	}

	public async run(executor: TaskExecutorFn): Promise<TaskBoardState> {
		const chatId = this.board.getState().chatId;
		const inFlight = new Set<Promise<void>>();

		const persistAndNotify = (taskId?: string, summary?: string) => {
			if (this.storageDir) {
				this.board.saveToDisk(this.storageDir);
			}
			const snapshot = this.board.getState();
			if (summary) {
				this.bus.publish({
					type: 'status',
					chatId,
					taskId,
					summary
				});
			}
			this.onStatusChange?.(snapshot);
		};

		const launchReadyTasks = () => {
			const runnable = this.board.getRunnableTasks();
			for (const task of runnable) {
				const lock = this.locks.tryAcquire(chatId, task.id, task.writeScope);
				if (!lock) {
					// Overlapping write scope is currently locked — wait until it releases
					continue;
				}
				const runPromise = this.executeOne(task, lock, executor, persistAndNotify)
					.finally(() => {
						inFlight.delete(runPromise);
					});
				inFlight.add(runPromise);
			}
		};

		while (true) {
			launchReadyTasks();
			if (inFlight.size === 0) {
				break;
			}
			await Promise.race(inFlight);
		}

		persistAndNotify(undefined, this.board.isAllDone() ? 'All tasks completed.' : 'Scheduler stopped.');
		return this.board.getState();
	}

	private async executeOne(
		task: BoardTask,
		lock: ActiveScopeLock,
		executor: TaskExecutorFn,
		persistAndNotify: (taskId?: string, summary?: string) => void
	): Promise<void> {
		const chatId = this.board.getState().chatId;
		this.board.markRunning(task.id);
		persistAndNotify(task.id, `${task.owner} agent: ${task.title} (attempt ${task.attempts}/${task.retryLimit})`);

		const brief: TaskBriefMessage = {
			type: 'task_brief',
			taskId: task.id,
			goal: task.title,
			writeScope: [...task.writeScope],
			readFiles: [...task.readFiles],
			inputs: task.lastError
				? { ...(task.inputs ?? {}), previousError: task.lastError }
				: task.inputs,
			checks: [...task.checks],
			userPreferences: [...this.userPreferences],
			retryLimit: task.retryLimit
		};
		this.bus.publish(brief);

		try {
			const rawResult = await executor(brief, task);
			const validated = validateTaskResult(rawResult);
			if (!validated.success) {
				// Invalid message schema counts as a failure
				this.bus.publish(rawResult);
				const errMsg = `Invalid task_result schema: ${validated.errors.join('; ')}`;
				this.board.recordRuntimeError(task.id, errMsg);
				persistAndNotify(task.id, `${task.id} schema invalid: ${errMsg}`);
				return;
			}

			this.bus.publish(validated.data);
			const outcome = this.board.submitResult(task.id, validated.data as TaskResultMessage);
			if (outcome.acceptedAsDone) {
				persistAndNotify(task.id, `${task.owner} agent finished: ${task.title}`);
				await this.onTaskFinished?.(outcome.task, this.board.getState());
			} else if (outcome.shouldRetry) {
				this.bus.publish({
					type: 'fix_task',
					taskId: task.id,
					owner: task.owner,
					exactError: outcome.reason || 'Task check failed',
					writeScope: [...task.writeScope],
					checks: [...task.checks]
				});
				persistAndNotify(task.id, `${task.id} retrying after error: ${outcome.reason ?? 'failed'}`);
			} else {
				persistAndNotify(task.id, `${task.id} ${outcome.task.status}: ${outcome.reason ?? ''}`);
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.board.recordRuntimeError(task.id, msg);
			persistAndNotify(task.id, `${task.id} error: ${msg}`);
		} finally {
			this.locks.release(lock.lockId);
			void chatId;
		}
	}
}
