/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export type AgentRole = 'orchestrator' | 'setup' | 'ui' | 'backend' | 'test' | 'reviewer' | 'research' | 'summarizer';
export type SubagentRole = Exclude<AgentRole, 'orchestrator'>;

export interface TaskEvidence {
	readonly check: string;
	readonly output: string;
	readonly exitCode: number;
}

export interface TaskBriefMessage {
	readonly type: 'task_brief';
	readonly taskId: string;
	readonly goal: string;
	readonly writeScope: string[];
	readonly readFiles: string[];
	readonly inputs?: Record<string, unknown>;
	readonly checks: string[];
	readonly userPreferences: string[];
	readonly retryLimit: number;
}

export interface TaskResultMessage {
	readonly type: 'task_result';
	readonly taskId: string;
	readonly status: 'done' | 'failed' | 'blocked';
	readonly filesChanged: string[];
	readonly evidence: TaskEvidence[];
	readonly unverified: string[];
	readonly blockedReason?: string;
	readonly notes: string;
}

export interface QuestionMessage {
	readonly type: 'question';
	readonly taskId: string;
	readonly question: string;
	readonly missingInfo?: string;
}

export interface FixTaskMessage {
	readonly type: 'fix_task';
	readonly taskId: string;
	readonly owner: SubagentRole;
	readonly exactError: string;
	readonly writeScope: string[];
	readonly checks: string[];
}

export interface StatusMessage {
	readonly type: 'status';
	readonly chatId: string;
	readonly taskId?: string;
	readonly summary: string;
	readonly state?: string;
}

export type BusMessage =
	| TaskBriefMessage
	| TaskResultMessage
	| QuestionMessage
	| FixTaskMessage
	| StatusMessage;

export type ValidationResult<T> =
	| { readonly success: true; readonly data: T }
	| { readonly success: false; readonly errors: string[] };

const SUBAGENT_ROLES = new Set<string>(['setup', 'ui', 'backend', 'test', 'reviewer', 'research', 'summarizer']);

function isStringArray(v: unknown): v is string[] {
	return Array.isArray(v) && v.every(item => typeof item === 'string');
}

function isNonEmptyString(v: unknown): v is string {
	return typeof v === 'string' && v.trim().length > 0;
}

export function validateTaskBrief(raw: unknown): ValidationResult<TaskBriefMessage> {
	const errors: string[] = [];
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['task_brief must be an object.'] };
	}
	const o = raw as Record<string, unknown>;
	if (o.type !== 'task_brief') { errors.push('type must be "task_brief".'); }
	if (!isNonEmptyString(o.taskId)) { errors.push('taskId must be a non-empty string.'); }
	if (!isNonEmptyString(o.goal)) { errors.push('goal must be a non-empty string.'); }
	if (!isStringArray(o.writeScope)) { errors.push('writeScope must be a string array.'); }
	if (!isStringArray(o.readFiles)) { errors.push('readFiles must be a string array.'); }
	if (!isStringArray(o.checks)) { errors.push('checks must be a string array.'); }
	if (!isStringArray(o.userPreferences)) { errors.push('userPreferences must be a string array.'); }
	if (typeof o.retryLimit !== 'number' || !Number.isInteger(o.retryLimit) || o.retryLimit < 1 || o.retryLimit > 10) {
		errors.push('retryLimit must be an integer between 1 and 10.');
	}
	if (o.inputs !== undefined && (typeof o.inputs !== 'object' || o.inputs === null || Array.isArray(o.inputs))) {
		errors.push('inputs must be a plain object when provided.');
	}
	if (errors.length > 0) {
		return { success: false, errors };
	}
	return {
		success: true,
		data: {
			type: 'task_brief',
			taskId: (o.taskId as string).trim(),
			goal: (o.goal as string).trim(),
			writeScope: [...(o.writeScope as string[])],
			readFiles: [...(o.readFiles as string[])],
			inputs: o.inputs as Record<string, unknown> | undefined,
			checks: [...(o.checks as string[])],
			userPreferences: [...(o.userPreferences as string[])],
			retryLimit: o.retryLimit as number
		}
	};
}

export function validateTaskResult(raw: unknown): ValidationResult<TaskResultMessage> {
	const errors: string[] = [];
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['task_result must be an object.'] };
	}
	const o = raw as Record<string, unknown>;
	if (o.type !== 'task_result') { errors.push('type must be "task_result".'); }
	if (!isNonEmptyString(o.taskId)) { errors.push('taskId must be a non-empty string.'); }
	if (o.status !== 'done' && o.status !== 'failed' && o.status !== 'blocked') {
		errors.push('status must be "done", "failed", or "blocked".');
	}
	if (!isStringArray(o.filesChanged)) { errors.push('filesChanged must be a string array.'); }
	if (!isStringArray(o.unverified)) { errors.push('unverified must be a string array.'); }
	if (typeof o.notes !== 'string') { errors.push('notes must be a string.'); }
	if (o.blockedReason !== undefined && typeof o.blockedReason !== 'string') {
		errors.push('blockedReason must be a string when provided.');
	}

	const evidence: TaskEvidence[] = [];
	if (!Array.isArray(o.evidence)) {
		errors.push('evidence must be an array.');
	} else {
		for (let i = 0; i < o.evidence.length; i++) {
			const ev = o.evidence[i] as Record<string, unknown>;
			if (!ev || typeof ev !== 'object') {
				errors.push(`evidence[${i}] must be an object.`);
				continue;
			}
			if (!isNonEmptyString(ev.check)) { errors.push(`evidence[${i}].check must be a non-empty string.`); }
			if (typeof ev.output !== 'string') { errors.push(`evidence[${i}].output must be a string.`); }
			if (typeof ev.exitCode !== 'number' || !Number.isInteger(ev.exitCode)) {
				errors.push(`evidence[${i}].exitCode must be an integer.`);
			}
			if (isNonEmptyString(ev.check) && typeof ev.output === 'string' && typeof ev.exitCode === 'number') {
				evidence.push({ check: ev.check.trim(), output: ev.output, exitCode: ev.exitCode });
			}
		}
	}

	if (errors.length > 0) {
		return { success: false, errors };
	}
	return {
		success: true,
		data: {
			type: 'task_result',
			taskId: (o.taskId as string).trim(),
			status: o.status as 'done' | 'failed' | 'blocked',
			filesChanged: [...(o.filesChanged as string[])],
			evidence,
			unverified: [...(o.unverified as string[])],
			blockedReason: typeof o.blockedReason === 'string' ? o.blockedReason : undefined,
			notes: o.notes as string
		}
	};
}

