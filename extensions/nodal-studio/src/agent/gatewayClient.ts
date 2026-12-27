/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import type * as vscode from 'vscode';
import { NodalConversationMessage, NodalToolCall, NodalToolDefinition } from './agentTypes';
import { getSharedRunLog } from './runLog';

export interface GatewayRequestSettings {
	readonly maxTokens?: number;
	readonly temperature?: number;
	readonly topP?: number;
	readonly stop?: string[];
	readonly workspaceName?: string;
	readonly disableFallback?: boolean;
}

export interface GatewayFallbackInfo {
	readonly provider: string;
	readonly model: string;
}

export interface GatewayTurnRequest {
	readonly gatewayUrl: string;
	readonly token: string;
	readonly model: string;
	readonly role?: string;
	readonly systemPrompt: string;
	readonly messages: NodalConversationMessage[];
	readonly tools: NodalToolDefinition[];
	readonly settings?: GatewayRequestSettings;
	readonly workspaceName: string;
	readonly onDelta: (text: string) => void;
	readonly onFallback?: (info: GatewayFallbackInfo) => void;
	readonly onAuthExpired?: (message: string) => void | Promise<void>;
	readonly cancellationToken: vscode.CancellationToken;
}

export interface GatewayTurnResponse {
	readonly assistantText: string;
	readonly toolCalls: NodalToolCall[];
	readonly geminiRawParts?: Array<Record<string, unknown>>;
	readonly stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
	readonly creditsUsed: number;
	readonly creditsRemaining?: number;
	readonly provider?: string;
	readonly model?: string;
	readonly fallbackUsed?: boolean;
	readonly usage?: {
		readonly inputTokens: number;
		readonly outputTokens: number;
	};
}

export interface GatewayHealthResponse {
	readonly ok: boolean;
	readonly status: string;
	readonly providers: Record<string, boolean>;
	readonly configuredProviders: string[];
	readonly configuredCount: number;
	readonly authConfigured: boolean;
	readonly timestamp: string;
}

export class GatewayAuthError extends Error {
	public readonly status = 401;
	public readonly code?: string;

	constructor(message = 'Your Nodal session has expired or is invalid. Please sign in again.', code?: string) {
		super(message);
		this.name = 'GatewayAuthError';
		this.code = code;
	}
}

export class GatewayCreditsError extends Error {
	public readonly status = 402;
	public readonly creditsRemaining: number;

	constructor(message = 'You have no remaining AI credits. Please top up your Nodal account to continue.', creditsRemaining = 0) {
		super(message);
		this.name = 'GatewayCreditsError';
		this.creditsRemaining = creditsRemaining;
	}
}

export interface GatewayProviderErrorDetail {
	readonly provider: string;
	readonly model: string;
	readonly status: number;
	readonly code: string;
	readonly summary: string;
}

export interface GatewayErrorMetadata {
	readonly status?: number;
	readonly code?: string;
	readonly requestId?: string;
	readonly provider?: string;
	readonly model?: string;
	readonly upstreamStatus?: number;
	readonly providerErrors?: GatewayProviderErrorDetail[];
}

export class GatewayRateLimitError extends Error {
	public readonly status = 429;
	public readonly retryAfterSeconds?: number;
	public readonly code?: string;
	public readonly requestId?: string;
	public readonly provider?: string;
	public readonly model?: string;
	public readonly upstreamStatus?: number;
	public readonly providerErrors?: GatewayProviderErrorDetail[];

	constructor(
		message = 'Too many requests. Please wait a moment before trying again.',
		retryAfterSeconds?: number,
		code?: string,
		meta?: GatewayErrorMetadata
	) {
		super(message);
		this.name = 'GatewayRateLimitError';
		this.retryAfterSeconds = retryAfterSeconds;
		this.code = code ?? meta?.code;
		this.requestId = meta?.requestId;
		this.provider = meta?.provider;
		this.model = meta?.model;
		this.upstreamStatus = meta?.upstreamStatus;
		this.providerErrors = meta?.providerErrors;
	}
}

