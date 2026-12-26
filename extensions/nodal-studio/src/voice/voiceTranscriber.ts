/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export const MAX_RECORDING_SECONDS = 90;
export const MAX_AUDIO_BYTES = 2_800_000; // ~2.8 MB raw -> ~3.73 MB base64 JSON (< Vercel 4.5 MB limit)
export const MAX_AUDIO_BASE64_CHARS = 3_800_000;

export interface TranscribeAudioRequest {
	readonly audioBase64: string;
	readonly mimeType: string;
	readonly language?: string;
}

export interface TranscribeAudioResult {
	readonly ok: boolean;
	readonly text: string;
	readonly provider?: string;
	readonly model?: string;
	readonly error?: string;
}

export interface GatewayTranscriptionOptions {
	readonly transcribeUrl: string;
	readonly token: string;
	readonly onAuthExpired?: (message: string) => void | Promise<void>;
	readonly fetchImpl?: typeof fetch;
}

/**
 * Sends recorded audio from the extension host to the authenticated
 * Nodal website gateway endpoint (/api/ai/transcribe).
 * Never reads provider API keys or calls transcription providers directly.
 */
export async function transcribeAudioWithGateway(
	req: TranscribeAudioRequest,
	options: GatewayTranscriptionOptions
): Promise<TranscribeAudioResult> {
	if (!req.audioBase64 || !req.audioBase64.trim()) {
		return { ok: false, text: '', error: 'Empty audio recording.' };
	}

	if (req.audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
		return {
			ok: false,
			text: '',
			error: `Recording is too large to upload (max ~2.8 MB / ${MAX_RECORDING_SECONDS}s). Please record a shorter clip.`
		};
	}

	const token = (options.token || '').trim();
	if (!token) {
		const msg = 'You are not signed in to Nodal. Please sign in to use voice transcription.';
		await options.onAuthExpired?.(msg);
		return { ok: false, text: '', error: msg };
	}

	const fetchImpl = options.fetchImpl ?? fetch;
	try {
		const res = await fetchImpl(options.transcribeUrl, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'Authorization': `Bearer ${token}`
			},
			body: JSON.stringify({
				audioBase64: req.audioBase64,
				mimeType: req.mimeType || 'audio/webm',
				language: req.language
			})
		});

		let payload: {
			ok?: boolean;
			text?: string;
			provider?: string;
			model?: string;
			error?: string;
		} | undefined;
		try {
			payload = (await res.json()) as typeof payload;
		} catch {
			// Non-JSON response
		}

		if (res.status === 401) {
			const msg = payload?.error || 'Your Nodal session has expired. Please sign in again.';
			await options.onAuthExpired?.(msg);
			return { ok: false, text: '', error: msg };
		}
		if (res.status === 402) {
			return {
				ok: false,
				text: '',
				error: payload?.error || 'You have no remaining AI credits. Please top up your Nodal account.'
			};
		}
		if (res.status === 429) {
			return {
				ok: false,
				text: '',
				error: payload?.error || 'Rate limit reached. Please wait a moment and try again.'
			};
		}
		if (!res.ok) {
			return {
				ok: false,
				text: '',
				error: payload?.error || `Gateway transcription failed (HTTP ${res.status}).`
			};
		}

		return {
			ok: true,
			text: typeof payload?.text === 'string' ? payload.text.trim() : '',
			provider: typeof payload?.provider === 'string' ? payload.provider : 'gateway',
			model: typeof payload?.model === 'string' ? payload.model : undefined
		};
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		return { ok: false, text: '', error: `Could not reach Nodal Cloud gateway: ${detail}` };
	}
}
