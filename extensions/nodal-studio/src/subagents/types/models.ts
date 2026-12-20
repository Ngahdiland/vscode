/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { z } from 'zod';

export const SessionIdSchema = z.string().min(1).max(128);
export const RunIdSchema = z.string().min(1).max(128);
export const TaskIdSchema = z.string().min(1).max(128);
export const AgentIdSchema = z.string().min(1).max(128);

export type SessionId = z.infer<typeof SessionIdSchema>;
export type RunId = z.infer<typeof RunIdSchema>;
export type TaskId = z.infer<typeof TaskIdSchema>;
export type AgentId = z.infer<typeof AgentIdSchema>;

export const RunStatusSchema = z.enum([
	'planning',
	'awaiting_approval',
	'running',
	'paused',
	'verifying',
	'completed',
	'failed',
	'cancelled'
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const TaskStatusSchema = z.enum([
	'queued',
	'ready',
	'running',
	'blocked',
	'done',
	'failed',
	'skipped',
	'cancelled'
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const AgentRoleSchema = z.enum([
	'orchestrator',
	'ui',
	'backend',
	'tester',
	'reviewer',
	'docs',
	'explorer'
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const PrivacyModeSchema = z.enum(['standard', 'strict', 'local_only']);
export type PrivacyMode = z.infer<typeof PrivacyModeSchema>;

export const RunModeSchema = z.enum(['direct', 'pipeline', 'parallel']);
export type RunMode = z.infer<typeof RunModeSchema>;

export const WorkspaceRefSchema = z.object({
	kind: z.enum(['git_worktree', 'snapshot', 'shared']),
	rootPath: z.string().min(1),
	branchName: z.string().optional(),
	baseCommit: z.string().optional()
});
export type WorkspaceRef = z.infer<typeof WorkspaceRefSchema>;

export const ChatMessageSchema = z.object({
	id: z.string().min(1),
	role: z.enum(['user', 'assistant', 'system']),
	content: z.string(),
	createdAt: z.number().int().nonnegative(),
	runId: RunIdSchema.optional()
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const SessionSchema = z.object({
	id: SessionIdSchema,
	title: z.string().min(1).max(200),
	createdAt: z.number().int().nonnegative(),
	updatedAt: z.number().int().nonnegative(),
	activeRunId: RunIdSchema.optional(),
	runIds: z.array(RunIdSchema),
	messages: z.array(ChatMessageSchema),
	workspace: WorkspaceRefSchema,
	privacyMode: PrivacyModeSchema,
	autoRun: z.boolean().default(false)
});
export type Session = z.infer<typeof SessionSchema>;

export const PlanSchema = z.object({
	version: z.number().int().positive(),
	rationale: z.string(),
	taskOrder: z.array(TaskIdSchema),
	approvedByUser: z.boolean()
});
export type Plan = z.infer<typeof PlanSchema>;

export const ContractRouteSchema = z.object({
	method: z.string().min(1),
	path: z.string().min(1),
	request: z.unknown().optional(),
	response: z.unknown().optional()
});

export const ContractDataModelSchema = z.object({
	name: z.string().min(1),
	fields: z.record(z.string(), z.string())
});

export const ContractComponentSchema = z.object({
	name: z.string().min(1),
	props: z.record(z.string(), z.string())
});

export const ContractSchema = z.object({
	version: z.number().int().positive(),
	routes: z.array(ContractRouteSchema).optional(),
	dataModels: z.array(ContractDataModelSchema).optional(),
	components: z.array(ContractComponentSchema).optional(),
	envVarNames: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/)).optional(),
	notes: z.string().optional()
});
export type Contract = z.infer<typeof ContractSchema>;

export const FileChangeSchema = z.object({
	path: z.string().min(1),
	change: z.enum(['added', 'modified', 'deleted'])
});

export const VerificationResultSchema = z.object({
	command: z.string().min(1),
	passed: z.boolean(),
	outputExcerpt: z.string().max(4000)
});

export const HandoffSchema = z.object({
	taskId: TaskIdSchema,
	summary: z.string().min(1).max(4000),
	filesChanged: z.array(FileChangeSchema),
	decisions: z.array(z.string().max(500)),
	openIssues: z.array(z.string().max(500)),
	needsFromOthers: z.array(z.string().max(500)).optional(),
	verification: z.array(VerificationResultSchema).optional()
});
export type Handoff = z.infer<typeof HandoffSchema>;

export const TaskSchema = z.object({
	id: TaskIdSchema,
	title: z.string().min(1).max(200),
	goal: z.string().min(1).max(2000),
	role: AgentRoleSchema,
	dependsOn: z.array(TaskIdSchema),
	ownedPaths: z.array(z.string().min(1)),
	readPaths: z.array(z.string().min(1)).default([]),
	expectedOutputs: z.array(z.string().min(1)).default([]),
	status: TaskStatusSchema,
	assignedAgentId: AgentIdSchema.optional(),
	attempts: z.number().int().nonnegative().default(0),
	maxAttempts: z.number().int().positive().default(2),
	waitingOn: z.array(TaskIdSchema).optional(),
	blockedReason: z.string().optional(),
	handoff: HandoffSchema.optional(),
	startedAt: z.number().int().nonnegative().optional(),
	finishedAt: z.number().int().nonnegative().optional(),
	modelOverride: z.string().optional()
});
export type Task = z.infer<typeof TaskSchema>;

export const RunBudgetSchema = z.object({
	maxConcurrentAgents: z.number().int().min(1).max(6).default(3),
	maxTotalTokens: z.number().int().positive().default(200_000),
	maxTotalCredits: z.number().positive().default(25),
	maxWallClockMs: z.number().int().positive().default(15 * 60 * 1000),
	maxToolCallsPerTask: z.number().int().positive().default(60)
});
export type RunBudget = z.infer<typeof RunBudgetSchema>;

export const AgentUsageSchema = z.object({
	tokensIn: z.number().int().nonnegative(),
	tokensOut: z.number().int().nonnegative(),
	credits: z.number().nonnegative()
});
export type AgentUsage = z.infer<typeof AgentUsageSchema>;

export const RunUsageSchema = z.object({
	tokensIn: z.number().int().nonnegative(),
	tokensOut: z.number().int().nonnegative(),
	credits: z.number().nonnegative(),
	perAgent: z.record(AgentIdSchema, AgentUsageSchema)
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

export const AgentStateStatusSchema = z.enum([
	'idle',
	'thinking',
	'calling_tool',
	'waiting',
	'done',
	'error'
]);
export type AgentStateStatus = z.infer<typeof AgentStateStatusSchema>;

export const AgentStateSchema = z.object({
	id: AgentIdSchema,
	runId: RunIdSchema,
	role: AgentRoleSchema,
	taskId: TaskIdSchema.optional(),
	status: AgentStateStatusSchema,
	currentAction: z.string().max(300).optional(),
	waitingOn: z.array(TaskIdSchema).optional(),
	model: z.string().min(1),
	lastEventAt: z.number().int().nonnegative()
});
export type AgentState = z.infer<typeof AgentStateSchema>;

export const RunSchema = z.object({
	id: RunIdSchema,
	sessionId: SessionIdSchema,
	request: z.string().min(1),
	mode: RunModeSchema,
	status: RunStatusSchema,
	plan: PlanSchema,
	contract: ContractSchema.optional(),
	tasks: z.record(TaskIdSchema, TaskSchema),
	budget: RunBudgetSchema,
	usage: RunUsageSchema,
	createdAt: z.number().int().nonnegative(),
	finishedAt: z.number().int().nonnegative().optional(),
	summary: z.string().optional(),
	pauseReason: z.string().optional()
});
export type Run = z.infer<typeof RunSchema>;

export const SubagentSettingsSchema = z.object({
	maxConcurrentAgentsPerRun: z.number().int().min(1).max(6).default(3),
	maxConcurrentAgentsAppWide: z.number().int().min(1).max(12).default(6),
	defaultPrivacyMode: PrivacyModeSchema.default('standard'),
	autoRunDefault: z.boolean().default(false),
	roleModels: z.partialRecord(AgentRoleSchema, z.string()).default({}),
	extraDenyPatterns: z.array(z.string()).default([])
});
export type SubagentSettings = z.infer<typeof SubagentSettingsSchema>;

export const DEFAULT_RUN_BUDGET: RunBudget = RunBudgetSchema.parse({});
export const DEFAULT_SUBAGENT_SETTINGS: SubagentSettings = SubagentSettingsSchema.parse({});

export interface RoleVisualMetadata {
	readonly role: AgentRole;
	readonly label: string;
	readonly colorHex: string;
	readonly codicon: string;
}

/**
 * Distinct role palette separated from Nodal's green/black brand colours.
 * Icons use VS Code Codicon names only (never emojis).
 */
export const ROLE_VISUAL_METADATA: Record<AgentRole, RoleVisualMetadata> = {
	orchestrator: { role: 'orchestrator', label: 'Orchestrator', colorHex: '#A78BFA', codicon: 'organization' },
	ui: { role: 'ui', label: 'UI', colorHex: '#38BDF8', codicon: 'layout' },
	backend: { role: 'backend', label: 'Backend', colorHex: '#FB923C', codicon: 'server' },
	tester: { role: 'tester', label: 'Tester', colorHex: '#FACC15', codicon: 'beaker' },
	reviewer: { role: 'reviewer', label: 'Reviewer', colorHex: '#F472B6', codicon: 'shield' },
	docs: { role: 'docs', label: 'Docs', colorHex: '#94A3B8', codicon: 'book' },
	explorer: { role: 'explorer', label: 'Explorer', colorHex: '#2DD4BF', codicon: 'telescope' }
};

export interface SubagentCancellationToken {
	readonly isCancellationRequested: boolean;
	onCancellationRequested(listener: () => void): { dispose(): void };
}

export class SimpleCancellationTokenSource {
	private cancelled = false;
	private readonly listeners = new Set<() => void>();

	public readonly token: SubagentCancellationToken = {
		get isCancellationRequested(): boolean {
			return false;
		},
		onCancellationRequested: (listener: () => void) => {
			if (this.cancelled) {
				listener();
				return { dispose: () => { /* noop */ } };
			}
			this.listeners.add(listener);
			return {
				dispose: () => {
					this.listeners.delete(listener);
				}
			};
		}
	};

	constructor() {
		Object.defineProperty(this.token, 'isCancellationRequested', {
			get: () => this.cancelled
		});
	}

	public cancel(): void {
		if (this.cancelled) {
			return;
		}
		this.cancelled = true;
		for (const listener of Array.from(this.listeners)) {
			try {
				listener();
			} catch {
				// Ignore listener errors during cancellation
			}
		}
		this.listeners.clear();
	}

	public dispose(): void {
		this.listeners.clear();
	}
}
