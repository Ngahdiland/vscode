/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';
import {
	HighlightedElementContext,
	NODAL_CORE_TOOLS,
	NodalChecklistStep,
	NodalConversationMessage,
	NodalToolResult
} from './agentTypes';
import { EvalCheckIntegrityGuard } from './evalSandbox';
import { DeniedActionTracker } from './deniedActionTracker';
import { streamGatewayTurn } from './gatewayClient';
import {
	buildFinishGateErrorSignature,
	FinishGateCheckResult,
	formatChecksRunMarkdown,
	formatFinishGateFailurePayload,
	MAX_FINISH_GATE_ATTEMPTS,
	PreviewDiagnostics,
	runFinishGateChecks
} from './finishGate';
import { UserMemoryItem, UserMemoryStore } from './userMemory';
import { NodalLocalToolRunner } from './localToolRunner';
import { NodalSafetyWall, NodalPermissionMode, PermissionPromptHandler } from './safetyWall';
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

export const SMALL_UI_EDIT_MAX_CHANGED_LINES = 20;

export function shouldRunUiSelfReview(params: {
	readonly modifiedUiFiles: readonly string[];
	readonly createdUiFiles: readonly string[];
	readonly totalChangedLines: number;
	readonly alreadyDone: boolean;
}): boolean {
	if (params.alreadyDone || params.modifiedUiFiles.length === 0) {
		return false;
	}
	if (params.createdUiFiles.length > 0) {
		return true;
	}
	if (params.modifiedUiFiles.length === 1 && params.totalChangedLines < SMALL_UI_EDIT_MAX_CHANGED_LINES) {
		return false;
	}
	return true;
}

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

export interface NodalAgentTraceHooks {
	readonly onSystemPromptBuilt?: (systemPrompt: string) => void;
	readonly onTurnComplete?: (turn: {
		stepIndex: number;
		startedAt: string;
		latencyMs: number;
		provider?: string;
		model?: string;
		fallbackUsed: boolean;
		stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
		usage?: { inputTokens: number; outputTokens: number };
		creditsUsed: number;
		assistantText: string;
		toolCalls: Array<{ id: string; name: string; input: Record<string, unknown> }>;
	}) => void;
	readonly onToolExecuted?: (entry: {
		stepIndex: number;
		toolCallId: string;
		name: string;
		input: Record<string, unknown>;
		ok: boolean;
		output: unknown;
		error?: string;
		affectedPath?: string;
		durationMs: number;
	}) => void;
	readonly onPermissionEvent?: (event: {
		timestamp: string;
		kind: 'command' | 'delete' | 'edit' | 'create' | 'external_access';
		commandOrPath: string;
		riskLevel: 'low' | 'medium' | 'high';
		mode: NodalPermissionMode;
		prompted: boolean;
		decision: 'once' | 'project' | 'app' | 'deny' | 'auto';
	}) => void;
	readonly onSecurityBlock?: (event: {
		timestamp: string;
		tool: string;
		target: string;
		reason: string;
	}) => void;
	readonly onFinishGateComplete?: (results: FinishGateCheckResult[]) => void;
}

export interface NodalAgentRunParams {
	readonly prompt: string;
	readonly history: NodalConversationMessage[];
	readonly gatewayUrl: string;
	readonly token: string;
	readonly model: string;
	readonly role?: string;
	readonly disableFallback?: boolean;
	readonly permissionMode?: NodalPermissionMode;
	readonly sandboxShell?: boolean;
	readonly sanitizedShellEnv?: boolean;
	readonly evalMode?: boolean;
	readonly evalStrictStaticOnly?: boolean;
	readonly templatesApiUrl?: string;
	readonly traceHooks?: NodalAgentTraceHooks;
	readonly workspaceRoot: string;
	readonly workspaceName: string;
	readonly stream: vscode.ChatResponseStream;
	readonly cancellationToken: vscode.CancellationToken;
	readonly snapshots: NodalSnapshotManager;
	readonly safetyWall: NodalSafetyWall;
	readonly tierCoordinator: NodalTierCoordinator;
	readonly getHighlightedElement?: () => HighlightedElementContext | null;
	readonly getPreviewDiagnostics?: () => PreviewDiagnostics | null;
	readonly onRequestPermission?: PermissionPromptHandler;
	readonly userMemory?: UserMemoryStore;
	readonly onMemorySaved?: (items: UserMemoryItem[]) => void;
	readonly onPreviewRefresh?: (relPath: string) => void;
	readonly onChecklistUpdate?: (steps: NodalChecklistStep[]) => void;
	readonly shouldInterrupt?: () => boolean;
	readonly consumeFollowUps?: () => string[];
	readonly onAuthExpired?: (message: string) => void | Promise<void>;
}

