/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { NodalConversationMessage, NodalToolDefinition, NodalToolName } from '../../agent/agentTypes';
import { streamGatewayTurn } from '../../agent/gatewayClient';
import { getProviderKeyManager } from '../../agent/providerKeys';
import { DacdraftAuthService } from '../../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../../cloudConfig';
import { ModelCallRequest, ModelCallResponse, ModelProviderAdapter } from './modelGateway';

/**
 * Production ModelProviderAdapter routing through direct provider keys (when configured)
 * or the existing DACdraft AI Gateway via VS Code SecretStorage (never hard-coded keys).
 */
export class DacdraftGatewayAdapter implements ModelProviderAdapter {
	public readonly id = 'dacdraft-gateway';

	constructor(private readonly authService: DacdraftAuthService) { }

	public async call(request: ModelCallRequest): Promise<ModelCallResponse> {
		const session = this.authService.getSession();
		const hasDirectKey = await getProviderKeyManager()?.hasKeyForModel(request.model);
		if (!session?.token && !hasDirectKey) {
			throw new Error('Not signed in to Nodal and no direct API key is configured for this model. Set a provider key via "Nodal: Set Provider API Keys" or sign in via Settings.');
		}

		const endpoints = getDacdraftCloudEndpoints();
		const cts = new vscode.CancellationTokenSource();
		const cancelSub = request.cancellationToken.onCancellationRequested(() => cts.cancel());

		try {
			const messages: NodalConversationMessage[] = request.messages.map(m => ({
				role: m.role,
				content: m.content,
				toolCalls: m.toolCalls,
				toolResults: m.toolResults?.map(tr => ({
					toolCallId: tr.toolCallId,
					name: tr.name,
					ok: tr.ok,
					output: tr.output,
					error: tr.error
				}))
			}));

			const tools: NodalToolDefinition[] = request.tools.map(t => ({
				name: t.name as NodalToolName,
				description: t.description,
				inputSchema: t.inputSchema
			}));

			const res = await streamGatewayTurn({
				gatewayUrl: endpoints.agentGatewayUrl,
				token: session?.token ?? '',
				model: request.model,
				systemPrompt: request.systemPrompt,
				messages,
				tools,
				workspaceName: request.workspaceName,
				onDelta: text => request.onDelta?.(text),
				onAuthExpired: msg => this.authService.handleSessionExpired(msg),
				cancellationToken: cts.token
			});

			return {
				assistantText: res.assistantText,
				toolCalls: res.toolCalls,
				stopReason: res.stopReason,
				tokensIn: res.usage?.inputTokens ?? 0,
				tokensOut: res.usage?.outputTokens ?? 0,
				creditsUsed: res.creditsUsed
			};
		} finally {
			cancelSub.dispose();
			cts.dispose();
		}
	}
}
