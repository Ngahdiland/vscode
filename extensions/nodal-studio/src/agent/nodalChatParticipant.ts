/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { DacdraftAuthService } from '../auth/dacdraftAuth';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { DEFAULT_NODAL_MODEL_ID, getNodalModelById } from '../models/nodalModels';
import { NodalCanvasPanel } from '../views/canvasPanel';
import { NodalConversationMessage } from './agentTypes';
import { runNodalAgentLoop } from './nodalAgentLoop';
import { NodalSafetyWall } from './safetyWall';
import { NodalSnapshotManager } from './snapshotManager';
import { NodalTierCoordinator } from './tierCoordinator';

function extractHistoryMessages(chatContext: vscode.ChatContext): NodalConversationMessage[] {
	const messages: NodalConversationMessage[] = [];
	const recent = chatContext.history.slice(-10);

	for (const turn of recent) {
		if (turn instanceof vscode.ChatRequestTurn) {
			const text = turn.prompt.trim();
			if (text) {
				messages.push({ role: 'user', content: text });
			}
		} else if (turn instanceof vscode.ChatResponseTurn) {
			const parts: string[] = [];
			for (const item of turn.response) {
				if (item instanceof vscode.ChatResponseMarkdownPart) {
					parts.push(item.value.value);
				}
			}
			const combined = parts.join('').trim();
			if (combined) {
				messages.push({ role: 'assistant', content: combined.slice(0, 6000) });
			}
		}
	}

	return messages;
}

/**
 * Registers the native Nodal Agent Chat Participant inside VS Code's built-in
 * right-hand Chat / Sessions UI, preserving the native interface while powering it
 * with Nodal's streaming DACdraft gateway, local tools, snapshots, and safety walls.
 */
export function registerNodalChatParticipant(
	context: vscode.ExtensionContext,
	authService: DacdraftAuthService,
	snapshots: NodalSnapshotManager,
	safetyWall: NodalSafetyWall,
	tierCoordinator: NodalTierCoordinator
): vscode.Disposable {
	// Milestone A5: Track and immediately cancel any in-flight run when a new user message arrives
	let activeRunCounter = 0;
	let activeRunCts: vscode.CancellationTokenSource | null = null;

	const handler: vscode.ChatRequestHandler = async (
		request: vscode.ChatRequest,
		chatContext: vscode.ChatContext,
		stream: vscode.ChatResponseStream,
		token: vscode.CancellationToken
	): Promise<vscode.ChatResult> => {
		const myRunToken = ++activeRunCounter;
		if (activeRunCts) {
			activeRunCts.cancel();
			activeRunCts.dispose();
		}
		const runCts = new vscode.CancellationTokenSource();
		activeRunCts = runCts;
		const outerCancelSub = token.onCancellationRequested(() => runCts.cancel());
		const config = vscode.workspace.getConfiguration('nodal');
		const modelDef = getNodalModelById(config.get<string>('agent.model', DEFAULT_NODAL_MODEL_ID));
		const model = modelDef.id;
		const endpoints = getDacdraftCloudEndpoints();
		const session = authService.getSession();

		if (request.command === 'canvas') {
			await vscode.commands.executeCommand('nodal.openCanvas');
			stream.markdown('Opened **Nodal Visual Canvas**. Use the `Code`, `Split`, and `Preview` icons or enable `Canvas` to edit styles directly on screen.');
			return { metadata: { command: 'canvas' } };
		}

		if (request.command === 'template') {
			await vscode.commands.executeCommand('nodal.openTemplateStore');
			stream.markdown('Opened **Nodal Template Store**. Pick a licence-verified UI design to use in your project.');
			return { metadata: { command: 'template' } };
		}

		if (request.command === 'settings') {
			await vscode.commands.executeCommand('nodal.openSettings');
			stream.markdown('Opened the **Nodal Settings** picker.');
			return { metadata: { command: 'settings' } };
		}

		if (token.isCancellationRequested) {
			return {};
		}

		const prompt = request.prompt.trim();
		if (!prompt) {
			stream.markdown('Describe what you want **Nodal Agent** to build or fix. Use `/plan`, `/canvas`, `/template`, or `/settings` for quick actions.');
			return {};
		}

		if (!session) {
			stream.markdown(
				`### Nodal Agent (${modelDef.label})\n\n` +
				`Sign in to **Nodal** (${endpoints.siteUrl}) to connect your AI credits and run the DACdraft AI Gateway.\n\n`
			);
			stream.button({
				command: 'nodal.signIn',
				title: 'Sign in to Nodal'
			});
			stream.button({
				command: 'nodal.openSettings',
				title: 'Open Nodal Settings'
			});
			return { metadata: { requiresAuth: true } };
		}

		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			stream.markdown('Open a project folder first so Nodal Agent can read and edit files safely inside your workspace.');
			return { metadata: { requiresWorkspace: true } };
		}

		const history = extractHistoryMessages(chatContext);
		const resolved = tierCoordinator.resolvePendingFromPrompt(prompt);
		const fullPrompt = request.command === 'plan'
			? `Create a numbered implementation plan with affected files using propose_plan and wait for approval before editing: ${prompt}`
			: resolved.resolvedPrompt;

		try {
			const result = await runNodalAgentLoop({
				prompt: fullPrompt,
				history,
				gatewayUrl: endpoints.agentGatewayUrl,
				token: session.token,
				model,
				workspaceRoot: workspaceFolder.uri.fsPath,
				workspaceName: workspaceFolder.name,
				stream,
				cancellationToken: runCts.token,
				snapshots,
				safetyWall,
				tierCoordinator,
				getHighlightedElement: () => NodalCanvasPanel.getHighlightedElement(),
				onPreviewRefresh: () => NodalCanvasPanel.refreshPreview(),
				shouldInterrupt: () => myRunToken !== activeRunCounter || runCts.token.isCancellationRequested
			});

			return {
				metadata: {
					runId: result.runId,
					model,
					modifiedFiles: result.modifiedFiles,
					creditsSpent: result.creditsSpent,
					creditsRemaining: result.creditsRemaining
				}
			};
		} catch (error) {
			if (token.isCancellationRequested || myRunToken !== activeRunCounter || runCts.token.isCancellationRequested) {
				stream.markdown('\n\nStopped current step.');
				return {};
			}
			const detail = error instanceof Error ? error.message : String(error);
			stream.markdown(`\n\nUnable to complete request: ${detail}`);
			return { metadata: { error: detail } };
		} finally {
			outerCancelSub.dispose();
			if (activeRunCts === runCts) {
				activeRunCts = null;
			}
			runCts.dispose();
		}
	};

	const participant = vscode.chat.createChatParticipant('nodal.agent', handler);
	participant.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'Nodal_Network_icon.png');
	return participant;
}
