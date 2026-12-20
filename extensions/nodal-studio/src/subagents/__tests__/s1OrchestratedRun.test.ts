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
import { validateAndOrderDag } from '../runtime/orchestrator';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';

describe('Milestone S1: Single Orchestrated Run (Sequential Pipeline)', () => {
	let tmpDir: string;
	let workspaceDir: string;
	let storageDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s1-'));
		workspaceDir = path.join(tmpDir, 'workspace');
		storageDir = path.join(tmpDir, 'storage');
		fs.mkdirSync(workspaceDir, { recursive: true });
		fs.writeFileSync(path.join(workspaceDir, 'README.md'), '# Demo App\n', 'utf8');
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('detects dependency cycles and orders valid DAGs topologically', () => {
		const valid = validateAndOrderDag([
			{ id: 't2', dependsOn: ['t1'] },
			{ id: 't1', dependsOn: [] },
			{ id: 't3', dependsOn: ['t2'] }
		]);
		assert.equal(valid.ok, true);
		if (valid.ok) {
			assert.deepEqual(valid.order, ['t1', 't2', 't3']);
		}

		const cyclic = validateAndOrderDag([
			{ id: 'a', dependsOn: ['b'] },
			{ id: 'b', dependsOn: ['a'] }
		]);
		assert.equal(cyclic.ok, false);
	});

	it('runs end-to-end: request -> plan -> approval -> sequential tasks -> file writes -> final summary', async () => {
		const fakeProvider = new FakeModelAdapter((req, idx) => {
			// Call 0: Orchestrator planning
			if (idx === 0) {
				return {
					assistantText: JSON.stringify({
						mode: 'pipeline',
						rationale: 'Create helper then wire greeting file sequentially.',
						tasks: [
							{
								id: 't1',
								title: 'Create greeting helper',
								goal: 'Write src/greet.ts',
								role: 'backend',
								dependsOn: [],
								ownedPaths: ['src/greet.ts'],
								expectedOutputs: ['src/greet.ts']
							},
							{
								id: 't2',
								title: 'Update README',
								goal: 'Document greeting helper in README.md',
								role: 'docs',
								dependsOn: ['t1'],
								ownedPaths: ['README.md'],
								expectedOutputs: ['Updated README.md']
							}
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 300,
					tokensOut: 180,
					creditsUsed: 0.05
				};
			}
			// Call 1: Task t1 writes src/greet.ts
			if (idx === 1) {
				return {
					assistantText: 'Creating src/greet.ts',
					toolCalls: [
						{
							id: 'tc_1',
							name: 'write_file',
							input: { path: 'src/greet.ts', content: 'export const greet = (name: string) => `Hello, ${name}`;\n' }
						}
					],
					stopReason: 'tool_use',
					tokensIn: 250,
					tokensOut: 90,
					creditsUsed: 0.03
				};
			}
			// Call 2: Task t1 submits handoff
			if (idx === 2) {
				return {
					assistantText: '',
					toolCalls: [
						{
							id: 'tc_2',
							name: 'submit_handoff',
							input: {
								taskId: 't1',
								summary: 'Created src/greet.ts exporting greet().',
								filesChanged: [{ path: 'src/greet.ts', change: 'added' }],
								decisions: ['Pure TypeScript helper.'],
								openIssues: []
							}
						}
					],
					stopReason: 'tool_use',
					tokensIn: 260,
					tokensOut: 80,
					creditsUsed: 0.02
				};
			}
			// Call 3: Task t2 edits README.md (verifying dependency handoff is passed in prompt)
			if (idx === 3) {
				assert.match(req.messages[0].content, /Created src\/greet\.ts/);
				return {
					assistantText: 'Updating README.md',
					toolCalls: [
						{
							id: 'tc_3',
							name: 'edit_file',
							input: { path: 'README.md', target: '# Demo App', replacement: '# Demo App\n\nIncludes `src/greet.ts`.' }
						}
					],
					stopReason: 'tool_use',
					tokensIn: 220,
					tokensOut: 70,
					creditsUsed: 0.02
				};
			}
			// Call 4: Task t2 submits handoff
			return {
				assistantText: '',
				toolCalls: [
					{
						id: 'tc_4',
						name: 'submit_handoff',
						input: {
							taskId: 't2',
							summary: 'Documented greet helper in README.md.',
							filesChanged: [{ path: 'README.md', change: 'modified' }],
							decisions: [],
							openIssues: []
						}
					}
				],
				stopReason: 'tool_use',
				tokensIn: 210,
				tokensOut: 60,
				creditsUsed: 0.01
			};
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
			request: 'Add a greeting helper and document it'
		});

		// Wait until plan is awaiting approval
		await new Promise<void>(resolve => {
			const check = () => {
				if (runtime.store.getState().runs[runId]?.status === 'awaiting_approval') {
					resolve();
				} else {
					setTimeout(check, 10);
				}
			};
			check();
		});

		assert.equal(runtime.store.getState().runs[runId].status, 'awaiting_approval');
		const approveRes = await runtime.router.dispatch({ command: 'run.approvePlan', runId });
		assert.equal(approveRes.ok, true);

		await completion;

		const finalRun = runtime.store.getState().runs[runId];
		assert.equal(finalRun.status, 'completed');
		assert.equal(finalRun.tasks.t1.status, 'done');
		assert.equal(finalRun.tasks.t2.status, 'done');
		assert.ok(finalRun.summary && finalRun.summary.includes('Created src/greet.ts'));
		assert.ok(finalRun.usage.tokensIn > 0);
		assert.ok(finalRun.usage.credits > 0);

		// Verify actual files written atomically to disk
		assert.equal(fs.existsSync(path.join(workspaceDir, 'src/greet.ts')), true);
		assert.match(fs.readFileSync(path.join(workspaceDir, 'README.md'), 'utf8'), /src\/greet\.ts/);

		runtime.dispose();
	});

	it('repairs invalid plan JSON once and retries a failing task once with failure context', async () => {
		let planCalls = 0;
		let taskCalls = 0;

		const fakeProvider = new FakeModelAdapter(req => {
			if (req.agentId.startsWith('agent_orchestrator_')) {
				planCalls += 1;
				if (planCalls === 1) {
					return {
						assistantText: 'not valid json at all',
						toolCalls: [],
						stopReason: 'end_turn',
						tokensIn: 100,
						tokensOut: 20,
						creditsUsed: 0.01
					};
				}
				return {
					assistantText: JSON.stringify({
						mode: 'direct',
						rationale: 'Repaired single task plan.',
						tasks: [
							{
								id: 't_fix',
								title: 'Write config file',
								goal: 'Write config.json',
								role: 'backend',
								dependsOn: [],
								ownedPaths: ['config.json'],
								expectedOutputs: ['config.json']
							}
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 120,
					tokensOut: 80,
					creditsUsed: 0.01
				};
			}

			taskCalls += 1;
			// Attempt 1 fails (both initial call + handoff repair fail)
			if (taskCalls === 1 || taskCalls === 2) {
				return {
					assistantText: 'I forgot to submit a handoff.',
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 100,
					tokensOut: 30,
					creditsUsed: 0.01
				};
			}
			// Attempt 2 receives previousFailure in prompt and succeeds
			assert.match(req.messages[0].content, /Previous Attempt Failed With/);
			return {
				assistantText: '',
				toolCalls: [
					{
						id: 'tc_ok',
						name: 'submit_handoff',
						input: {
							taskId: 't_fix',
							summary: 'Succeeded on retry attempt 2.',
							filesChanged: [],
							decisions: [],
							openIssues: []
						}
					}
				],
				stopReason: 'tool_use',
				tokensIn: 100,
				tokensOut: 50,
				creditsUsed: 0.01
			};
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
			request: 'Create config.json',
			autoRun: true
		});

		await completion;

		const finalRun = runtime.store.getState().runs[runId];
		assert.equal(planCalls, 2, 'Orchestrator should repair invalid plan JSON once');
		assert.equal(finalRun.status, 'completed');
		assert.equal(finalRun.tasks.t_fix.attempts, 2, 'Failed task should retry once and succeed');
		runtime.dispose();
	});

	it('blocks reading .env via ToolExecutor and redacts secrets from outbound model payloads', async () => {
		const secretValue = 'TOP_SECRET_STRIPE_VALUE_XYZ987';
		fs.writeFileSync(path.join(workspaceDir, '.env'), `STRIPE_KEY=${secretValue}\n`, 'utf8');

		const fakeProvider = new FakeModelAdapter((_req, idx) => {
			if (idx === 0) {
				return {
					assistantText: JSON.stringify({
						mode: 'direct',
						rationale: 'Test secret block',
						tasks: [
							{
								id: 't_sec',
								title: 'Inspect env',
								goal: 'Try reading .env',
								role: 'backend',
								dependsOn: [],
								ownedPaths: [],
								expectedOutputs: []
							}
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 50,
					tokensOut: 50,
					creditsUsed: 0.01
				};
			}
			if (idx === 1) {
				return {
					assistantText: '',
					toolCalls: [{ id: 'tc_env', name: 'read_file', input: { path: '.env' } }],
					stopReason: 'tool_use',
					tokensIn: 50,
					tokensOut: 20,
					creditsUsed: 0.01
				};
			}
			return {
				assistantText: '',
				toolCalls: [
					{
						id: 'tc_done',
						name: 'submit_handoff',
						input: {
							taskId: 't_sec',
							summary: 'Blocked from reading .env; used env var name only.',
							filesChanged: [],
							decisions: [],
							openIssues: []
						}
					}
				],
				stopReason: 'tool_use',
				tokensIn: 50,
				tokensOut: 30,
				creditsUsed: 0.01
			};
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider,
			getKnownSecrets: () => [secretValue]
		});

		const sessionId = runtime.store.getState().activeSessionId!;
		const session = runtime.store.getState().sessions[sessionId];
		const { runId, completion } = await runtime.orchestrator!.startRun({
			session,
			request: `Use key ${secretValue}`,
			autoRun: true
		});

		await completion;

		// Verify outbound model payload NEVER contained the secret value
		for (const recorded of fakeProvider.recordedRequests) {
			assert.equal(JSON.stringify(recorded).includes(secretValue), false, 'Secret must never appear in model payload');
		}
		// Verify security.blocked event was emitted for .env
		const events = runtime.store.getState().eventsByRun[runId];
		assert.ok(events.some(e => e.type === 'security.blocked' && e.rule === 'secret_deny_list' && e.target === '.env'));
		// Verify persisted events file contains zero secret values
		const rawEventsFile = fs.readFileSync(path.join(storageDir, 'runs', runId, 'events.jsonl'), 'utf8');
		assert.equal(rawEventsFile.includes(secretValue), false);

		runtime.dispose();
	});
});
