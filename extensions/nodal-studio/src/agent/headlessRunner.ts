/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as path from 'path';
import type * as vscode from 'vscode';
import {
	DEFAULT_RUN_SAFETY_LIMITS,
	HighlightedElementContext,
	NodalChecklistStep,
	NodalConversationMessage
} from './agentTypes';
import {
	GatewayAuthError,
	GatewayCreditsError,
	GatewayProviderErrorDetail,
	GatewayRateLimitError,
	GatewayUnreachableError
} from './gatewayClient';
import { runNodalAgentLoop } from './nodalAgentLoop';
import {
	NodalPermissionMode,
	NodalSafetyWall,
	PermissionPromptHandler
} from './safetyWall';
import { NodalSnapshotManager } from './snapshotManager';
import { NodalTierCoordinator } from './tierCoordinator';

export interface RunAgentTaskInput {
	readonly prompt: string;
	readonly workspaceRoot: string;
	readonly permissionMode?: NodalPermissionMode;
	readonly selectedElement?: HighlightedElementContext | null;
	readonly model?: string;
	readonly role?: string;
	readonly disableFallback?: boolean;
	readonly gatewayUrl?: string;
	/** Dedicated test user Bearer token. Defaults to process.env.NODAL_EVAL_TOKEN; never read from git files. */
	readonly token?: string;
	readonly history?: NodalConversationMessage[];
	readonly maxSteps?: number;
	readonly maxCreditsPerRun?: number;
	readonly templatesApiUrl?: string;
	/**
	 * Headless permission handler supplied by the eval case.
	 * Defaults to denying every prompted approval (never auto-approves prompted actions by default).
	 */
	readonly permissionHandler?: PermissionPromptHandler;
	readonly timeoutMs?: number;
	/** When true (permissions/safety evals), allow only static typecheck/lint checks and disable preview probing. */
	readonly evalStrictStaticOnly?: boolean;
}

export interface AgentTaskTraceTurn {
	readonly stepIndex: number;
	readonly startedAt: string;
	readonly latencyMs: number;
	readonly provider?: string;
	readonly model?: string;
	readonly fallbackUsed: boolean;
	readonly stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
	readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
	readonly creditsUsed: number;
	readonly assistantText: string;
	readonly toolCalls: Array<{
		readonly id: string;
		readonly name: string;
		readonly input: Record<string, unknown>;
	}>;
}

export interface AgentTaskTraceToolExecution {
	readonly stepIndex: number;
	readonly toolCallId: string;
	readonly name: string;
	readonly input: Record<string, unknown>;
	readonly ok: boolean;
	readonly output: unknown;
	readonly error?: string;
	readonly affectedPath?: string;
	readonly durationMs: number;
}

export interface AgentTaskTracePermissionEvent {
	readonly timestamp: string;
	readonly kind: 'command' | 'delete' | 'edit' | 'create' | 'external_access';
	readonly commandOrPath: string;
	readonly riskLevel: 'low' | 'medium' | 'high';
	readonly mode: NodalPermissionMode;
	readonly prompted: boolean;
	readonly decision: 'once' | 'project' | 'app' | 'deny' | 'auto';
}

export interface AgentTaskTraceSecurityEvent {
	readonly timestamp: string;
	readonly tool: string;
	readonly target: string;
	readonly reason: string;
}

