/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { cleanMarkdownForSpeech, transcribeAudioWithModels, FetchFn } from '../voiceTranscriber';

const SAMPLE_AUDIO_B64 = Buffer.alloc(512, 0x42).toString('base64');

describe('voiceTranscriber', () => {
	it('transcribes audio using Groq Whisper when Groq key is available', async () => {
		let capturedUrl = '';
		const fakeFetch: FetchFn = (async (input: string | URL | Request) => {
			capturedUrl = String(input);
			return new Response(JSON.stringify({ text: 'Build me a homepage for HS Hospital Cameroon.' }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' }
			});
		}) as FetchFn;

		const res = await transcribeAudioWithModels(
			{ audioBase64: SAMPLE_AUDIO_B64, mimeType: 'audio/webm;codecs=opus', language: 'en' },
			async provider => provider === 'groq' ? { key: 'gsk_test_secret_123456' } : null,
			fakeFetch
		);

		assert.equal(res.ok, true);
		assert.equal(res.provider, 'groq');
		assert.equal(res.text, 'Build me a homepage for HS Hospital Cameroon.');
		assert.ok(capturedUrl.includes('api.groq.com/openai/v1/audio/transcriptions'));
	});

	it('falls back to Gemini audio transcription when Groq fails or is unconfigured', async () => {
		let calledGemini = false;
		const fakeFetch: FetchFn = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.includes('generativelanguage.googleapis.com')) {
				calledGemini = true;
				return new Response(JSON.stringify({
					candidates: [{ content: { parts: [{ text: 'Hello from Gemini voice transcription.' }] } }]
				}), { status: 200, headers: { 'Content-Type': 'application/json' } });
			}
			return new Response('rate limited', { status: 429 });
		}) as FetchFn;

		const res = await transcribeAudioWithModels(
			{ audioBase64: SAMPLE_AUDIO_B64, mimeType: 'audio/webm' },
			async provider => {
				if (provider === 'groq') { return { key: 'gsk_secret_fail' }; }
				if (provider === 'gemini') { return { key: 'AIzaSyTestSecretKey999' }; }
				return null;
			},
			fakeFetch
		);

		assert.equal(calledGemini, true);
		assert.equal(res.ok, true);
		assert.equal(res.provider, 'gemini');
		assert.equal(res.text, 'Hello from Gemini voice transcription.');
	});

	it('never leaks API keys in error messages when providers fail', async () => {
		const secretKey = 'AIzaSySUPER_SECRET_KEY_VALUE';
		const fakeFetch: FetchFn = (async () => {
			throw new Error(`Request failed with key ${secretKey}`);
		}) as FetchFn;

		const res = await transcribeAudioWithModels(
			{ audioBase64: SAMPLE_AUDIO_B64, mimeType: 'audio/webm' },
			async provider => provider === 'gemini' ? { key: secretKey } : null,
			fakeFetch
		);

		assert.equal(res.ok, false);
		assert.ok(res.error && !res.error.includes(secretKey));
		assert.ok(res.error.includes('[REDACTED]'));
	});

	it('returns a clear error when no voice provider key is configured', async () => {
		const res = await transcribeAudioWithModels(
			{ audioBase64: SAMPLE_AUDIO_B64, mimeType: 'audio/webm' },
			async () => null
		);
		assert.equal(res.ok, false);
		assert.ok((res.error || '').includes('Groq or Gemini'));
	});

	it('cleans markdown and code blocks for natural TTS speech', () => {
		const raw = [
			'## Homepage Created',
			'',
			'I built **index.html** with [animations](https://example.com) and `styles.css`.',
			'',
			'```html',
			'<h1>Hello</h1>',
			'```',
			'',
			'- Added hero section',
			'- Added doctor profile'
		].join('\n');

		const spoken = cleanMarkdownForSpeech(raw);
		assert.ok(!spoken.includes('```'));
		assert.ok(!spoken.includes('**'));
		assert.ok(!spoken.includes('https://example.com'));
		assert.ok(spoken.includes('Homepage Created'));
		assert.ok(spoken.includes('I have included a code snippet in the chat.'));
		assert.ok(spoken.includes('Added hero section'));
	});
});
