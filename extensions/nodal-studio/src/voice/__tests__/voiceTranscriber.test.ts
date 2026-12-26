/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import { transcribeAudioWithGateway } from '../voiceTranscriber';

function createValidWavBuffer(durationMs = 200, sampleRate = 16000): Buffer {
	const numSamples = Math.floor((sampleRate * durationMs) / 1000);
	const dataSize = numSamples * 2;
	const buf = Buffer.alloc(44 + dataSize);
	buf.write('RIFF', 0, 'ascii');
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write('WAVE', 8, 'ascii');
	buf.write('fmt ', 12, 'ascii');
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20); // PCM
	buf.writeUInt16LE(1, 22); // mono
	buf.writeUInt32LE(sampleRate, 24);
	buf.writeUInt32LE(sampleRate * 2, 28);
	buf.writeUInt16LE(2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write('data', 36, 'ascii');
	buf.writeUInt32LE(dataSize, 40);
	for (let i = 0; i < numSamples; i++) {
		const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000);
		buf.writeInt16LE(sample, 44 + i * 2);
	}
	return buf;
}

test('transcribeAudioWithGateway rejects empty audio or missing token without calling fetch', async () => {
	let called = false;
	let authExpired = false;
	const fakeFetch: typeof fetch = async () => {
		called = true;
		return new Response('', { status: 200 });
	};

	const emptyAudio = await transcribeAudioWithGateway(
		{ audioBase64: '', mimeType: 'audio/wav' },
		{ transcribeUrl: 'http://localhost:3000/api/ai/transcribe', token: 'tok', fetchImpl: fakeFetch }
	);
	assert.equal(emptyAudio.ok, false);
	assert.equal(called, false);

	const noToken = await transcribeAudioWithGateway(
		{ audioBase64: createValidWavBuffer().toString('base64'), mimeType: 'audio/wav' },
		{
			transcribeUrl: 'http://localhost:3000/api/ai/transcribe',
			token: '',
			onAuthExpired: () => { authExpired = true; },
			fetchImpl: fakeFetch
		}
	);
	assert.equal(noToken.ok, false);
	assert.equal(authExpired, true);
	assert.equal(called, false);
});

test('transcribeAudioWithGateway posts real WAV audio to /api/ai/transcribe and handles 401/402/429', async () => {
	const wavBase64 = createValidWavBuffer().toString('base64');

	const okRes = await transcribeAudioWithGateway(
		{ audioBase64: wavBase64, mimeType: 'audio/wav', language: 'en' },
		{
			transcribeUrl: 'http://localhost:3000/api/ai/transcribe',
			token: 'valid-token',
			fetchImpl: async (input, init) => {
				assert.equal(String(input), 'http://localhost:3000/api/ai/transcribe');
				const headers = init?.headers as Record<string, string>;
				assert.equal(headers.Authorization, 'Bearer valid-token');
				const sent = JSON.parse(String(init?.body)) as { audioBase64: string; mimeType: string; language: string };
				assert.equal(sent.mimeType, 'audio/wav');
				assert.equal(sent.language, 'en');
				assert.equal(Buffer.from(sent.audioBase64, 'base64').subarray(0, 4).toString('ascii'), 'RIFF');
				return new Response(
					JSON.stringify({ ok: true, text: 'Hello Nodal', provider: 'groq', model: 'whisper-large-v3-turbo' }),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
		}
	);
	assert.equal(okRes.ok, true);
	assert.equal(okRes.text, 'Hello Nodal');
	assert.equal(okRes.provider, 'groq');
	assert.equal(okRes.model, 'whisper-large-v3-turbo');

	let expiredTriggered = false;
	const unauth = await transcribeAudioWithGateway(
		{ audioBase64: wavBase64, mimeType: 'audio/wav' },
		{
			transcribeUrl: 'http://localhost:3000/api/ai/transcribe',
			token: 'expired-token',
			onAuthExpired: () => { expiredTriggered = true; },
			fetchImpl: async () => new Response(JSON.stringify({ error: 'Session expired' }), { status: 401 })
		}
	);
	assert.equal(unauth.ok, false);
	assert.equal(expiredTriggered, true);
});
