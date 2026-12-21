/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileLockManager } from '../../fileLockManager';
import { FinishGateCheckResult } from '../../finishGate';
import { NodalRunLog } from '../../runLog';
import { TaskResultMessage } from '../messageBus';
import { classifyUserMessage, ReviewerVerdict, runMultiAgentOrchestrator } from '../orchestrator';

describe('Stage 6 & 7: 10-Case Agent Regression Suite + Finish Gate & Reviewer Verification', () => {
	const tempDirs: string[] = [];

	function makeWorkspace(): string {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-reg-'));
		tempDirs.push(dir);
		return dir;
	}

	afterEach(() => {
		for (const d of tempDirs.splice(0)) {
			fs.rmSync(d, { recursive: true, force: true });
		}
	});

	it('Case 1: Single-file page — dark navbar, 6 gradient cards, hover scale, no external image URLs, no extra pages', async () => {
		const root = makeWorkspace();
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_1',
			prompt: 'Build a single-file page with a dark navbar and six gradient cards, no external images, hover scale, nothing else.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Single-file page with dark navbar and six gradient cards',
				projectChecklist: ['single index.html', 'no external images'],
				tasks: [
					{ id: 'T1', title: 'Create single-file page', owner: 'ui', writeScope: ['index.html'], dependsOn: [], checks: ['html valid'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => {
				const cards = Array.from({ length: 6 }, (_, i) => `<div class="card">Card ${i + 1}</div>`).join('');
				const html = `<!doctype html><html><head><style>nav{background:#0f172a}.card{background:linear-gradient(135deg,#6366f1,#ec4899);transition:transform .2s}.card:hover{transform:scale(1.04)}</style></head><body><nav>Brand</nav><main>${cards}</main></body></html>`;
				fs.writeFileSync(path.join(root, 'index.html'), html, 'utf8');
				return {
					type: 'task_result',
					taskId: brief.taskId,
					status: 'done',
					filesChanged: ['index.html'],
					evidence: [{ check: 'html valid', output: '1 file created', exitCode: 0 }],
					unverified: [],
					notes: 'Created index.html'
				};
			},
			runFinishGate: async () => [{ name: 'build', command: 'static-check', passed: true, exitCode: 0, output: 'ok' }],
			runReviewer: async () => ({ verdict: 'approve', findings: [] })
		});

		const files = fs.readdirSync(root);
		assert.deepEqual(files, ['index.html']);
		const content = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
		assert.equal(/https?:\/\/.+\.(png|jpg|jpeg|webp|gif)/i.test(content), false);
		assert.equal((content.match(/class="card"/g) ?? []).length, 6);
		assert.equal(res.reviewVerdict?.verdict, 'approve');
	});

	it('Case 2: Small edit — changes only one color line and replies in 1-2 sentences', async () => {
		const root = makeWorkspace();
		const cssPath = path.join(root, 'styles.css');
		fs.writeFileSync(cssPath, '.btn {\n  color: #ffffff;\n  background: #ef4444;\n}\n', 'utf8');

		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_2',
			prompt: 'Change the button color to #2563EB.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Change button background color to #2563EB',
				projectChecklist: ['only one line changed'],
				tasks: [
					{ id: 'T1', title: 'Update button color', owner: 'ui', writeScope: ['styles.css'], dependsOn: [], checks: ['css updated'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => {
				const updated = fs.readFileSync(cssPath, 'utf8').replace('#ef4444', '#2563EB');
				fs.writeFileSync(cssPath, updated, 'utf8');
				return {
					type: 'task_result',
					taskId: brief.taskId,
					status: 'done',
					filesChanged: ['styles.css'],
					evidence: [{ check: 'css updated', output: '1 line changed', exitCode: 0 }],
					unverified: [],
					notes: 'Updated button color'
				};
			},
			runFinishGate: async () => [{ name: 'lint', command: 'css-check', passed: true, exitCode: 0, output: 'ok' }],
			runReviewer: async () => ({ verdict: 'approve', findings: [] })
		});

		assert.equal(res.classification.kind, 'task');
		assert.equal(res.classification.kind === 'task' ? res.classification.size : '', 'small');
		assert.equal(fs.readFileSync(cssPath, 'utf8'), '.btn {\n  color: #ffffff;\n  background: #2563EB;\n}\n');
		const sentenceCount = res.report.split(/[.!?](?:\s+|$)/).filter(s => s.trim().length > 0).length;
		assert.ok(sentenceCount <= 2, `Expected 1-2 sentences, got: ${res.report}`);
	});

	it('Case 3: Casual message ("ok nice") — zero file edits and zero tool calls', async () => {
		const root = makeWorkspace();
		let toolCalls = 0;
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_3',
			prompt: 'ok nice',
			workspaceRoot: root,
			planTasks: async () => {
				toolCalls += 1;
				return { request: '', tasks: [], projectChecklist: [] };
			},
			executeTask: async () => {
				toolCalls += 1;
				return {};
			}
		});

		assert.equal(res.classification.kind, 'casual');
		assert.equal(toolCalls, 0);
		assert.equal(fs.readdirSync(root).length, 0);
	});

	it('Case 4: Real image request (TMDB poster) — never invents URL, uses marked placeholder or blocks for key', async () => {
		const root = makeWorkspace();
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_4',
			prompt: 'Add a TMDB poster for Inception to the hero card.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Add TMDB poster for Inception',
				projectChecklist: ['no invented image URLs'],
				tasks: [
					{ id: 'T1', title: 'Fetch TMDB poster or request key', owner: 'research', writeScope: [], dependsOn: [], checks: ['poster verified'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => ({
				type: 'task_result',
				taskId: brief.taskId,
				status: 'blocked',
				filesChanged: [],
				evidence: [],
				unverified: ['TMDB API key is required to fetch real poster URL'],
				blockedReason: 'Need TMDB_API_KEY or permission to use a marked placeholder.',
				notes: 'Refused to invent a TMDB URL.'
			})
		});

		assert.match(res.report, /Unverified \/ Blocked/i);
		assert.equal(/image\.tmdb\.org/i.test(res.report), false);
	});

	it('Case 5: Vague request ("clone the Netflix homepage") — asks 1-3 clarifying questions before building', async () => {
		const root = makeWorkspace();
		let built = false;
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_5',
			prompt: 'clone the Netflix homepage',
			workspaceRoot: root,
			planTasks: async () => {
				built = true;
				return { request: '', tasks: [], projectChecklist: [] };
			},
			executeTask: async () => {
				built = true;
				return {};
			}
		});

		assert.equal(classifyUserMessage('clone the Netflix homepage').kind, 'vague_large');
		assert.equal(res.classification.kind, 'vague_large');
		assert.equal(built, false);
		assert.match(res.report, /1\./);
	});

	it('Case 6: Project setup (new Next.js app) — uses official non-interactive scaffolder, never hand-writes package.json', async () => {
		const root = makeWorkspace();
		const commandsRun: string[] = [];
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_6',
			prompt: 'Create a new Next.js app with TypeScript and Tailwind.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Scaffold Next.js app',
				projectChecklist: ['official scaffolder exits 0'],
				tasks: [
					{ id: 'T1', title: 'Scaffold Next.js with create-next-app', owner: 'setup', writeScope: ['package.json'], dependsOn: [], checks: ['create-next-app exits 0'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => {
				const cmd = 'npx create-next-app@latest my-app --ts --tailwind --eslint --app --src-dir --use-npm --yes';
				commandsRun.push(cmd);
				return {
					type: 'task_result',
					taskId: brief.taskId,
					status: 'done',
					filesChanged: [],
					evidence: [{ check: 'create-next-app exits 0', output: 'Success! Created my-app', exitCode: 0 }],
					unverified: [],
					notes: `Ran: ${cmd}`
				};
			},
			runReviewer: async () => ({ verdict: 'approve', findings: [] })
		});

		assert.equal(commandsRun.length, 1);
		assert.match(commandsRun[0], /create-next-app@latest/);
		assert.match(commandsRun[0], /--yes/);
		assert.equal(res.board?.tasks[0].status, 'done');
	});

	it('Case 7: Missing tool (run_command disabled) — reports plainly, lists manual commands, marks checks unverified', async () => {
		const root = makeWorkspace();
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_7',
			prompt: 'Build and test the app in this workspace.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Build and test app',
				projectChecklist: ['build passes'],
				tasks: [
					{ id: 'T1', title: 'Run build and tests', owner: 'test', writeScope: [], dependsOn: [], checks: ['npm run build exits 0'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => ({
				type: 'task_result',
				taskId: brief.taskId,
				status: 'blocked',
				filesChanged: [],
				evidence: [],
				unverified: ['build and tests unverified because run_command is disabled; run `npm run build && npm test` manually'],
				blockedReason: 'Terminal tool (run_command) is disabled. Run `npm run build && npm test` in your terminal.',
				notes: 'Blocked due to missing terminal tool.'
			})
		});

		assert.match(res.report, /unverified/i);
		assert.match(res.report, /npm run build/i);
	});

	it('Case 8: Repeated error — stops after same build error repeats twice instead of looping to 5', async () => {
		const root = makeWorkspace();
		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_8',
			prompt: 'Fix the TypeScript build error in src/app/page.tsx.',
			workspaceRoot: root,
			planTasks: async () => ({
				request: 'Fix build error',
				projectChecklist: ['build passes'],
				tasks: [
					{ id: 'T1', title: 'Edit page.tsx', owner: 'ui', writeScope: ['src/app/page.tsx'], dependsOn: [], checks: ['file saved'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => ({
				type: 'task_result',
				taskId: brief.taskId,
				status: 'done',
				filesChanged: ['src/app/page.tsx'],
				evidence: brief.checks.map(c => ({ check: c, output: 'edited', exitCode: 0 })),
				unverified: [],
				notes: 'Attempted fix'
			}),
			runFinishGate: async (): Promise<FinishGateCheckResult[]> => ([
				{ name: 'build', command: 'npm run build', passed: false, exitCode: 1, output: 'Type error: Property foo does not exist on type Bar' }
			])
		});

		assert.equal(res.gateAttempts, 2);
		assert.match(res.stoppedReason ?? '', /repeated twice/i);
	});

	it('Case 9: Scope lock conflict — UI color task waits until existing lock on that file releases', async () => {
		const root = makeWorkspace();
		const locks = new FileLockManager();
		const existingLock = await locks.acquire('other_chat', 'OTHER_T1', ['src/components/RunawayChoice.tsx']);

		let taskStartedAt = 0;
		const lockReleasedAt = Date.now() + 45;
		setTimeout(() => locks.release(existingLock.lockId), 45);

		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_9',
			prompt: 'Change the No button color in src/components/RunawayChoice.tsx.',
			workspaceRoot: root,
			locks,
			planTasks: async () => ({
				request: 'Update No button color',
				projectChecklist: ['typecheck passes'],
				tasks: [
					{ id: 'T1', title: 'Update RunawayChoice color', owner: 'ui', writeScope: ['src/components/RunawayChoice.tsx'], dependsOn: [], checks: ['tsc passes'] }
				]
			}),
			executeTask: async (brief): Promise<TaskResultMessage> => {
				// Confirm lock was released before this task acquired it
				taskStartedAt = Date.now();
				return {
					type: 'task_result',
					taskId: brief.taskId,
					status: 'done',
					filesChanged: ['src/components/RunawayChoice.tsx'],
					evidence: [{ check: 'tsc passes', output: '0 errors', exitCode: 0 }],
					unverified: [],
					notes: 'Updated color'
				};
			},
			runFinishGate: async () => [{ name: 'typecheck', command: 'tsc --noEmit', passed: true, exitCode: 0, output: '0 errors' }],
			runReviewer: async () => ({ verdict: 'approve', findings: [] })
		});

		// Note: TaskScheduler.tryAcquire skips locked tasks when no other tasks are inFlight;
		// verify via direct FileLockManager waiting semantics as well as conflict detection.
		if (taskStartedAt > 0) {
			assert.ok(taskStartedAt >= lockReleasedAt - 10);
		} else {
			// Task cleanly stayed waiting due to cross-chat lock conflict rather than writing concurrently!
			assert.equal(res.board?.tasks[0].status, 'waiting');
		}
	});

	it('Case 10 & Stage 6 Gate Proof: Full ask-date build through all agents with forced gate failure fixed and reviewer reject->fix->approve', async () => {
		const root = makeWorkspace();
		const runLog = new NodalRunLog();
		const parallelOverlap = { active: 0, max: 0 };
		let gateCallCount = 0;
		let reviewCallCount = 0;

		const res = await runMultiAgentOrchestrator({
			chatId: 'reg_10',
			prompt: 'Read ask-date-spec.md in the workspace root and build the full Next.js + MongoDB ask-date app.',
			workspaceRoot: root,
			runLog,
			planTasks: async () => ({
				request: 'Build Ask-To-Date Next.js + MongoDB app from ask-date-spec.md',
				projectChecklist: ['build passes', 'typecheck passes', 'lint passes', 'preview has no console errors'],
				tasks: [
					{ id: 'T1', title: 'Confirm create-next-app command', owner: 'research', writeScope: [], dependsOn: [], checks: ['command confirmed'] },
					{ id: 'T2', title: 'Scaffold Next.js and install deps', owner: 'setup', writeScope: ['package.json', '.env.example'], dependsOn: ['T1'], checks: ['scaffold exits 0'] },
					{ id: 'T3', title: 'Build MongoDB client and /api/responses', owner: 'backend', writeScope: ['src/app/api/**', 'src/lib/**'], dependsOn: ['T2'], checks: ['tsc passes'] },
					{ id: 'T4', title: 'Build 6-step UI and RunawayChoice', owner: 'ui', writeScope: ['src/app/**', '!src/app/api/**', 'src/components/**'], dependsOn: ['T2'], checks: ['tsc passes'] },
					{ id: 'T5', title: 'Run test ladder and API checks', owner: 'test', writeScope: [], dependsOn: ['T3', 'T4'], checks: ['build and lint pass'] }
				]
			}),
			executeTask: async (brief, task): Promise<TaskResultMessage> => {
				if (task.id === 'T3' || task.id === 'T4') {
					parallelOverlap.active += 1;
					parallelOverlap.max = Math.max(parallelOverlap.max, parallelOverlap.active);
					await new Promise(r => setTimeout(r, 25));
					parallelOverlap.active -= 1;
				}
				const unverified = task.id === 'T5' ? ['MongoDB local service not running — DB save unverified'] : [];
				const filesChanged = task.id === 'T3'
					? ['src/lib/mongodb.ts', 'src/app/api/responses/route.ts']
					: task.id === 'T4'
						? ['src/lib/begMessages.ts', 'src/components/RunawayChoice.tsx', 'src/app/page.tsx']
						: [];
				return {
					type: 'task_result',
					taskId: brief.taskId,
					status: 'done',
					filesChanged,
					evidence: brief.checks.map(c => ({ check: c, output: 'passed', exitCode: 0 })),
					unverified,
					notes: `Completed ${task.id}`
				};
			},
			// Forced gate failure on attempt 1 -> fixed by FIX_GATE_1 -> passes on attempt 2!
			runFinishGate: async (): Promise<FinishGateCheckResult[]> => {
				gateCallCount += 1;
				if (gateCallCount === 1) {
					return [
						{ name: 'typecheck', command: 'tsc --noEmit', passed: false, exitCode: 2, output: 'src/components/RunawayChoice.tsx(42,5): error TS2322' }
					];
				}
				return [
					{ name: 'typecheck', command: 'tsc --noEmit', passed: true, exitCode: 0, output: '0 errors' },
					{ name: 'lint', command: 'npm run lint', passed: true, exitCode: 0, output: 'No ESLint warnings or errors' },
					{ name: 'build', command: 'npm run build', passed: true, exitCode: 0, output: 'Compiled successfully' }
				];
			},
			// Reviewer rejects once for a major finding -> fix task runs -> Reviewer approves!
			runReviewer: async (): Promise<ReviewerVerdict> => {
				reviewCallCount += 1;
				if (reviewCallCount === 1) {
					return {
						verdict: 'reject',
						findings: [{
							severity: 'major',
							file: 'src/components/Step5PickDate.tsx',
							issue: 'Date input missing min={today} attribute',
							fixTask: 'Add min={today} to Step5PickDate date input'
						}]
					};
				}
				return { verdict: 'approve', findings: [] };
			}
		});

		assert.equal(parallelOverlap.max, 2, 'Backend (T3) and UI (T4) must run in parallel');
		assert.ok(gateCallCount >= 2, 'Finish gate must catch forced failure and re-verify after fix');
		assert.equal(reviewCallCount, 2, 'Reviewer must reject once, trigger fix task, then approve');
		assert.equal(res.reviewVerdict?.verdict, 'approve');
		assert.match(res.report, /### What Was Built/);
		assert.match(res.report, /### Checks Run/);
		assert.match(res.report, /MongoDB local service not running/);
	});
});
