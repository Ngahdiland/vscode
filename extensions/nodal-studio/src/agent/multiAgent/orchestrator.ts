/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { NodalChecklistStep } from '../agentTypes';
import { FileLockManager } from '../fileLockManager';
import {
	buildFinishGateErrorSignature,
	FinishGateCheckResult,
	MAX_FINISH_GATE_ATTEMPTS,
	PreviewDiagnostics,
	runFinishGateChecks
} from '../finishGate';
import { getSharedRunLog, NodalRunLog } from '../runLog';
import { NodalMessageBus, SubagentRole } from './messageBus';
import { BoardTaskInput, RequestSize, TaskBoard, TaskBoardState } from './taskBoard';
import { TaskExecutorFn, TaskScheduler } from './taskScheduler';

export type MessageClassification =
	| { readonly kind: 'casual'; readonly reply: string }
	| { readonly kind: 'vague_large'; readonly questions: string[] }
	| { readonly kind: 'task'; readonly size: RequestSize };

export interface ReviewFinding {
	readonly severity: 'blocker' | 'major' | 'minor';
	readonly file: string;
	readonly issue: string;
	readonly fixTask: string;
}

export interface ReviewerVerdict {
	readonly verdict: 'approve' | 'reject';
	readonly findings: ReviewFinding[];
}

const CASUAL_ONLY_RE = /^(ok|okay|ok\s+nice|nice|thanks|thank\s+you|thx|ty|cool|great|awesome|got\s+it|sounds\s+good|looks\s+good|perfect|sweet|hey|hi|hello|yo|good\s+job|well\s+done|cheers)[!.?\s]*$/i;
const QUESTION_ONLY_RE = /^(what|why|how|where|when|who|which|can\s+you\s+explain|explain|tell\s+me)\b/i;
const ACTION_VERB_RE = /\b(build|create|add|edit|change|update|fix|remove|delete|implement|refactor|setup|scaffold|install|make|write|modify|style|rename)\b/i;
const VAGUE_CLONE_RE = /^\s*(clone|build|create|make)\s+(a\s+|the\s+)?[a-z0-9\s]{2,35}(homepage|app|website|clone|dashboard)\s*[.!?]*$/i;
const SMALL_EDIT_RE = /\b(change\s+(one|the|a)\s+(color|text|title|label|font|padding|margin)|rename|typo|one\s+line)\b/i;

/**
 * Stage 6 #5: Deterministic casual-message & request-size classifier.
 * Guarantees casual remarks ("ok nice", "thanks", pure questions) NEVER trigger file edits or tool calls.
 */
export function classifyUserMessage(prompt: string): MessageClassification {
	const trimmed = (prompt || '').trim();
	if (!trimmed || CASUAL_ONLY_RE.test(trimmed)) {
		return {
			kind: 'casual',
			reply: 'Glad that helped. Let me know whenever you want to make another change.'
		};
	}

	if (QUESTION_ONLY_RE.test(trimmed) && !ACTION_VERB_RE.test(trimmed)) {
		return {
			kind: 'casual',
			reply: 'This looks like a question rather than an edit request. I will answer without modifying any files.'
		};
	}

	// Vague large request (e.g. "clone the Netflix homepage") without a spec file or detailed requirements
	const hasSpecRef = /\.md\b|requirements|rules:|section\s+\d|fields?:/i.test(trimmed);
	if (!hasSpecRef && trimmed.length < 70 && VAGUE_CLONE_RE.test(trimmed)) {
		return {
			kind: 'vague_large',
			questions: [
				'Which tech stack should I use (for example plain HTML/CSS/JS or Next.js + Tailwind)?',
				'Should this be a single static page or include interactive flows like search, modals, or backend data?',
				'Do you want me to use CSS/SVG artwork placeholders or fetch specific media?'
			]
		};
	}

	if (SMALL_EDIT_RE.test(trimmed) || (trimmed.length < 90 && /\b(color|text|title|heading|button)\b/i.test(trimmed) && !/\b(app|page|database|mongodb|next\.?js|spec)\b/i.test(trimmed))) {
		return { kind: 'task', size: 'small' };
	}

	if (hasSpecRef || trimmed.length > 260 || /\b(full|mongodb|database|api|next\.?js|multi|steps?)\b/i.test(trimmed)) {
		return { kind: 'task', size: 'large' };
	}

	return { kind: 'task', size: 'medium' };
}

