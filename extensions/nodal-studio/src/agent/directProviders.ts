/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { NodalConversationMessage, NodalToolCall, NodalToolDefinition } from './agentTypes';
import { GatewayTurnRequest, GatewayTurnResponse } from './gatewayClient';
import { DirectProviderId } from './providerKeys';

export type ProviderErrorClass =
	| 'permanent'
	| 'rate_limit'
	| 'request_too_large'
	| 'malformed_request'
	| 'transient';

export interface RequestShapeLog {
	readonly provider: string;
	readonly model: string;
	readonly systemPromptChars: number;
	readonly messageCount: number;
	readonly roles: string[];
	readonly toolCount: number;
	readonly estimatedTokens: number;
}

export class ProviderApiError extends Error {
	public readonly errorClass: ProviderErrorClass;
	public readonly httpStatus?: number;
	public readonly provider: DirectProviderId;
	public readonly model: string;
	public readonly requestShape?: RequestShapeLog;

	constructor(params: {
		message: string;
		errorClass: ProviderErrorClass;
		httpStatus?: number;
		provider: DirectProviderId;
		model: string;
		requestShape?: RequestShapeLog;
	}) {
		super(params.message);
		this.name = 'ProviderApiError';
		this.errorClass = params.errorClass;
		this.httpStatus = params.httpStatus;
		this.provider = params.provider;
		this.model = params.model;
		this.requestShape = params.requestShape;
	}
}

export function classifyProviderError(httpStatus: number | undefined, message: string): ProviderErrorClass {
	const lower = (message || '').toLowerCase();

	if (
		httpStatus === 413 ||
		lower.includes('request too large') ||
		lower.includes('tokens per minute') ||
		lower.includes('(tpm)') ||
		lower.includes('context length exceeded') ||
		lower.includes('maximum context length') ||
		lower.includes('prompt is too long')
	) {
		return 'request_too_large';
	}

	if (
		httpStatus === 401 ||
		httpStatus === 402 ||
		httpStatus === 403 ||
		httpStatus === 404 ||
		lower.includes('does not exist') ||
		lower.includes('do not have access') ||
		lower.includes('not available in your subscription tier') ||
		lower.includes('insufficient credits') ||
		lower.includes('invalid api key') ||
		lower.includes('api key not valid') ||
		lower.includes('no longer available') ||
		lower.includes('decommissioned') ||
		lower.includes('model not found')
	) {
		return 'permanent';
	}

	if (
		httpStatus === 429 ||
		lower.includes('rate limit') ||
		lower.includes('free-models-per-day') ||
		lower.includes('quota exceeded') ||
		lower.includes('too many requests')
	) {
		return 'rate_limit';
	}

	if (httpStatus === 400) {
		return 'malformed_request';
	}

	return 'transient';
}

export function formatActionableProviderError(label: string, errorClass: ProviderErrorClass): string {
	switch (errorClass) {
		case 'permanent':
			return `${label} [permanent]: Model unavailable for your key/tier or out of credits — check valid IDs in Nodal Settings.`;
		case 'rate_limit':
			return `${label} [rate_limit]: Rate limit reached — wait a moment or upgrade/add credits.`;
		case 'request_too_large':
			return `${label} [request_too_large]: Request exceeds provider TPM/context cap — shorten prompt or adjust providerTpmCaps in models.config.json.`;
		case 'malformed_request':
			return `${label} [malformed_request]: Request rejected (HTTP 400) — check Nodal Run Log for the request shape.`;
		default:
			return `${label} [transient]: Temporary network or upstream error — retry shortly.`;
	}
}

export function estimateRequestTokens(
	systemPrompt: string,
	messages: NodalConversationMessage[],
	tools: NodalToolDefinition[]
): number {
	let chars = systemPrompt.length;
	for (const m of messages) {
		chars += (m.content || '').length + 24;
		if (m.toolCalls) {
			chars += JSON.stringify(m.toolCalls).length;
		}
		if (m.toolResults) {
			chars += JSON.stringify(m.toolResults).length;
		}
		if (m.geminiRawParts) {
			chars += JSON.stringify(m.geminiRawParts).length;
		}
	}
	if (tools.length > 0) {
		chars += JSON.stringify(tools).length;
	}
	return Math.ceil(chars / 3.8);
}

