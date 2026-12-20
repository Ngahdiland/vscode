/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FakeModelAdapter } from '../gateway/modelGateway';
import { computeCriticalPathDepths } from '../runtime/scheduler';
import {
	FileWriteLockManager,
	doOwnedPathsOverlap,
	isPathOwned,
	isSharedProtectedFile,
	matchesGlobPattern
} from '../tools/fileOwnership';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';
import { Task } from '../types';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('Milestone S2: Parallel Execution, File Ownership, Write Locks & Contract', () => {
	let tmpDir: string;
	let workspaceDir: string;
	let storageDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s2-'));
		workspaceDir = path.join(tmpDir, 'workspace');
		storageDir = path.join(tmpDir, 'storage');
		fs.mkdirSync(workspaceDir, { recursive: true });
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('matches owned-path globs, detects overlaps, identifies shared files, and serializes per-file write locks', async () => {
		assert.equal(matchesGlobPattern('src/components/LoginForm.tsx', 'src/components/**'), true);
		assert.equal(matchesGlobPattern('src/api/login.ts', 'src/components/**'), false);
		assert.equal(matchesGlobPattern('tests/login.test.ts', '**/*.test.*'), true);
		assert.equal(isPathOwned('src/api/login.ts', ['src/api/**']), true);
		assert.equal(isPathOwned('src/components/LoginForm.tsx', ['src/api/**']), false);

		assert.equal(doOwnedPathsOverlap(['src/components/**'], ['src/api/**']), false);
		assert.equal(doOwnedPathsOverlap(['src/components/**'], ['src/components/Button.tsx']), true);
		assert.equal(doOwnedPathsOverlap(['src/api/login.ts'], ['src/api/login.ts']), true);

		assert.equal(isSharedProtectedFile('package.json'), true);
		assert.equal(isSharedProtectedFile('src/app/layout.tsx'), true);
		assert.equal(isSharedProtectedFile('src/components/LoginForm.tsx'), false);

		// Per-file write lock serializes concurrent critical sections
		const locks = new FileWriteLockManager();
		const trace: string[] = [];
		const targetFile = path.join(workspaceDir, 'shared.txt');
		await Promise.all([
			locks.withLock(targetFile, async () => {
				trace.push('a-start');
				await delay(30);
				trace.push('a-end');
			}),
			locks.withLock(targetFile, async () => {
				trace.push('b-start');
				await delay(10);
				trace.push('b-end');
			})
		]);
		assert.deepEqual(trace, ['a-start', 'a-end', 'b-start', 'b-end']);
	});

	it('computes critical-path depth so longer dependent chains get higher priority', () => {
		const mkTask = (id: string, dependsOn: string[]): Task => ({
			id,
			title: id,
			goal: id,
			role: 'ui',
			dependsOn,
			ownedPaths: [`${id}.ts`],
			readPaths: [],
			expectedOutputs: [],
			status: 'queued',
			attempts: 0,
			maxAttempts: 2
		});
		const depths = computeCriticalPathDepths({
			a: mkTask('a', []),
			b: mkTask('b', ['a']),
			c: mkTask('c', ['b']),
			short: mkTask('short', [])
		});
		assert.equal(depths.a, 2);
		assert.equal(depths.b, 1);
		assert.equal(depths.c, 0);
		assert.equal(depths.short, 0);
	});

	it('runs UI + Backend genuinely in parallel after Contract, enforces owned paths, and runs Tester after both', async () => {
		let activeWorkers = 0;
		let maxConcurrentObserved = 0;
		const finishedAt: Record<string, number> = {};
		let testerStartedAt = 0;
		let uiWriteBlockedResult: unknown = null;

		const fakeProvider = new FakeModelAdapter(async req => {
			// Orchestrator planning
			if (req.agentId.startsWith('agent_orchestrator_') && req.messages[0].content.includes('Plan the following')) {
				return {
					assistantText: JSON.stringify({
						mode: 'parallel',
						rationale: 'Build LoginForm UI and POST /api/login in parallel, then run Tester.',
						tasks: [
							{
								id: 't_ui',
								title: 'Build LoginForm',
								goal: 'Create src/components/LoginForm.tsx',
								role: 'ui',
								dependsOn: [],
								ownedPaths: ['src/components/**'],
								expectedOutputs: ['src/components/LoginForm.tsx']
							},
							{
								id: 't_backend',
								title: 'Build Login API',
								goal: 'Create src/api/login.ts',
								role: 'backend',
								dependsOn: [],
								ownedPaths: ['src/api/**'],
								expectedOutputs: ['src/api/login.ts']
							},
							{
								id: 't_tester',
								title: 'Verify Login Integration',
								goal: 'Write tests/login.test.ts',
								role: 'tester',
								dependsOn: ['t_ui', 't_backend'],
								ownedPaths: ['tests/**'],
								expectedOutputs: ['tests/login.test.ts']
							}
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 200,
					tokensOut: 150,
					creditsUsed: 0.04
				};
			}

			// Orchestrator contract generation
			if (req.agentId.startsWith('agent_orchestrator_') && req.messages[0].content.includes('shared contract')) {
				return {
					assistantText: JSON.stringify({
						version: 1,
						routes: [{ method: 'POST', path: '/api/login' }],
						components: [{ name: 'LoginForm', props: { onSuccess: '() => void' } }],
						envVarNames: ['JWT_SECRET']
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 140,
					tokensOut: 90,
					creditsUsed: 0.02
				};
			}

			// Track true concurrency across subagents
			activeWorkers += 1;
			maxConcurrentObserved = Math.max(maxConcurrentObserved, activeWorkers);
			try {
				await delay(35);

				// UI subagent: first tries writing to backend path (must be blocked!), then writes its own file, then handoff
				if (req.agentId.startsWith('agent_ui_')) {
					assert.match(req.messages[0].content, /Shared Contract \(v1\)/);
					const toolTurnCount = req.messages.filter(m => m.role === 'tool').length;
					if (toolTurnCount === 0) {
						return {
							assistantText: 'Trying out-of-bounds write first, plus owned write',
							toolCalls: [
								{ id: 'tc_ui_bad', name: 'write_file', input: { path: 'src/api/unauthorized.ts', content: 'bad' } },
								{ id: 'tc_ui_ok', name: 'write_file', input: { path: 'src/components/LoginForm.tsx', content: 'export const LoginForm = () => null;\n' } }
							],
							stopReason: 'tool_use',
							tokensIn: 120,
							tokensOut: 60,
							creditsUsed: 0.02
						};
					}
					const lastToolMsg = req.messages[req.messages.length - 1];
					uiWriteBlockedResult = lastToolMsg.toolResults?.find(r => r.toolCallId === 'tc_ui_bad');
					finishedAt.t_ui = Date.now();
					return {
						assistantText: '',
						toolCalls: [
							{
								id: 'tc_ui_handoff',
								name: 'submit_handoff',
								input: {
									taskId: 't_ui',
									summary: 'Built LoginForm component matching contract.',
									filesChanged: [{ path: 'src/components/LoginForm.tsx', change: 'added' }],
									decisions: [],
									openIssues: []
								}
							}
						],
						stopReason: 'tool_use',
						tokensIn: 120,
						tokensOut: 50,
						creditsUsed: 0.01
					};
				}

				// Backend subagent
				if (req.agentId.startsWith('agent_backend_')) {
					assert.match(req.messages[0].content, /Shared Contract \(v1\)/);
					const toolTurnCount = req.messages.filter(m => m.role === 'tool').length;
					if (toolTurnCount === 0) {
						return {
							assistantText: 'Writing login API',
							toolCalls: [
								{ id: 'tc_be_ok', name: 'write_file', input: { path: 'src/api/login.ts', content: 'export const login = () => ({ ok: true });\n' } }
							],
							stopReason: 'tool_use',
							tokensIn: 120,
							tokensOut: 60,
							creditsUsed: 0.02
						};
					}
					finishedAt.t_backend = Date.now();
					return {
						assistantText: '',
						toolCalls: [
							{
								id: 'tc_be_handoff',
								name: 'submit_handoff',
								input: {
									taskId: 't_backend',
									summary: 'Implemented POST /api/login using process.env.JWT_SECRET.',
									filesChanged: [{ path: 'src/api/login.ts', change: 'added' }],
									decisions: [],
									openIssues: []
								}
							}
						],
						stopReason: 'tool_use',
						tokensIn: 120,
						tokensOut: 50,
						creditsUsed: 0.01
					};
				}

				// Tester subagent (must start only after BOTH UI & Backend finished, and receive both handoffs)
				if (req.agentId.startsWith('agent_tester_')) {
					if (testerStartedAt === 0) {
						testerStartedAt = Date.now();
					}
					assert.match(req.messages[0].content, /Built LoginForm component/);
					assert.match(req.messages[0].content, /Implemented POST \/api\/login/);
					const toolTurnCount = req.messages.filter(m => m.role === 'tool').length;
					if (toolTurnCount === 0) {
						return {
							assistantText: 'Writing tests',
							toolCalls: [
								{ id: 'tc_test_ok', name: 'write_file', input: { path: 'tests/login.test.ts', content: '// login test\n' } }
							],
							stopReason: 'tool_use',
							tokensIn: 100,
							tokensOut: 40,
							creditsUsed: 0.01
						};
					}
					return {
						assistantText: '',
						toolCalls: [
							{
								id: 'tc_test_handoff',
								name: 'submit_handoff',
								input: {
									taskId: 't_tester',
									summary: 'Verified LoginForm and POST /api/login integration.',
									filesChanged: [{ path: 'tests/login.test.ts', change: 'added' }],
									decisions: [],
									openIssues: []
								}
							}
						],
						stopReason: 'tool_use',
						tokensIn: 100,
						tokensOut: 40,
						creditsUsed: 0.01
					};
				}

				throw new Error(`Unexpected agent: ${req.agentId}`);
			} finally {
				activeWorkers -= 1;
			}
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider
		});

		const sessionId = runtime.store.getState().activeSessionId!;
		const session = runtime.store.getState().sessions[sessionId];
		const { runId, completion } = await runtime.orchestrator!.startRun({
			session,
			request: 'Build login UI and API with integration tests',
			autoRun: true,
			maxConcurrentAgents: 3
		});

		await completion;

		const finalRun = runtime.store.getState().runs[runId];
		assert.equal(finalRun.status, 'completed');
		assert.equal(finalRun.mode, 'parallel');
		assert.ok(finalRun.contract, 'Contract must be created before parallel UI + Backend work');
		assert.equal(maxConcurrentObserved, 2, 'UI and Backend must execute concurrently in parallel');
		assert.ok(testerStartedAt >= finishedAt.t_ui && testerStartedAt >= finishedAt.t_backend, 'Tester must start only after both UI and Backend finish');

		// Verify owned-path enforcement blocked the out-of-bounds write
		assert.equal((uiWriteBlockedResult as { ok?: boolean })?.ok, false);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/api/unauthorized.ts')), false);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/components/LoginForm.tsx')), true);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/api/login.ts')), true);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'tests/login.test.ts')), true);

		const events = runtime.store.getState().eventsByRun[runId];
		assert.ok(events.some(e => e.type === 'contract.created'));
		assert.ok(events.some(e => e.type === 'security.blocked' && e.rule === 'owned_path_enforcement' && e.target === 'src/api/unauthorized.ts'));

		runtime.dispose();
	});

	it('serializes overlapping ownedPaths/shared files and enforces concurrency cap + failure propagation', async () => {
		let active = 0;
		let maxConcurrent = 0;

		const fakeProvider = new FakeModelAdapter(async req => {
			if (req.agentId.startsWith('agent_orchestrator_')) {
				return {
					assistantText: JSON.stringify({
						mode: 'parallel',
						rationale: 'Three tasks where t1 and t2 touch shared package.json, and t3 depends on t2.',
						tasks: [
							{ id: 't1', title: 'Update deps A', goal: 'Edit package.json', role: 'backend', dependsOn: [], ownedPaths: ['package.json'], expectedOutputs: [] },
							{ id: 't2', title: 'Update deps B', goal: 'Edit package.json again', role: 'backend', dependsOn: [], ownedPaths: ['package.json'], expectedOutputs: [] },
							{ id: 't3', title: 'Run after t2', goal: 'Depends on t2', role: 'tester', dependsOn: ['t2'], ownedPaths: ['tests/**'], expectedOutputs: [] }
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 100,
					tokensOut: 100,
					creditsUsed: 0.01
				};
			}

			active += 1;
			maxConcurrent = Math.max(maxConcurrent, active);
			try {
				await delay(25);
				if (req.messages[0].content.includes('Task ID: t1')) {
					return {
						assistantText: '',
						toolCalls: [{ id: 'h1', name: 'submit_handoff', input: { taskId: 't1', summary: 't1 done', filesChanged: [], decisions: [], openIssues: [] } }],
						stopReason: 'tool_use',
						tokensIn: 50,
						tokensOut: 30,
						creditsUsed: 0.01
					};
				}
				// Make t2 fail on all attempts to verify failure propagation blocks t3
				return {
					assistantText: 'failing without handoff',
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 50,
					tokensOut: 20,
					creditsUsed: 0.01
				};
			} finally {
				active -= 1;
			}
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider
		});

		const sessionId = runtime.store.getState().activeSessionId!;
		const session = runtime.store.getState().sessions[sessionId];
		const { runId, completion } = await runtime.orchestrator!.startRun({
			session,
			request: 'Test overlap serialization and failure propagation',
			autoRun: true,
			maxConcurrentAgents: 3
		});

		await completion;

		const finalRun = runtime.store.getState().runs[runId];
		assert.equal(maxConcurrent, 1, 'Tasks owning overlapping package.json must never run concurrently');
		assert.equal(finalRun.status, 'failed');
		assert.equal(finalRun.tasks.t1.status, 'done');
		assert.equal(finalRun.tasks.t2.status, 'failed');
		assert.equal(finalRun.tasks.t3.status, 'blocked', 'Dependent task t3 must be marked blocked when t2 fails');
		runtime.dispose();
	});
});
