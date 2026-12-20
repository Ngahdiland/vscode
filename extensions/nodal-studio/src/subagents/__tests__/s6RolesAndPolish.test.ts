/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { checkPreflightCredits, estimatePlanCost } from '../gateway/costEstimator';
import { FakeModelAdapter, ModelGateway } from '../gateway/modelGateway';
import { EventBus } from '../store/eventBus';
import { RunStore } from '../store/runStore';
import { ToolExecutor } from '../tools/toolExecutor';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';
import { DEFAULT_RUN_BUDGET, Run, SimpleCancellationTokenSource, Task } from '../types';

describe('Milestone S6: Roles (Reviewer/Docs/Explorer), Cost Control, Privacy Modes & Encryption', () => {
	let tmpDir: string;
	let workspaceDir: string;
	let storageDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s6-'));
		workspaceDir = path.join(tmpDir, 'workspace');
		storageDir = path.join(tmpDir, 'storage');
		fs.mkdirSync(workspaceDir, { recursive: true });
		fs.writeFileSync(path.join(workspaceDir, '.env.example'), 'STRIPE_KEY=pk_example_should_be_stripped\nDB_URL=postgres://localhost/demo\n', 'utf8');
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('estimates plan cost per role/model and blocks pre-flight when credits are insufficient', () => {
		const mk = (id: string, role: Task['role']): Task => ({
			id,
			title: id,
			goal: id,
			role,
			dependsOn: [],
			ownedPaths: [],
			readPaths: [],
			expectedOutputs: [],
			status: 'queued',
			attempts: 0,
			maxAttempts: 2
		});
		const tasks = [mk('t1', 'ui'), mk('t2', 'backend'), mk('t3', 'tester'), mk('t4', 'reviewer')];
		const est = estimatePlanCost(tasks, role => (role === 'tester' ? 'gemini-2.5-flash' : 'claude-sonnet-4-6'));
		assert.equal(est.agentCount, 4);
		assert.ok(est.totalCredits > 0);

		const okCheck = checkPreflightCredits(est, 10);
		assert.equal(okCheck.allowed, true);

		const lowCheck = checkPreflightCredits(est, 0.01);
		assert.equal(lowCheck.allowed, false);
		assert.match(lowCheck.suggestion ?? '', /exceeds available balance/i);
	});

	it('enforces local_only privacy mode (blocks remote provider, allows local provider) and strict .env.example names-only', async () => {
		const runStore = new RunStore({ storageDir });
		const eventBus = new EventBus({ runStore, batchIntervalMs: 0 });
		const cts = new SimpleCancellationTokenSource();

		// Remote provider blocked in local_only mode
		const remoteProvider = new FakeModelAdapter(() => ({
			assistantText: 'remote',
			toolCalls: [],
			stopReason: 'end_turn',
			tokensIn: 10,
			tokensOut: 10,
			creditsUsed: 0.01
		}), { isLocal: false });

		const remoteGw = new ModelGateway({
			provider: remoteProvider,
			eventBus,
			getPrivacyMode: () => 'local_only'
		});

		await assert.rejects(
			() => remoteGw.call({
				runId: 'run_local_test',
				agentId: 'agent_1',
				model: 'claude-sonnet-4-6',
				systemPrompt: 'test',
				messages: [{ role: 'user', content: 'hi' }],
				tools: [],
				workspaceName: 'ws',
				cancellationToken: cts.token
			}, DEFAULT_RUN_BUDGET),
			/local_only/
		);
		assert.ok(runStore.loadRunEvents('run_local_test').some(e => e.type === 'security.blocked' && e.rule === 'local_only_mode'));

		// Local provider allowed in local_only mode
		const localProvider = new FakeModelAdapter(() => ({
			assistantText: 'local ok',
			toolCalls: [],
			stopReason: 'end_turn',
			tokensIn: 10,
			tokensOut: 10,
			creditsUsed: 0
		}), { isLocal: true });

		const localGw = new ModelGateway({
			provider: localProvider,
			eventBus,
			getPrivacyMode: () => 'local_only'
		});
		const localRes = await localGw.call({
			runId: 'run_local_ok',
			agentId: 'agent_1',
			model: 'qwen2.5-coder:7b',
			systemPrompt: 'test',
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			workspaceName: 'ws',
			cancellationToken: cts.token
		}, DEFAULT_RUN_BUDGET);
		assert.equal(localRes.assistantText, 'local ok');

		// Strict mode strips values from .env.example (names only)
		const executor = new ToolExecutor({ eventBus });
		const readRes = await executor.execute(
			{ id: 'c_ex', name: 'read_file', input: { path: '.env.example' } },
			{
				runId: 'run_strict_ex',
				agentId: 'agent_1',
				workspaceRoot: workspaceDir,
				allowedTools: ['read_file'],
				privacyMode: 'strict',
				cancellationToken: cts.token
			}
		);
		assert.equal(readRes.ok, true);
		const content = (readRes.output as { content: string }).content;
		assert.equal(content.includes('STRIPE_KEY='), true);
		assert.equal(content.includes('pk_example_should_be_stripped'), false, 'strict mode must strip .env.example values');

		cts.dispose();
		eventBus.dispose();
	});

	it('encrypts run history at rest with AES-256-GCM and decrypts cleanly on reload', () => {
		const key = crypto.randomBytes(32);
		const encStore1 = new RunStore({ storageDir, encryptionKey: key });

		const run: Run = {
			id: 'run_enc_1',
			sessionId: 'sess_1',
			request: 'CONFIDENTIAL_PROJECT_ROADMAP_ALPHA',
			mode: 'direct',
			status: 'completed',
			plan: { version: 1, rationale: 'Encrypted test', taskOrder: [], approvedByUser: true },
			tasks: {},
			budget: { ...DEFAULT_RUN_BUDGET },
			usage: { tokensIn: 10, tokensOut: 10, credits: 0.01, perAgent: {} },
			createdAt: 1000,
			summary: 'CONFIDENTIAL_SUMMARY_BETA'
		};

		encStore1.saveRun(run);
		encStore1.appendEvent({
			type: 'run.summary',
			runId: 'run_enc_1',
			summary: 'CONFIDENTIAL_SUMMARY_BETA',
			at: 2000
		});

		// Raw files on disk MUST NOT contain plaintext
		const rawRunDisk = fs.readFileSync(path.join(storageDir, 'runs', 'run_enc_1', 'run.json'), 'utf8');
		const rawEventsDisk = fs.readFileSync(path.join(storageDir, 'runs', 'run_enc_1', 'events.jsonl'), 'utf8');
		assert.equal(rawRunDisk.includes('CONFIDENTIAL_PROJECT_ROADMAP_ALPHA'), false);
		assert.equal(rawEventsDisk.includes('CONFIDENTIAL_SUMMARY_BETA'), false);
		assert.equal(rawRunDisk.startsWith('enc:v1:'), true);

		// Fresh RunStore with same key decrypts cleanly
		const encStore2 = new RunStore({ storageDir, encryptionKey: key });
		const loadedRun = encStore2.loadRun('run_enc_1');
		const loadedEvents = encStore2.loadRunEvents('run_enc_1');
		assert.equal(loadedRun?.request, 'CONFIDENTIAL_PROJECT_ROADMAP_ALPHA');
		assert.equal(loadedEvents.length, 1);
		assert.equal(loadedEvents[0].type, 'run.summary');
	});

	it('runs explorer (read-only), docs (writes docs/API.md), and reviewer (read-only with security findings)', async () => {
		const fakeProvider = new FakeModelAdapter(req => {
			if (req.agentId.startsWith('agent_orchestrator_')) {
				return {
					assistantText: JSON.stringify({
						mode: 'parallel',
						rationale: 'Explore codebase, write API docs, and run security review.',
						tasks: [
							{ id: 't_exp', title: 'Explore codebase', goal: 'List files', role: 'explorer', dependsOn: [], ownedPaths: [], expectedOutputs: [] },
							{ id: 't_docs', title: 'Write API docs', goal: 'Write docs/API.md', role: 'docs', dependsOn: ['t_exp'], ownedPaths: ['docs/**'], expectedOutputs: ['docs/API.md'] },
							{ id: 't_rev', title: 'Security review', goal: 'Audit auth', role: 'reviewer', dependsOn: ['t_exp'], ownedPaths: [], expectedOutputs: ['Security findings'] }
						]
					}),
					toolCalls: [],
					stopReason: 'end_turn',
					tokensIn: 100,
					tokensOut: 100,
					creditsUsed: 0.02
				};
			}

			const toolTurns = req.messages.filter(m => m.role === 'tool').length;
			if (req.agentId.startsWith('agent_explorer_')) {
				if (toolTurns === 0) {
					// Explorer tries to write (must be blocked by role_tool_whitelist!) and lists files
					return {
						assistantText: 'Exploring',
						toolCalls: [
							{ id: 'tc_exp_bad', name: 'write_file', input: { path: 'hack.ts', content: 'x' } },
							{ id: 'tc_exp_list', name: 'list_dir', input: {} }
						],
						stopReason: 'tool_use',
						tokensIn: 60,
						tokensOut: 40,
						creditsUsed: 0.01
					};
				}
				return {
					assistantText: '',
					toolCalls: [{ id: 'h_exp', name: 'submit_handoff', input: { taskId: 't_exp', summary: 'Mapped workspace structure.', filesChanged: [], decisions: [], openIssues: [] } }],
					stopReason: 'tool_use',
					tokensIn: 60,
					tokensOut: 30,
					creditsUsed: 0.01
				};
			}

			if (req.agentId.startsWith('agent_docs_')) {
				if (toolTurns === 0) {
					return {
						assistantText: 'Writing docs',
						toolCalls: [{ id: 'tc_docs', name: 'write_file', input: { path: 'docs/API.md', content: '# API Reference\n' } }],
						stopReason: 'tool_use',
						tokensIn: 60,
						tokensOut: 40,
						creditsUsed: 0.01
					};
				}
				return {
					assistantText: '',
					toolCalls: [{ id: 'h_docs', name: 'submit_handoff', input: { taskId: 't_docs', summary: 'Wrote docs/API.md.', filesChanged: [{ path: 'docs/API.md', change: 'added' }], decisions: [], openIssues: [] } }],
					stopReason: 'tool_use',
					tokensIn: 60,
					tokensOut: 30,
					creditsUsed: 0.01
				};
			}

			if (req.agentId.startsWith('agent_reviewer_')) {
				if (toolTurns === 0) {
					// Reviewer is read-only: write_file must be blocked!
					return {
						assistantText: 'Reviewing',
						toolCalls: [{ id: 'tc_rev_bad', name: 'write_file', input: { path: 'rev.ts', content: 'x' } }],
						stopReason: 'tool_use',
						tokensIn: 60,
						tokensOut: 30,
						creditsUsed: 0.01
					};
				}
				return {
					assistantText: '',
					toolCalls: [{
						id: 'h_rev',
						name: 'submit_handoff',
						input: {
							taskId: 't_rev',
							summary: 'Security review completed.',
							filesChanged: [],
							decisions: ['Verified env vars are referenced by name only.'],
							openIssues: ['Add rate limiting on POST /api/login']
						}
					}],
					stopReason: 'tool_use',
					tokensIn: 60,
					tokensOut: 40,
					creditsUsed: 0.01
				};
			}

			throw new Error(`Unexpected agent: ${req.agentId}`);
		});

		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0,
			modelProvider: fakeProvider
		});
		const session = runtime.store.getState().sessions[runtime.store.getState().activeSessionId!];
		const { runId, completion } = await runtime.orchestrator!.startRun({
			session,
			request: 'Audit codebase and write API docs',
			autoRun: true
		});
		await completion;

		const finalRun = runtime.store.getState().runs[runId];
		assert.equal(finalRun.status, 'completed');
		assert.equal(fs.existsSync(path.join(workspaceDir, 'docs/API.md')), true);
		assert.equal(fs.existsSync(path.join(workspaceDir, 'hack.ts')), false, 'Explorer must be read-only');
		assert.equal(fs.existsSync(path.join(workspaceDir, 'rev.ts')), false, 'Reviewer must be read-only');
		assert.deepEqual(finalRun.tasks.t_rev.handoff?.openIssues, ['Add rate limiting on POST /api/login']);

		const events = runtime.store.getState().eventsByRun[runId];
		assert.ok(events.filter(e => e.type === 'security.blocked' && e.rule === 'role_tool_whitelist').length >= 2);
		runtime.dispose();
	});
});
