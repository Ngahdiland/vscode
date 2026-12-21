/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { SubagentRole, TaskEvidence, TaskResultMessage } from './messageBus';

export type TaskStatus = 'waiting' | 'running' | 'blocked' | 'failed' | 'done';
export type RequestSize = 'small' | 'medium' | 'large';

export interface BoardTaskInput {
	readonly id: string;
	readonly title: string;
	readonly owner: SubagentRole;
	readonly writeScope: string[];
	readonly dependsOn: string[];
	readonly readFiles?: string[];
	readonly inputs?: Record<string, unknown>;
	readonly checks: string[];
	readonly retryLimit?: number;
}

export interface BoardTask {
	readonly id: string;
	readonly title: string;
	readonly owner: SubagentRole;
	readonly writeScope: string[];
	readonly dependsOn: string[];
	readonly readFiles: string[];
	readonly inputs?: Record<string, unknown>;
	readonly checks: string[];
	readonly retryLimit: number;
	status: TaskStatus;
	evidence: TaskEvidence[];
	attempts: number;
	lastError?: string;
	stopReason?: 'repeated_error' | 'retry_limit';
	filesChanged: string[];
	unverified: string[];
	blockedReason?: string;
	notes?: string;
}

export interface TaskBoardState {
	readonly chatId: string;
	readonly request: string;
	readonly size: RequestSize;
	readonly tasks: BoardTask[];
	readonly projectChecklist: string[];
	updatedAt: number;
}

export interface TaskTransitionOutcome {
	readonly task: BoardTask;
	readonly acceptedAsDone: boolean;
	readonly shouldRetry: boolean;
	readonly reason?: string;
}

