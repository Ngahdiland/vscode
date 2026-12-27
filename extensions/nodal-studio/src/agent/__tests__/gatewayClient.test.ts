/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import {
	checkGatewayHealth,
	GatewayAuthError,
	GatewayCreditsError,
	GatewayRateLimitError,
	GatewayUnreachableError,
	streamGatewayTurn
} from '../gatewayClient';

const neverCancelled = {
	isCancellationRequested: false,
	onCancellationRequested: () => ({ dispose: () => { } })
} as unknown as import('vscode').CancellationToken;

test('streamGatewayTurn rejects missing token with GatewayAuthError and triggers onAuthExpired', async () => {
	let authExpiredCalled = false;
	await assert.rejects(
		() => streamGatewayTurn({
			gatewayUrl: 'http://localhost:3000/api/ai/chat',
			token: '',
			model: 'nodal',
			systemPrompt: 'sys',
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			workspaceName: 'demo',
			onDelta: () => { },
			onAuthExpired: () => { authExpiredCalled = true; },
			cancellationToken: neverCancelled
		}),
		GatewayAuthError
	);
	assert.equal(authExpiredCalled, true);
});

test('streamGatewayTurn maps 401, 402, 429, and network failures to typed gateway errors', async () => {
	const baseReq = {
		gatewayUrl: 'http://localhost:3000/api/ai/chat',
		token: 'signed-session-token',
		model: 'nodal',
		systemPrompt: 'sys',
		messages: [{ role: 'user' as const, content: 'hi' }],
		tools: [],
		workspaceName: 'demo',
		onDelta: () => { },
		cancellationToken: neverCancelled
	};

	await assert.rejects(
		() => streamGatewayTurn(baseReq, async () =>
			new Response(JSON.stringify({ error: 'Session expired', code: 'INVALID_TOKEN' }), { status: 401 })
		),
		GatewayAuthError
	);

	await assert.rejects(
		() => streamGatewayTurn(baseReq, async () =>
			new Response(JSON.stringify({ error: 'Insufficient AI credits', creditsRemaining: 0 }), { status: 402 })
		),
		GatewayCreditsError
	);

	await assert.rejects(
		() => streamGatewayTurn(baseReq, async () =>
			new Response(JSON.stringify({ error: 'Rate limit exceeded', retryAfterSeconds: 30 }), {
				status: 429,
				headers: { 'Retry-After': '30' }
			})
		),
		GatewayRateLimitError
	);

	await assert.rejects(
		() => streamGatewayTurn(baseReq, async () => {
			throw new Error('ECONNREFUSED');
		}),
		GatewayUnreachableError
	);
});

