/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import {
	AgentId,
	RunBudget,
	RunId,
	RunUsage,
	SubagentCancellationToken,
	redactStringForEvent,
	sanitizeValueForEvent
} from '../types';
import { EventBus } from '../store/eventBus';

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
	call(request: ModelCallRequest): Promise<ModelCallResponse>;
}

export interface ModelGatewayOptions {
	readonly provider: ModelProviderAdapter;
	readonly eventBus: EventBus;
	readonly getKnownSecrets?: () => readonly string[];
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
	private readonly getKnownSecrets: () => readonly string[];
	private readonly usageByRun = new Map<RunId, RunUsage>();

	constructor(options: ModelGatewayOptions) {
		this.provider = options.provider;
		this.eventBus = options.eventBus;
		this.getKnownSecrets = options.getKnownSecrets ?? (() => []);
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

		const current = this.getUsage(request.runId);
		if (current.tokensIn + current.tokensOut >= budget.maxTotalTokens) {
			throw new Error(`Run token budget exceeded (${budget.maxTotalTokens}).`);
		}
		if (current.credits >= budget.maxTotalCredits) {
			throw new Error(`Run credit budget exceeded (${budget.maxTotalCredits}).`);
		}

		// Outbound redaction: scan system prompt and all messages before leaving the machine
		const knownSecrets = this.getKnownSecrets();
		const sanitizedRequest: ModelCallRequest = {
			...request,
			systemPrompt: redactStringForEvent(request.systemPrompt, knownSecrets),
			messages: request.messages.map(m => sanitizeValueForEvent(m, knownSecrets))
		};

		const response = await this.provider.call(sanitizedRequest);

		const tokensIn = response.tokensIn > 0
			? response.tokensIn
			: estimateTokens(sanitizedRequest.systemPrompt + JSON.stringify(sanitizedRequest.messages));
		const tokensOut = response.tokensOut > 0
			? response.tokensOut
			: estimateTokens(response.assistantText + JSON.stringify(response.toolCalls));
		const creditsUsed = Math.max(0, response.creditsUsed);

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
	public readonly recordedRequests: ModelCallRequest[] = [];
	private callIndex = 0;

	constructor(private readonly handler: FakeModelHandler) { }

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
