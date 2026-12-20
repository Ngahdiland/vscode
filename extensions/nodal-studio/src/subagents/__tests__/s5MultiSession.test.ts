/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { FakeModelAdapter } from '../gateway/modelGateway';
import { RunNotification } from '../runtime/orchestrator';
import { RunStore } from '../store/runStore';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';
import { WorkspaceManager } from '../workspace/workspaceManager';
import { DEFAULT_RUN_BUDGET, Run, Session } from '../types';

const execFileAsync = promisify(execFile);
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('Milestone S5: Multi-Session Background Runs, Workspaces & Crash Recovery', () => {
	let tmpDir: string;
	let workspaceDir: string;
	let storageDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s5-'));
		workspaceDir = path.join(tmpDir, 'workspace');
		storageDir = path.join(tmpDir, 'storage');
		fs.mkdirSync(workspaceDir, { recursive: true });
		fs.writeFileSync(path.join(workspaceDir, 'index.ts'), 'export const app = true;\n', 'utf8');
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('runs two sessions simultaneously with isolated snapshot workspaces while switching active views without interrupting either', async () => {
		const notifications: RunNotification[] = [];

		const fakeProvider = new FakeModelAdapter(async req => {
			if (req.agentId.startsWith('agent_orchestrator_')) {
				const isSessionB = req.messages[0].content.includes('Feature B');
				const file = isSessionB ? 'src/featureB.ts' : 'src/featureA.ts';
				const taskId = isSessionB ? 't_b' : 't_a';
				return {
					assistantText: JSON.stringify({
						mode: 'direct',
						rationale: `Build ${file}`,
						tasks: [{ id: taskId, title: `Write ${file}`, goal: `Write ${file}`, role: 'ui', dependsOn: [], ownedPaths: [file], expectedOutputs: [file] }]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 60,
					tokensOut: 60,
					creditsUsed: 0.01
				};
			}

			await delay(40);
			const isB = req.messages[0].content.includes('featureB.ts');
			const file = isB ? 'src/featureB.ts' : 'src/featureA.ts';
			const taskId = isB ? 't_b' : 't_a';
			const toolTurns = req.messages.filter(m => m.role === 'tool').length;
			if (toolTurns === 0) {
				return {
					assistantText: `Writing ${file}`,
					toolCalls: [{ id: `tc_${taskId}`, name: 'write_file', input: { path: file, content: `export const id = "${taskId}";\n` } }],
					stopReason: 'tool_use',
					tokensIn: 60,
					tokensOut: 40,
					creditsUsed: 0.01
				};
			}
			return {
				assistantText: '',
				toolCalls: [{ id: `h_${taskId}`, name: 'submit_handoff', input: { taskId, summary: `Built ${file}`, filesChanged: [{ path: file, change: 'added' }], decisions: [], openIssues: [] } }],
				stopReason: 'tool_use',
				tokensIn: 60,
				tokensOut: 40,
				creditsUsed: 0.01
			};
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider,
			isolateWorkspaces: true,
			onNotification: n => notifications.push(n)
		});

		const sessionAId = runtime.store.getState().activeSessionId!;
		const createB = await runtime.router.dispatch({ command: 'session.create', title: 'Session B' });
		assert.equal(createB.ok, true);
		const sessionBId = (createB.data as Session).id;

		const sessionA = runtime.store.getState().sessions[sessionAId];
		const sessionB = runtime.store.getState().sessions[sessionBId];

		// Start both sessions simultaneously
		const runA = await runtime.orchestrator!.startRun({ session: sessionA, request: 'Build Feature A', autoRun: true });
		const runB = await runtime.orchestrator!.startRun({ session: sessionB, request: 'Build Feature B', autoRun: true });

		// Switch active session back and forth mid-run
		await runtime.router.dispatch({ command: 'session.switch', sessionId: sessionAId });
		assert.equal(runtime.store.getState().activeSessionId, sessionAId);
		await runtime.router.dispatch({ command: 'session.switch', sessionId: sessionBId });
		assert.equal(runtime.store.getState().activeSessionId, sessionBId);

		await Promise.all([runA.completion, runB.completion]);

		assert.equal(runtime.store.getState().runs[runA.runId].status, 'completed');
		assert.equal(runtime.store.getState().runs[runB.runId].status, 'completed');

		// Base workspace is still untouched before approval merge!
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/featureA.ts')), false);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/featureB.ts')), false);

		// Background notification fired for Session A while viewing Session B
		assert.ok(notifications.some(n => n.sessionId === sessionAId && n.isBackgroundSession && n.kind === 'completed'));

		// Merge both isolated workspaces on approval
		const mergeA = await runtime.orchestrator!.applyRunWorkspace(runA.runId);
		const mergeB = await runtime.orchestrator!.applyRunWorkspace(runB.runId);
		assert.equal(mergeA.ok, true);
		assert.equal(mergeB.ok, true);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/featureA.ts')), true);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/featureB.ts')), true);

		await runtime.orchestrator!.cleanupRunWorkspace(runA.runId);
		await runtime.orchestrator!.cleanupRunWorkspace(runB.runId);
		runtime.dispose();
	});

	it('isolates a git repo run into a dedicated git worktree/branch and merges on approval', async () => {
		const gitRepoDir = path.join(tmpDir, 'git-repo');
		fs.mkdirSync(gitRepoDir, { recursive: true });
		fs.writeFileSync(path.join(gitRepoDir, 'README.md'), '# Repo\n', 'utf8');

		await execFileAsync('git', ['init'], { cwd: gitRepoDir });
		await execFileAsync('git', ['config', 'user.email', 'test@nodal.dev'], { cwd: gitRepoDir });
		await execFileAsync('git', ['config', 'user.name', 'Nodal Test'], { cwd: gitRepoDir });
		await execFileAsync('git', ['add', '-A'], { cwd: gitRepoDir });
		await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: gitRepoDir });

		const wm = new WorkspaceManager(storageDir);
		const ref = await wm.prepareRunWorkspace('run_wt_1', gitRepoDir);
		assert.equal(ref.kind, 'git_worktree');
		assert.equal(ref.branchName, 'nodal/run_wt_1');

		// Edit inside the isolated worktree; base repo must stay clean
		fs.writeFileSync(path.join(ref.rootPath, 'hello.txt'), 'from worktree\n', 'utf8');
		assert.equal(fs.existsSync(path.join(gitRepoDir, 'hello.txt')), false);

		// Merge on approval
		const merged = await wm.applyRunWorkspace(ref, gitRepoDir);
		assert.equal(merged.ok, true);
		assert.equal(fs.existsSync(path.join(gitRepoDir, 'hello.txt')), true);

		await wm.cleanupRunWorkspace(ref, gitRepoDir);
		assert.equal(fs.existsSync(ref.rootPath), false);
	});

	it('enforces app-wide concurrency cap across simultaneous sessions', async () => {
		let activeSubagents = 0;
		let maxActiveSubagents = 0;

		const fakeProvider = new FakeModelAdapter(async req => {
			if (req.agentId.startsWith('agent_orchestrator_')) {
				const tag = req.messages[0].content.includes('S2') ? 's2' : 's1';
				return {
					assistantText: JSON.stringify({
						mode: 'parallel',
						rationale: 'Three independent tasks',
						tasks: [
							{ id: `${tag}_1`, title: 'T1', goal: '1', role: 'ui', dependsOn: [], ownedPaths: [`${tag}_1.ts`], expectedOutputs: [] },
							{ id: `${tag}_2`, title: 'T2', goal: '2', role: 'backend', dependsOn: [], ownedPaths: [`${tag}_2.ts`], expectedOutputs: [] },
							{ id: `${tag}_3`, title: 'T3', goal: '3', role: 'docs', dependsOn: [], ownedPaths: [`${tag}_3.md`], expectedOutputs: [] }
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 50,
					tokensOut: 50,
					creditsUsed: 0.01
				};
			}

			activeSubagents += 1;
			maxActiveSubagents = Math.max(maxActiveSubagents, activeSubagents);
			try {
				await delay(35);
				const match = req.messages[0].content.match(/Task ID:\s*(\S+)/);
				const taskId = match ? match[1] : 't1';
				return {
					assistantText: '',
					toolCalls: [{ id: `h_${taskId}`, name: 'submit_handoff', input: { taskId, summary: 'ok', filesChanged: [], decisions: [], openIssues: [] } }],
					stopReason: 'tool_use',
					tokensIn: 40,
					tokensOut: 30,
					creditsUsed: 0.01
				};
			} finally {
				activeSubagents -= 1;
			}
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider,
			maxConcurrentAgentsAppWide: 2
		});

		const s1Id = runtime.store.getState().activeSessionId!;
		const create2 = await runtime.router.dispatch({ command: 'session.create', title: 'S2' });
		const s2Id = (create2.data as Session).id;

		const r1 = await runtime.orchestrator!.startRun({ session: runtime.store.getState().sessions[s1Id], request: 'S1 work', autoRun: true, maxConcurrentAgents: 3 });
		const r2 = await runtime.orchestrator!.startRun({ session: runtime.store.getState().sessions[s2Id], request: 'S2 work', autoRun: true, maxConcurrentAgents: 3 });

		await Promise.all([r1.completion, r2.completion]);
		assert.ok(maxActiveSubagents <= 2, `App-wide cap of 2 was exceeded (observed ${maxActiveSubagents})`);
		runtime.dispose();
	});

	it('recovers interrupted runs on restart and resumes without redoing completed tasks', async () => {
		// Seed a crashed run on disk: t1 is done, t2 was running
		const seedStore = new RunStore({ storageDir });
		const sess: Session = {
			id: 'sess_rec',
			title: 'Recovery Session',
			createdAt: 1000,
			updatedAt: 1000,
			activeRunId: 'run_rec',
			runIds: ['run_rec'],
			messages: [],
			workspace: { kind: 'shared', rootPath: workspaceDir },
			privacyMode: 'standard',
			autoRun: true
		};
		const crashedRun: Run = {
			id: 'run_rec',
			sessionId: 'sess_rec',
			request: 'Recover me',
			mode: 'pipeline',
			status: 'running',
			plan: { version: 1, rationale: 'test', taskOrder: ['t1', 't2'], approvedByUser: true },
			tasks: {
				t1: {
					id: 't1',
					title: 'Already done',
					goal: 'Done before crash',
					role: 'backend',
					dependsOn: [],
					ownedPaths: ['a.ts'],
					readPaths: [],
					expectedOutputs: [],
					status: 'done',
					attempts: 1,
					maxAttempts: 2,
					handoff: { taskId: 't1', summary: 'Completed before crash', filesChanged: [], decisions: [], openIssues: [] }
				},
				t2: {
					id: 't2',
					title: 'Remaining task',
					goal: 'Finish after restart',
					role: 'ui',
					dependsOn: ['t1'],
					ownedPaths: ['b.ts'],
					readPaths: [],
					expectedOutputs: [],
					status: 'running',
					attempts: 0,
					maxAttempts: 2
				}
			},
			budget: { ...DEFAULT_RUN_BUDGET },
			usage: { tokensIn: 100, tokensOut: 50, credits: 0.01, perAgent: {} },
			createdAt: 1000
		};
		seedStore.saveSession(sess);
		seedStore.saveRun(crashedRun);

		const executedTaskIds: string[] = [];
		const fakeProvider = new FakeModelAdapter(req => {
			const match = req.messages[0].content.match(/Task ID:\s*(\S+)/);
			const taskId = match ? match[1] : 'unknown';
			executedTaskIds.push(taskId);
			return {
				assistantText: '',
				toolCalls: [{ id: 'h_t2', name: 'submit_handoff', input: { taskId, summary: 'Finished after crash recovery.', filesChanged: [], decisions: [], openIssues: [] } }],
				stopReason: 'tool_use',
				tokensIn: 50,
				tokensOut: 30,
				creditsUsed: 0.01
			};
		});

		// Fresh runtime simulates app restart
		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider
		});

		const recovered = runtime.store.getState().runs['run_rec'];
		assert.equal(recovered.status, 'paused');
		assert.equal(recovered.pauseReason, 'interrupted by app close');
		assert.equal(recovered.tasks.t1.status, 'done');
		assert.equal(recovered.tasks.t2.status, 'ready');

		const resumed = runtime.orchestrator!.resumePersistedRun('run_rec');
		assert.equal(resumed.ok, true);
		await resumed.completion;

		assert.deepEqual(executedTaskIds, ['t2'], 'Completed task t1 must NEVER be redone on resume');
		assert.equal(runtime.store.getState().runs['run_rec'].status, 'completed');
		runtime.dispose();
	});
});