export class GatewayUnreachableError extends Error {
	public readonly status?: number;
	public readonly code?: string;
	public readonly requestId?: string;
	public readonly provider?: string;
	public readonly model?: string;
	public readonly upstreamStatus?: number;
	public readonly providerErrors?: GatewayProviderErrorDetail[];

	constructor(
		message = 'Could not reach the Nodal Cloud gateway. Check your internet connection or gateway URL setting.',
		meta?: GatewayErrorMetadata
	) {
		super(message);
		this.name = 'GatewayUnreachableError';
		this.status = meta?.status;
		this.code = meta?.code;
		this.requestId = meta?.requestId;
		this.provider = meta?.provider;
		this.model = meta?.model;
		this.upstreamStatus = meta?.upstreamStatus;
		this.providerErrors = meta?.providerErrors;
	}
}

/**
 * Alias retained for existing callers that catch ModelUnreachableError.
 */
export class ModelUnreachableError extends GatewayUnreachableError {
	constructor(message: string) {
		super(message);
		this.name = 'ModelUnreachableError';
	}
}

function logGatewayCall(
	provider: string,
	model: string,
	status: 'started' | 'succeeded' | 'failed' | 'fallback',
	reason = '',
	role = 'agent',
	taskId = '-'
): void {
	getSharedRunLog().logModelCall({
		role,
		taskId,
		provider,
		model,
		status,
		reason
	});
}

/**
 * Checks /api/ai/health from the extension host without exposing any provider keys.
 */
export async function checkGatewayHealth(
	healthUrl: string,
	cancellationToken?: vscode.CancellationToken,
	fetchImpl: typeof fetch = fetch
): Promise<GatewayHealthResponse> {
	const controller = new AbortController();
	const cancelSub = cancellationToken?.onCancellationRequested(() => controller.abort());
	const timeoutId = setTimeout(() => controller.abort(), 10_000);
	try {
		const res = await fetchImpl(healthUrl, {
			method: 'GET',
			headers: { 'Accept': 'application/json' },
			signal: controller.signal
		});
		if (!res.ok) {
			throw new GatewayUnreachableError(`Nodal Cloud health check failed (HTTP ${res.status}).`);
		}
		return (await res.json()) as GatewayHealthResponse;
	} catch (err) {
		if (err instanceof GatewayUnreachableError) {
			throw err;
		}
		const detail = err instanceof Error ? err.message : String(err);
		throw new GatewayUnreachableError(`Nodal Cloud service is unreachable: ${detail}`);
	} finally {
		clearTimeout(timeoutId);
		cancelSub?.dispose();
	}
}

/**
 * Sends a single model request to the Nodal website gateway (/api/ai/chat)
 * from the extension host with the signed-in user's Bearer token and streams
 * deltas and tool calls back to the local agent loop.
 */
