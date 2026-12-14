/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

/**
 * Provides Voice Record (Dictation -> transcribe to chat input before sending)
 * and Live Voice Chat with the Nodal Agent, triggered from the icons placed
 * right alongside the Send button in the native right-hand Chat panel.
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
			if (message.type === 'insertTranscript' && typeof message.text === 'string' && message.text.trim()) {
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
			if (message.type === 'sendLiveTurn' && typeof message.text === 'string' && message.text.trim()) {
				await vscode.commands.executeCommand('workbench.action.chat.open', {
					query: `@nodal ${message.text.trim()}`,
					isPartialQuery: false
				});
			}
		});
	}

	public dispose(): void {
		this.dictatePanel?.dispose();
		this.livePanel?.dispose();
	}
}

function renderVoiceWebview(mode: 'dictate' | 'live'): string {
	const isLive = mode === 'live';
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
	body { font-family: var(--vscode-font-family); background: #0B0F0C; color: #E6EDE8; padding: 20px; margin: 0; }
	.card { background: #121A14; border: 1px solid #1F2A22; border-radius: 10px; padding: 18px; max-width: 520px; }
	h2 { margin: 0 0 6px 0; font-size: 16px; display: flex; align-items: center; gap: 8px; }
	p.desc { color: #8FA396; font-size: 12.5px; line-height: 1.5; margin: 4px 0 14px 0; }
	textarea { width: 100%; min-height: 96px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 10px; font-family: inherit; font-size: 13px; box-sizing: border-box; }
	.row { display: flex; gap: 8px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
	button { display: inline-flex; align-items: center; gap: 6px; background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 8px 14px; font-weight: 600; cursor: pointer; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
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
				? 'Speak directly with the Nodal Agent in real time. Each spoken turn is transcribed and dispatched to your active Nodal chat session.'
				: 'Record your voice and transcribe it into editable text before placing it into the Nodal Agent chat input box to review and send.'}
		</p>
		<textarea id="transcript" placeholder="Transcribed speech will appear here..."></textarea>
		<div class="row">
			<button id="recBtn" onclick="toggleRecognition()">Start Recording</button>
			${isLive
				? '<button class="secondary" onclick="sendTurn()">Send Spoken Turn</button>'
				: '<button class="secondary" onclick="insertText()">Insert into Chat Input</button>'}
			<span id="status" class="status">Idle</span>
		</div>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
		let recognition = null;
		let active = false;

		function setStatus(msg) { document.getElementById('status').textContent = msg; }

		function toggleRecognition() {
			const btn = document.getElementById('recBtn');
			if (active && recognition) {
				recognition.stop();
				return;
			}
			if (!SpeechRecognition) {
				setStatus('Browser speech recognition is unavailable here; type or connect Whisper STT.');
				return;
			}
			recognition = new SpeechRecognition();
			recognition.continuous = ${isLive ? 'true' : 'false'};
			recognition.interimResults = true;
			recognition.onstart = () => {
				active = true;
				btn.textContent = 'Stop Recording';
				btn.classList.add('recording');
				setStatus('Listening...');
			};
			recognition.onresult = (event) => {
				let text = '';
				for (let i = 0; i < event.results.length; i++) {
					text += event.results[i][0].transcript;
				}
				document.getElementById('transcript').value = text.trim();
				if (${isLive ? 'true' : 'false'} && event.results[event.results.length - 1].isFinal && text.trim()) {
					vscode.postMessage({ type: 'sendLiveTurn', text: text.trim() });
					document.getElementById('transcript').value = '';
				}
			};
			recognition.onerror = (e) => { setStatus('Speech error: ' + e.error); };
			recognition.onend = () => {
				active = false;
				btn.textContent = 'Start Recording';
				btn.classList.remove('recording');
				setStatus('Ready');
			};
			recognition.start();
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
	</script>
</body>
</html>`;
}
