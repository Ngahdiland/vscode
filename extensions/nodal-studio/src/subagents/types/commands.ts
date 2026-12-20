/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { z } from 'zod';
import {
	AgentIdSchema,
	AgentRoleSchema,
	PrivacyModeSchema,
	RunIdSchema,
	SessionIdSchema,
	TaskIdSchema
} from './models';

export const TaskEditSchema = z.object({
	taskId: TaskIdSchema,
	remove: z.boolean().optional(),
	title: z.string().min(1).max(200).optional(),
	goal: z.string().min(1).max(2000).optional(),
	modelOverride: z.string().min(1).optional()
});
export type TaskEdit = z.infer<typeof TaskEditSchema>;

/**
 * Validated command protocol (Section 11.2).
 * Renderer/UI may only send IDs and validated options — never raw execution paths or shell strings.
 */
export const SubagentCommandSchema = z.discriminatedUnion('command', [
	z.object({
		command: z.literal('session.create'),
		title: z.string().min(1).max(200).optional(),
		privacyMode: PrivacyModeSchema.optional()
	}),
	z.object({
		command: z.literal('session.switch'),
		sessionId: SessionIdSchema
	}),
	z.object({
		command: z.literal('session.rename'),
		sessionId: SessionIdSchema,
		title: z.string().min(1).max(200)
	}),
	z.object({
		command: z.literal('session.delete'),
		sessionId: SessionIdSchema
	}),
	z.object({
		command: z.literal('run.start'),
		sessionId: SessionIdSchema,
		request: z.string().min(1).max(10_000),
		options: z.object({
			maxConcurrentAgents: z.number().int().min(1).max(6).optional(),
			privacyMode: PrivacyModeSchema.optional(),
			autoRun: z.boolean().optional()
		}).optional()
	}),
	z.object({
		command: z.literal('run.approvePlan'),
		runId: RunIdSchema,
		edits: z.array(TaskEditSchema).optional()
	}),
	z.object({
		command: z.literal('run.rejectPlan'),
		runId: RunIdSchema,
		feedback: z.string().min(1).max(4000)
	}),
	z.object({
		command: z.literal('run.pause'),
		runId: RunIdSchema
	}),
	z.object({
		command: z.literal('run.resume'),
		runId: RunIdSchema
	}),
	z.object({
		command: z.literal('run.cancel'),
		runId: RunIdSchema
	}),
	z.object({
		command: z.literal('task.retry'),
		runId: RunIdSchema,
		taskId: TaskIdSchema
	}),
	z.object({
		command: z.literal('task.skip'),
		runId: RunIdSchema,
		taskId: TaskIdSchema
	}),
	z.object({
		command: z.literal('task.reassignModel'),
		runId: RunIdSchema,
		taskId: TaskIdSchema,
		model: z.string().min(1).max(128)
	}),
	z.object({
		command: z.literal('agent.pause'),
		runId: RunIdSchema,
		agentId: AgentIdSchema
	}),
	z.object({
		command: z.literal('agent.kill'),
		runId: RunIdSchema,
		agentId: AgentIdSchema
	}),
	z.object({
		command: z.literal('approval.resolve'),
		runId: RunIdSchema,
		approvalId: z.string().min(1),
		approved: z.boolean()
	}),
	z.object({
		command: z.literal('settings.update'),
		patch: z.object({
			maxConcurrentAgentsPerRun: z.number().int().min(1).max(6).optional(),
			maxConcurrentAgentsAppWide: z.number().int().min(1).max(12).optional(),
			defaultPrivacyMode: PrivacyModeSchema.optional(),
			autoRunDefault: z.boolean().optional(),
			roleModels: z.partialRecord(AgentRoleSchema, z.string().min(1)).optional(),
			extraDenyPatterns: z.array(z.string().min(1)).optional()
		})
	}),
	z.object({
		command: z.literal('debug.startMockRun'),
		sessionId: SessionIdSchema,
		request: z.string().min(1).max(500).optional(),
		stepDelayMs: z.number().int().min(0).max(2000).optional()
	})
]);

export type SubagentCommand = z.infer<typeof SubagentCommandSchema>;

export interface CommandResult<T = unknown> {
	readonly ok: boolean;
	readonly data?: T;
	readonly error?: string;
}