export function buildRequestShapeLog(
	provider: DirectProviderId,
	model: string,
	systemPrompt: string,
	messages: NodalConversationMessage[],
	tools: NodalToolDefinition[]
): RequestShapeLog {
	return {
		provider,
		model,
		systemPromptChars: systemPrompt.length,
		messageCount: messages.length,
		roles: messages.map(m => m.role),
		toolCount: tools.length,
		estimatedTokens: estimateRequestTokens(systemPrompt, messages, tools)
	};
}

export interface DirectProviderTurnParams {
	readonly provider: DirectProviderId;
	readonly apiModelId: string;
	readonly apiKey: string;
	readonly request: GatewayTurnRequest;
}

const MAX_TOOL_OUTPUT_CHARS = 20000;

function truncateToolPayload(text: string): string {
	if (text.length <= MAX_TOOL_OUTPUT_CHARS) {
		return text;
	}
	return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[truncated ${text.length - MAX_TOOL_OUTPUT_CHARS} chars]`;
}

function formatNetworkError(netErr: unknown): string {
	if (!(netErr instanceof Error)) {
		return String(netErr);
	}
	const cause = (netErr as Error & { cause?: unknown }).cause;
	if (cause && typeof cause === 'object') {
		const c = cause as { code?: string; message?: string; errno?: number };
		const parts = [c.code, c.message].filter(Boolean);
		if (parts.length > 0) {
			return `${netErr.message} (${parts.join(': ')})`;
		}
	}
	return netErr.message;
}

async function fetchWithRetry(
	url: string,
	init: RequestInit,
	cancellationToken: import('vscode').CancellationToken,
	maxAttempts = 2
): Promise<Response> {
	let lastErr: unknown;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		if (cancellationToken.isCancellationRequested) {
			throw new Error('Run cancelled by user.');
		}
		try {
			return await fetch(url, init);
		} catch (err) {
			lastErr = err;
			if (cancellationToken.isCancellationRequested || attempt >= maxAttempts) {
				throw err;
			}
			// Short backoff before retrying transient network drops (ECONNRESET / DNS blip)
			await new Promise(resolve => setTimeout(resolve, attempt * 800));
		}
	}
	throw lastErr;
}

const OPENAI_COMPATIBLE_ENDPOINTS: Record<Exclude<DirectProviderId, 'gemini'>, string> = {
	mistral: 'https://api.mistral.ai/v1/chat/completions',
	groq: 'https://api.groq.com/openai/v1/chat/completions',
	openrouter: 'https://openrouter.ai/api/v1/chat/completions',
	nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions'
};

/**
 * Strips JSON Schema keywords that Google Gemini functionDeclarations reject.
 */
export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
	if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
		return { type: 'object' };
	}
	const src = schema as Record<string, unknown>;
	const out: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(src)) {
		if (key === 'additionalProperties' || key === '$schema' || key === 'default') {
			continue;
		}
		if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
			const props: Record<string, unknown> = {};
			for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
				props[propKey] = sanitizeGeminiSchema(propVal);
			}
			if (Object.keys(props).length > 0) {
				out.properties = props;
			}
		} else if (key === 'items' && value && typeof value === 'object') {
			out.items = sanitizeGeminiSchema(value);
		} else {
			out[key] = value;
		}
	}

	return out;
}

export function buildGeminiRequestBody(
	systemPrompt: string,
	messages: NodalConversationMessage[],
	tools: NodalToolDefinition[]
): Record<string, unknown> {
	const contents: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [];

	// Track toolCallIds that were emitted by a DIFFERENT model (no geminiRawParts)
	// so their following tool results are also folded into plain-text summary
	// instead of orphaned functionResponse parts.
	const foreignToolCallIds = new Set<string>();

	for (const msg of messages) {
		if (msg.role === 'user') {
			const parts: unknown[] = [];
			if (msg.images && msg.images.length > 0) {
				for (const img of msg.images) {
					parts.push({
						inlineData: {
							mimeType: img.mimeType,
							data: img.base64Data
						}
					});
				}
			}
			if (msg.content) {
				parts.push({ text: msg.content });
			}
			if (parts.length > 0) {
				contents.push({ role: 'user', parts });
			}
		} else if (msg.role === 'assistant') {
			// 1. Exact unmodified Gemini raw parts (preserves thoughtSignature and all metadata verbatim)
			if (msg.geminiRawParts && msg.geminiRawParts.length > 0) {
				contents.push({ role: 'model', parts: msg.geminiRawParts.map(p => ({ ...p })) });
				continue;
			}
			// 2. Assistant turn produced by a different provider (after fallback):
			// convert tool calls into a short plain-text summary rather than inventing thought signatures
			const parts: unknown[] = [];
			if (msg.content) {
				parts.push({ text: msg.content });
			}
			if (msg.toolCalls && msg.toolCalls.length > 0) {
				for (const tc of msg.toolCalls) {
					foreignToolCallIds.add(tc.id);
				}
				const summary = msg.toolCalls
					.map(tc => `${tc.name}(${JSON.stringify(tc.input ?? {}).slice(0, 180)})`)
					.join(', ');
				parts.push({ text: `[Earlier tool step from another model: ${summary}]` });
			}
			if (parts.length > 0) {
				contents.push({ role: 'model', parts });
			}
		} else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
			const nativeResults = msg.toolResults.filter(tr => !foreignToolCallIds.has(tr.toolCallId));
			const foreignResults = msg.toolResults.filter(tr => foreignToolCallIds.has(tr.toolCallId));

			if (nativeResults.length > 0) {
				const parts = nativeResults.map(tr => {
					const rawOut = tr.ok ? (tr.output ?? null) : null;
					const safeOut = typeof rawOut === 'string'
						? truncateToolPayload(rawOut)
						: rawOut !== null
							? truncateToolPayload(JSON.stringify(rawOut))
							: null;
					return {
						functionResponse: {
							name: tr.name,
							response: tr.ok
								? { ok: true, output: safeOut }
								: { ok: false, error: tr.error ?? 'Tool execution failed' }
						}
					};
				});
				contents.push({ role: 'user', parts });
			}

			if (foreignResults.length > 0) {
				const summaryLines = foreignResults.map(tr => {
					const raw = tr.ok
						? (typeof tr.output === 'string' ? tr.output : JSON.stringify(tr.output ?? 'ok'))
						: `error: ${tr.error ?? 'failed'}`;
					return `- ${tr.name}: ${raw.slice(0, 400)}`;
				});
				contents.push({
					role: 'user',
					parts: [{ text: `[Earlier tool results from another model:\n${summaryLines.join('\n')}]` }]
				});
			}
		}
	}

	const body: Record<string, unknown> = {
		contents
	};

	if (systemPrompt.trim()) {
		body.systemInstruction = {
			parts: [{ text: systemPrompt }]
		};
	}

	if (tools.length > 0) {
		body.tools = [{
			functionDeclarations: tools.map(t => ({
				name: t.name,
				description: t.description,
				parameters: sanitizeGeminiSchema(t.inputSchema)
			}))
		}];
	}

	return body;
}

export function buildOpenAICompatibleRequestBody(
	model: string,
	systemPrompt: string,
	messages: NodalConversationMessage[],
	tools: NodalToolDefinition[],
	options?: { compactForLowTpm?: boolean }
): Record<string, unknown> {
	const compact = Boolean(options?.compactForLowTpm);
	const apiMessages: Record<string, unknown>[] = [];

	if (systemPrompt.trim()) {
		const sysText = compact && systemPrompt.length > 5500
			? `${systemPrompt.slice(0, 5500)}\n... (condensed for TPM limit)`
			: systemPrompt;
		apiMessages.push({ role: 'system', content: sysText });
	}

	// For low-TPM providers (like Groq on-demand 8K TPM), compact older tool outputs
	// and keep the most recent turns full-fidelity so total tokens stay safely under 8,000.
	const totalMsgs = messages.length;
	const recentThreshold = Math.max(0, totalMsgs - 4);

	for (let idx = 0; idx < totalMsgs; idx++) {
		const msg = messages[idx];
		const isOld = compact && idx < recentThreshold;
		if (msg.role === 'user') {
			if (msg.images && msg.images.length > 0) {
				const contentParts: unknown[] = [];
				if (msg.content) {
					contentParts.push({ type: 'text', text: isOld ? msg.content.slice(0, 1200) : msg.content });
				}
				for (const img of msg.images) {
					contentParts.push({
						type: 'image_url',
						image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` }
					});
				}
				apiMessages.push({ role: 'user', content: contentParts });
			} else {
				const text = isOld && msg.content.length > 1500
					? `${msg.content.slice(0, 1500)}\n... (trimmed earlier prompt)`
					: msg.content;
				apiMessages.push({ role: 'user', content: text });
			}
		} else if (msg.role === 'assistant') {
			const rawContent = msg.content || (msg.toolCalls?.length ? null : '');
			const content = (isOld && typeof rawContent === 'string' && rawContent.length > 1200)
				? `${rawContent.slice(0, 1200)}...`
				: rawContent;
			const entry: Record<string, unknown> = {
				role: 'assistant',
				content
			};
			if (msg.toolCalls && msg.toolCalls.length > 0) {
				entry.tool_calls = msg.toolCalls.map(tc => ({
					id: tc.id,
					type: 'function',
					function: {
						name: tc.name,
						arguments: JSON.stringify(tc.input ?? {})
					}
				}));
			}
			apiMessages.push(entry);
		} else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
			for (const tr of msg.toolResults) {
				const rawSerialized = JSON.stringify(
					tr.ok ? (tr.output ?? { ok: true }) : { ok: false, error: tr.error ?? 'Tool execution failed' }
				);
				const maxLen = compact ? (isOld ? 600 : 2800) : 20000;
				const serialized = rawSerialized.length <= maxLen
					? rawSerialized
					: `${rawSerialized.slice(0, maxLen)}\n... (truncated for TPM budget)`;
				apiMessages.push({
					role: 'tool',
					tool_call_id: tr.toolCallId,
					name: tr.name,
					content: serialized
				});
			}
		}
	}

	const body: Record<string, unknown> = {
		model,
		messages: apiMessages,
		stream: true
	};

	if (tools.length > 0) {
		body.tools = tools.map(t => ({
			type: 'function',
			function: {
				name: t.name,
				description: compact ? t.description.slice(0, 120) : t.description,
				parameters: t.inputSchema
			}
		}));
	}

	return body;
}

