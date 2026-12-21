/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import {
	buildGeminiRequestBody,
	buildOpenAICompatibleRequestBody,
	sanitizeGeminiSchema,
	streamDirectProviderTurn
} from '../directProviders';
import { NODAL_CORE_TOOLS } from '../agentTypes';

const originalFetch = globalThis.fetch;

function makeSseResponse(lines: string[]): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const line of lines) {
				controller.enqueue(encoder.encode(`${line}\n`));
			}
			controller.close();
		}
	});
	return new Response(stream, {
		status: 200,
		headers: { 'Content-Type': 'text/event-stream' }
	});
}

function makeFakeCancellationToken() {
	return {
		isCancellationRequested: false,
		onCancellationRequested: () => ({ dispose() { } })
	} as unknown as import('vscode').CancellationToken;
}

describe('Direct Provider Clients (Gemini, Mistral, Groq, OpenRouter)', () => {
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it('sanitizes Gemini JSON schemas by removing unsupported keywords', () => {
		const sanitized = sanitizeGeminiSchema({
			type: 'object',
			additionalProperties: false,
			$schema: 'http://json-schema.org/draft-07/schema#',
			properties: {
				path: { type: 'string', default: 'index.ts' }
			},
			required: ['path']
		});
		assert.equal('additionalProperties' in sanitized, false);
		assert.equal('$schema' in sanitized, false);
		const props = sanitized.properties as Record<string, Record<string, unknown>>;
		assert.equal('default' in props.path, false);
		assert.equal(props.path.type, 'string');
	});

	it('builds Gemini request body with systemInstruction, tool calls, and tool responses', () => {
		const body = buildGeminiRequestBody(
			'You are Nodal.',
			[
				{ role: 'user', content: 'Read app.ts' },
				{ role: 'assistant', content: '', toolCalls: [{ id: 'tc1', name: 'read_file', input: { path: 'app.ts' } }] },
				{ role: 'tool', content: '', toolResults: [{ toolCallId: 'tc1', name: 'read_file', ok: true, output: 'const x = 1;' }] }
			],
			NODAL_CORE_TOOLS.slice(0, 2)
		);
		assert.ok(body.systemInstruction);
		const contents = body.contents as Array<{ role: string; parts: unknown[] }>;
		assert.equal(contents.length, 3);
		assert.equal(contents[0].role, 'user');
		assert.equal(contents[1].role, 'model');
		assert.equal(contents[2].role, 'user');
		assert.ok(Array.isArray(body.tools));
	});

	it('builds OpenAI-compatible request body for Mistral, Groq, and OpenRouter', () => {
		const body = buildOpenAICompatibleRequestBody(
			'mistral-large-latest',
			'System prompt',
			[
				{ role: 'user', content: 'List files' },
				{ role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'list_files', input: {} }] },
				{ role: 'tool', content: '', toolResults: [{ toolCallId: 'call_1', name: 'list_files', ok: true, output: ['a.ts'] }] }
			],
			NODAL_CORE_TOOLS.slice(0, 1)
		);
		assert.equal(body.model, 'mistral-large-latest');
		assert.equal(body.stream, true);
		const msgs = body.messages as Array<{ role: string }>;
		assert.deepEqual(msgs.map(m => m.role), ['system', 'user', 'assistant', 'tool']);
	});

	it('streams Gemini SSE text deltas and function calls', async () => {
		const deltas: string[] = [];
		globalThis.fetch = (async () => makeSseResponse([
			'data: {"candidates":[{"content":{"parts":[{"text":"Checking "}]}}]}',
			'data: {"candidates":[{"content":{"parts":[{"text":"files..."}]}}]}',
			'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"list_files","args":{"dir":"src"}}}]},"finishReason":"STOP"}]}'
		])) as typeof fetch;

		const res = await streamDirectProviderTurn({
			provider: 'gemini',
			apiModelId: 'gemini-2.5-flash',
			apiKey: 'test-gemini-key',
			request: {
				gatewayUrl: 'https://unused',
				token: '',
				model: 'gemini-2.5-flash',
				systemPrompt: 'sys',
				messages: [{ role: 'user', content: 'hi' }],
				tools: [],
				workspaceName: 'demo',
				onDelta: t => deltas.push(t),
				cancellationToken: makeFakeCancellationToken()
			}
		});

		assert.equal(res.assistantText, 'Checking files...');
		assert.deepEqual(deltas, ['Checking ', 'files...']);
		assert.equal(res.stopReason, 'tool_use');
		assert.equal(res.toolCalls.length, 1);
		assert.equal(res.toolCalls[0].name, 'list_files');
		assert.deepEqual(res.toolCalls[0].input, { dir: 'src' });
	});

	it('streams OpenAI-compatible SSE deltas and fragmented tool_calls for OpenRouter/Groq/Mistral', async () => {
		const deltas: string[] = [];
		let capturedHeaders: Record<string, string> = {};
		let capturedUrl = '';
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			capturedUrl = String(input);
			capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
			return makeSseResponse([
				'data: {"choices":[{"delta":{"content":"Hello "}}]}',
				'data: {"choices":[{"delta":{"content":"world"}}]}',
				'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}',
				'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"index.ts\\"}"}}]},"finish_reason":"tool_calls"}]}',
				'data: [DONE]'
			]);
		}) as typeof fetch;

		const res = await streamDirectProviderTurn({
			provider: 'openrouter',
			apiModelId: 'anthropic/claude-sonnet-4',
			apiKey: 'test-or-key',
			request: {
				gatewayUrl: 'https://unused',
				token: '',
				model: 'openrouter/anthropic/claude-sonnet-4',
				systemPrompt: 'sys',
				messages: [{ role: 'user', content: 'hi' }],
				tools: [],
				workspaceName: 'demo',
				onDelta: t => deltas.push(t),
				cancellationToken: makeFakeCancellationToken()
			}
		});

		assert.equal(capturedUrl, 'https://openrouter.ai/api/v1/chat/completions');
		assert.equal(capturedHeaders['Authorization'], 'Bearer test-or-key');
		assert.equal(capturedHeaders['X-Title'], 'Nodal IDE');
		assert.equal(res.assistantText, 'Hello world');
		assert.deepEqual(deltas, ['Hello ', 'world']);
		assert.equal(res.stopReason, 'tool_use');
		assert.equal(res.toolCalls.length, 1);
		assert.equal(res.toolCalls[0].id, 'call_abc');
		assert.equal(res.toolCalls[0].name, 'read_file');
		assert.deepEqual(res.toolCalls[0].input, { path: 'index.ts' });
	});

	it('throws on empty SSE response with no text or tool calls so failover triggers', async () => {
		globalThis.fetch = (async () => makeSseResponse([
			'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
			'data: [DONE]'
		])) as typeof fetch;

		await assert.rejects(
			() => streamDirectProviderTurn({
				provider: 'groq',
				apiModelId: 'llama-3.1-8b-instant',
				apiKey: 'test-groq-key',
				request: {
					gatewayUrl: 'https://unused',
					token: '',
					model: 'groq/llama-3.1-8b-instant',
					systemPrompt: 'sys',
					messages: [{ role: 'user', content: 'hi' }],
					tools: [],
					workspaceName: 'demo',
					onDelta: () => { },
					cancellationToken: makeFakeCancellationToken()
				}
			}),
			/empty response/i
		);
	});

	it('replays Gemini raw parts unmodified (with thoughtSignature) and converts foreign tool calls to plain-text summary', async () => {
		globalThis.fetch = (async () => makeSseResponse([
			'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read_file","args":{"path":"a.ts"}},"thoughtSignature":"sig_abc_123"}]},"finishReason":"STOP"}]}'
		])) as typeof fetch;

		const res = await streamDirectProviderTurn({
			provider: 'gemini',
			apiModelId: 'gemini-3.5-flash-lite',
			apiKey: 'test-key',
			request: {
				gatewayUrl: 'https://unused',
				token: '',
				model: 'gemini-3.5-flash-lite',
				systemPrompt: 'sys',
				messages: [{ role: 'user', content: 'read a.ts' }],
				tools: [],
				workspaceName: 'demo',
				onDelta: () => { },
				cancellationToken: makeFakeCancellationToken()
			}
		});
		assert.equal(res.toolCalls[0].thoughtSignature, 'sig_abc_123');
		assert.ok(res.geminiRawParts && res.geminiRawParts.length === 1);

		const body = buildGeminiRequestBody(
			'sys',
			[
				{ role: 'user', content: 'read a.ts' },
				// Native Gemini turn -> replayed verbatim from geminiRawParts
				{ role: 'assistant', content: '', toolCalls: res.toolCalls, geminiRawParts: res.geminiRawParts },
				{ role: 'tool', content: '', toolResults: [{ toolCallId: res.toolCalls[0].id, name: 'read_file', ok: true, output: 'const a = 1;' }] },
				// Foreign provider turn (no geminiRawParts) -> converted to plain text summary, NO invented placeholder
				{ role: 'assistant', content: '', toolCalls: [{ id: 'foreign_1', name: 'list_files', input: {} }] },
				{ role: 'tool', content: '', toolResults: [{ toolCallId: 'foreign_1', name: 'list_files', ok: true, output: ['a.ts'] }] }
			],
			[]
		);
		const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
		// Native Gemini functionCall part preserved unmodified with original signature
		assert.equal(contents[1].parts[0].thoughtSignature, 'sig_abc_123');
		// Foreign provider tool call converted to plain text (no functionCall, no invented placeholder)
		assert.equal('functionCall' in contents[3].parts[0], false);
		assert.match(String(contents[3].parts[0].text ?? ''), /Earlier tool step from another model/);
		assert.match(String(contents[4].parts[0].text ?? ''), /Earlier tool results from another model/);
	});

	it('compacts older tool outputs for low-TPM providers like Groq', () => {
		const bigOutput = 'x'.repeat(12000);
		const body = buildOpenAICompatibleRequestBody(
			'openai/gpt-oss-20b',
			'sys',
			[
				{ role: 'user', content: 'step 1' },
				{ role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'read_file', input: { path: 'a.ts' } }] },
				{ role: 'tool', content: '', toolResults: [{ toolCallId: 'c1', name: 'read_file', ok: true, output: bigOutput }] },
				{ role: 'user', content: 'step 2' },
				{ role: 'assistant', content: 'working' },
				{ role: 'user', content: 'step 3' },
				{ role: 'assistant', content: 'almost done' }
			],
			NODAL_CORE_TOOLS.slice(0, 2),
			{ compactForLowTpm: true }
		);
		const msgs = body.messages as Array<{ role: string; content: string }>;
		const toolMsg = msgs.find(m => m.role === 'tool')!;
		assert.ok(toolMsg.content.length < 700, `Expected compacted older tool output, got ${toolMsg.content.length}`);
	});
});
