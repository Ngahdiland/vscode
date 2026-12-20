/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { DirectProviderId } from '../agent/providerKeys';

export interface TranscribeAudioRequest {
	readonly audioBase64: string;
	readonly mimeType: string;
	readonly language?: string;
}

export interface TranscribeAudioResult {
	readonly ok: boolean;
	readonly text: string;
	readonly provider?: 'groq' | 'gemini';
	readonly error?: string;
}

export type KeyResolver = (provider: DirectProviderId) => Promise<{ key: string } | null>;
export type FetchFn = typeof fetch;

const GROQ_WHISPER_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'] as const;
const GEMINI_AUDIO_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.5-flash-lite'] as const;

function sanitizeErrorMessage(raw: string, secrets: readonly string[]): string {
	let out = raw;
	for (const s of secrets) {
		if (s && s.length >= 6) {
			out = out.split(s).join('[REDACTED]');
		}
	}
	return out;
}

function extensionForMime(mimeType: string): string {
	const lower = (mimeType || '').toLowerCase();
	if (lower.includes('wav')) { return 'wav'; }
	if (lower.includes('ogg')) { return 'ogg'; }
	if (lower.includes('mp4') || lower.includes('m4a')) { return 'm4a'; }
	if (lower.includes('mpeg') || lower.includes('mp3')) { return 'mp3'; }
	return 'webm';
}

function stripMimeCodec(mimeType: string): string {
	const base = (mimeType || 'audio/webm').split(';')[0].trim();
	return base || 'audio/webm';
}

async function transcribeWithGroq(
	audioBuffer: Buffer,
	mimeType: string,
	apiKey: string,
	language: string | undefined,
	fetchImpl: FetchFn
): Promise<TranscribeAudioResult> {
	const cleanMime = stripMimeCodec(mimeType);
	const ext = extensionForMime(cleanMime);
	let lastError = 'Groq transcription failed.';

	for (const model of GROQ_WHISPER_MODELS) {
		try {
			const form = new FormData();
			const blob = new Blob([new Uint8Array(audioBuffer)], { type: cleanMime });
			form.append('file', blob, `nodal-voice.${ext}`);
			form.append('model', model);
			form.append('response_format', 'json');
			form.append('temperature', '0');
			if (language) {
				form.append('language', language.split('-')[0]);
			}

			const resp = await fetchImpl('https://api.groq.com/openai/v1/audio/transcriptions', {
				method: 'POST',
				headers: {
					'Authorization': `Bearer ${apiKey}`
				},
				body: form
			});

			if (!resp.ok) {
				const errBody = await resp.text().catch(() => '');
				lastError = sanitizeErrorMessage(`Groq (${model}) HTTP ${resp.status}: ${errBody.slice(0, 180)}`, [apiKey]);
				if (resp.status === 401 || resp.status === 403) {
					break;
				}
				continue;
			}

			const data = await resp.json() as { text?: string };
			const text = typeof data?.text === 'string' ? data.text.trim() : '';
			return { ok: true, text, provider: 'groq' };
		} catch (err) {
			lastError = sanitizeErrorMessage(err instanceof Error ? err.message : String(err), [apiKey]);
		}
	}

	return { ok: false, text: '', error: lastError };
}

