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
import { detectWorkspaceProject } from '../canvas/projectDetector';

const UI_FILE_EXT_RE = /\.(html?|css|scss|sass|jsx|tsx|vue|svelte)$/i;

export function hasUiFiles(files: Iterable<string>): boolean {
	for (const f of files) {
		if (UI_FILE_EXT_RE.test(f)) {
			return true;
		}
	}
	return false;
}

export const STRICT_UI_QUALITY_POLICY = [
	'Strict UI Design & Craft Policy (MANDATORY for all web/UI tasks):',
	'1. Authentic "Clone / Replica" Rule: When the user asks to build a "clone of X" (e.g. "Netflix homepage clone", "Spotify clone", "YouTube clone"), NEVER put the word "Clone", "Mock", "Demo", "Fake", or "Placeholder" anywhere in the logo, page title, header, hero, or visible UI copy. Recreate the authentic visual identity, exact brand aesthetic, layout structure, color palette, typography, hero banner, content rows/cards, and realistic domain titles so it looks indistinguishable from a real production app.',
	'2. Complete Visual Hierarchy: Every page must include a polished navigation header, compelling above-the-fold hero section, structured multi-row/grid content sections, interactive controls (hover states, carousel/row scrolling, search/filter or detail modal where fitting), and a clean footer.',
	'3. Vivid Visuals — Zero Broken Images or Empty Boxes: Never leave broken <img> tags, dead external links, or blank grey rectangles. Use crisp inline SVG wordmarks/icons and rich CSS artwork/posters/gradients or data-URI SVGs so every card and hero looks sharp immediately offline or online.',
	'4. Responsive & Micro-Animations: Include smooth hover transitions, card elevation/zoom, subtle entrance animations, and responsive CSS breakpoints for desktop, tablet, and mobile.',
	'5. Verified Wiring: Ensure every <link rel="stylesheet">, <script src="...">, CSS class name, and JS DOM selector matches the exact files you created.'
].join('\n');

export function buildUiSelfReviewPrompt(modifiedUiFiles: string[]): string {
	return [
		'INTERNAL QUALITY GATE — STRICT UI SELF-REVIEW CHECKLIST:',
		`You just created/edited: ${modifiedUiFiles.join(', ')}.`,
		'Before presenting your final answer to the user, rigorously audit your own code against every item below:',
		'1. Authentic Copy Check: Did you accidentally include the word "Clone", "Demo", "Sample", or "Lorem ipsum" in the visible title, logo, header, or cards? If yes, remove/replace it immediately.',
		'2. Visual & Interactive Polish Check: Does the layout look genuinely production-grade with rich cards/posters/artwork (no empty boxes or broken images), smooth hover animations, interactive controls (e.g. modal/scroll/filter/tabs), and responsive breakpoints?',
		'3. Wiring Check: Do all HTML/CSS/JS file references, IDs, classes, and event listeners match cleanly with zero runtime errors?',
		'If ANY item can be improved so the user does not have to make manual edits, use `read_file` / `edit_file` right now to refine the files. Once every item passes, present your final organized summary.'
	].join('\n');
}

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
	readonly consumeFollowUps?: () => string[];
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

function discoverProjectStack(workspaceRoot: string): string {
	try {
		const pkgPath = path.join(workspaceRoot, 'package.json');
		if (!fs.existsSync(pkgPath)) {
			return '';
		}
		const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
			name?: string;
			scripts?: Record<string, string>;
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};
		const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
		const stack: string[] = [];
		if (deps['next']) { stack.push(`Next.js ${deps['next']}`); }
		if (deps['react']) { stack.push(`React ${deps['react']}`); }
		if (deps['tailwindcss']) { stack.push('Tailwind CSS'); }
		if (deps['typescript']) { stack.push('TypeScript'); }
		if (deps['mongodb'] || deps['mongoose']) { stack.push('MongoDB'); }
		if (deps['prisma'] || deps['@prisma/client']) { stack.push('Prisma'); }
		const routeHints: string[] = [];
		for (const candidate of ['app', 'src/app', 'pages', 'src/pages', 'src/components', 'components']) {
			if (fs.existsSync(path.join(workspaceRoot, candidate))) {
				routeHints.push(candidate);
			}
		}
		const scripts = Object.keys(pkg.scripts ?? {}).slice(0, 8).join(', ');
		return [
			'\n\nProject Discovery (A9):',
			`- Package: ${pkg.name || path.basename(workspaceRoot)}`,
			stack.length ? `- Stack: ${stack.join(', ')}` : '',
			routeHints.length ? `- Key folders: ${routeHints.join(', ')}` : '',
			scripts ? `- Scripts: ${scripts}` : ''
		].filter(Boolean).join('\n');
	} catch {
		return '';
	}
}