async function readErrorMessage(providerLabel: string, response: Response): Promise<string> {
	let detail = `${providerLabel} API error (HTTP ${response.status})`;
	try {
		const text = await response.text();
		if (text) {
			try {
				const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
				if (typeof parsed.error === 'string') {
					detail = `${providerLabel}: ${parsed.error}`;
				} else if (parsed.error && typeof parsed.error.message === 'string') {
					detail = `${providerLabel}: ${parsed.error.message}`;
				} else if (typeof parsed.message === 'string') {
					detail = `${providerLabel}: ${parsed.message}`;
				} else {
					detail = `${providerLabel} (HTTP ${response.status}): ${text.slice(0, 300)}`;
				}
			} catch {
				detail = `${providerLabel} (HTTP ${response.status}): ${text.slice(0, 300)}`;
			}
		}
	} catch {
		// Keep default status error
	}
	return detail;
}

async function streamGeminiTurn(params: DirectProviderTurnParams): Promise<GatewayTurnResponse> {
	const { apiModelId, apiKey, request } = params;
	const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(apiModelId)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

	const controller = new AbortController();
	const cancelSub = request.cancellationToken.onCancellationRequested(() => controller.abort());
	const timeoutId = setTimeout(() => controller.abort(), 90000);

	try {
		let response: Response;
		try {
			response = await fetchWithRetry(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(buildGeminiRequestBody(request.systemPrompt, request.messages, request.tools)),
				signal: controller.signal
			}, request.cancellationToken);
		} catch (netErr) {
			if (request.cancellationToken.isCancellationRequested) {
				throw new Error('Run cancelled by user.');
			}
			throw new Error(`Could not reach Google Gemini API: ${formatNetworkError(netErr)}`);
		} finally {
			clearTimeout(timeoutId);
		}

		if (!response.ok) {
			const errMsg = await readErrorMessage('Google Gemini', response);
			throw new ProviderApiError({
				message: errMsg,
				errorClass: classifyProviderError(response.status, errMsg),
				httpStatus: response.status,
				provider: 'gemini',
				model: apiModelId,
				requestShape: buildRequestShapeLog('gemini', apiModelId, request.systemPrompt, request.messages, request.tools)
			});
		}
		if (!response.body) {
			throw new Error('Google Gemini API returned an empty response stream.');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let assistantText = '';
		const toolCalls: NodalToolCall[] = [];
		const rawParts: Array<Record<string, unknown>> = [];
		let stopReason: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn';
		let tcCounter = 0;

		const processLine = (rawLine: string) => {
			const line = rawLine.trim();
			if (!line.startsWith('data:')) {
				return;
			}
			const jsonStr = line.slice(5).trim();
			if (!jsonStr || jsonStr === '[DONE]') {
				return;
			}
			let chunk: {
				candidates?: Array<{
					content?: {
						parts?: Array<Record<string, unknown>>;
					};
					finishReason?: string;
				}>;
			};
			try {
				chunk = JSON.parse(jsonStr);
			} catch {
				return;
			}

			const candidate = chunk.candidates?.[0];
			const parts = candidate?.content?.parts ?? [];
			for (const rawPart of parts) {
				// Preserve exact raw part from Gemini (including thoughtSignature, thought, functionCall, etc.)
				const hasSignature = typeof rawPart.thoughtSignature === 'string' || typeof rawPart.thought_signature === 'string';
				const isPlainTextOnly =
					typeof rawPart.text === 'string' &&
					!rawPart.thought &&
					!hasSignature &&
					!rawPart.functionCall &&
					Object.keys(rawPart).length === 1;

				if (isPlainTextOnly && rawParts.length > 0) {
					const prev = rawParts[rawParts.length - 1];
					const prevPlain =
						typeof prev.text === 'string' &&
						!prev.thought &&
						!prev.thoughtSignature &&
						!prev.thought_signature &&
						!prev.functionCall &&
						Object.keys(prev).length === 1;
					if (prevPlain) {
						prev.text = `${prev.text as string}${rawPart.text as string}`;
					} else {
						rawParts.push({ ...rawPart });
					}
				} else {
					rawParts.push({ ...rawPart });
				}

				if (typeof rawPart.text === 'string' && rawPart.text.length > 0 && !rawPart.thought) {
					assistantText += rawPart.text;
					request.onDelta(rawPart.text);
				}
				const fc = rawPart.functionCall as { name?: string; args?: Record<string, unknown> } | undefined;
				if (fc && typeof fc.name === 'string') {
					tcCounter += 1;
					const sig = (rawPart.thoughtSignature || rawPart.thought_signature) as string | undefined;
					toolCalls.push({
						id: `gemini_call_${Date.now().toString(36)}_${tcCounter}`,
						name: fc.name,
						input: (fc.args && typeof fc.args === 'object') ? fc.args : {},
						thoughtSignature: typeof sig === 'string' && sig.length > 0 ? sig : undefined
					});
				}
			}

			if (candidate?.finishReason === 'MAX_TOKENS') {
				stopReason = 'max_tokens';
			}
		};

		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split('\n');
			buffer = lines.pop() ?? '';
			for (const line of lines) {
				processLine(line);
			}
		}
		if (buffer.trim()) {
			processLine(buffer);
		}

		if (!assistantText.trim() && toolCalls.length === 0) {
			throw new Error('Google Gemini returned an empty response (no text or tool calls).');
		}

		return {
			assistantText,
			toolCalls,
			geminiRawParts: rawParts,
			stopReason: toolCalls.length > 0 ? 'tool_use' : stopReason,
			creditsUsed: 0
		};
	} finally {
		cancelSub.dispose();
	}
}

