/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { NodalConversationMessage, NodalToolCall, NodalToolDefinition } from './agentTypes';
import { GatewayTurnRequest, GatewayTurnResponse } from './gatewayClient';
import { DirectProviderId } from './providerKeys';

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
	openrouter: 'https://openrouter.ai/api/v1/chat/completions'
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
			const parts: unknown[] = [];
			if (msg.content) {
				parts.push({ text: msg.content });
			}
			if (msg.toolCalls && msg.toolCalls.length > 0) {
				for (const tc of msg.toolCalls) {
					parts.push({
						functionCall: {
							name: tc.name,
							args: tc.input ?? {}
						}
					});
				}
			}
			if (parts.length > 0) {
				contents.push({ role: 'model', parts });
			}
		} else if (msg.role === 'tool' && msg.toolResults && msg.toolResults.length > 0) {
			const parts = msg.toolResults.map(tr => {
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
	tools: NodalToolDefinition[]
): Record<string, unknown> {
	const apiMessages: Record<string, unknown>[] = [];

	if (systemPrompt.trim()) {
		apiMessages.push({ role: 'system', content: systemPrompt });
	}

	for (const msg of messages) {
		if (msg.role === 'user') {
			if (msg.images && msg.images.length > 0) {
				const contentParts: unknown[] = [];
				if (msg.content) {
					contentParts.push({ type: 'text', text: msg.content });
				}
				for (const img of msg.images) {
					contentParts.push({
						type: 'image_url',
						image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` }
					});
				}
				apiMessages.push({ role: 'user', content: contentParts });
			} else {
				apiMessages.push({ role: 'user', content: msg.content });
			}
		} else if (msg.role === 'assistant') {
			const entry: Record<string, unknown> = {
				role: 'assistant',
				content: msg.content || (msg.toolCalls?.length ? null : '')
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
				const serialized = truncateToolPayload(JSON.stringify(
					tr.ok ? (tr.output ?? { ok: true }) : { ok: false, error: tr.error ?? 'Tool execution failed' }
				));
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
				description: t.description,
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
			throw new Error(await readErrorMessage('Google Gemini', response));
		}
		if (!response.body) {
			throw new Error('Google Gemini API returned an empty response stream.');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let assistantText = '';
		const toolCalls: NodalToolCall[] = [];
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
						parts?: Array<{
							text?: string;
							functionCall?: { name?: string; args?: Record<string, unknown> };
						}>;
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
			for (const part of parts) {
				if (typeof part.text === 'string' && part.text.length > 0) {
					assistantText += part.text;
					request.onDelta(part.text);
				}
				if (part.functionCall && typeof part.functionCall.name === 'string') {
					tcCounter += 1;
					toolCalls.push({
						id: `gemini_call_${Date.now().toString(36)}_${tcCounter}`,
						name: part.functionCall.name,
						input: (part.functionCall.args && typeof part.functionCall.args === 'object')
							? part.functionCall.args
							: {}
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
	const providerLabel = provider === 'mistral' ? 'Mistral AI' : provider === 'groq' ? 'Groq' : 'OpenRouter';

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
					buildOpenAICompatibleRequestBody(apiModelId, request.systemPrompt, request.messages, request.tools)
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
			throw new Error(await readErrorMessage(providerLabel, response));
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
