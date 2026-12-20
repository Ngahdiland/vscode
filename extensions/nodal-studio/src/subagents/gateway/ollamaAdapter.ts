/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { ModelCallRequest, ModelCallResponse, ModelProviderAdapter } from './modelGateway';

export interface OllamaAdapterOptions {
	readonly baseUrl?: string;
	readonly defaultModel?: string;
}

/**
 * Local-only model adapter for Ollama (Section 12.9 & 19.5).
 * Runs strictly against localhost so nothing leaves the user's machine.
 */
export class OllamaLocalAdapter implements ModelProviderAdapter {
	public readonly id = 'ollama-local';
	public readonly isLocal = true;
	private readonly baseUrl: string;
	private readonly defaultModel: string;

	constructor(options: OllamaAdapterOptions = {}) {
		this.baseUrl = (options.baseUrl ?? 'http://localhost:11434').replace(/\/+$/, '');
		this.defaultModel = options.defaultModel ?? 'qwen2.5-coder:7b';
	}

	public async call(request: ModelCallRequest): Promise<ModelCallResponse> {
		const controller = new AbortController();
		const cancelSub = request.cancellationToken.onCancellationRequested(() => controller.abort());

		try {
			const messages = [
				{ role: 'system', content: request.systemPrompt },
				...request.messages.map(m => ({
					role: m.role === 'tool' ? 'user' : m.role,
					content: m.toolResults ? JSON.stringify(m.toolResults) : m.content
				}))
			];

			const res = await fetch(`${this.baseUrl}/api/chat`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					model: request.model || this.defaultModel,
					messages,
					stream: false
				}),
				signal: controller.signal
			});

			if (!res.ok) {
				throw new Error(`Ollama returned HTTP ${res.status}. Ensure Ollama is running at ${this.baseUrl}.`);
			}

			const data = await res.json() as {
				message?: { content?: string };
				prompt_eval_count?: number;
				eval_count?: number;
			};

			const assistantText = data.message?.content ?? '';
			if (assistantText && request.onDelta) {
				request.onDelta(assistantText);
			}

			return {
				assistantText,
				toolCalls: [],
				stopReason: 'end_turn',
				tokensIn: data.prompt_eval_count ?? 0,
				tokensOut: data.eval_count ?? 0,
				creditsUsed: 0
			};
		} finally {
			cancelSub.dispose();
		}
	}
}