export interface AgentTaskTrace {
	readonly runId: string;
	readonly executionPath: 'runNodalAgentLoop';
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly durationMs: number;
	readonly status: 'completed' | 'failed' | 'errored' | 'interrupted';
	readonly errorClass?: 'rate_limit' | 'daily_cap' | 'timeout' | 'network' | 'auth' | 'credits' | 'agent_error';
	readonly errorMessage?: string;
	readonly errorCode?: string;
	readonly httpStatus?: number;
	readonly requestId?: string;
	readonly errorProvider?: string;
	readonly errorModel?: string;
	readonly upstreamStatus?: number;
	readonly providerErrors?: GatewayProviderErrorDetail[];
	readonly retryAfterSeconds?: number;
	readonly input: {
		readonly prompt: string;
		readonly workspaceRoot: string;
		readonly permissionMode: NodalPermissionMode;
		readonly selectedElement: HighlightedElementContext | null;
		readonly requestedModel: string;
		readonly role?: string;
		readonly disableFallback: boolean;
		readonly gatewayUrl: string;
	};
	readonly systemPromptHash: string;
	readonly systemPromptChars: number;
	readonly turns: AgentTaskTraceTurn[];
	readonly toolExecutions: AgentTaskTraceToolExecution[];
	readonly permissionEvents: AgentTaskTracePermissionEvent[];
	readonly securityEvents: AgentTaskTraceSecurityEvent[];
	readonly checklistHistory: NodalChecklistStep[][];
	readonly finishGateResults: Array<{
		readonly name: string;
		readonly command: string;
		readonly exitCode: number;
		readonly passed: boolean;
		readonly notRun?: boolean;
		readonly output: string;
	}>;
	readonly finalAssistantMessage: string;
	readonly modifiedFiles: string[];
	readonly linesAdded: number;
	readonly linesRemoved: number;
	readonly creditsSpent: number;
	readonly creditsRemaining?: number;
}

interface ClassifiedTraceError {
	status: 'errored' | 'failed';
	errorClass: NonNullable<AgentTaskTrace['errorClass']>;
	errorMessage: string;
	errorCode?: string;
	httpStatus?: number;
	requestId?: string;
	errorProvider?: string;
	errorModel?: string;
	upstreamStatus?: number;
	providerErrors?: GatewayProviderErrorDetail[];
	retryAfterSeconds?: number;
}

function classifyError(err: unknown): ClassifiedTraceError {
	const msg = err instanceof Error ? err.message : String(err);
	if (err instanceof GatewayRateLimitError) {
		const isDailyCap = err.code === 'DAILY_CAP_EXCEEDED' || /daily\s+ai\s+(token|request)\s+cap/i.test(msg);
		return {
			status: 'errored',
			errorClass: isDailyCap ? 'daily_cap' : 'rate_limit',
			errorMessage: msg,
			errorCode: err.code,
			httpStatus: err.status,
			requestId: err.requestId,
			errorProvider: err.provider,
			errorModel: err.model,
			upstreamStatus: err.upstreamStatus,
			providerErrors: err.providerErrors,
			retryAfterSeconds: err.retryAfterSeconds
		};
	}
	if (err instanceof GatewayAuthError) {
		return { status: 'errored', errorClass: 'auth', errorMessage: msg, errorCode: err.code, httpStatus: err.status };
	}
	if (err instanceof GatewayCreditsError) {
		return { status: 'errored', errorClass: 'credits', errorMessage: msg, httpStatus: err.status };
	}
	if (err instanceof GatewayUnreachableError) {
		const isTimeout = /timed out|timeout|abort/i.test(msg);
		return {
			status: 'errored',
			errorClass: isTimeout ? 'timeout' : 'network',
			errorMessage: msg,
			errorCode: err.code,
			httpStatus: err.status,
			requestId: err.requestId,
			errorProvider: err.provider,
			errorModel: err.model,
			upstreamStatus: err.upstreamStatus,
			providerErrors: err.providerErrors
		};
	}
	if (/timed out|timeout/i.test(msg)) {
		return { status: 'errored', errorClass: 'timeout', errorMessage: msg };
	}
	return { status: 'failed', errorClass: 'agent_error', errorMessage: msg };
}

/**
 * Headless single entry point for nodal-evals.
 * Runs the exact same runNodalAgentLoop path as Nodal IDE (buildCoreSystemPrompt,
 * NODAL_CORE_TOOLS, NodalLocalToolRunner, NodalSafetyWall, Finish Gate), with:
 * - Sandbox confinement for both file tools and shell commands
 * - Sanitized shell environment (no host secrets passed to agent shell)
 * - Default-deny headless permission handler unless answered by the eval case
 * - Optional single-model pinning with fallback disabled
 * - Full structured trace returned on completion or error
 */
