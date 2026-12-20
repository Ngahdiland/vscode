/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { z } from 'zod';
import {
	AgentIdSchema,
	AgentStateSchema,
	ContractSchema,
	HandoffSchema,
	PlanSchema,
	RunIdSchema,
	RunModeSchema,
	RunStatusSchema,
	RunUsageSchema,
	SessionIdSchema,
	TaskIdSchema,
	TaskSchema,
	TaskStatusSchema
} from './models';

const TimestampSchema = z.number().int().nonnegative();

export const ApprovalKindSchema = z.enum([
	'plan',
	'replan',
	'dependency_install',
	'command',
	'delete',
	'config_write',
	'migration',
	'outside_plan_write',
	'budget_extension'
]);
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>;

export const AgentEventSchema = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('run.created'),
		runId: RunIdSchema,
		sessionId: SessionIdSchema,
		request: z.string().min(1).optional(),
		mode: RunModeSchema.optional(),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('run.status'),
		runId: RunIdSchema,
		status: RunStatusSchema,
		reason: z.string().optional(),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('plan.proposed'),
		runId: RunIdSchema,
		plan: PlanSchema,
		tasks: z.array(TaskSchema),
		mode: RunModeSchema.optional(),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('plan.approved'),
		runId: RunIdSchema,
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('plan.revised'),
		runId: RunIdSchema,
		plan: PlanSchema,
		tasks: z.array(TaskSchema).optional(),
		mode: RunModeSchema.optional(),
		reason: z.string().min(1),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('contract.created'),
		runId: RunIdSchema,
		contract: ContractSchema,
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('task.status'),
		runId: RunIdSchema,
		taskId: TaskIdSchema,
		status: TaskStatusSchema,
		waitingOn: z.array(TaskIdSchema).optional(),
		blockedReason: z.string().optional(),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('agent.status'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		state: AgentStateSchema,
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('agent.action'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		description: z.string().min(1).max(300),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('tool.called'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		tool: z.string().min(1),
		argsRedacted: z.record(z.string(), z.unknown()),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('tool.result'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		tool: z.string().min(1),
		ok: z.boolean(),
		summary: z.string().max(1000),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('file.touched'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		path: z.string().min(1),
		mode: z.enum(['read', 'write']),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('handoff.created'),
		runId: RunIdSchema,
		taskId: TaskIdSchema,
		handoff: HandoffSchema,
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('approval.requested'),
		runId: RunIdSchema,
		approvalId: z.string().min(1).optional(),
		taskId: TaskIdSchema.optional(),
		kind: ApprovalKindSchema,
		detail: z.string().min(1).max(2000),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('approval.resolved'),
		runId: RunIdSchema,
		approvalId: z.string().min(1).optional(),
		kind: ApprovalKindSchema,
		approved: z.boolean(),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('usage.updated'),
		runId: RunIdSchema,
		usage: RunUsageSchema,
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('security.blocked'),
		runId: RunIdSchema,
		agentId: AgentIdSchema,
		rule: z.string().min(1),
		target: z.string().min(1),
		at: TimestampSchema
	}),
	z.object({
		type: z.literal('run.summary'),
		runId: RunIdSchema,
		summary: z.string().min(1),
		at: TimestampSchema
	})
]);

export type AgentEvent = z.infer<typeof AgentEventSchema>;

/**
 * Common secret patterns redacted before any event is persisted or emitted.
 * Expanded further by the dedicated SecurityLayer in Milestone S3.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
	/\bsk-[A-Za-z0-9_-]{16,}\b/g,
	/\bAIza[0-9A-Za-z_-]{20,}\b/g,
	/\bghp_[0-9A-Za-z]{20,}\b/g,
	/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\b(?:sk|pk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
	/\bBearer\s+[A-Za-z0-9._-]{20,}\b/gi,
	/\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@[^\s]+/gi
];

export function redactStringForEvent(input: string, knownSecrets: readonly string[] = []): string {
	let output = input;
	for (const secret of knownSecrets) {
		if (secret && secret.length >= 4 && output.includes(secret)) {
			output = output.split(secret).join('[REDACTED_SECRET]');
		}
	}
	for (const pattern of SECRET_PATTERNS) {
		output = output.replace(pattern, '[REDACTED_SECRET]');
	}
	return output;
}

export function sanitizeValueForEvent<T>(value: T, knownSecrets: readonly string[] = []): T {
	if (typeof value === 'string') {
		return redactStringForEvent(value, knownSecrets) as unknown as T;
	}
	if (Array.isArray(value)) {
		return value.map(item => sanitizeValueForEvent(item, knownSecrets)) as unknown as T;
	}
	if (value && typeof value === 'object') {
		const result: Record<string, unknown> = {};
		for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
			result[key] = sanitizeValueForEvent(val, knownSecrets);
		}
		return result as T;
	}
	return value;
}