async function transcribeWithGemini(
	audioBase64: string,
	mimeType: string,
	apiKey: string,
	fetchImpl: FetchFn
): Promise<TranscribeAudioResult> {
	const cleanMime = stripMimeCodec(mimeType);
	let lastError = 'Gemini transcription failed.';

	for (const model of GEMINI_AUDIO_MODELS) {
		try {
			const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
			const resp = await fetchImpl(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					contents: [
						{
							parts: [
								{
									text: 'Transcribe the spoken audio accurately into plain text. Return ONLY the exact spoken words with normal punctuation and no commentary, labels, or markdown. If there is no intelligible speech, return an empty string.'
								},
								{
									inline_data: {
										mime_type: cleanMime,
										data: audioBase64
									}
								}
							]
						}
					],
					generationConfig: {
						temperature: 0
					}
				})
			});

			if (!resp.ok) {
				const errBody = await resp.text().catch(() => '');
				lastError = sanitizeErrorMessage(`Gemini (${model}) HTTP ${resp.status}: ${errBody.slice(0, 180)}`, [apiKey]);
				if (resp.status === 401 || resp.status === 403) {
					break;
				}
				continue;
			}

			const data = await resp.json() as {
				candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
			};
			const parts = data?.candidates?.[0]?.content?.parts ?? [];
			const text = parts
				.map(p => (typeof p?.text === 'string' ? p.text : ''))
				.join(' ')
				.trim();

			return { ok: true, text, provider: 'gemini' };
		} catch (err) {
			lastError = sanitizeErrorMessage(err instanceof Error ? err.message : String(err), [apiKey]);
		}
	}

	return { ok: false, text: '', error: lastError };
}

/**
 * Transcribes recorded audio in memory using configured direct AI model providers
 * (Groq Whisper first for lowest latency, falling back to Google Gemini).
 * Audio is never written to disk and API keys are never returned or logged.
 */
export async function transcribeAudioWithModels(
	req: TranscribeAudioRequest,
	resolveKey: KeyResolver,
	fetchImpl: FetchFn = fetch
): Promise<TranscribeAudioResult> {
	const base64 = (req.audioBase64 || '').trim();
	if (!base64) {
		return { ok: false, text: '', error: 'Empty audio payload.' };
	}

	const audioBuffer = Buffer.from(base64, 'base64');
	if (audioBuffer.length < 128) {
		return { ok: false, text: '', error: 'Recording was too short to transcribe.' };
	}

	const errors: string[] = [];

	const groqKey = await resolveKey('groq');
	if (groqKey?.key) {
		const res = await transcribeWithGroq(audioBuffer, req.mimeType, groqKey.key, req.language, fetchImpl);
		if (res.ok) {
			return res;
		}
		if (res.error) {
			errors.push(res.error);
		}
	}

	const geminiKey = await resolveKey('gemini');
	if (geminiKey?.key) {
		const res = await transcribeWithGemini(base64, req.mimeType, geminiKey.key, fetchImpl);
		if (res.ok) {
			return res;
		}
		if (res.error) {
			errors.push(res.error);
		}
	}

	if (errors.length === 0) {
		return {
			ok: false,
			text: '',
			error: 'No voice transcription model key configured. Add a Groq or Gemini API key in Nodal Settings.'
		};
	}

	return {
		ok: false,
		text: '',
		error: errors.join(' | ')
	};
}

/**
 * Converts a markdown agent reply into clean, natural prose suitable for Text-to-Speech.
 */
export function cleanMarkdownForSpeech(markdown: string): string {
	if (!markdown) {
		return '';
	}
	let text = markdown;
	// Replace fenced code blocks with a brief spoken cue instead of reading syntax aloud
	text = text.replace(/```[\s\S]*?```/g, ' I have included a code snippet in the chat. ');
	// Convert markdown links [label](url) -> label
	text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
	// Remove raw URLs
	text = text.replace(/https?:\/\/\S+/g, '');
	// Remove inline code backticks while keeping the identifier
	text = text.replace(/`([^`]+)`/g, '$1');
	// Remove headings, blockquotes, list markers, emphasis symbols
	text = text.replace(/^#{1,6}\s+/gm, '');
	text = text.replace(/^\s*[-*+]\s+/gm, '');
	text = text.replace(/^\s*\d+\.\s+/gm, '');
	text = text.replace(/^\s*>\s*/gm, '');
	text = text.replace(/[*_~]{1,3}/g, '');
	// Collapse whitespace
	text = text.replace(/\s+/g, ' ').trim();
	// Keep spoken reply concise enough for smooth speech synthesis
	if (text.length > 1400) {
		const cut = text.slice(0, 1400);
		const lastPeriod = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
		text = lastPeriod > 200 ? cut.slice(0, lastPeriod + 1) : `${cut}...`;
	}
	return text;
}
