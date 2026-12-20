/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EventBus } from '../store/eventBus';
import { RunStore } from '../store/runStore';
import { SubagentStore } from '../ui/subagentStore';
import { AgentEvent, DEFAULT_RUN_BUDGET, Run, Session } from '../types';

describe('RunStore, EventBus, and SubagentStore (S0)', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-s0-'));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('persists events BEFORE emitting and redacts secrets from both emitted events and disk', () => {
		const runStore = new RunStore({ storageDir: tmpDir });
		const knownSecret = 'SUPER_SECRET_DB_PASS_998877';
		const fakeOpenAiKey = 'sk-proj-1234567890abcdefghijklmnop';

		const bus = new EventBus({
			runStore,
			batchIntervalMs: 50,
			getKnownSecrets: () => [knownSecret]
		});

		let persistedBeforeListener = false;
		let emittedText = '';

		bus.onEvent(ev => {
			// Verify the event is already on disk when the listener fires
			const onDisk = runStore.loadRunEvents(ev.runId);
			persistedBeforeListener = onDisk.length === 1;
			if (ev.type === 'tool.result') {
				emittedText = ev.summary;
			}
		});

		const batches: AgentEvent[][] = [];
		bus.onBatch(batch => batches.push([...batch]));

		bus.emit({
			type: 'tool.result',
			runId: 'run_sec_test',
			agentId: 'agent_1',
			tool: 'run_tests',
			ok: true,
			summary: `Connected with ${knownSecret} and key ${fakeOpenAiKey}`,
			at: Date.now()
		});

		assert.equal(persistedBeforeListener, true, 'Event must be persisted before listeners are notified');
		assert.equal(emittedText.includes(knownSecret), false, 'Known secret must not appear in emitted event');
		assert.equal(emittedText.includes(fakeOpenAiKey), false, 'API key pattern must not appear in emitted event');
		assert.equal(emittedText.includes('[REDACTED_SECRET]'), true);

		// Verify raw file on disk contains no secret values
		const rawFile = fs.readFileSync(path.join(tmpDir, 'runs', 'run_sec_test', 'events.jsonl'), 'utf8');
		assert.equal(rawFile.includes(knownSecret), false, 'Known secret must not appear in persisted events.jsonl');
		assert.equal(rawFile.includes(fakeOpenAiKey), false, 'API key pattern must not appear in persisted events.jsonl');

		// Flush batched listeners
		bus.flush();
		assert.equal(batches.length, 1);
		assert.equal(batches[0].length, 1);
		bus.dispose();
	});

	it('recovers interrupted running runs as paused on restart', () => {
		const store1 = new RunStore({ storageDir: tmpDir });
		const session: Session = {
			id: 'sess_crash',
			title: 'Crash Test',
			createdAt: 1000,
			updatedAt: 1000,
			activeRunId: 'run_crash',
			runIds: ['run_crash'],
			messages: [],
			workspace: { kind: 'shared', rootPath: tmpDir },
			privacyMode: 'standard',
			autoRun: false
		};
		const run: Run = {
			id: 'run_crash',
			sessionId: 'sess_crash',
			request: 'Build dashboard',
			mode: 'pipeline',
			status: 'running',
			plan: { version: 1, rationale: 'test', taskOrder: ['t1', 't2'], approvedByUser: true },
			tasks: {
				t1: {
					id: 't1',
					title: 'Completed task',
					goal: 'Done already',
					role: 'backend',
					dependsOn: [],
					ownedPaths: ['a.ts'],
					readPaths: [],
					expectedOutputs: [],
					status: 'done',
					attempts: 1,
					maxAttempts: 2
				},
				t2: {
					id: 't2',
					title: 'In-flight task',
					goal: 'Was running during crash',
					role: 'ui',
					dependsOn: ['t1'],
					ownedPaths: ['b.ts'],
					readPaths: [],
					expectedOutputs: [],
					status: 'running',
					attempts: 1,
					maxAttempts: 2
				}
			},
			budget: { ...DEFAULT_RUN_BUDGET },
			usage: { tokensIn: 100, tokensOut: 50, credits: 0.01, perAgent: {} },
			createdAt: 1000
		};

		store1.saveSession(session);
		store1.saveRun(run);

		// Simulate app restart with a fresh RunStore instance
		const store2 = new RunStore({ storageDir: tmpDir });
		const recovered = store2.recoverInterruptedRuns();
		assert.equal(recovered.length, 1);
		assert.equal(recovered[0].status, 'paused');
		assert.equal(recovered[0].pauseReason, 'interrupted by app close');
		// Done task stays done; running task resets to ready for resume
		assert.equal(recovered[0].tasks.t1.status, 'done');
		assert.equal(recovered[0].tasks.t2.status, 'ready');
	});

	it('reduces AgentEvents into SubagentStore state cleanly', () => {
		const uiStore = new SubagentStore();
		const session: Session = {
			id: 'sess_1',
			title: 'Main',
			createdAt: 100,
			updatedAt: 100,
			runIds: [],
			messages: [],
			workspace: { kind: 'shared', rootPath: tmpDir },
			privacyMode: 'standard',
			autoRun: false
		};
		uiStore.upsertSession(session);

		uiStore.applyEvents([
			{ type: 'run.created', runId: 'run_1', sessionId: 'sess_1', request: 'Hello', mode: 'parallel', at: 200 },
			{ type: 'run.status', runId: 'run_1', status: 'running', at: 210 },
			{ type: 'run.summary', runId: 'run_1', summary: 'All done', at: 220 },
			{ type: 'run.status', runId: 'run_1', status: 'completed', at: 230 }
		]);

		const state = uiStore.getState();
		assert.equal(state.sessions.sess_1.activeRunId, 'run_1');
		assert.equal(state.runs.run_1.status, 'completed');
		assert.equal(state.runs.run_1.summary, 'All done');
		assert.equal(state.eventsByRun.run_1.length, 4);
	});
});
