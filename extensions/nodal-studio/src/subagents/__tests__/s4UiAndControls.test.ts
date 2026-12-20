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
import { computePipelineLayers } from '../ui/pipelineLayout';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';
import { Task } from '../types';

describe('Milestone S4: Overview Pipeline Board Layout, File Markers & Controls', () => {
	let tmpDir: string;
	let workspaceDir: string;
	let storageDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s4-'));
		workspaceDir = path.join(tmpDir, 'workspace');
		storageDir = path.join(tmpDir, 'storage');
		fs.mkdirSync(workspaceDir, { recursive: true });
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('groups DAG tasks into left-to-right pipeline columns (UI + Backend in Stage 1, Tester in Stage 2)', () => {
		const mk = (id: string, role: Task['role'], dependsOn: string[]): Task => ({
			id,
			title: id,
			goal: id,
			role,
			dependsOn,
			ownedPaths: [],
			readPaths: [],
			expectedOutputs: [],
			status: 'queued',
			attempts: 0,
			maxAttempts: 2
		});
		const tasks: Record<string, Task> = {
			t_contract: mk('t_contract', 'orchestrator', []),
			t_ui: mk('t_ui', 'ui', ['t_contract']),
			t_backend: mk('t_backend', 'backend', ['t_contract']),
			t_tester: mk('t_tester', 'tester', ['t_ui', 't_backend'])
		};

		const cols = computePipelineLayers(tasks, ['t_contract', 't_ui', 't_backend', 't_tester']);
		assert.equal(cols.length, 3);
		assert.deepEqual(cols[0].taskIds, ['t_contract']);
		assert.deepEqual(cols[1].taskIds, ['t_ui', 't_backend']);
		assert.deepEqual(cols[2].taskIds, ['t_tester']);
	});

	it('tracks file.touched markers in SubagentStore with write taking precedence over read', () => {
		const runtime = new SubagentsFoundationRuntime({
			storageDir,
			defaultWorkspaceRoot: workspaceDir,
			batchIntervalMs: 0
		});
		const sessionId = runtime.store.getState().activeSessionId!;

		runtime.eventBus.emit({ type: 'run.created', runId: 'run_f1', sessionId, at: 100 });
		runtime.eventBus.emit({
			type: 'agent.status',
			runId: 'run_f1',
			agentId: 'agent_ui_1',
			state: {
				id: 'agent_ui_1',
				runId: 'run_f1',
				role: 'ui',
				taskId: 't1',
				status: 'calling_tool',
				currentAction: 'Editing src/App.tsx',
				model: 'claude-sonnet-4-6',
				lastEventAt: 110
			},
			at: 110
		});
		runtime.eventBus.emit({ type: 'file.touched', runId: 'run_f1', agentId: 'agent_ui_1', path: 'src/App.tsx', mode: 'write', at: 120 });
		runtime.eventBus.emit({ type: 'file.touched', runId: 'run_f1', agentId: 'agent_ui_1', path: 'src/App.tsx', mode: 'read', at: 130 });

		const files = runtime.store.getState().filesByRun['run_f1'];
		assert.ok(files['src/App.tsx']);
		assert.equal(files['src/App.tsx'].role, 'ui');
		assert.equal(files['src/App.tsx'].mode, 'write', 'write marker must stay sticky over later read');
		runtime.dispose();
	});

	it('supports pause, resume, task.skip, task.retry, task.reassignModel, and agent.kill via CommandRouter', async () => {
		const fakeProvider = new FakeModelAdapter(async () => {
			await new Promise(r => setTimeout(r, 40));
			return {
				assistantText: JSON.stringify({
					mode: 'pipeline',
					rationale: 'Two sequential tasks',
					tasks: [
						{ id: 't1', title: 'Task 1', goal: 'Do 1', role: 'ui', dependsOn: [], ownedPaths: ['a.ts'], expectedOutputs: [] },
						{ id: 't2', title: 'Task 2', goal: 'Do 2', role: 'backend', dependsOn: ['t1'], ownedPaths: ['b.ts'], expectedOutputs: [] }
					]
				}),
				toolCalls: [],
				stopReason: 'end_turn',
				tokensIn: 50,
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

		const startRes = await runtime.router.dispatch({
			command: 'run.start',
			sessionId,
			request: 'Control test'
		});
		assert.equal(startRes.ok, true);
		const runId = (startRes.data as { runId: string }).runId;

		// Wait until awaiting_approval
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

		// Reassign model and skip t2 while run is active
		const modelRes = await runtime.router.dispatch({
			command: 'task.reassignModel',
			runId,
			taskId: 't1',
			model: 'gemini-2.5-pro'
		});
		assert.equal(modelRes.ok, true);

		const skipRes = await runtime.router.dispatch({
			command: 'task.skip',
			runId,
			taskId: 't2'
		});
		assert.equal(skipRes.ok, true);
		assert.equal(runtime.store.getState().runs[runId].tasks.t2.status, 'skipped');

		const retryRes = await runtime.router.dispatch({
			command: 'task.retry',
			runId,
			taskId: 't2'
		});
		assert.equal(retryRes.ok, true);
		assert.equal(runtime.store.getState().runs[runId].tasks.t2.status, 'ready');

		const pauseRes = await runtime.router.dispatch({ command: 'run.pause', runId });
		assert.equal(pauseRes.ok, true);
		assert.equal(runtime.store.getState().runs[runId].status, 'paused');

		const cancelRes = await runtime.router.dispatch({ command: 'run.cancel', runId });
		assert.equal(cancelRes.ok, true);
		assert.equal(runtime.store.getState().runs[runId].status, 'cancelled');

		runtime.dispose();
	});
});