export function validateQuestion(raw: unknown): ValidationResult<QuestionMessage> {
	const errors: string[] = [];
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['question must be an object.'] };
	}
	const o = raw as Record<string, unknown>;
	if (o.type !== 'question') { errors.push('type must be "question".'); }
	if (!isNonEmptyString(o.taskId)) { errors.push('taskId must be a non-empty string.'); }
	if (!isNonEmptyString(o.question)) { errors.push('question must be a non-empty string.'); }
	if (o.missingInfo !== undefined && typeof o.missingInfo !== 'string') {
		errors.push('missingInfo must be a string when provided.');
	}
	if (errors.length > 0) {
		return { success: false, errors };
	}
	return {
		success: true,
		data: {
			type: 'question',
			taskId: (o.taskId as string).trim(),
			question: (o.question as string).trim(),
			missingInfo: typeof o.missingInfo === 'string' ? o.missingInfo : undefined
		}
	};
}

export function validateFixTask(raw: unknown): ValidationResult<FixTaskMessage> {
	const errors: string[] = [];
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['fix_task must be an object.'] };
	}
	const o = raw as Record<string, unknown>;
	if (o.type !== 'fix_task') { errors.push('type must be "fix_task".'); }
	if (!isNonEmptyString(o.taskId)) { errors.push('taskId must be a non-empty string.'); }
	if (typeof o.owner !== 'string' || !SUBAGENT_ROLES.has(o.owner)) {
		errors.push('owner must be a valid subagent role.');
	}
	if (!isNonEmptyString(o.exactError)) { errors.push('exactError must be a non-empty string.'); }
	if (!isStringArray(o.writeScope)) { errors.push('writeScope must be a string array.'); }
	if (!isStringArray(o.checks)) { errors.push('checks must be a string array.'); }
	if (errors.length > 0) {
		return { success: false, errors };
	}
	return {
		success: true,
		data: {
			type: 'fix_task',
			taskId: (o.taskId as string).trim(),
			owner: o.owner as SubagentRole,
			exactError: o.exactError as string,
			writeScope: [...(o.writeScope as string[])],
			checks: [...(o.checks as string[])]
		}
	};
}

export function validateStatus(raw: unknown): ValidationResult<StatusMessage> {
	const errors: string[] = [];
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['status must be an object.'] };
	}
	const o = raw as Record<string, unknown>;
	if (o.type !== 'status') { errors.push('type must be "status".'); }
	if (!isNonEmptyString(o.chatId)) { errors.push('chatId must be a non-empty string.'); }
	if (!isNonEmptyString(o.summary)) { errors.push('summary must be a non-empty string.'); }
	if (o.taskId !== undefined && typeof o.taskId !== 'string') {
		errors.push('taskId must be a string when provided.');
	}
	if (errors.length > 0) {
		return { success: false, errors };
	}
	return {
		success: true,
		data: {
			type: 'status',
			chatId: (o.chatId as string).trim(),
			taskId: typeof o.taskId === 'string' ? o.taskId : undefined,
			summary: (o.summary as string).trim(),
			state: typeof o.state === 'string' ? o.state : undefined
		}
	};
}

export function validateBusMessage(raw: unknown): ValidationResult<BusMessage> {
	if (!raw || typeof raw !== 'object') {
		return { success: false, errors: ['Message must be a non-null object.'] };
	}
	const type = (raw as Record<string, unknown>).type;
	switch (type) {
		case 'task_brief':
			return validateTaskBrief(raw);
		case 'task_result':
			return validateTaskResult(raw);
		case 'question':
			return validateQuestion(raw);
		case 'fix_task':
			return validateFixTask(raw);
		case 'status':
			return validateStatus(raw);
		default:
			return { success: false, errors: [`Unknown message type "${String(type)}".`] };
	}
}

export type MessageBusListener = (msg: BusMessage) => void;

/**
 * Stage 3 Structured Message Bus:
 * Every agent message passes through here and is schema-validated in code.
 * Invalid messages are rejected and counted as failures.
 */
export class NodalMessageBus {
	private readonly history: BusMessage[] = [];
	private readonly listeners = new Set<MessageBusListener>();
	private rejectedCount = 0;

	public subscribe(listener: MessageBusListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	public publish(raw: unknown): ValidationResult<BusMessage> {
		const parsed = validateBusMessage(raw);
		if (!parsed.success) {
			this.rejectedCount += 1;
			return parsed;
		}
		this.history.push(parsed.data);
		for (const listener of this.listeners) {
			try {
				listener(parsed.data);
			} catch {
				// Isolate listener errors
			}
		}
		return parsed;
	}

	public getHistory(): readonly BusMessage[] {
		return this.history;
	}

	public getRejectedCount(): number {
		return this.rejectedCount;
	}
}
