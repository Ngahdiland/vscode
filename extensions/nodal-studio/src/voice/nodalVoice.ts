/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as vscode from 'vscode';

/**
 * Provides standalone Voice Record (Dictation -> editable text before sending)
 * and Live Voice Chat (STT -> Agent -> TTS + Interrupt) panels when invoked
 * from the Command Palette.
 */
export class NodalVoiceController implements vscode.Disposable {
	private livePanel: vscode.WebviewPanel | undefined;
	private dictatePanel: vscode.WebviewPanel | undefined;

	constructor(private readonly context: vscode.ExtensionContext) { }

	public async startVoiceDictation(): Promise<void> {
		if (this.dictatePanel) {
			this.dictatePanel.reveal(vscode.ViewColumn.Beside);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'nodal.voiceDictate',
			'Nodal Voice Record',
			vscode.ViewColumn.Beside,
			{ enableScripts: true }
		);
		this.dictatePanel = panel;
		panel.onDidDispose(() => {
			this.dictatePanel = undefined;
		}, undefined, this.context.subscriptions);

		panel.webview.html = renderVoiceWebview('dictate');
		panel.webview.onDidReceiveMessage(async message => {
			if (message.type === 'transcribeAudio' && typeof message.audioBase64 === 'string') {
				const res = await vscode.commands.executeCommand<{ ok: boolean; text: string; error?: string }>(
					'nodal.internal.transcribeAudio',
					{
						audioBase64: message.audioBase64,
						mimeType: message.mimeType || 'audio/webm',
						language: 'en'
					}
				);
				void panel.webview.postMessage({ type: 'transcriptionResult', ...(res ?? { ok: false, text: '', error: 'Transcription failed.' }) });
			} else if (message.type === 'insertTranscript' && typeof message.text === 'string' && message.text.trim()) {
				const text = message.text.trim();
				await vscode.commands.executeCommand('workbench.action.chat.open', {
					query: `@nodal ${text}`,
					isPartialQuery: true
				});
				panel.dispose();
			}
		});
	}

	public async startLiveVoiceChat(): Promise<void> {
		if (this.livePanel) {
			this.livePanel.reveal(vscode.ViewColumn.Beside);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'nodal.liveVoiceChat',
			'Nodal Live Voice Chat',
			vscode.ViewColumn.Beside,
			{ enableScripts: true, retainContextWhenHidden: true }
		);
		this.livePanel = panel;
		panel.onDidDispose(() => {
			this.livePanel = undefined;
		}, undefined, this.context.subscriptions);

		panel.webview.html = renderVoiceWebview('live');
		panel.webview.onDidReceiveMessage(async message => {
			if (message.type === 'transcribeAudio' && typeof message.audioBase64 === 'string') {
				const res = await vscode.commands.executeCommand<{ ok: boolean; text: string; error?: string }>(
					'nodal.internal.transcribeAudio',
					{
						audioBase64: message.audioBase64,
						mimeType: message.mimeType || 'audio/webm',
						language: 'en'
					}
				);
				void panel.webview.postMessage({ type: 'transcriptionResult', ...(res ?? { ok: false, text: '', error: 'Transcription failed.' }) });
			} else if (message.type === 'sendLiveTurn' && typeof message.text === 'string' && message.text.trim()) {
				await vscode.commands.executeCommand('workbench.action.chat.open', {
					query: `@nodal ${message.text.trim()}`,
					isPartialQuery: false
				});
			} else if (message.type === 'interruptAgent') {
				await vscode.commands.executeCommand('nodal.internal.cancelAgentTurn');
			}
		});
	}

	public dispose(): void {
		this.dictatePanel?.dispose();
		this.livePanel?.dispose();
	}
}

