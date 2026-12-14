/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
	HighlightedElementContext,
	NODAL_CORE_TOOLS,
	NodalConversationMessage,
	NodalToolResult
} from './agentTypes';
import { streamGatewayTurn } from './gatewayClient';
import { NodalLocalToolRunner } from './localToolRunner';
import { NodalSafetyWall } from './safetyWall';
import { NodalSnapshotManager } from './snapshotManager';
import { DiagnosisOption, NodalTierCoordinator, ProposedPlanStep, TIER_CLASSIFICATION_PROMPT } from './tierCoordinator';

export interface NodalAgentRunParams {
	readonly prompt: string;
	readonly history: NodalConversationMessage[];
	readonly gatewayUrl: string;
	readonly token: string;
	readonly model: string;
	readonly workspaceRoot: string;
	readonly workspaceName: string;
	readonly stream: vscode.ChatResponseStream;
	readonly cancellationToken: vscode.CancellationToken;
	readonly snapshots: NodalSnapshotManager;
	readonly safetyWall: NodalSafetyWall;
	readonly tierCoordinator: NodalTierCoordinator;
	readonly getHighlightedElement?: () => HighlightedElementContext | null;
	readonly onPreviewRefresh?: (relPath: string) => void;
	readonly shouldInterrupt?: () => boolean;
}

export interface NodalAgentRunResult {
	readonly runId: string;
	readonly modifiedFiles: string[];
	readonly creditsSpent: number;
	readonly creditsRemaining?: number;
	readonly interrupted: boolean;
}

function loadProjectAgentsRules(workspaceRoot: string): string {
	const candidates = [
		path.join(workspaceRoot, 'AGENTS.md'),
		path.join(workspaceRoot, '.nodal', 'AGENTS.md')
	];
	for (const file of candidates) {
		try {
			if (fs.existsSync(file) && fs.statSync(file).isFile()) {
				const content = fs.readFileSync(file, 'utf8').trim();
				if (content) {
					return `\n\nProject AGENTS.md rules:\n${content.slice(0, 6000)}`;
				}
			}
		} catch {
			// Ignore unreadable file
		}
	}
	return '';
}

function buildCoreSystemPrompt(workspaceRoot: string, highlighted: HighlightedElementContext | null): string {
	const base = [
		'You are Nodal Agent, a live AI teammate inside Nodal IDE.',
		'Core rules:',
		'- UI work is your top priority. Backend work is supported when requested.',
		'- Never use emojis anywhere in replies, code comments, or UI copy. Use icons or clean text.',
		'- Never claim you edited or ran something you did not actually execute via tools.',
		'- Every file edit must happen through edit_file or create_file so Nodal snapshots it first.',
		'- Keep narration brief, direct, and honest.',
		'- Always respect the user\'s own design preferences and licences.',
		'',
		TIER_CLASSIFICATION_PROMPT
	].join('\n');

	const projectRules = loadProjectAgentsRules(workspaceRoot);
	const elementHint = highlighted
		? `\n\nCurrently highlighted element in preview:\n${JSON.stringify({
				tagName: highlighted.tagName,
				label: highlighted.label,
				className: highlighted.className,
				domPath: highlighted.domPath,
				sourceFile: highlighted.sourceFile,
				startLine: highlighted.startLine,
				endLine: highlighted.endLine,
				computedStyles: highlighted.computedStyles,
				pageLayoutSummary: highlighted.pageLayoutSummary
			})}`
		: '';

	return `${base}${projectRules}${elementHint}`;
}

/**
 * Milestones A1–A4 Agent Loop:
 * Streams model replies word-by-word, executes local tools with narration and pre-edit snapshots,
 * enforces code-level safety walls (path confinement, approvals, step/credit caps), and checks for
 * interrupts between every step.
 */