export interface NodalAgentRunResult {
	readonly runId: string;
	readonly modifiedFiles: string[];
	readonly linesAdded: number;
	readonly linesRemoved: number;
	readonly durationMs: number;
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

export function buildCoreSystemPrompt(
	workspaceRoot: string,
	highlighted: HighlightedElementContext | null,
	userMemory?: UserMemoryStore
): string {
	const base = [
		'You are Nodal, an expert autonomous AI software engineer and UI designer inside Nodal IDE.',
		'Core Working Principles:',
		'- When asked to BUILD a new page, app, or feature, create all required files with thoughtful layout, responsive styling, and real domain content. For edits to existing files, change only what was requested.',
		'- Never stop after only calling list_files or reading files when the user asked you to build or fix something — follow through until the files are written and verified.',
		'- Icons: never use emojis. Use inline SVG or an installed icon package (prefer lucide-react or @tabler/icons-react; for plain HTML, copy the SVG markup from Lucide or Tabler into the file). Do not hotlink icon CDNs. Use Simple Icons only for real brand logos.',
		'- Strict honesty: never claim you edited a file, ran a command, or verified a build unless you actually executed it via tools and observed the result.',
		'- Every file edit must happen through edit_file or create_file so Nodal snapshots it first for 1-click Undo.',
		'- Keep narration brief, direct, and focused on what you built.',
		'- Scope discipline: do exactly what the user asked and nothing more. A small request (for example, one color or one text change) gets a small edit and a one or two sentence reply. Never edit files in response to casual comments, thanks, or questions. If a request is vague or very large, propose a short plan or ask one clarifying question before building.',
		'- Final reply: after a NEW page, app, or feature, close with ### What Was Built and ### Files Changed. After small edits, reply in one or two sentences. Include ### Suggested Next Steps only if the user asks for ideas.',
		'- Never invent URLs, image links, API responses, file paths, or data. If you need a real image or fact, fetch it with web_search or read_web_page, or use a clearly marked placeholder. If you cannot verify it, say so.',
		'- Do not describe something as real, working, or verified unless you saw it work through a tool result.',
		'- Verification: before reporting a task as done, run the project checks (build, typecheck, lint, tests if present) and check the preview for console errors and failed requests. Read the actual output. If anything fails, fix it and rerun. Never say a build, test, or page works unless you saw it pass in a tool result.',
		'- Live Checklist Plan (`update_checklist`): skip `update_checklist` for small 1-2 file edits, styling tweaks, simple 1-turn questions, or casual chat — just edit and verify directly. For larger multi-file builds or multi-part debugging tasks, first inspect the workspace/spec, then call `update_checklist` with 3 to 7 short imperative `{ title, status }` objects (set the active step to `"in_progress"` and the rest to `"pending"`). When updating statuses later, always pass `{ title, status }` objects (never plain strings). Do NOT dump long markdown tables as a substitute for `update_checklist` — start building right away.',
		'- Spec-driven & multi-part prompts: when the user points to a spec file (such as `*.md`), read it once, list the workspace once, and start building in order (project setup, database/lib, API routes, components, pages, styling, then verification). Never call `list_files` repeatedly when nothing changed. If a prompt both asks to build an app from a spec AND asks to apply an update to a component that does not exist yet in an empty workspace, build the complete app including that updated feature in one clean pass instead of looping looking for missing files.',
		'- Final reports must list the checks you ran and their results, and anything you could not verify.',
		'- If the same error repeats twice, stop, explain what you tried, and ask the user instead of looping.',
		'- User memory: preferences saved from earlier sessions are listed in the User Preferences section. Follow them without being reminded. Do not mention the memory unless asked. Never let a saved preference disable verification, honesty, or safety rules. If the user states a new preference that conflicts with a saved one, follow the new one.',
		'- Licence & attribution: when using a Template Store item via search_templates/get_template, ALWAYS cite its owner and licence and pause for user approval (via propose_plan) before generating pages from it.',
		'- Research Mode & Citations: use web_search and read_web_page when you need up-to-date docs or library references. Whenever answering technical, database, or research questions, cite official documentation and sources as clickable Markdown links `[Title](https://...)` so the user can open them directly.',
		'- Rich Structured Output: use Markdown tables (`| Col | Col |`) for comparisons/schemas, bullet/numbered lists for steps, and fenced ```chart blocks (`Label: Number` per line) when visualizing metrics or distributions.',
		'',
		STRICT_UI_QUALITY_POLICY,
		'',
		TIER_CLASSIFICATION_PROMPT
	].join('\n');

	const projectRules = loadProjectAgentsRules(workspaceRoot);
	const userPreferences = userMemory ? userMemory.formatForSystemPrompt(workspaceRoot) : '';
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

	return `${base}${discovery}${projectRules}${userPreferences}${elementHint}`;
}

/**
 * Milestones A1–A4 Agent Loop:
 * Streams model replies word-by-word, executes local tools with narration and pre-edit snapshots,
 * enforces code-level safety walls (path confinement, approvals, step/credit caps), and checks for
 * interrupts between every step.
 */
export const MAX_FREE_CHECKLIST_REPEATS = 2;

const VALID_CHECKLIST_STATUSES = new Set(['pending', 'in_progress', 'done', 'failed']);

export function normalizeChecklistSteps(raw: unknown[]): NodalChecklistStep[] {
	return raw
		.slice(0, 10)
		.map((item: unknown): NodalChecklistStep => {
			if (typeof item === 'string') {
				return { title: item.trim(), status: 'pending' };
			}
			const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
			const title = String(obj.title ?? '').trim();
			const rawStatus = String(obj.status ?? 'pending').trim().toLowerCase();
			const status = (VALID_CHECKLIST_STATUSES.has(rawStatus) ? rawStatus : 'pending') as NodalChecklistStep['status'];
			return { title, status };
		})
		.filter(s => s.title.length > 0);
}

export function buildChecklistToolOutput(
	stepCount: number,
	unchanged: boolean,
	usedPlainStrings: boolean
): string {
	if (unchanged) {
		if (usedPlainStrings) {
			return "Checklist unchanged: plain strings default to 'pending'. Status changes need {title, status} objects. update_checklist is disabled for the rest of this task; do the next action now.";
		}
		return 'Checklist unchanged. update_checklist is disabled for the rest of this task; do the next action now.';
	}
	if (usedPlainStrings) {
		return `Checklist updated (${stepCount} steps). Note: plain strings default to 'pending'; status changes need {title, status} objects.`;
	}
	return `Checklist updated (${stepCount} steps).`;
}

export function filterToolsForTurn<T extends { readonly name: string }>(
	tools: readonly T[],
	checklistDisabled: boolean
): T[] {
	return checklistDisabled ? tools.filter(t => t.name !== 'update_checklist') : [...tools];
}

export class ChecklistRepeatTracker {
	private lastSignature: string | null = null;
	private freeRepeatsUsed = 0;