export function validateReviewerVerdict(raw: unknown): ReviewerVerdict | null {
	if (!raw || typeof raw !== 'object') {
		return null;
	}
	const o = raw as Record<string, unknown>;
	if (o.verdict !== 'approve' && o.verdict !== 'reject') {
		return null;
	}
	const findings: ReviewFinding[] = [];
	if (Array.isArray(o.findings)) {
		for (const item of o.findings) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const f = item as Record<string, unknown>;
			const sev = f.severity === 'blocker' || f.severity === 'major' || f.severity === 'minor' ? f.severity : 'minor';
			findings.push({
				severity: sev,
				file: String(f.file ?? ''),
				issue: String(f.issue ?? ''),
				fixTask: String(f.fixTask ?? '')
			});
		}
	}
	return { verdict: o.verdict, findings };
}

export function boardTasksToChecklist(state: TaskBoardState): NodalChecklistStep[] {
	return state.tasks.map(t => ({
		title: `${t.title} (${t.owner})`,
		status: t.status === 'done'
			? 'done'
			: t.status === 'running'
				? 'in_progress'
				: (t.status === 'failed' || t.status === 'blocked')
					? 'failed'
					: 'pending'
	}));
}

export interface SummarizerReportInput {
	readonly board: TaskBoardState;
	readonly gateResults: FinishGateCheckResult[];
	readonly reviewVerdict?: ReviewerVerdict;
	readonly runCommands?: string[];
	readonly previewUrl?: string;
}

/**
 * Stage 6 #4: Summarizer final report builder.
 * Uses ONLY the TaskBoard state and real check evidence — adds zero invented facts.
 */
export function buildSummarizerReport(input: SummarizerReportInput): string {
	const { board, gateResults, reviewVerdict, runCommands, previewUrl } = input;
	const allFiles = Array.from(new Set(board.tasks.flatMap(t => t.filesChanged)));
	const allUnverified = Array.from(new Set(board.tasks.flatMap(t => t.unverified)));
	const failedTasks = board.tasks.filter(t => t.status === 'failed' || t.status === 'blocked');

	// Small changes get a crisp 1–2 sentence reply
	if (board.size === 'small' && failedTasks.length === 0) {
		const filesText = allFiles.length > 0 ? `Updated ${allFiles.map(f => `\`${f}\``).join(', ')}.` : 'Completed the requested change.';
		const checksText = gateResults.length > 0
			? ` Checks: ${gateResults.map(g => `${g.name} (${g.passed ? 'pass' : 'fail'})`).join(', ')}.`
			: '';
		return `${filesText}${checksText}`;
	}

	const lines: string[] = [];
	lines.push('### What Was Built');
	lines.push(board.request);
	if (previewUrl || (runCommands && runCommands.length > 0)) {
		lines.push('');
		lines.push('### How to Open and Run');
		if (previewUrl) {
			lines.push(`- URL: ${previewUrl}`);
		}
		if (runCommands && runCommands.length > 0) {
			for (const cmd of runCommands) {
				lines.push(`- \`${cmd}\``);
			}
		}
	}

	if (allFiles.length > 0) {
		lines.push('');
		lines.push('### Files Changed');
		for (const f of allFiles) {
			lines.push(`- \`${f}\``);
		}
	}

	lines.push('');
	lines.push('### Checks Run');
	if (gateResults.length > 0) {
		for (const g of gateResults) {
			lines.push(`- **${g.name}** (\`${g.command}\`): ${g.passed ? 'pass' : `fail (exit ${g.exitCode})`}`);
		}
	} else {
		const boardEvidence = board.tasks.flatMap(t => t.evidence);
		if (boardEvidence.length > 0) {
			for (const ev of boardEvidence) {
				lines.push(`- **${ev.check}**: ${ev.exitCode === 0 ? 'pass' : `fail (exit ${ev.exitCode})`}`);
			}
		} else {
			lines.push('- No automated checks were run.');
		}
	}

	if (reviewVerdict) {
		lines.push(`- **reviewer**: ${reviewVerdict.verdict}`);
		const minors = reviewVerdict.findings.filter(f => f.severity === 'minor');
		for (const m of minors) {
			lines.push(`  - minor (${m.file || 'general'}): ${m.issue}`);
		}
	}

	if (failedTasks.length > 0 || allUnverified.length > 0) {
		lines.push('');
		lines.push('### Unverified / Blocked');
		for (const ft of failedTasks) {
			lines.push(`- **${ft.id} (${ft.title})**: ${ft.status} — ${ft.blockedReason || ft.lastError || 'stopped'}`);
		}
		for (const u of allUnverified) {
			lines.push(`- ${u}`);
		}
	}

	return lines.join('\n');
}