export function renderVoiceWebview(mode: 'dictate' | 'live'): string {
	const isLive = mode === 'live';
	const nonce = crypto.randomBytes(16).toString('base64');
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; media-src blob:;`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
	body { font-family: var(--vscode-font-family); background: #0B0F0C; color: #E6EDE8; padding: 20px; margin: 0; }
	.card { background: #121A14; border: 1px solid #1F2A22; border-radius: 10px; padding: 18px; max-width: 520px; }
	h2 { margin: 0 0 6px 0; font-size: 16px; display: flex; align-items: center; gap: 8px; }
	p.desc { color: #8FA396; font-size: 12.5px; line-height: 1.5; margin: 4px 0 14px 0; }
	textarea { width: 100%; min-height: 96px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 10px; font-family: inherit; font-size: 13px; box-sizing: border-box; outline: none; }
	textarea:focus { border-color: #22C55E; }
	.row { display: flex; gap: 8px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
	button { display: inline-flex; align-items: center; gap: 6px; background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 8px 14px; font-weight: 600; cursor: pointer; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
	button.warn { background: #F59E0B; color: #0B0F0C; }
	button.recording { background: #EF4444; color: #FFFFFF; }
	.status { color: #8FA396; font-size: 12px; }
</style>
</head>
<body>
	<div class="card">
		<h2>
			${isLive
				? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg> Nodal Live Voice Chat'
				: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg> Nodal Voice Record and Transcribe'}
		</h2>
		<p class="desc">
			${isLive
				? 'Speak directly with the Nodal Agent in real time. Transcribed speech is sent to Nodal, and you can interrupt the agent anytime.'
				: 'Record your voice and transcribe it into editable text so you can review or edit before sending to Nodal.'}
		</p>
		<textarea id="transcript" placeholder="Transcribed speech will appear here for editing..."></textarea>
		<div class="row">
			<button type="button" id="recBtn" data-action="toggleRecording">Start Recording</button>
			${isLive
				? '<button type="button" class="secondary" data-action="sendTurn">Send Spoken Turn</button><button type="button" class="warn" data-action="interruptAgent">Interrupt</button>'
				: '<button type="button" class="secondary" data-action="insertText">Insert into Chat Input</button>'}
			<span id="status" class="status">Idle</span>
		</div>
	</div>

	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const isLive = ${isLive ? 'true' : 'false'};
		const MAX_RECORDING_SECONDS = 90;
		const MAX_AUDIO_BYTES = 2800000;
		let mediaRecorder = null;
		let mediaStream = null;
		let chunks = [];
		let totalBytes = 0;
		let elapsedSeconds = 0;
		let elapsedTimer = null;
		let stopNotice = '';
		let active = false;

		function setStatus(msg) { document.getElementById('status').textContent = msg; }
		function fmtSec(s) { return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
		function clearTimer() { if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; } }

		window.addEventListener('message', (event) => {
			const msg = event.data;
			if (!msg || msg.type !== 'transcriptionResult') return;
			if (msg.ok && msg.text) {
				const ta = document.getElementById('transcript');
				ta.value = ta.value.trim() ? (ta.value.trim() + ' ' + msg.text) : msg.text;
				ta.focus();
				setStatus(stopNotice ? (stopNotice + ' Transcribed — edit or send') : 'Transcribed — edit or send');
				stopNotice = '';
				if (isLive) {
					vscode.postMessage({ type: 'sendLiveTurn', text: msg.text });
				}
			} else {
				setStatus(msg.error || 'Could not transcribe audio.');
				stopNotice = '';
			}
		});

		async function toggleRecording() {
			const btn = document.getElementById('recBtn');
			if (active && mediaRecorder) {
				clearTimer();
				mediaRecorder.stop();
				return;
			}
			try {
				mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
				chunks = [];
				totalBytes = 0;
				elapsedSeconds = 0;
				stopNotice = '';
				mediaRecorder = new MediaRecorder(mediaStream);
				mediaRecorder.ondataavailable = (e) => {
					if (e.data && e.data.size > 0) {
						chunks.push(e.data);
						totalBytes += e.data.size;
						if (totalBytes >= MAX_AUDIO_BYTES && active && mediaRecorder && mediaRecorder.state !== 'inactive') {
							stopNotice = 'Reached 2.8 MB upload limit.';
							clearTimer();
							mediaRecorder.stop();
						}
					}
				};
				mediaRecorder.onstop = () => {
					clearTimer();
					active = false;
					btn.textContent = 'Start Recording';
					btn.classList.remove('recording');
					if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
					const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
					if (blob.size > MAX_AUDIO_BYTES) {
						setStatus('Recording is too large to upload (max ~2.8 MB / 90s). Please record a shorter clip.');
						return;
					}
					setStatus(stopNotice ? (stopNotice + ' Transcribing...') : 'Transcribing...');
					const reader = new FileReader();
					reader.onloadend = () => {
						const res = String(reader.result || '');
						const b64 = res.includes(',') ? res.split(',')[1] : res;
						vscode.postMessage({ type: 'transcribeAudio', audioBase64: b64, mimeType: blob.type || 'audio/webm' });
					};
					reader.readAsDataURL(blob);
				};
				mediaRecorder.start(200);
				active = true;
				btn.textContent = 'Stop & Transcribe';
				btn.classList.add('recording');
				setStatus('Recording 0:00 / 1:30...');
				elapsedTimer = setInterval(() => {
					elapsedSeconds += 1;
					if (elapsedSeconds >= MAX_RECORDING_SECONDS) {
						stopNotice = 'Reached 90-second recording limit.';
						clearTimer();
						if (mediaRecorder && mediaRecorder.state !== 'inactive') {
							mediaRecorder.stop();
						}
						return;
					}
					setStatus('Recording ' + fmtSec(elapsedSeconds) + ' / 1:30...');
				}, 1000);
			} catch (err) {
				setStatus('Microphone access denied or unavailable.');
			}
		}

		function interruptAgent() {
			try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch {}
			vscode.postMessage({ type: 'interruptAgent' });
			setStatus('Interrupted');
		}

		function insertText() {
			const val = document.getElementById('transcript').value.trim();
			if (val) vscode.postMessage({ type: 'insertTranscript', text: val });
		}

		function sendTurn() {
			const val = document.getElementById('transcript').value.trim();
			if (val) {
				vscode.postMessage({ type: 'sendLiveTurn', text: val });
				document.getElementById('transcript').value = '';
			}
		}

		document.addEventListener('click', (event) => {
			const btn = event.target instanceof Element ? event.target.closest('[data-action]') : null;
			if (!btn) return;
			const action = btn.getAttribute('data-action');
			if (action === 'toggleRecording') void toggleRecording();
			else if (action === 'sendTurn') sendTurn();
			else if (action === 'interruptAgent') interruptAgent();
			else if (action === 'insertText') insertText();
		});
	</script>
</body>
</html>`;
}