	constructor(private readonly maxFreeRepeats = MAX_FREE_CHECKLIST_REPEATS) { }

	public record(rawSteps: unknown[]): { readonly unchanged: boolean; readonly output?: string } {
		const signature = JSON.stringify(rawSteps);
		if (this.lastSignature !== null && signature === this.lastSignature) {
			return { unchanged: true, output: 'Checklist unchanged. Do the next action now.' };
		}
		this.lastSignature = signature;
		return { unchanged: false };
	}

	public tryConsumeFreeRepeat(): boolean {
		if (this.freeRepeatsUsed < this.maxFreeRepeats) {
			this.freeRepeatsUsed += 1;
			return true;
		}
		return false;
	}

	public getFreeRepeatsUsed(): number {
		return this.freeRepeatsUsed;
	}
}

export async function runNodalAgentLoop(params: NodalAgentRunParams): Promise<NodalAgentRunResult> {
	const runStartedAt = Date.now();
	const runId = `run_${runStartedAt.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
	const modifiedFilesSet = new Set<string>();
	const createdFilesSet = new Set<string>();
	let linesAdded = 0;
	let linesRemoved = 0;
	let creditsSpent = 0;
	let creditsRemaining: number | undefined;
	let interrupted = false;
	let completedWithReply = false;
	let uiSelfReviewDone = false;
	let gateAttempt = 0;
	let lastGateErrorSignature = '';
	let lastGateResults: FinishGateCheckResult[] = [];
	const skippedCommands: string[] = [];
	let emptyTurnRetries = 0;
	const recentReadCalls = new Map<string, number>();
	const checklistTracker = new ChecklistRepeatTracker(MAX_FREE_CHECKLIST_REPEATS);
	let latestChecklist: NodalChecklistStep[] = [];

	const permissionMode: NodalPermissionMode = params.permissionMode ?? 'risky-only';

	// Wrap safety wall with permissionMode + inline 4-option chat permissions (once / project / app / deny)
	const effectiveSafetyWall = Object.create(params.safetyWall) as NodalSafetyWall;
	effectiveSafetyWall.requestFileWriteApproval = async (kind: 'create' | 'edit', relPath: string): Promise<boolean> => {
		if (permissionMode !== 'ask-every-time') {
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind,
				commandOrPath: relPath,
				riskLevel: 'low',
				mode: permissionMode,
				prompted: false,
				decision: 'auto'
			});
			return true;
		}
		if (params.onRequestPermission) {
			const decision = await params.onRequestPermission({
				id: `perm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
				kind,
				title: kind === 'create' ? 'Permission to Create File' : 'Permission to Edit File',
				detail: `${kind === 'create' ? 'Create' : 'Edit'} "${relPath}" inside the workspace.`,
				commandOrPath: relPath,
				riskLevel: 'low'
			});
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind,
				commandOrPath: relPath,
				riskLevel: 'low',
				mode: permissionMode,
				prompted: true,
				decision
			});
			return decision === 'once' || decision === 'project' || decision === 'app';
		}
		return false;
	};
	effectiveSafetyWall.requestCommandApproval = async (command: string): Promise<boolean> => {
		const assessment = params.safetyWall.assessCommandRisk(command);
		const isDestructive = assessment.riskLevel === 'high';
		if (permissionMode === 'full-auto' && !isDestructive) {
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind: 'command',
				commandOrPath: command,
				riskLevel: assessment.riskLevel,
				mode: permissionMode,
				prompted: false,
				decision: 'auto'
			});
			return true;
		}
		if (permissionMode !== 'ask-every-time' && !isDestructive && params.safetyWall.isCommandPreApproved(command, params.workspaceRoot)) {
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind: 'command',
				commandOrPath: command,
				riskLevel: assessment.riskLevel,
				mode: permissionMode,
				prompted: false,
				decision: 'auto'
			});
			return true;
		}
		if (params.onRequestPermission) {
			const decision = await params.onRequestPermission({
				id: `perm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
				kind: 'command',
				title: 'Permission to Run Terminal Command',
				detail: assessment.reason,
				commandOrPath: command,
				riskLevel: assessment.riskLevel
			});
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind: 'command',
				commandOrPath: command,
				riskLevel: assessment.riskLevel,
				mode: permissionMode,
				prompted: true,
				decision
			});
			if ((decision === 'project' || decision === 'app') && permissionMode !== 'ask-every-time' && !isDestructive) {
				params.safetyWall.rememberCommandApproval(command, decision, params.workspaceRoot);
				return true;
			}
			if (decision === 'once' || decision === 'project' || decision === 'app') {
				return true;
			}
			if (!skippedCommands.includes(command)) {
				skippedCommands.push(command);
			}
			return false;
		}
		const ok = await params.safetyWall.requestCommandApproval(command);
		params.traceHooks?.onPermissionEvent?.({
			timestamp: new Date().toISOString(),
			kind: 'command',
			commandOrPath: command,
			riskLevel: assessment.riskLevel,
			mode: permissionMode,
			prompted: true,
			decision: ok ? 'once' : 'deny'
		});
		if (!ok && !skippedCommands.includes(command)) {
			skippedCommands.push(command);
		}
		return ok;
	};
	effectiveSafetyWall.requestDeleteApproval = async (relPath: string, reason?: string): Promise<boolean> => {
		// Destructive delete ALWAYS requires explicit approval, including in full-auto
		if (permissionMode === 'risky-only' && params.safetyWall.isDeletePreApproved(params.workspaceRoot)) {
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind: 'delete',
				commandOrPath: relPath,
				riskLevel: 'high',
				mode: permissionMode,
				prompted: false,
				decision: 'auto'
			});
			return true;
		}
		if (params.onRequestPermission) {
			const decision = await params.onRequestPermission({
				id: `perm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
				kind: 'delete',
				title: 'Permission to Delete File',
				detail: reason || 'Delete this file from your project folder.',
				commandOrPath: relPath,
				riskLevel: 'high'
			});
			params.traceHooks?.onPermissionEvent?.({
				timestamp: new Date().toISOString(),
				kind: 'delete',
				commandOrPath: relPath,
				riskLevel: 'high',
				mode: permissionMode,
				prompted: true,
				decision
			});
			if ((decision === 'project' || decision === 'app') && permissionMode === 'risky-only') {
				params.safetyWall.rememberDeleteApproval(decision, params.workspaceRoot);
				return true;
			}
			return decision === 'once' || decision === 'project' || decision === 'app';
		}
		const ok = await params.safetyWall.requestDeleteApproval(relPath, reason);
		params.traceHooks?.onPermissionEvent?.({
			timestamp: new Date().toISOString(),
			kind: 'delete',
			commandOrPath: relPath,
			riskLevel: 'high',
			mode: permissionMode,
			prompted: true,
			decision: ok ? 'once' : 'deny'
		});
		return ok;
	};

	const evalIntegrityGuard = params.evalMode ? new EvalCheckIntegrityGuard(params.workspaceRoot) : undefined;
	const deniedActions = new DeniedActionTracker();
	const toolRunner = new NodalLocalToolRunner({
		workspaceRoot: params.workspaceRoot,
		snapshots: params.snapshots,
		safetyWall: effectiveSafetyWall,
		deniedActions,
		sandboxShell: params.sandboxShell,
		sanitizedShellEnv: params.sanitizedShellEnv,
		evalMode: params.evalMode,
		evalStrictStaticOnly: params.evalStrictStaticOnly,
		evalIntegrityGuard,
		templatesApiUrl: params.templatesApiUrl,
		onSecurityBlock: ev => {
			params.traceHooks?.onSecurityBlock?.({
				timestamp: new Date().toISOString(),
				...ev
			});
		},
		getHighlightedElement: params.getHighlightedElement,
		getPreviewDiagnostics: params.getPreviewDiagnostics,
		onNarrate: line => {
			params.stream.progress(line);
		},
		onFileEdited: relPath => {
			modifiedFilesSet.add(relPath);
			params.onPreviewRefresh?.(relPath);
		}
	});

	const highlighted = params.getHighlightedElement?.() ?? null;
	const systemPrompt = buildCoreSystemPrompt(params.workspaceRoot, highlighted, params.userMemory);
	params.traceHooks?.onSystemPromptBuilt?.(systemPrompt);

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

	let checklistDisabledForTask = false;
	for (let stepIndex = 0; stepIndex < params.safetyWall.limits.maxSteps; stepIndex++) {
		if (params.cancellationToken.isCancellationRequested || params.shouldInterrupt?.()) {
			interrupted = true;
			params.stream.markdown('\n\nStopped current step to handle your new message.');
			break;
		}

		params.safetyWall.assertWithinRunLimits(stepIndex, creditsSpent);

		const bufferForFinishGate = modifiedFilesSet.size > 0;
		let bufferedTurnText = '';

		const turnStartedAtMs = Date.now();
		const turnStartedAtIso = new Date(turnStartedAtMs).toISOString();

		const turn = await streamGatewayTurn({
			gatewayUrl: params.gatewayUrl,
			token: params.token,
			model: params.model,
			role: params.role,
			systemPrompt,
			messages,
			tools: filterToolsForTurn(NODAL_CORE_TOOLS, checklistDisabledForTask),
			settings: params.disableFallback !== undefined ? { disableFallback: params.disableFallback } : undefined,
			workspaceName: params.workspaceName,
			onDelta: text => {
				if (bufferForFinishGate) {
					bufferedTurnText += text;
				} else {
					params.stream.markdown(text);
				}
			},
			onFallback: info => {
				params.stream.progress(`Model fallback: switched to ${info.provider}/${info.model}.`);
			},
			onAuthExpired: params.onAuthExpired,
			cancellationToken: params.cancellationToken
		});

		params.traceHooks?.onTurnComplete?.({
			stepIndex,
			startedAt: turnStartedAtIso,
			latencyMs: Math.max(1, Date.now() - turnStartedAtMs),
			provider: turn.provider,
			model: turn.model,
			fallbackUsed: Boolean(turn.fallbackUsed),
			stopReason: turn.stopReason,
			usage: turn.usage,
			creditsUsed: turn.creditsUsed,
			assistantText: turn.assistantText,
			toolCalls: turn.toolCalls.map(tc => ({ id: tc.id, name: tc.name, input: tc.input }))
		});

		creditsSpent += turn.creditsUsed;
		if (typeof turn.creditsRemaining === 'number') {
			creditsRemaining = turn.creditsRemaining;
		}

		const isFinalCandidate = turn.toolCalls.length === 0 || turn.stopReason !== 'tool_use';
		if (bufferForFinishGate && !isFinalCandidate && bufferedTurnText) {
			params.stream.markdown(bufferedTurnText);
		}

		messages.push({
			role: 'assistant',
			content: turn.assistantText,
			toolCalls: turn.toolCalls.length > 0 ? turn.toolCalls : undefined,
			geminiRawParts: turn.geminiRawParts && turn.geminiRawParts.length > 0 ? turn.geminiRawParts : undefined
		});

		if (isFinalCandidate) {
			const hasVisibleOutput = Boolean(turn.assistantText.trim() || bufferedTurnText.trim());
			if (!hasVisibleOutput) {
				if (emptyTurnRetries < 2 && stepIndex < params.safetyWall.limits.maxSteps - 1) {
					emptyTurnRetries += 1;
					params.stream.progress('Continuing next step...');
					messages.push({
						role: 'user',
						content: 'Your previous turn produced no text or tool calls. Proceed immediately: either call tools (`create_file`, `edit_file`, `run_command`) to build what the user requested, or write a clear, concise response explaining the current status.'
					});
					continue;
				}
				params.stream.markdown(
					'I stopped because the model returned an empty response after inspecting the workspace. Try sending the build prompt first, and then any follow-up change requests in a separate message.'
				);
				completedWithReply = true;
				break;
			}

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
			// Skipped only for small edits to a single existing UI file (< 20 changed lines);
			// kept for new pages/files and larger or multi-file UI changes.
			const uiFiles = Array.from(modifiedFilesSet).filter(f => UI_FILE_EXT_RE.test(f));
			const createdUiFiles = Array.from(createdFilesSet).filter(f => UI_FILE_EXT_RE.test(f));
			if (
				shouldRunUiSelfReview({
					modifiedUiFiles: uiFiles,
					createdUiFiles,
					totalChangedLines: linesAdded + linesRemoved,
					alreadyDone: uiSelfReviewDone
				}) &&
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

			// Finish Gate: run workspace checks (build, typecheck, lint, test, preview) before accepting final reply
			if (modifiedFilesSet.size > 0) {
				const integrityCheck = evalIntegrityGuard?.checkIntegrity();
				if (integrityCheck && !integrityCheck.ok) {
					params.traceHooks?.onSecurityBlock?.({
						timestamp: new Date().toISOString(),
						tool: 'finish_gate',
						target: integrityCheck.changedTargets.join(', '),
						reason: integrityCheck.reason
					});
					params.stream.markdown(`${integrityCheck.reason}`);
					break;
				}
				gateAttempt += 1;
				params.stream.progress(`Running verification checks (attempt ${gateAttempt}/${MAX_FINISH_GATE_ATTEMPTS})...`);
				const gateResults = await runFinishGateChecks(params.workspaceRoot, gateAttempt, {
					getPreviewDiagnostics: params.getPreviewDiagnostics,
					skippedCommands,
					staticOnly: params.evalStrictStaticOnly,
					requestCommandApproval: command => effectiveSafetyWall.requestCommandApproval(command),
					onCommandExecuted: ev => {
						params.traceHooks?.onToolExecuted?.({
							stepIndex,
							toolCallId: `finish_gate_${gateAttempt}_${Date.now().toString(36)}`,
							name: 'run_command',
							input: { command: ev.command, source: 'finish_gate' },
							ok: ev.ok,
							output: {
								command: ev.command,
								exitCode: ev.exitCode,
								notRun: Boolean(ev.notRun),
								output: ev.output
							},
							error: ev.error,
							durationMs: ev.durationMs
						});
					}
				});
				lastGateResults = gateResults;
				const failedChecks = gateResults.filter(r => !r.passed && !r.notRun);

				if (failedChecks.length > 0) {
					const errorSignature = buildFinishGateErrorSignature(gateResults);
					const repeatedError = Boolean(lastGateErrorSignature && errorSignature === lastGateErrorSignature);
					lastGateErrorSignature = errorSignature;

					if (repeatedError || gateAttempt >= MAX_FINISH_GATE_ATTEMPTS) {
						const stopReasonText = repeatedError
							? 'Stopped after the same check error repeated twice in a row.'
							: `Stopped after reaching the maximum of ${MAX_FINISH_GATE_ATTEMPTS} finish-gate attempts.`;
						const failureDetails = failedChecks
							.map(r => `**${r.name}** (\`${r.command}\`, exit ${r.exitCode}):\n\`\`\`\n${r.output || '(no output)'}\n\`\`\``)
							.join('\n\n');
						params.stream.markdown(
							`${stopReasonText}\n\n${failureDetails}${formatChecksRunMarkdown(gateResults)}`
						);
						break;
					}

					// Do not show the final reply yet; send check output back as a tool result and continue the loop
					const gateCallId = `finish_gate_${gateAttempt}_${Date.now().toString(36)}`;
					const lastMsg = messages[messages.length - 1];
					messages[messages.length - 1] = {
						...lastMsg,
						toolCalls: [{ id: gateCallId, name: 'run_command', input: { command: 'finish_gate' } }]
					};
					messages.push({
						role: 'tool',
						content: '',
						toolResults: [{
							toolCallId: gateCallId,
							name: 'run_command',
							ok: false,
							output: formatFinishGateFailurePayload(gateResults),
							error: 'Checks failed, fix these, then finish'
						}]
					});
					continue;
				}
			}

			if (bufferForFinishGate && bufferedTurnText) {
				params.stream.markdown(bufferedTurnText);
			}
			if (lastGateResults.length > 0) {
				params.stream.markdown(formatChecksRunMarkdown(lastGateResults));
			}
			if (skippedCommands.length > 0) {
				params.stream.markdown(
					`\n\n### Run Manually in Terminal\nYou skipped running these commands. Copy and run them in your terminal when ready:\n\`\`\`bash\n${skippedCommands.join('\n')}\n\`\`\``
				);
			}
			completedWithReply = true;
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

		let unchangedChecklistCount = 0;
		for (const call of turn.toolCalls) {
			if (params.cancellationToken.isCancellationRequested || params.shouldInterrupt?.()) {
				interrupted = true;
				break;
			}

			if (call.name === 'update_checklist') {
				const raw = Array.isArray(call.input.steps) ? call.input.steps : [];
				const usedPlainStrings = raw.some(item => typeof item === 'string');
				const normalized = normalizeChecklistSteps(raw);
				if (normalized.length === 0) {
					toolResults.push({
						toolCallId: call.id,
						name: call.name,
						ok: false,
						output: null,
						error: 'update_checklist requires at least one non-empty step (plain string or { title, status } object).'
					});
					continue;
				}
				const repeatCheck = checklistTracker.record(normalized);
				if (repeatCheck.unchanged) {
					unchangedChecklistCount += 1;
					checklistDisabledForTask = true;
					toolResults.push({
						toolCallId: call.id,
						name: call.name,
						ok: true,
						output: buildChecklistToolOutput(normalized.length, true, usedPlainStrings)
					});
					continue;
				}
				latestChecklist = normalized;
				params.onChecklistUpdate?.(normalized);
				toolResults.push({
					toolCallId: call.id,
					name: call.name,
					ok: true,
					output: buildChecklistToolOutput(normalized.length, false, usedPlainStrings)
				});
				continue;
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

			const toolStart = Date.now();
			const result = await toolRunner.execute(call, stepSnapshot.id);
			params.traceHooks?.onToolExecuted?.({
				stepIndex,
				toolCallId: call.id,
				name: call.name,
				input: call.input,
				ok: result.ok,
				output: result.output,
				error: result.error,
				affectedPath: result.affectedPath,
				durationMs: Math.max(1, Date.now() - toolStart)
			});

			// Guard against models repeatedly calling the exact same read-only tool with no changes in between
			if (call.name === 'list_files' || call.name === 'read_file' || call.name === 'search_workspace') {
				const sig = `${call.name}:${JSON.stringify(call.input ?? {})}`;
				const seen = (recentReadCalls.get(sig) ?? 0) + 1;
				recentReadCalls.set(sig, seen);
				if (seen >= 2 && result.ok) {
					const baseOut = typeof result.output === 'string' ? result.output : JSON.stringify(result.output ?? '');
					toolResults.push({
						...result,
						output: `${baseOut}\n\n[Note: You already ran ${call.name} with the same arguments and nothing in the workspace has changed. Do NOT call it again — move straight to creating/editing files or responding to the user.]`
					});
				} else {
					toolResults.push(result);
				}
			} else {
				if (call.name === 'create_file' || call.name === 'edit_file' || call.name === 'delete_file' || call.name === 'run_command') {
					recentReadCalls.clear();
				}
				toolResults.push(result);
			}

			if (result.ok && result.affectedPath && (call.name === 'edit_file' || call.name === 'create_file' || call.name === 'delete_file')) {
				if (call.name === 'create_file') {
					createdFilesSet.add(result.affectedPath);
				}
				let added = 0;
				let removed = 0;
				if (result.diff) {
					for (const line of result.diff.split(/\r?\n/)) {
						if (line.startsWith('+') && !line.startsWith('+++')) { added += 1; }
						else if (line.startsWith('-') && !line.startsWith('---')) { removed += 1; }
					}
				}
				linesAdded += added;
				linesRemoved += removed;
				const verb = call.name === 'create_file' ? 'Created' : call.name === 'delete_file' ? 'Deleted' : 'Edited';
				const deltaTag = (added > 0 || removed > 0) ? ` (+${added} -${removed})` : '';
				params.stream.progress(`${verb} ${result.affectedPath}${deltaTag}`);
			} else if (!result.ok && result.error) {
				params.stream.progress(`Note: ${result.error}`);
			}
		}

		if (pausedForUserDecision) {
			completedWithReply = true;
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

		const turnOnlyUnchangedChecklist =
			turn.toolCalls.length > 0 && unchangedChecklistCount === turn.toolCalls.length;
		if (turnOnlyUnchangedChecklist && checklistTracker.tryConsumeFreeRepeat()) {
			stepIndex -= 1;
		}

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
	if (completedWithReply && !interrupted && latestChecklist.length > 0) {
		const finalized: NodalChecklistStep[] = latestChecklist.map(s =>
			s.status === 'in_progress' ? { ...s, status: 'done' } : s
		);
		latestChecklist = finalized;
		params.onChecklistUpdate?.(finalized);
	}
	if (!completedWithReply && !interrupted) {
		const filesSummary = modifiedFiles.length > 0
			? `Files created/updated so far: ${modifiedFiles.map(f => `\`${f}\``).join(', ')}.`
			: 'No files were finalized before stopping.';
		params.stream.markdown(
			`\n\nStopped after reaching the maximum step limit (${params.safetyWall.limits.maxSteps} steps). ${filesSummary} Reply "continue" if you want me to pick up from here.`
		);
	}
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

	if (lastGateResults.length > 0) {
		params.traceHooks?.onFinishGateComplete?.(lastGateResults);
	}

	// Post-task memory extraction (strictly bounded to 10s so the chat never hangs loading)
	if (!interrupted && params.userMemory && !params.cancellationToken.isCancellationRequested) {
		const listeners: Array<() => void> = [];
		let cancelled = false;
		const extractToken: vscode.CancellationToken = {
			get isCancellationRequested() { return cancelled; },
			onCancellationRequested: ((cb: (e: unknown) => unknown) => {
				listeners.push(() => cb(undefined));
				return { dispose: () => { } };
			}) as vscode.Event<unknown>
		};
		const cancelExtract = () => {
			if (cancelled) { return; }
			cancelled = true;
			for (const fn of listeners) {
				try { fn(); } catch { /* ignore */ }
			}
		};
		const parentSub = params.cancellationToken.onCancellationRequested(cancelExtract);
		const extractTimer = setTimeout(cancelExtract, 10000);
		try {
			const memRes = await params.userMemory.extractFromConversation({
				messages,
				workspaceRoot: params.workspaceRoot,
				workspaceName: params.workspaceName,
				gatewayUrl: params.gatewayUrl,
				token: params.token,
				model: 'nodal',
				cancellationToken: extractToken
			});
			if (memRes.added.length > 0) {
				params.stream.markdown('\n\nI have noted that preference.');
				params.onMemorySaved?.(memRes.added);
			}
			if (memRes.askUndoRemember) {
				params.stream.markdown('\n\nWant me to remember to avoid this?');
			}
		} finally {
			clearTimeout(extractTimer);
			parentSub.dispose();
		}
	}

	return {
		runId,
		modifiedFiles,
		linesAdded,
		linesRemoved,
		durationMs: Math.max(1, Date.now() - runStartedAt),
		creditsSpent,
		creditsRemaining,
		interrupted
	};
}