export interface MultiAgentOrchestratorParams {
	readonly chatId: string;
	readonly prompt: string;
	readonly workspaceRoot: string;
	readonly storageDir?: string;
	readonly userPreferences?: string[];
	readonly locks?: FileLockManager;
	readonly runLog?: NodalRunLog;
	readonly planTasks: (size: RequestSize) => Promise<{ request: string; tasks: BoardTaskInput[]; projectChecklist: string[] }>;
	readonly executeTask: TaskExecutorFn;
	readonly runFinishGate?: (attempt: number) => Promise<FinishGateCheckResult[]>;
	readonly runReviewer?: (context: {
		request: string;
		board: TaskBoardState;
		gateResults: FinishGateCheckResult[];
	}) => Promise<ReviewerVerdict>;
	readonly getPreviewDiagnostics?: () => PreviewDiagnostics | null;
	readonly onChecklistUpdate?: (steps: NodalChecklistStep[]) => void;
}

export interface MultiAgentOrchestratorResult {
	readonly classification: MessageClassification;
	readonly board?: TaskBoardState;
	readonly gateResults: FinishGateCheckResult[];
	readonly reviewVerdict?: ReviewerVerdict;
	readonly report: string;
	readonly gateAttempts: number;
	readonly stoppedReason?: string;
}

function inferOwnerForFile(filePath: string): SubagentRole {
	const p = filePath.replace(/\\/g, '/').toLowerCase();
	if (p.includes('/api/') || p.startsWith('src/lib/')) {
		return 'backend';
	}
	if (p === 'package.json' || p.startsWith('.env')) {
		return 'setup';
	}
	return 'ui';
}

/**
 * Stage 6 Full Multi-Agent Orchestrator:
 * 1. Casual / vague classifier (casual messages never edit files or call tools).
 * 2. TaskBoard + TaskScheduler (parallel non-overlapping scopes, file locks, evidence-gated done).
 * 3. Finish Gate loop (up to 5 attempts, stops on repeated identical error, creates fix_task on failure).
 * 4. Independent Reviewer approval gate (rejections create fix_task and re-verify).
 * 5. Summarizer honest report built strictly from board + evidence.
 */