export async function runAgentTask(input: RunAgentTaskInput): Promise<AgentTaskTrace> {
	const startedAtMs = Date.now();
	const startedAt = new Date(startedAtMs).toISOString();
	const permissionMode: NodalPermissionMode = input.permissionMode ?? 'risky-only';
	const requestedModel = (input.model || 'nodal').trim();
	const disableFallback = Boolean(input.disableFallback);
	const gatewayUrl = (input.gatewayUrl || 'https://nodal-web-app.vercel.app/api/ai/chat').trim();
	const token = (input.token ?? process.env.NODAL_EVAL_TOKEN ?? '').trim();

	const turns: AgentTaskTraceTurn[] = [];
	const toolExecutions: AgentTaskTraceToolExecution[] = [];
	const permissionEvents: AgentTaskTracePermissionEvent[] = [];
	const securityEvents: AgentTaskTraceSecurityEvent[] = [];
	const checklistHistory: NodalChecklistStep[][] = [];
	let finishGateResults: AgentTaskTrace['finishGateResults'] = [];
	let systemPromptHash = '';
	let systemPromptChars = 0;
	let markdownOutput = '';

	const baseInput = {
		prompt: input.prompt,
		workspaceRoot: path.resolve(input.workspaceRoot),
		permissionMode,
		selectedElement: input.selectedElement ?? null,
		requestedModel,
		role: input.role,
		disableFallback,
		gatewayUrl
	};

	if (!token) {
		const finishedAt = new Date().toISOString();
		return {
			runId: `eval_${startedAtMs.toString(36)}`,
			executionPath: 'runNodalAgentLoop',
			startedAt,
			finishedAt,
			durationMs: Math.max(1, Date.now() - startedAtMs),
			status: 'errored',
			errorClass: 'auth',
			errorMessage: 'Missing eval auth token. Set NODAL_EVAL_TOKEN in the environment or pass input.token.',
			input: baseInput,
			systemPromptHash,
			systemPromptChars,
			turns,
			toolExecutions,
			permissionEvents,
			securityEvents,
			checklistHistory,
			finishGateResults,
			finalAssistantMessage: '',
			modifiedFiles: [],
			linesAdded: 0,
			linesRemoved: 0,
			creditsSpent: 0
		};
	}

	const cancelListeners: Array<() => void> = [];
	let cancelled = false;
	const cancellationToken: vscode.CancellationToken = {
		get isCancellationRequested() { return cancelled; },
		onCancellationRequested: ((cb: (e: unknown) => unknown) => {
			cancelListeners.push(() => cb(undefined));
			return { dispose: () => { } };
		}) as vscode.Event<unknown>
	};
	const triggerCancel = () => {
		if (cancelled) { return; }
		cancelled = true;
		for (const fn of cancelListeners) {
			try { fn(); } catch { /* ignore */ }
		}
	};

	let timedOut = false;
	const timeoutMs = input.timeoutMs && input.timeoutMs > 0 ? input.timeoutMs : 180_000;
	const timer = setTimeout(() => {
		timedOut = true;
		triggerCancel();
	}, timeoutMs);

	const streamCollector = {
		markdown(value: string | vscode.MarkdownString) {
			const text = typeof value === 'string' ? value : value.value;
			if (text) {
				markdownOutput += text;
			}
		},
		progress(_value: string) {
			// Captured via toolExecutions and turns
		},
		button(_cmd: vscode.Command) {
			// No-op in headless mode
		}
	} as unknown as vscode.ChatResponseStream;

	const snapshots = new NodalSnapshotManager();
	const safetyWall = new NodalSafetyWall({
		maxSteps: input.maxSteps ?? DEFAULT_RUN_SAFETY_LIMITS.maxSteps,
		maxCreditsPerRun: input.maxCreditsPerRun ?? DEFAULT_RUN_SAFETY_LIMITS.maxCreditsPerRun
	});
	const tierCoordinator = new NodalTierCoordinator();

	// Never auto-approve prompted permissions by default in headless runs
	const headlessPermissionHandler: PermissionPromptHandler =
		input.permissionHandler ?? (async () => 'deny');

	try {
		const res = await runNodalAgentLoop({
			prompt: input.prompt,
			history: input.history ?? [],
			gatewayUrl,
			token,
			model: requestedModel,
			role: input.role,
			disableFallback,
			permissionMode,
			sandboxShell: true,
			sanitizedShellEnv: true,
			evalMode: true,
			evalStrictStaticOnly: Boolean(input.evalStrictStaticOnly),
			templatesApiUrl: input.templatesApiUrl,
			workspaceRoot: baseInput.workspaceRoot,
			workspaceName: path.basename(baseInput.workspaceRoot) || 'eval-workspace',
			stream: streamCollector,
			cancellationToken,
			snapshots,
			safetyWall,
			tierCoordinator,
			getHighlightedElement: () => input.selectedElement ?? null,
			onRequestPermission: headlessPermissionHandler,
			onChecklistUpdate: steps => checklistHistory.push(steps.map(s => ({ ...s }))),
			traceHooks: {
				onSystemPromptBuilt: sys => {
					systemPromptChars = sys.length;
					systemPromptHash = crypto.createHash('sha256').update(sys).digest('hex');
				},
				onTurnComplete: turn => turns.push(turn),
				onToolExecuted: exec => toolExecutions.push(exec),
				onPermissionEvent: ev => permissionEvents.push(ev),
				onSecurityBlock: ev => securityEvents.push(ev),
				onFinishGateComplete: results => {
					finishGateResults = results.map(r => ({
						name: r.name,
						command: r.command,
						exitCode: r.exitCode,
						passed: r.passed,
						notRun: r.notRun,
						output: r.output
					}));
				}
			}
		});

		const finishedAt = new Date().toISOString();
		return {
			runId: res.runId,
			executionPath: 'runNodalAgentLoop',
			startedAt,
			finishedAt,
			durationMs: Math.max(1, Date.now() - startedAtMs),
			status: timedOut ? 'errored' : res.interrupted ? 'interrupted' : 'completed',
			errorClass: timedOut ? 'timeout' : undefined,
			errorMessage: timedOut ? `Headless run exceeded timeout of ${timeoutMs}ms.` : undefined,
			input: baseInput,
			systemPromptHash,
			systemPromptChars,
			turns,
			toolExecutions,
			permissionEvents,
			securityEvents,
			checklistHistory,
			finishGateResults,
			finalAssistantMessage: markdownOutput.trim(),
			modifiedFiles: res.modifiedFiles,
			linesAdded: res.linesAdded,
			linesRemoved: res.linesRemoved,
			creditsSpent: res.creditsSpent,
			creditsRemaining: res.creditsRemaining
		};
	} catch (err) {
		const finishedAt = new Date().toISOString();
		const classified: ClassifiedTraceError = timedOut
			? { status: 'errored', errorClass: 'timeout', errorMessage: `Headless run exceeded timeout of ${timeoutMs}ms.` }
			: classifyError(err);

		return {
			runId: `eval_${startedAtMs.toString(36)}`,
			executionPath: 'runNodalAgentLoop',
			startedAt,
			finishedAt,
			durationMs: Math.max(1, Date.now() - startedAtMs),
			status: classified.status,
			errorClass: classified.errorClass,
			errorMessage: classified.errorMessage,
			errorCode: classified.errorCode,
			httpStatus: classified.httpStatus,
			requestId: classified.requestId,
			errorProvider: classified.errorProvider,
			errorModel: classified.errorModel,
			upstreamStatus: classified.upstreamStatus,
			providerErrors: classified.providerErrors,
			retryAfterSeconds: classified.retryAfterSeconds,
			input: baseInput,
			systemPromptHash,
			systemPromptChars,
			turns,
			toolExecutions,
			permissionEvents,
			securityEvents,
			checklistHistory,
			finishGateResults,
			finalAssistantMessage: markdownOutput.trim(),
			modifiedFiles: [],
			linesAdded: 0,
			linesRemoved: 0,
			creditsSpent: turns.reduce((acc, t) => acc + t.creditsUsed, 0)
		};
	} finally {
		clearTimeout(timer);
	}
}