test('streamGatewayTurn streams deltas, tool_calls, and notifies onFallback', async () => {
	const sse = [
		'data: {"type":"meta","requestId":"req_1","provider":"groq","model":"llama-3.3-70b-versatile","fallbackUsed":true}\n\n',
		'data: {"type":"delta","text":"Reading file..."}\n\n',
		'data: {"type":"tool_call","id":"tc_1","name":"read_file","input":{"path":"README.md"}}\n\n',
		'data: {"type":"done","requestId":"req_1","provider":"groq","model":"llama-3.3-70b-versatile","stopReason":"tool_use","usage":{"inputTokens":120,"outputTokens":45},"creditsUsed":1,"creditsRemaining":99}\n\n'
	].join('');

	const deltas: string[] = [];
	const fallbacks: Array<{ provider: string; model: string }> = [];

	const res = await streamGatewayTurn(
		{
			gatewayUrl: 'http://localhost:3000/api/ai/chat',
			token: 'signed-session-token',
			model: 'nodal',
			role: 'orchestrator',
			systemPrompt: 'sys',
			messages: [{ role: 'user', content: 'read README.md' }],
			tools: [],
			workspaceName: 'demo',
			onDelta: t => deltas.push(t),
			onFallback: info => fallbacks.push(info),
			cancellationToken: neverCancelled
		},
		async (url, init) => {
			assert.equal(String(url), 'http://localhost:3000/api/ai/chat');
			const headers = init?.headers as Record<string, string>;
			assert.equal(headers.Authorization, 'Bearer signed-session-token');
			return new Response(sse, {
				status: 200,
				headers: {
					'Content-Type': 'text/event-stream',
					'X-Nodal-Provider': 'groq',
					'X-Nodal-Model': 'llama-3.3-70b-versatile',
					'X-Nodal-Fallback': 'true'
				}
			});
		}
	);

	assert.equal(res.assistantText, 'Reading file...');
	assert.deepEqual(deltas, ['Reading file...']);
	assert.equal(res.toolCalls.length, 1);
	assert.equal(res.toolCalls[0].name, 'read_file');
	assert.deepEqual(res.toolCalls[0].input, { path: 'README.md' });
	assert.equal(res.provider, 'groq');
	assert.equal(res.model, 'llama-3.3-70b-versatile');
	assert.equal(res.fallbackUsed, true);
	assert.deepEqual(fallbacks, [{ provider: 'groq', model: 'llama-3.3-70b-versatile' }]);
	assert.equal(res.creditsUsed, 1);
	assert.equal(res.creditsRemaining, 99);
	assert.deepEqual(res.usage, { inputTokens: 120, outputTokens: 45 });
});

test('checkGatewayHealth returns health payload and throws GatewayUnreachableError on failure', async () => {
	const ok = await checkGatewayHealth(
		'http://localhost:3000/api/ai/health',
		undefined,
		async () =>
			new Response(
				JSON.stringify({
					ok: true,
					status: 'ok',
					providers: { google: true, groq: true },
					configuredProviders: ['google', 'groq'],
					configuredCount: 2,
					authConfigured: true,
					timestamp: new Date().toISOString()
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			)
	);
	assert.equal(ok.ok, true);
	assert.equal(ok.configuredCount, 2);

	await assert.rejects(
		() => checkGatewayHealth('http://localhost:3000/api/ai/health', undefined, async () => {
			throw new Error('network down');
		}),
		GatewayUnreachableError
	);
});

test('streamGatewayTurn preserves status, code, requestId, and providerErrors on 5xx responses', async () => {
	const err = await streamGatewayTurn(
		{
			gatewayUrl: 'http://localhost:3000/api/ai/chat',
			token: 'signed-session-token',
			model: 'gemini-3.5-flash-lite',
			systemPrompt: 'sys',
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			workspaceName: 'demo',
			onDelta: () => { },
			cancellationToken: neverCancelled
		},
		async () =>
		new Response(
			JSON.stringify({
				error: 'Provider google/gemini-3.5-flash-lite failed (HTTP 503, PROVIDER_503): Service Unavailable',
				provider: 'google',
				model: 'gemini-3.5-flash-lite',
				status: 503,
				code: 'PROVIDER_503',
				requestId: 'req_test_503',
				providerErrors: [
					{
						provider: 'google',
						model: 'gemini-3.5-flash-lite',
						status: 503,
						code: 'PROVIDER_503',
						summary: 'Service Unavailable'
					}
				]
			}),
			{
				status: 502,
				headers: {
					'Content-Type': 'application/json',
					'X-Nodal-Request-Id': 'req_test_503'
				}
			}
		)
	).catch((e: unknown) => e);

	assert.ok(err instanceof GatewayUnreachableError);
	assert.equal(err.status, 502);
	assert.equal(err.code, 'PROVIDER_503');
	assert.equal(err.requestId, 'req_test_503');
	assert.equal(err.provider, 'google');
	assert.equal(err.model, 'gemini-3.5-flash-lite');
	assert.equal(err.upstreamStatus, 503);
	assert.equal(err.providerErrors?.length, 1);
	assert.equal(err.providerErrors?.[0].summary, 'Service Unavailable');
});
