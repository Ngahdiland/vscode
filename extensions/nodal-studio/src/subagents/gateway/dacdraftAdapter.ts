/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { NodalConversationMessage, NodalToolDefinition, NodalToolName } from '../../agent/agentTypes';
import { streamGatewayTurn } from '../../agent/gatewayClient';
import { DacdraftAuthService } from '../../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../../cloudConfig';
import { ModelCallRequest, ModelCallResponse, ModelProviderAdapter } from './modelGateway';

/**
 * Production ModelProviderAdapter routing every model call through the
 * Nodal website gateway (/api/ai/chat) using the signed-in user's session token.
 */
export class DacdraftGatewayAdapter implements ModelProviderAdapter {
	public readonly id = 'dacdraft-gateway';

	constructor(private readonly authService: DacdraftAuthService) { }

	public async call(request: ModelCallRequest): Promise<ModelCallResponse> {
		const session = this.authService.getSession();
		if (!session?.token) {
			const msg = 'You are not signed in to Nodal. Please sign in to continue.';
			await this.authService.handleSessionExpired(msg);
			throw new Error(msg);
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