export async function runMultiAgentOrchestrator(params: MultiAgentOrchestratorParams): Promise<MultiAgentOrchestratorResult> {
	const runLog = params.runLog ?? getSharedRunLog();
	const classification = classifyUserMessage(params.prompt);

	if (classification.kind === 'casual') {
		runLog.log('task', `Casual message detected (${params.chatId}) — zero edits, zero tool calls.`);
		return {
			classification,
			gateResults: [],
			report: classification.reply,
			gateAttempts: 0
		};
	}

	if (classification.kind === 'vague_large') {
		const qList = classification.questions.map((q, i) => `${i + 1}. ${q}`).join('\n');
		return {
			classification,
			gateResults: [],
			report: `Before I start building, could you clarify:\n${qList}`,
			gateAttempts: 0
		};
	}

	const plan = await params.planTasks(classification.size);
	const board = new TaskBoard({
		chatId: params.chatId,
		request: plan.request,
		size: classification.size,
		tasks: plan.tasks,
		projectChecklist: plan.projectChecklist
	});
	const locks = params.locks ?? new FileLockManager();
	const bus = new NodalMessageBus();

	const scheduler = new TaskScheduler({
		board,
		locks,
		bus,
		userPreferences: params.userPreferences,
		storageDir: params.storageDir,
		onStatusChange: state => {
			params.onChecklistUpdate?.(boardTasksToChecklist(state));
		}
	});

	params.onChecklistUpdate?.(boardTasksToChecklist(board.getState()));
	await scheduler.run(params.executeTask);

	// Finish Gate loop (max 5 attempts, stops on repeated identical error)
	let gateAttempts = 0;
	let lastGateResults: FinishGateCheckResult[] = [];
	let lastErrorSig = '';
	let stoppedReason: string | undefined;

	const runGateFn = params.runFinishGate ?? ((attempt: number) =>
		runFinishGateChecks(params.workspaceRoot, attempt, {
			getPreviewDiagnostics: params.getPreviewDiagnostics
		}));

	const hasAnyFileChanges = board.getState().tasks.some(t => t.filesChanged.length > 0);
	if (hasAnyFileChanges) {
		while (gateAttempts < MAX_FINISH_GATE_ATTEMPTS) {
			gateAttempts += 1;
			lastGateResults = await runGateFn(gateAttempts);
			const failed = lastGateResults.filter(r => !r.passed);
			runLog.log('gate', `Finish gate attempt ${gateAttempts}/${MAX_FINISH_GATE_ATTEMPTS}: ${failed.length === 0 ? 'PASS' : `FAIL (${failed.map(f => f.name).join(', ')})`}`);

			if (failed.length === 0) {
				break;
			}

			const sig = buildFinishGateErrorSignature(lastGateResults);
			if (lastErrorSig && sig === lastErrorSig) {
				stoppedReason = 'Stopped after the same finish-gate error repeated twice in a row.';
				break;
			}
			lastErrorSig = sig;

			if (gateAttempts >= MAX_FINISH_GATE_ATTEMPTS) {
				stoppedReason = `Stopped after reaching maximum of ${MAX_FINISH_GATE_ATTEMPTS} finish-gate attempts.`;
				break;
			}

			// Create a targeted fix_task for the owning agent with the exact error text
			const exactError = failed.map(f => `${f.name} (${f.command}, exit ${f.exitCode}):\n${f.output}`).join('\n\n');
			const firstEdited = board.getState().tasks.flatMap(t => t.filesChanged)[0] || 'src/app/page.tsx';
			const owner = inferOwnerForFile(firstEdited);
			const fixId = `FIX_GATE_${gateAttempts}`;

			bus.publish({
				type: 'fix_task',
				taskId: fixId,
				owner,
				exactError,
				writeScope: ['**'],
				checks: failed.map(f => `${f.name} passes`)
			});

			board.addTask({
				id: fixId,
				title: `Fix ${failed.map(f => f.name).join(', ')} failure`,
				owner,
				writeScope: ['**'],
				dependsOn: [],
				inputs: { exactError },
				checks: failed.map(f => `${f.name} passes`),
				retryLimit: 2
			});

			await scheduler.run(params.executeTask);
		}
	}

	// Independent Reviewer approval gate (fresh context)
	let reviewVerdict: ReviewerVerdict | undefined;
	if (!stoppedReason && params.runReviewer) {
		for (let revRound = 1; revRound <= 2; revRound++) {
			reviewVerdict = await params.runReviewer({
				request: params.prompt,
				board: board.getState(),
				gateResults: lastGateResults
			});
			const blocking = reviewVerdict.findings.filter(f => f.severity === 'blocker' || f.severity === 'major');
			if (reviewVerdict.verdict === 'approve' || blocking.length === 0) {
				reviewVerdict = { verdict: 'approve', findings: reviewVerdict.findings };
				break;
			}
			if (revRound >= 2) {
				stoppedReason = 'Reviewer rejected changes after fix attempt.';
				break;
			}
			for (let idx = 0; idx < blocking.length; idx++) {
				const f = blocking[idx];
				const owner = inferOwnerForFile(f.file);
				const fixId = `FIX_REVIEW_${revRound}_${idx + 1}`;
				board.addTask({
					id: fixId,
					title: f.fixTask || `Fix review finding in ${f.file}`,
					owner,
					writeScope: f.file ? [f.file] : ['**'],
					dependsOn: [],
					inputs: { reviewFinding: f },
					checks: ['review finding resolved'],
					retryLimit: 2
				});
			}
			await scheduler.run(params.executeTask);
			if (hasAnyFileChanges) {
				gateAttempts += 1;
				lastGateResults = await runGateFn(gateAttempts);
			}
		}
	}

	const finalBoard = board.getState();
	params.onChecklistUpdate?.(boardTasksToChecklist(finalBoard));

	const report = buildSummarizerReport({
		board: finalBoard,
		gateResults: lastGateResults,
		reviewVerdict
	});

	return {
		classification,
		board: finalBoard,
		gateResults: lastGateResults,
		reviewVerdict,
		report: stoppedReason ? `${stoppedReason}\n\n${report}` : report,
		gateAttempts,
		stoppedReason
	};
}