async function streamOpenAICompatibleTurn(
	params: DirectProviderTurnParams & { provider: Exclude<DirectProviderId, 'gemini'> }
): Promise<GatewayTurnResponse> {
	const { provider, apiModelId, apiKey, request } = params;
	const url = OPENAI_COMPATIBLE_ENDPOINTS[provider];
	const providerLabel = provider === 'mistral'
		? 'Mistral AI'
		: provider === 'groq'
			? 'Groq'
			: provider === 'nvidia'
				? 'NVIDIA NIM'
				: 'OpenRouter';

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		'Authorization': `Bearer ${apiKey}`
	};
	if (provider === 'openrouter') {
		headers['HTTP-Referer'] = 'https://nodal-web-app.vercel.app';
		headers['X-Title'] = 'Nodal IDE';
	}

	const controller = new AbortController();
	const cancelSub = request.cancellationToken.onCancellationRequested(() => controller.abort());
	const timeoutId = setTimeout(() => controller.abort(), 90000);

	try {
		let response: Response;
		try {
			response = await fetchWithRetry(url, {
				method: 'POST',
				headers,
				body: JSON.stringify(
					buildOpenAICompatibleRequestBody(
						apiModelId,
						request.systemPrompt,
						request.messages,
						request.tools,
						{ compactForLowTpm: provider === 'groq' }
					)
				),
				signal: controller.signal
			}, request.cancellationToken);
		} catch (netErr) {
			if (request.cancellationToken.isCancellationRequested) {
				throw new Error('Run cancelled by user.');
			}
			throw new Error(`Could not reach ${providerLabel} API: ${formatNetworkError(netErr)}`);
		} finally {
			clearTimeout(timeoutId);
		}

		if (!response.ok) {
			const errMsg = await readErrorMessage(providerLabel, response);
			throw new ProviderApiError({
				message: errMsg,
				errorClass: classifyProviderError(response.status, errMsg),
				httpStatus: response.status,
				provider,
				model: apiModelId,
				requestShape: buildRequestShapeLog(provider, apiModelId, request.systemPrompt, request.messages, request.tools)
			});
		}
		if (!response.body) {
			throw new Error(`${providerLabel} API returned an empty response stream.`);
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let assistantText = '';
		let stopReason: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn';

		const pendingToolCalls = new Map<number, { id: string; name: string; argsJson: string }>();

		const processLine = (rawLine: string) => {
			const line = rawLine.trim();
			if (!line.startsWith('data:')) {
				return;
			}
			const jsonStr = line.slice(5).trim();
			if (!jsonStr || jsonStr === '[DONE]') {
				return;
			}
			let chunk: {
				choices?: Array<{
					delta?: {
						content?: string | null;
						tool_calls?: Array<{
							index?: number;
							id?: string;
							function?: { name?: string; arguments?: string };
						}>;
					};
					finish_reason?: string | null;
				}>;
			};
			try {
				chunk = JSON.parse(jsonStr);
			} catch {
				return;
			}

			const choice = chunk.choices?.[0];
			if (!choice) {
				return;
			}

			const delta = choice.delta;
			if (typeof delta?.content === 'string' && delta.content.length > 0) {
				assistantText += delta.content;
				request.onDelta(delta.content);
			}

			if (Array.isArray(delta?.tool_calls)) {
				for (const tc of delta.tool_calls) {
					const idx = typeof tc.index === 'number' ? tc.index : 0;
					const existing = pendingToolCalls.get(idx) ?? {
						id: tc.id || `${provider}_tc_${idx}_${Date.now().toString(36)}`,
						name: '',
						argsJson: ''
					};
					if (tc.id) {
						existing.id = tc.id;
					}
					if (tc.function?.name) {
						existing.name += tc.function.name;
					}
					if (tc.function?.arguments) {
						existing.argsJson += tc.function.arguments;
					}
					pendingToolCalls.set(idx, existing);
				}
			}

			if (choice.finish_reason === 'tool_calls') {
				stopReason = 'tool_use';
			} else if (choice.finish_reason === 'length') {
				stopReason = 'max_tokens';
			}
		};

		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split('\n');
			buffer = lines.pop() ?? '';
			for (const line of lines) {
				processLine(line);
			}
		}
		if (buffer.trim()) {
			processLine(buffer);
		}

		const toolCalls: NodalToolCall[] = [];
		const orderedIndices = Array.from(pendingToolCalls.keys()).sort((a, b) => a - b);
		for (const idx of orderedIndices) {
			const item = pendingToolCalls.get(idx);
			if (!item || !item.name) {
				continue;
			}
			let parsedInput: Record<string, unknown> = {};
			if (item.argsJson.trim()) {
				try {
					const parsed = JSON.parse(item.argsJson);
					if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
						parsedInput = parsed as Record<string, unknown>;
					}
				} catch {
					// Keep empty object if model emitted malformed JSON args
				}
			}
			toolCalls.push({
				id: item.id,
				name: item.name,
				input: parsedInput
			});
		}

		if (!assistantText.trim() && toolCalls.length === 0) {
			throw new Error(`${providerLabel} returned an empty response (no text or tool calls).`);
		}

		return {
			assistantText,
			toolCalls,
			stopReason: toolCalls.length > 0 ? 'tool_use' : stopReason,
			creditsUsed: 0
		};
	} finally {
		cancelSub.dispose();
	}
}

export async function streamDirectProviderTurn(params: DirectProviderTurnParams): Promise<GatewayTurnResponse> {
	if (params.provider === 'gemini') {
		return streamGeminiTurn(params);
	}
	return streamOpenAICompatibleTurn(params as DirectProviderTurnParams & { provider: Exclude<DirectProviderId, 'gemini'> });
}
