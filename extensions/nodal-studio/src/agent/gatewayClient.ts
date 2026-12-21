/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { NodalConversationMessage, NodalToolCall, NodalToolDefinition } from './agentTypes';
import {
	classifyProviderError,
	estimateRequestTokens,
	formatActionableProviderError,
	ProviderApiError,
	ProviderErrorClass,
	streamDirectProviderTurn
} from './directProviders';
import { DIRECT_PROVIDERS, DirectProviderId, getProviderKeyManager, isNodalAutoModel, resolveDirectModelRoute } from './providerKeys';
import { getSharedRunLog } from './runLog';

export interface GatewayTurnRequest {
	readonly gatewayUrl: string;
	readonly token: string;
	readonly model: string;
	readonly systemPrompt: string;
	readonly messages: NodalConversationMessage[];
	readonly tools: NodalToolDefinition[];
	readonly workspaceName: string;
	readonly onDelta: (text: string) => void;
	readonly cancellationToken: vscode.CancellationToken;
}

export interface GatewayTurnResponse {
	readonly assistantText: string;
	readonly toolCalls: NodalToolCall[];
	readonly geminiRawParts?: Array<Record<string, unknown>>;
	readonly stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
	readonly creditsUsed: number;
	readonly creditsRemaining?: number;
}

const DEFAULT_PROVIDER_TPM_CAPS: Record<DirectProviderId, number> = {
	gemini: 250_000,
	groq: 8_000,
	openrouter: 128_000,
	mistral: 128_000,
	nvidia: 128_000
};

function loadProviderTpmCaps(): Record<DirectProviderId, number> {
	const caps: Record<DirectProviderId, number> = { ...DEFAULT_PROVIDER_TPM_CAPS };
	const candidates = [
		path.resolve(__dirname, '..', '..', 'models.config.json'),
		path.resolve(__dirname, '..', '..', '..', '..', 'models.config.json')
	];
	for (const file of candidates) {
		try {
			if (!fs.existsSync(file)) { continue; }
			const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { providerTpmCaps?: Record<string, number> };
			if (parsed.providerTpmCaps) {
				if (typeof parsed.providerTpmCaps.google === 'number') { caps.gemini = parsed.providerTpmCaps.google; }
				if (typeof parsed.providerTpmCaps.gemini === 'number') { caps.gemini = parsed.providerTpmCaps.gemini; }
				if (typeof parsed.providerTpmCaps.groq === 'number') { caps.groq = parsed.providerTpmCaps.groq; }
				if (typeof parsed.providerTpmCaps.openrouter === 'number') { caps.openrouter = parsed.providerTpmCaps.openrouter; }
				if (typeof parsed.providerTpmCaps.mistral === 'number') { caps.mistral = parsed.providerTpmCaps.mistral; }
				if (typeof parsed.providerTpmCaps.nvidia === 'number') { caps.nvidia = parsed.providerTpmCaps.nvidia; }
			}
			break;
		} catch {
			// Use defaults
		}
	}
	return caps;
}

const UNREACHABLE_MAX_RETRIES = 7;
const UNREACHABLE_RETRY_DELAY_MS = 40_000;

export class ModelUnreachableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ModelUnreachableError';
	}
}

function isReachabilityOrAvailabilityError(msg: string): boolean {
	const lower = msg.toLowerCase();
	return (
		lower.includes('could not reach') ||
		lower.includes('fetch failed') ||
		lower.includes('enotfound') ||
		lower.includes('econnreset') ||
		lower.includes('etimedout') ||
		lower.includes('timed out') ||
		lower.includes('unavailable') ||
		lower.includes('overloaded') ||
		lower.includes('empty response') ||
		lower.includes('rate limit') ||
		lower.includes('http 429') ||
		lower.includes('http 500') ||
		lower.includes('http 502') ||
		lower.includes('http 503') ||
		lower.includes('http 504')
	);
}

function waitCancellable(ms: number, token: vscode.CancellationToken): Promise<void> {
	return new Promise((resolve, reject) => {
		if (token.isCancellationRequested) {
			reject(new Error('Run cancelled by user.'));
			return;
		}
		const timer = setTimeout(() => {
			sub.dispose();
			resolve();
		}, ms);
		const sub = token.onCancellationRequested(() => {
			clearTimeout(timer);
			sub.dispose();
			reject(new Error('Run cancelled by user.'));
		});
	});
}