function normalizeErrorSignature(err: string): string {
	return err.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Checks that every required check in `task.checks` has matching passing evidence
 * (exitCode === 0 and non-empty output). A subagent saying "done" is never enough.
 */
export function verifyTaskEvidence(checks: readonly string[], evidence: readonly TaskEvidence[]): { ok: boolean; missing: string[] } {
	if (checks.length === 0) {
		return { ok: true, missing: [] };
	}
	const missing: string[] = [];
	for (const reqCheck of checks) {
		const normReq = reqCheck.trim().toLowerCase();
		const match = evidence.find(ev => {
			const normEv = ev.check.trim().toLowerCase();
			return (normEv === normReq || normEv.includes(normReq) || normReq.includes(normEv)) &&
				ev.exitCode === 0 &&
				ev.output.trim().length > 0;
		});
		if (!match) {
			missing.push(reqCheck);
		}
	}
	return { ok: missing.length === 0, missing };
}

/**
 * Stage 3 TaskBoard:
 * Enforces Section 3.5 & 5.2 in code. Task status can ONLY change through
 * TaskBoard methods, and a task only becomes `done` when all checks have real evidence.
 */
export class TaskBoard {
	private state: TaskBoardState;

	constructor(params: {
		chatId: string;
		request: string;
		size: RequestSize;
		tasks: BoardTaskInput[];
		projectChecklist: string[];
	}) {
		this.state = {
			chatId: params.chatId,
			request: params.request,
			size: params.size,
			tasks: params.tasks.map(t => ({
				id: t.id,
				title: t.title,
				owner: t.owner,
				writeScope: [...t.writeScope],
				dependsOn: [...t.dependsOn],
				readFiles: [...(t.readFiles ?? [])],
				inputs: t.inputs ? { ...t.inputs } : undefined,
				checks: [...t.checks],
				retryLimit: Math.max(1, Math.min(10, t.retryLimit ?? 3)),
				status: 'waiting',
				evidence: [],
				attempts: 0,
				filesChanged: [],
				unverified: []
			})),
			projectChecklist: [...params.projectChecklist],
			updatedAt: Date.now()
		};
	}

	public getState(): TaskBoardState {
		return {
			...this.state,
			tasks: this.state.tasks.map(t => ({
				...t,
				writeScope: [...t.writeScope],
				dependsOn: [...t.dependsOn],
				readFiles: [...t.readFiles],
				checks: [...t.checks],
				evidence: [...t.evidence],
				filesChanged: [...t.filesChanged],
				unverified: [...t.unverified]
			})),
			projectChecklist: [...this.state.projectChecklist]
		};
	}

	public getTask(taskId: string): BoardTask | undefined {
		return this.state.tasks.find(t => t.id === taskId);
	}

	public addTask(input: BoardTaskInput): BoardTask {
		const task: BoardTask = {
			id: input.id,
			title: input.title,
			owner: input.owner,
			writeScope: [...input.writeScope],
			dependsOn: [...input.dependsOn],
			readFiles: [...(input.readFiles ?? [])],
			inputs: input.inputs ? { ...input.inputs } : undefined,
			checks: [...input.checks],
			retryLimit: Math.max(1, Math.min(10, input.retryLimit ?? 3)),
			status: 'waiting',
			evidence: [],
			attempts: 0,
			filesChanged: [],
			unverified: []
		};
		this.state.tasks.push(task);
		this.state.updatedAt = Date.now();
		return task;
	}

	public getRunnableTasks(): BoardTask[] {
		const doneIds = new Set(this.state.tasks.filter(t => t.status === 'done').map(t => t.id));
		return this.state.tasks.filter(t =>
			t.status === 'waiting' &&
			t.dependsOn.every(dep => doneIds.has(dep))
		);
	}

	public markRunning(taskId: string): BoardTask {
		const task = this.requireTask(taskId);
		if (task.status !== 'waiting') {
			throw new Error(`Cannot start task "${taskId}" from status "${task.status}".`);
		}
		task.status = 'running';
		task.attempts += 1;
		this.state.updatedAt = Date.now();
		return task;
	}

	public markBlocked(taskId: string, reason: string): BoardTask {
		const task = this.requireTask(taskId);
		task.status = 'blocked';
		task.blockedReason = reason;
		this.state.updatedAt = Date.now();
		return task;
	}

	public submitResult(taskId: string, result: TaskResultMessage): TaskTransitionOutcome {
		const task = this.requireTask(taskId);
		task.filesChanged = Array.from(new Set([...task.filesChanged, ...result.filesChanged]));
		task.unverified = [...result.unverified];
		task.notes = result.notes;
		task.evidence = [...result.evidence];
		this.state.updatedAt = Date.now();

		if (result.status === 'blocked') {
			task.status = 'blocked';
			task.blockedReason = result.blockedReason || result.notes || 'Task blocked waiting for input.';
			return { task, acceptedAsDone: false, shouldRetry: false, reason: task.blockedReason };
		}

		if (result.status === 'done') {
			const verification = verifyTaskEvidence(task.checks, result.evidence);
			if (verification.ok) {
				task.status = 'done';
				task.lastError = undefined;
				task.stopReason = undefined;
				return { task, acceptedAsDone: true, shouldRetry: false };
			}
			// Missing required evidence -> treat as a failure subject to retry / repeated-error rules
			const missingErr = `Missing passing evidence for checks: ${verification.missing.join('; ')}`;
			return this.recordFailure(task, missingErr);
		}

		const errText = result.notes.trim() || result.evidence.find(e => e.exitCode !== 0)?.output || 'Task reported failed.';
		return this.recordFailure(task, errText);
	}

	public recordRuntimeError(taskId: string, errorText: string): TaskTransitionOutcome {
		const task = this.requireTask(taskId);
		return this.recordFailure(task, errorText);
	}

	public isAllDone(): boolean {
		return this.state.tasks.length > 0 && this.state.tasks.every(t => t.status === 'done');
	}

	public hasActiveOrRunnable(): boolean {
		return this.state.tasks.some(t => t.status === 'running') || this.getRunnableTasks().length > 0;
	}

	public saveToDisk(storageDir: string): string {
		const dir = path.join(storageDir, 'boards');
		fs.mkdirSync(dir, { recursive: true });
		const safeChatId = this.state.chatId.replace(/[^a-zA-Z0-9_-]/g, '_');
		const filePath = path.join(dir, `${safeChatId}.json`);
		fs.writeFileSync(filePath, JSON.stringify(this.state, null, 2), 'utf8');
		return filePath;
	}

	public static loadFromDisk(storageDir: string, chatId: string): TaskBoard | null {
		const safeChatId = chatId.replace(/[^a-zA-Z0-9_-]/g, '_');
		const filePath = path.join(storageDir, 'boards', `${safeChatId}.json`);
		if (!fs.existsSync(filePath)) {
			return null;
		}
		try {
			const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as TaskBoardState;
			const board = new TaskBoard({
				chatId: parsed.chatId,
				request: parsed.request,
				size: parsed.size,
				tasks: [],
				projectChecklist: parsed.projectChecklist ?? []
			});
			board.state = parsed;
			return board;
		} catch {
			return null;
		}
	}

	private recordFailure(task: BoardTask, errorText: string): TaskTransitionOutcome {
		const sig = normalizeErrorSignature(errorText);
		const prevSig = task.lastError ? normalizeErrorSignature(task.lastError) : '';
		const repeated = Boolean(prevSig && sig === prevSig);
		task.lastError = errorText;
		this.state.updatedAt = Date.now();

		if (repeated) {
			task.status = 'failed';
			task.stopReason = 'repeated_error';
			return {
				task,
				acceptedAsDone: false,
				shouldRetry: false,
				reason: `Stopped after the same error repeated twice in a row: ${errorText}`
			};
		}

		if (task.attempts >= task.retryLimit) {
			task.status = 'failed';
			task.stopReason = 'retry_limit';
			return {
				task,
				acceptedAsDone: false,
				shouldRetry: false,
				reason: `Reached retry limit (${task.retryLimit}): ${errorText}`
			};
		}

		// Eligible for retry
		task.status = 'waiting';
		return {
			task,
			acceptedAsDone: false,
			shouldRetry: true,
			reason: errorText
		};
	}

	private requireTask(taskId: string): BoardTask {
		const task = this.getTask(taskId);
		if (!task) {
			throw new Error(`Task "${taskId}" not found on board.`);
		}
		return task;
	}
}
