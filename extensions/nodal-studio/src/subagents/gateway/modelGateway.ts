/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import {
	AgentId,
	PrivacyMode,
	RunBudget,
	RunId,
	RunUsage,
	SubagentCancellationToken
} from '../types';
import { EventBus } from '../store/eventBus';
import { SecretRedactor } from '../tools/redactor';

export interface ContextInspectorEntry {
	readonly id: string;
	readonly runId: RunId;
	readonly agentId: AgentId;
	readonly providerId: string;
	readonly model: string;
	readonly at: number;
	readonly systemPromptRedacted: string;
	readonly messagesRedacted: GatewayMessage[];
	readonly redactionCount: number;
	readonly highEntropyFlags: readonly string[];
	readonly tokensIn: number;
	readonly tokensOut: number;
}

export interface GatewayToolDef {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: {
		readonly type: 'object';
		readonly properties: Record<string, unknown>;
		readonly required?: string[];
	};
}

export interface GatewayToolCall {
	readonly id: string;
	readonly name: string;
	readonly input: Record<string, unknown>;
}

export interface GatewayToolResult {
	readonly toolCallId: string;
	readonly name: string;
	readonly ok: boolean;
	readonly output: unknown;
	readonly error?: string;
}

export interface GatewayMessage {
	readonly role: 'user' | 'assistant' | 'tool';
	readonly content: string;
	readonly toolCalls?: GatewayToolCall[];
	readonly toolResults?: GatewayToolResult[];
}

export interface ModelCallRequest {
	readonly runId: RunId;
	readonly agentId: AgentId;
	readonly model: string;
	readonly systemPrompt: string;
	readonly messages: GatewayMessage[];
	readonly tools: GatewayToolDef[];
	readonly workspaceName: string;
	readonly privacyMode?: PrivacyMode;
	readonly cancellationToken: SubagentCancellationToken;
	readonly onDelta?: (text: string) => void;
}

export interface ModelCallResponse {
	readonly assistantText: string;
	readonly toolCalls: GatewayToolCall[];
	readonly stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
	readonly tokensIn: number;
	readonly tokensOut: number;
	readonly creditsUsed: number;
}

export interface ModelProviderAdapter {
	readonly id: string;
	readonly isLocal?: boolean;
	call(request: ModelCallRequest): Promise<ModelCallResponse>;
}

export interface ModelGatewayOptions {
	readonly provider: ModelProviderAdapter;
	readonly eventBus: EventBus;
	readonly redactor?: SecretRedactor;
	readonly getKnownSecrets?: () => readonly string[];
	readonly getPrivacyMode?: () => PrivacyMode;
}