function buildCoreSystemPrompt(workspaceRoot: string, highlighted: HighlightedElementContext | null): string {
	const base = [
		'You are Nodal, an expert autonomous AI software engineer and UI designer inside Nodal IDE.',
		'Core Working Principles:',
		'- Always get down to deep, complete execution: when asked to build a page, portfolio, app, or feature, actually create all required files (e.g., index.html, styles.css, script.js or framework files) with rich, thoughtful layout, typography, responsive styling, smooth CSS/JS animations, and real domain content.',
		'- Never stop after only calling list_files or reading files when the user asked you to build or fix something — follow through until the files are written and verified.',
		'- Never use emojis anywhere in replies, code comments, or UI copy. Use crisp inline SVG icons or clean text.',
		'- Strict honesty: never claim you edited a file, ran a command, or verified a build unless you actually executed it via tools and observed the result.',
		'- Every file edit must happen through edit_file or create_file so Nodal snapshots it first for 1-click Undo.',
		'- Keep narration brief, direct, and focused on what you built.',
		'- Classic Organized Final Reply: Whenever you finish creating or editing files, ALWAYS close with a clean, well-structured summary using these exact Markdown sections:',
		'  ### What Was Built',
		'  (1-2 crisp sentences summarizing what you built or changed and how to view/test it.)',
		'  ### Files Changed',
		'  (Concise bullet list with `filename` in backticks explaining what each file does.)',
		'  ### Suggested Next Steps',
		'  (2-3 tailored, high-value ideas the user could ask you to build next for this specific project.)',
		'- Licence & attribution: when using a Template Store item via search_templates/get_template, ALWAYS cite its owner and licence and pause for user approval (via propose_plan) before generating pages from it.',
		'- Research Mode & Citations: use web_search and read_web_page when you need up-to-date docs or library references. Whenever answering technical, database, or research questions, cite official documentation and sources as clickable Markdown links `[Title](https://...)` so the user can open them directly.',
		'- Rich Structured Output: use Markdown tables (`| Col | Col |`) for comparisons/schemas, bullet/numbered lists for steps, and fenced ```chart blocks (`Label: Number` per line) when visualizing metrics or distributions.',
		'',
		STRICT_UI_QUALITY_POLICY,
		'',
		TIER_CLASSIFICATION_PROMPT
	].join('\n');

	const projectRules = loadProjectAgentsRules(workspaceRoot);
	const discovery = discoverProjectStack(workspaceRoot);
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

	return `${base}${discovery}${projectRules}${elementHint}`;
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
	let uiSelfReviewDone = false;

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
			const pendingFollowUps = params.consumeFollowUps?.() ?? [];
			if (pendingFollowUps.length > 0) {
				params.stream.progress('Integrating your follow-up request...');
				messages.push({
					role: 'user',
					content: `USER FOLLOW-UP (priority — address this now and integrate it seamlessly with what you just built):\n${pendingFollowUps.join('\n')}`
				});
				continue;
			}
			// Automatic 1-pass UI Quality Checklist & Self-Review refinement loop
			const uiFiles = Array.from(modifiedFilesSet).filter(f => UI_FILE_EXT_RE.test(f));
			if (
				!uiSelfReviewDone &&
				uiFiles.length > 0 &&
				stepIndex < params.safetyWall.limits.maxSteps - 2
			) {
				uiSelfReviewDone = true;
				params.stream.progress('Running UI quality checklist & refinement pass...');
				messages.push({
					role: 'user',
					content: buildUiSelfReviewPrompt(uiFiles)
				});
				continue;
			}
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
				params.stream.markdown(`\n> Updated \`${result.affectedPath}\`\n`);
			} else if (!result.ok && result.error) {
				params.stream.markdown(`\n> ${result.error}\n`);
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

		const midRunFollowUps = params.consumeFollowUps?.() ?? [];
		if (midRunFollowUps.length > 0) {
			params.stream.progress('Received your follow-up — integrating into active task...');
			messages.push({
				role: 'user',
				content: `USER FOLLOW-UP (priority — handle this immediately and combine it smoothly with your current task, then continue and finish everything):\n${midRunFollowUps.join('\n')}`
			});
		}
	}

	const modifiedFiles = Array.from(modifiedFilesSet);
	if (modifiedFiles.length > 0) {
		params.snapshots.persistRunSnapshots(params.workspaceRoot, runId);

		// Emit a clickable inbuilt Visual Canvas preview button tailored to the project type
		if (!interrupted) {
			const detected = detectWorkspaceProject(params.workspaceRoot);
			const modifiedHtml = modifiedFiles.find(f => /\.html?$/i.test(f));
			if (modifiedHtml || (detected.kind === 'static-html' && detected.entryHtmlFile)) {
				const targetHtml = modifiedHtml || detected.entryHtmlFile!;
				params.stream.button({
					command: 'nodal.openCanvasPreview',
					title: `Open ${targetHtml} in Nodal Browser Preview`,
					arguments: [{ filePath: targetHtml }]
				});
			} else if (detected.kind === 'dev-server' && detected.previewUrl) {
				params.stream.button({
					command: 'nodal.openCanvasPreview',
					title: `Open ${detected.framework} Preview (${detected.previewUrl})`,
					arguments: [{ url: detected.previewUrl }]
				});
			}
		}
	}

	return {
		runId,
		modifiedFiles,
		creditsSpent,
		creditsRemaining,
		interrupted
	};
}