function logModelEvent(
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
 * Milestone A1: Word-by-word streaming SSE client for the DACdraft AI Gateway.
 */
export async function streamGatewayTurn(request: GatewayTurnRequest): Promise<GatewayTurnResponse> {
	const keyManager = getProviderKeyManager();

	// Unified "Nodal" auto-switching mode: automatically routes across all available
	// providers (Gemini, Groq, Mistral, OpenRouter) and fails over seamlessly if one is unavailable.
	// If all providers are unreachable/unavailable, retries every 40s up to 7 times before returning the issue as text.
	if (isNodalAutoModel(request.model) && keyManager) {
		const initialCandidates = await keyManager.getAvailableAutoRoutes();
		if (initialCandidates.length > 0) {
			const estimatedTokens = estimateRequestTokens(request.systemPrompt, request.messages, request.tools);
			const tpmCaps = loadProviderTpmCaps();
			const skippedProvidersThisRequest = new Set<DirectProviderId>();
			let lastSummaryLines: string[] = [];

			for (let retryRound = 0; retryRound <= UNREACHABLE_MAX_RETRIES; retryRound++) {
				if (retryRound > 0) {
					logModelEvent('nodal', request.model, 'fallback', `retrying in 40s (${retryRound}/${UNREACHABLE_MAX_RETRIES})`);
					await waitCancellable(UNREACHABLE_RETRY_DELAY_MS, request.cancellationToken);
				}
				const candidates = await keyManager.getAvailableAutoRoutes();
				const summaryLines: string[] = [];
				let anyRetryable = false;

				for (let idx = 0; idx < candidates.length; idx++) {
					const candidate = candidates[idx];
					const hasNextCandidate = idx < candidates.length - 1;
					if (request.cancellationToken.isCancellationRequested) {
						throw new Error('Run cancelled by user.');
					}
					if (skippedProvidersThisRequest.has(candidate.provider)) {
						summaryLines.push(formatActionableProviderError(candidate.label, 'request_too_large'));
						continue;
					}

					// Size pre-check: skip providers whose TPM cap is smaller than the estimated request
					const providerCap = tpmCaps[candidate.provider];
					if (providerCap > 0 && estimatedTokens > providerCap) {
						skippedProvidersThisRequest.add(candidate.provider);
						logModelEvent(
							candidate.provider,
							candidate.apiModelId,
							hasNextCandidate ? 'fallback' : 'failed',
							`request_too_large (estimated ~${estimatedTokens} tokens > cap ${providerCap})`
						);
						summaryLines.push(formatActionableProviderError(candidate.label, 'request_too_large'));
						continue;
					}

					let emittedDelta = false;
					const wrappedRequest: GatewayTurnRequest = {
						...request,
						onDelta: text => {
							emittedDelta = true;
							request.onDelta(text);
						}
					};
					logModelEvent(candidate.provider, candidate.apiModelId, 'started');
					try {
						const res = await streamDirectProviderTurn({
							provider: candidate.provider,
							apiModelId: candidate.apiModelId,
							apiKey: candidate.apiKey,
							request: wrappedRequest
						});
						keyManager.markProviderHealthy(candidate.provider, candidate.apiModelId);
						logModelEvent(candidate.provider, candidate.apiModelId, 'succeeded');
						return res;
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						if (request.cancellationToken.isCancellationRequested || emittedDelta) {
							logModelEvent(candidate.provider, candidate.apiModelId, 'failed', msg);
							throw err;
						}
						const errorClass: ProviderErrorClass = err instanceof ProviderApiError
							? err.errorClass
							: classifyProviderError(undefined, msg);

						if (errorClass === 'permanent') {
							// Mark unavailable for the entire session — no retries
							keyManager.markModelUnavailableForSession(candidate.provider, candidate.apiModelId, msg);
						} else if (errorClass === 'request_too_large') {
							// Skip this provider for this request — no retries
							skippedProvidersThisRequest.add(candidate.provider);
						} else if (errorClass === 'malformed_request') {
							// Log secret-free request shape, treat as bug, do not retry on same provider
							skippedProvidersThisRequest.add(candidate.provider);
							if (err instanceof ProviderApiError && err.requestShape) {
								getSharedRunLog().log('model', `Malformed request shape (${candidate.provider}/${candidate.apiModelId})`, {
									detail: JSON.stringify(err.requestShape)
								});
							}
						} else if (errorClass === 'rate_limit') {
							// Short backoff, then move to next model
							keyManager.markProviderFailed(candidate.provider, candidate.apiModelId, 60_000);
							anyRetryable = true;
							if (hasNextCandidate) {
								await waitCancellable(1500, request.cancellationToken);
							}
						} else {
							keyManager.markProviderFailed(candidate.provider, candidate.apiModelId, 30_000);
							if (isReachabilityOrAvailabilityError(msg)) {
								anyRetryable = true;
							}
						}

						logModelEvent(
							candidate.provider,
							candidate.apiModelId,
							hasNextCandidate ? 'fallback' : 'failed',
							`${errorClass}: ${msg}`
						);
						summaryLines.push(formatActionableProviderError(candidate.label, errorClass));
					}
				}

				lastSummaryLines = summaryLines;
				if (!anyRetryable) {
					break;
				}
			}
			throw new ModelUnreachableError(
				`No Nodal model could complete this request:\n- ${lastSummaryLines.join('\n- ')}`
			);
		}
		if (!request.token || request.token === 'dev-local-session') {
			throw new Error(
				'No provider API keys configured for Nodal. Add keys to .env.local or run "Nodal: Set Provider API Keys".'
			);
		}
	}

	// Explicit model routing to Gemini, Mistral, Groq, or OpenRouter when a local API key is configured
	const directRoute = resolveDirectModelRoute(request.model);
	if (directRoute && keyManager) {
		const resolvedKey = await keyManager.resolveKey(directRoute.provider);
		if (resolvedKey?.key) {
			logModelEvent(directRoute.provider, directRoute.apiModelId, 'started');
			try {
				const res = await streamDirectProviderTurn({
					provider: directRoute.provider,
					apiModelId: directRoute.apiModelId,
					apiKey: resolvedKey.key,
					request
				});
				logModelEvent(directRoute.provider, directRoute.apiModelId, 'succeeded');
				return res;
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				logModelEvent(directRoute.provider, directRoute.apiModelId, 'failed', msg);
				throw err;
			}
		}
		if (!request.token || request.token === 'dev-local-session') {
			const info = DIRECT_PROVIDERS.find(p => p.id === directRoute.provider);
			const envName = info?.envVars[0] ?? 'API_KEY';
			throw new Error(
				`No API key configured for ${info?.label ?? directRoute.provider}. Run "Nodal: Set Provider API Keys" or add ${envName} to .env.local.`
			);
		}
	}

	logModelEvent('dacdraft-gateway', request.model, 'started');
	const controller = new AbortController();
	const cancelSub = request.cancellationToken.onCancellationRequested(() => controller.abort());
	const timeoutId = setTimeout(() => controller.abort(), 45000);

	try {
		let response: Response;
		try {
			response = await fetch(request.gatewayUrl, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${request.token}`
				},
				body: JSON.stringify({
					model: request.model,
					systemPrompt: request.systemPrompt,
					messages: request.messages,
					tools: request.tools,
					workspaceName: request.workspaceName
				}),
				signal: controller.signal
			});
		} catch (netErr) {
			if (request.cancellationToken.isCancellationRequested) {
				throw new Error('Run cancelled by user.');
			}
			const detail = netErr instanceof Error ? netErr.message : String(netErr);
			if (detail.toLowerCase().includes('abort')) {
				throw new Error('Connection timed out (slow internet). Please check your connection and try again.');
			}
			throw new Error(`Could not reach Nodal AI Gateway (offline or network blocked): ${detail}`);
		} finally {
			clearTimeout(timeoutId);
		}

		if (!response.ok) {
			let detail = `HTTP ${response.status}`;
			try {
				const errJson = await response.json() as { error?: string };
				if (errJson.error) {
					detail = errJson.error;
				}
			} catch {
				// Ignore JSON parse error
			}
			throw new Error(detail);
		}

		if (!response.body) {
			throw new Error('DACdraft AI Gateway returned an empty response stream.');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let assistantText = '';
		const toolCalls: NodalToolCall[] = [];
		let stopReason: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn';
		let creditsUsed = 0;
		let creditsRemaining: number | undefined;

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

				if (evt.type === 'delta' && typeof evt.text === 'string') {
					assistantText += evt.text;
					request.onDelta(evt.text);
				} else if (evt.type === 'tool_call' && typeof evt.id === 'string' && typeof evt.name === 'string') {
					toolCalls.push({
						id: evt.id,
						name: evt.name,
						input: (evt.input as Record<string, unknown>) ?? {}
					});
				} else if (evt.type === 'done') {
					if (evt.stopReason === 'tool_use' || evt.stopReason === 'max_tokens') {
						stopReason = evt.stopReason;
					}
					if (typeof evt.creditsUsed === 'number') {
						creditsUsed = evt.creditsUsed;
					}
					if (typeof evt.creditsRemaining === 'number') {
						creditsRemaining = evt.creditsRemaining;
					}
				} else if (evt.type === 'error' && typeof evt.message === 'string') {
					throw new Error(evt.message);
				}
			}
		}

		logModelEvent('dacdraft-gateway', request.model, 'succeeded');
		return {
			assistantText,
			toolCalls,
			stopReason: toolCalls.length > 0 ? 'tool_use' : stopReason,
			creditsUsed,
			creditsRemaining
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logModelEvent('dacdraft-gateway', request.model, 'failed', msg);
		throw err;
	} finally {
		cancelSub.dispose();
	}
}