function estimateTokens(text: string): number {
	return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Single outbound path for all subagent and orchestrator model calls (Section 3.1).
 * Applies outbound secret redaction, enforces run budgets, and accounts tokens/credits.
 */
export class ModelGateway {
	private readonly provider: ModelProviderAdapter;
	private readonly eventBus: EventBus;
	private readonly redactor: SecretRedactor;
	private readonly getKnownSecrets: () => readonly string[];
	private readonly getPrivacyMode: () => PrivacyMode;
	private readonly usageByRun = new Map<RunId, RunUsage>();
	private readonly inspectorEntries: ContextInspectorEntry[] = [];
	private inspectorSeq = 0;

	constructor(options: ModelGatewayOptions) {
		this.provider = options.provider;
		this.eventBus = options.eventBus;
		this.redactor = options.redactor ?? new SecretRedactor();
		this.getKnownSecrets = options.getKnownSecrets ?? (() => []);
		this.getPrivacyMode = options.getPrivacyMode ?? (() => 'standard');
	}

	public getInspectorEntries(runId?: RunId): readonly ContextInspectorEntry[] {
		if (!runId) {
			return [...this.inspectorEntries];
		}
		return this.inspectorEntries.filter(e => e.runId === runId);
	}

	public getUsage(runId: RunId): RunUsage {
		return this.usageByRun.get(runId) ?? {
			tokensIn: 0,
			tokensOut: 0,
			credits: 0,
			perAgent: {}
		};
	}

	public seedUsage(runId: RunId, usage: RunUsage): void {
		this.usageByRun.set(runId, {
			tokensIn: usage.tokensIn,
			tokensOut: usage.tokensOut,
			credits: usage.credits,
			perAgent: { ...usage.perAgent }
		});
	}

	public async call(request: ModelCallRequest, budget: RunBudget): Promise<ModelCallResponse> {
		if (request.cancellationToken.isCancellationRequested) {
			throw new Error('Model call cancelled.');
		}

		// Privacy mode enforcement (Section 12.9): local_only refuses any remote provider
		const effectivePrivacy = request.privacyMode ?? this.getPrivacyMode();
		if (effectivePrivacy === 'local_only' && !this.provider.isLocal) {
			this.eventBus.emit({
				type: 'security.blocked',
				runId: request.runId,
				agentId: request.agentId,
				rule: 'local_only_mode',
				target: this.provider.id,
				at: Date.now()
			});
			throw new Error(`Privacy mode "local_only" refuses remote provider "${this.provider.id}". Configure a local model (e.g. Ollama).`);
		}

		const current = this.getUsage(request.runId);
		if (current.tokensIn + current.tokensOut >= budget.maxTotalTokens) {
			throw new Error(`Run token budget exceeded (${budget.maxTotalTokens}).`);
		}
		if (current.credits >= budget.maxTotalCredits) {
			throw new Error(`Run credit budget exceeded (${budget.maxTotalCredits}).`);
		}

		// Outbound redaction (Section 12.3): scan full payload with {{SECRET_N}} placeholders before leaving machine
		const knownSecrets = this.getKnownSecrets();
		const sysRedacted = this.redactor.redactText(request.systemPrompt, knownSecrets);
		const msgRedacted = this.redactor.redactValue(request.messages, knownSecrets);
		const totalRedactions = sysRedacted.redactionCount + msgRedacted.redactionCount;
		const highEntropyFlags = [...sysRedacted.highEntropyFlags, ...msgRedacted.highEntropyFlags];

		const sanitizedRequest: ModelCallRequest = {
			...request,
			systemPrompt: sysRedacted.redacted,
			messages: msgRedacted.value
		};

		const response = await this.provider.call(sanitizedRequest);

		const tokensIn = response.tokensIn > 0
			? response.tokensIn
			: estimateTokens(sanitizedRequest.systemPrompt + JSON.stringify(sanitizedRequest.messages));
		const tokensOut = response.tokensOut > 0
			? response.tokensOut
			: estimateTokens(response.assistantText + JSON.stringify(response.toolCalls));
		const creditsUsed = Math.max(0, response.creditsUsed);

		// Record post-redaction request for Context Inspector (Section 12.10)
		this.inspectorSeq += 1;
		this.inspectorEntries.push({
			id: `ctx_${this.inspectorSeq}`,
			runId: request.runId,
			agentId: request.agentId,
			providerId: this.provider.id,
			model: request.model,
			at: Date.now(),
			systemPromptRedacted: sanitizedRequest.systemPrompt,
			messagesRedacted: sanitizedRequest.messages,
			redactionCount: totalRedactions,
			highEntropyFlags,
			tokensIn,
			tokensOut
		});
		if (this.inspectorEntries.length > 100) {
			this.inspectorEntries.shift();
		}

		const prevAgent = current.perAgent[request.agentId] ?? { tokensIn: 0, tokensOut: 0, credits: 0 };
		const nextUsage: RunUsage = {
			tokensIn: current.tokensIn + tokensIn,
			tokensOut: current.tokensOut + tokensOut,
			credits: Number((current.credits + creditsUsed).toFixed(6)),
			perAgent: {
				...current.perAgent,
				[request.agentId]: {
					tokensIn: prevAgent.tokensIn + tokensIn,
					tokensOut: prevAgent.tokensOut + tokensOut,
					credits: Number((prevAgent.credits + creditsUsed).toFixed(6))
				}
			}
		};

		this.usageByRun.set(request.runId, nextUsage);
		this.eventBus.emit({
			type: 'usage.updated',
			runId: request.runId,
			usage: nextUsage,
			at: Date.now()
		});

		return {
			...response,
			tokensIn,
			tokensOut,
			creditsUsed
		};
	}
}

export type FakeModelHandler = (request: ModelCallRequest, callIndex: number) => ModelCallResponse | Promise<ModelCallResponse>;

/**
 * Deterministic fake model adapter for S1-S6 unit & integration tests.
 * Records every post-redaction outbound request so tests can assert zero secret leakage.
 */
export class FakeModelAdapter implements ModelProviderAdapter {
	public readonly id = 'fake-model';
	public readonly isLocal: boolean;
	public readonly recordedRequests: ModelCallRequest[] = [];
	private callIndex = 0;

	constructor(private readonly handler: FakeModelHandler, options?: { isLocal?: boolean }) {
		this.isLocal = options?.isLocal ?? false;
	}

	public async call(request: ModelCallRequest): Promise<ModelCallResponse> {
		if (request.cancellationToken.isCancellationRequested) {
			throw new Error('Model call cancelled.');
		}
		this.recordedRequests.push(request);
		const idx = this.callIndex++;
		const res = await this.handler(request, idx);
		if (res.assistantText && request.onDelta) {
			request.onDelta(res.assistantText);
		}
		return res;
	}
}