export async function streamGatewayTurn(
	request: GatewayTurnRequest,
	fetchImpl: typeof fetch = fetch
): Promise<GatewayTurnResponse> {
	const trimmedToken = (request.token || '').trim();
	if (!trimmedToken || trimmedToken === 'dev-local-session') {
		const authMsg = 'You are not signed in to Nodal. Please sign in to continue.';
		await request.onAuthExpired?.(authMsg);
		throw new GatewayAuthError(authMsg, 'MISSING_TOKEN');
	}

	logGatewayCall('nodal-gateway', request.model, 'started', '', request.role ?? 'agent');
	const controller = new AbortController();
	const cancelSub = request.cancellationToken.onCancellationRequested(() => controller.abort());
	const timeoutId = setTimeout(() => controller.abort(), 55_000);

	try {
		const payload: Record<string, unknown> = {
			model: request.model,
			systemPrompt: request.systemPrompt,
			messages: request.messages,
			tools: request.tools,
			settings: {
				...(request.settings ?? {}),
				workspaceName: request.settings?.workspaceName ?? request.workspaceName
			}
		};
		if (request.role) {
			payload.role = request.role;
		}

		let response: Response;
		try {
			response = await fetchImpl(request.gatewayUrl, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${trimmedToken}`
				},
				body: JSON.stringify(payload),
				signal: controller.signal
			});
		} catch (netErr) {
			if (request.cancellationToken.isCancellationRequested) {
				throw new Error('Run cancelled by user.');
			}
			const detail = netErr instanceof Error ? netErr.message : String(netErr);
			if (detail.toLowerCase().includes('abort')) {
				throw new GatewayUnreachableError('Connection to Nodal Cloud timed out. Please check your internet connection and try again.');
			}
			throw new GatewayUnreachableError(`Could not reach Nodal Cloud gateway: ${detail}`);
		} finally {
			clearTimeout(timeoutId);
		}

		if (!response.ok) {
			let detail = `HTTP ${response.status}`;
			let code: string | undefined;
			let creditsRemaining: number | undefined;
			let retryAfterSeconds: number | undefined;
			let requestId: string | undefined = response.headers.get('x-nodal-request-id') ?? undefined;
			let provider: string | undefined;
			let model: string | undefined;
			let upstreamStatus: number | undefined;
			let providerErrors: GatewayProviderErrorDetail[] | undefined;
			try {
				const errJson = await response.json() as {
					error?: string;
					code?: string;
					creditsRemaining?: number;
					retryAfterSeconds?: number;
					requestId?: string;
					provider?: string;
					model?: string;
					status?: number;
					providerErrors?: GatewayProviderErrorDetail[];
				};
				if (errJson.error) {
					detail = errJson.error;
				}
				if (errJson.code) {
					code = errJson.code;
				}
				if (typeof errJson.creditsRemaining === 'number') {
					creditsRemaining = errJson.creditsRemaining;
				}
				if (typeof errJson.retryAfterSeconds === 'number') {
					retryAfterSeconds = errJson.retryAfterSeconds;
				}
				if (typeof errJson.requestId === 'string' && errJson.requestId.trim()) {
					requestId = errJson.requestId.trim();
				}
				if (typeof errJson.provider === 'string' && errJson.provider.trim()) {
					provider = errJson.provider.trim();
				}
				if (typeof errJson.model === 'string' && errJson.model.trim()) {
					model = errJson.model.trim();
				}
				if (typeof errJson.status === 'number') {
					upstreamStatus = errJson.status;
				}
				if (Array.isArray(errJson.providerErrors)) {
					providerErrors = errJson.providerErrors;
				}
			} catch {
				// Ignore JSON parse error
			}

			const errorMeta: GatewayErrorMetadata = {
				status: response.status,
				code,
				requestId,
				provider,
				model,
				upstreamStatus,
				providerErrors
			};

			if (response.status === 401) {
				const authMsg = detail && detail !== 'HTTP 401'
					? detail
					: 'Your Nodal session has expired or is invalid. Please sign in again.';
				await request.onAuthExpired?.(authMsg);
				throw new GatewayAuthError(authMsg, code);
			}
			if (response.status === 402) {
				const creditMsg = detail && detail !== 'HTTP 402'
					? detail
					: 'You have no remaining AI credits. Please top up your Nodal account to continue.';
				throw new GatewayCreditsError(creditMsg, creditsRemaining ?? 0);
			}
			if (response.status === 429) {
				const retryHeader = response.headers.get('retry-after');
				const parsedRetry = retryAfterSeconds ?? (retryHeader ? Number.parseInt(retryHeader, 10) : undefined);
				const rateMsg = detail && detail !== 'HTTP 429'
					? detail
					: 'Rate limit reached. Please wait a moment and try again.';
				throw new GatewayRateLimitError(rateMsg, Number.isFinite(parsedRetry) ? parsedRetry : undefined, code, errorMeta);
			}
			if (response.status >= 500) {
				throw new GatewayUnreachableError(
					detail && detail !== `HTTP ${response.status}`
						? detail
						: `Nodal Cloud gateway is temporarily unavailable (HTTP ${response.status}).`,
					errorMeta
				);
			}
			throw new Error(detail);
		}

		if (!response.body) {
			throw new GatewayUnreachableError('Nodal Cloud gateway returned an empty response stream.');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let assistantText = '';
		const toolCalls: NodalToolCall[] = [];
		let stopReason: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn';
		let creditsUsed = 0;
		let creditsRemaining: number | undefined;
		let answeredProvider = response.headers.get('x-nodal-provider') ?? undefined;
		let answeredModel = response.headers.get('x-nodal-model') ?? undefined;
		let fallbackUsed = response.headers.get('x-nodal-fallback') === 'true';
		let fallbackNotified = false;
		let geminiRawParts: Array<Record<string, unknown>> | undefined;
		let usage: { inputTokens: number; outputTokens: number } | undefined;

		const notifyFallbackOnce = () => {
			if (fallbackUsed && !fallbackNotified && answeredProvider && answeredModel) {
				fallbackNotified = true;
				logGatewayCall(answeredProvider, answeredModel, 'fallback', 'Server routed to fallback model', request.role ?? 'agent');
				request.onFallback?.({ provider: answeredProvider, model: answeredModel });
			}
		};

		notifyFallbackOnce();

		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}

			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split('\n');
			buffer = lines.pop() ?? '';

			for (const rawLine of lines) {
				const line = rawLine.trim();
				if (!line.startsWith('data:')) {
					continue;
				}
				const jsonStr = line.slice(5).trim();
				if (!jsonStr || jsonStr === '[DONE]') {
					continue;
				}

				let evt: Record<string, unknown>;
				try {
					evt = JSON.parse(jsonStr) as Record<string, unknown>;
				} catch {
					continue;
				}

				if (evt.type === 'meta') {
					if (typeof evt.provider === 'string') {
						answeredProvider = evt.provider;
					}
					if (typeof evt.model === 'string') {
						answeredModel = evt.model;
					}
					if (typeof evt.fallbackUsed === 'boolean') {
						fallbackUsed = evt.fallbackUsed;
					}
					notifyFallbackOnce();
				} else if (evt.type === 'delta' && typeof evt.text === 'string') {
					assistantText += evt.text;
					request.onDelta(evt.text);
				} else if (evt.type === 'tool_call' && typeof evt.id === 'string' && typeof evt.name === 'string') {
					toolCalls.push({
						id: evt.id,
						name: evt.name,
						input: (evt.input as Record<string, unknown>) ?? {},
						thoughtSignature: typeof evt.thoughtSignature === 'string' ? evt.thoughtSignature : undefined
					});
				} else if (evt.type === 'done') {
					if (typeof evt.provider === 'string') {
						answeredProvider = evt.provider;
					}
					if (typeof evt.model === 'string') {
						answeredModel = evt.model;
					}
					if (evt.stopReason === 'tool_use' || evt.stopReason === 'max_tokens') {
						stopReason = evt.stopReason;
					}
					if (typeof evt.creditsUsed === 'number') {
						creditsUsed = evt.creditsUsed;
					}
					if (typeof evt.creditsRemaining === 'number') {
						creditsRemaining = evt.creditsRemaining;
					}
					if (Array.isArray(evt.geminiRawParts)) {
						geminiRawParts = evt.geminiRawParts as Array<Record<string, unknown>>;
					}
					if (evt.usage && typeof evt.usage === 'object') {
						const u = evt.usage as { inputTokens?: unknown; outputTokens?: unknown };
						if (typeof u.inputTokens === 'number' && typeof u.outputTokens === 'number') {
							usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
						}
					}
				} else if (evt.type === 'error' && typeof evt.message === 'string') {
					throw new Error(evt.message);
				}
			}
		}

		logGatewayCall(answeredProvider ?? 'nodal-gateway', answeredModel ?? request.model, 'succeeded', '', request.role ?? 'agent');
		return {
			assistantText,
			toolCalls,
			geminiRawParts,
			stopReason: toolCalls.length > 0 ? 'tool_use' : stopReason,
			creditsUsed,
			creditsRemaining,
			provider: answeredProvider,
			model: answeredModel,
			fallbackUsed,
			usage
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logGatewayCall('nodal-gateway', request.model, 'failed', msg, request.role ?? 'agent');
		throw err;
	} finally {
		cancelSub.dispose();
	}
}