export async function runNodalAgentLoop(params: NodalAgentRunParams): Promise<NodalAgentRunResult> {
	const runId = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
	const modifiedFilesSet = new Set<string>();
	let creditsSpent = 0;
	let creditsRemaining: number | undefined;
	let interrupted = false;

	const toolRunner = new NodalLocalToolRunner({
		workspaceRoot: params.workspaceRoot,
		snapshots: params.snapshots,
		safetyWall: params.safetyWall,
		getHighlightedElement: params.getHighlightedElement,
		onNarrate: line => {
			params.stream.progress(line);
		},
		onFileEdited: relPath => {
			modifiedFilesSet.add(relPath);
			params.onPreviewRefresh?.(relPath);
		}
	});

	const highlighted = params.getHighlightedElement?.() ?? null;
	const systemPrompt = buildCoreSystemPrompt(params.workspaceRoot, highlighted);

	const messages: NodalConversationMessage[] = [
		...params.history,
		{
			role: 'user',
			content: params.prompt,
			images: highlighted?.screenshotBase64
				? [{ mimeType: 'image/png', base64Data: highlighted.screenshotBase64 }]
				: undefined
		}
	];

	for (let stepIndex = 0; stepIndex < params.safetyWall.limits.maxSteps; stepIndex++) {
		if (params.cancellationToken.isCancellationRequested || params.shouldInterrupt?.()) {
			interrupted = true;
			params.stream.markdown('\n\nStopped current step to handle your new message.');
			break;
		}

		params.safetyWall.assertWithinRunLimits(stepIndex, creditsSpent);

		const turn = await streamGatewayTurn({
			gatewayUrl: params.gatewayUrl,
			token: params.token,
			model: params.model,
			systemPrompt,
			messages,
			tools: NODAL_CORE_TOOLS,
			workspaceName: params.workspaceName,
			onDelta: text => {
				params.stream.markdown(text);
			},
			cancellationToken: params.cancellationToken
		});

		creditsSpent += turn.creditsUsed;
		if (typeof turn.creditsRemaining === 'number') {
			creditsRemaining = turn.creditsRemaining;
		}

		messages.push({
			role: 'assistant',
			content: turn.assistantText,
			toolCalls: turn.toolCalls.length > 0 ? turn.toolCalls : undefined
		});

		if (turn.toolCalls.length === 0 || turn.stopReason !== 'tool_use') {
			break;
		}

		// Begin a dedicated snapshot for this step before running any mutating tool
		const stepSnapshot = params.snapshots.beginStepSnapshot(
			runId,
			stepIndex + 1,
			`Step ${stepIndex + 1}: ${turn.toolCalls.map(t => t.name).join(', ')}`
		);

		const toolResults: NodalToolResult[] = [];
		let pausedForUserDecision = false;

		for (const call of turn.toolCalls) {
			if (params.cancellationToken.isCancellationRequested || params.shouldInterrupt?.()) {
				interrupted = true;
				break;
			}

			if (call.name === 'propose_plan') {
				const rawSteps = Array.isArray(call.input.steps) ? call.input.steps : [];
				const steps: ProposedPlanStep[] = rawSteps.map((s: unknown) => {
					const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
					return {
						title: String(obj.title ?? 'Step'),
						description: String(obj.description ?? ''),
						affectedFiles: Array.isArray(obj.affectedFiles) ? obj.affectedFiles.map(String) : []
					};
				});
				const plan = params.tierCoordinator.setPendingPlan({
					originalPrompt: params.prompt,
					title: String(call.input.title ?? 'Implementation Plan'),
					summary: String(call.input.summary ?? ''),
					steps
				});
				params.tierCoordinator.renderPlanCard(plan, params.stream);
				pausedForUserDecision = true;
				break;
			}

			if (call.name === 'propose_diagnosis') {
				const rawOptions = Array.isArray(call.input.options) ? call.input.options : [];
				const options: DiagnosisOption[] = rawOptions.map((o: unknown, idx: number) => {
					const obj = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
					return {
						id: String(obj.id ?? `opt_${idx + 1}`),
						title: String(obj.title ?? `Option ${idx + 1}`),
						summary: String(obj.summary ?? ''),
						tradeoffs: String(obj.tradeoffs ?? '')
					};
				});
				const diagnosis = params.tierCoordinator.setPendingDiagnosis({
					originalPrompt: params.prompt,
					rootCause: String(call.input.rootCause ?? 'Unable to determine root cause.'),
					isExternalCause: Boolean(call.input.isExternalCause),
					options
				});
				params.tierCoordinator.renderDiagnosisCard(diagnosis, params.stream);
				pausedForUserDecision = true;
				break;
			}

			const result = await toolRunner.execute(call, stepSnapshot.id);
			toolResults.push(result);

			if (result.ok && result.affectedPath && (call.name === 'edit_file' || call.name === 'create_file' || call.name === 'delete_file')) {
				params.stream.markdown(`\n\n> Updated \`${result.affectedPath}\`\n\n`);
			} else if (!result.ok && result.error) {
				params.stream.markdown(`\n\n> ${result.error}\n\n`);
			}
		}

		if (pausedForUserDecision) {
			break;
		}

		if (interrupted) {
			// Roll back any partial mutations from the interrupted step so disk stays clean
			if (Object.keys(stepSnapshot.files).length > 0) {
				await params.snapshots.restoreSnapshot(stepSnapshot.id, toolRunner.createRestoreHost());
			}
			params.stream.markdown('\n\nStopped current step to handle your new message.');
			break;
		}

		messages.push({
			role: 'tool',
			content: '',
			toolResults
		});
	}

	const modifiedFiles = Array.from(modifiedFilesSet);
	if (modifiedFiles.length > 0) {
		params.snapshots.persistRunSnapshots(params.workspaceRoot, runId);
		params.stream.markdown(`\n\n---\nModified ${modifiedFiles.length} file${modifiedFiles.length === 1 ? '' : 's'}. `);
		params.stream.button({
			command: 'nodal.undoLastRun',
			title: 'Undo Last Run',
			arguments: [runId]
		});
	}

	return {
		runId,
		modifiedFiles,
		creditsSpent,
		creditsRemaining,
		interrupted
	};
}
