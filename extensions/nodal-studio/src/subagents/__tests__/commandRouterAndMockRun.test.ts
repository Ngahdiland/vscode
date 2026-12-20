/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SimpleCancellationTokenSource } from '../types';
import { SubagentsFoundationRuntime } from '../ui/subagentsRuntime';

describe('CommandRouter, FakeEventGenerator, and Restart Persistence (S0)', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-subagents-rt-'));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('rejects invalid commands via Zod and supports session lifecycle commands', async () => {
		const runtime = new SubagentsFoundationRuntime({
			storageDir: tmpDir,
			defaultWorkspaceRoot: tmpDir,
			batchIntervalMs: 0
		});

		const badRes = await runtime.router.dispatch({ command: 'session.switch' });
		assert.equal(badRes.ok, false);
		assert.match(badRes.error ?? '', /Invalid command payload/);

		const createRes = await runtime.router.dispatch({ command: 'session.create', title: 'Auth Feature' });
		assert.equal(createRes.ok, true);
		const createdId = (createRes.data as { id: string }).id;
		assert.equal(runtime.store.getState().activeSessionId, createdId);

		const renameRes = await runtime.router.dispatch({
			command: 'session.rename',
			sessionId: createdId,
			title: 'Auth Feature v2'
		});
		assert.equal(renameRes.ok, true);
		assert.equal(runtime.store.getState().sessions[createdId].title, 'Auth Feature v2');

		runtime.dispose();
	});

	it('runs a full mock pipeline, streams events to store, and persists across restart', async () => {
		const runtime1 = new SubagentsFoundationRuntime({
			storageDir: tmpDir,
			defaultWorkspaceRoot: tmpDir,
			batchIntervalMs: 0
		});

		const sessionId = runtime1.store.getState().activeSessionId!;
		const cts = new SimpleCancellationTokenSource();
		const runId = 'run_mock_persist';

		await runtime1.fakeGenerator.executeMockSequence(
			runId,
			sessionId,
			'Add login form and API',
			0,
			cts.token
		);
		cts.dispose();

		const state1 = runtime1.store.getState();
		assert.equal(state1.runs[runId].status, 'completed');
		assert.equal(Object.keys(state1.runs[runId].tasks).length, 4);
		assert.ok(state1.eventsByRun[runId].length >= 20);
		runtime1.dispose();

		// Simulate full app restart by instantiating a brand new runtime against the same storageDir
		const runtime2 = new SubagentsFoundationRuntime({
			storageDir: tmpDir,
			defaultWorkspaceRoot: tmpDir,
			batchIntervalMs: 0
		});

		const state2 = runtime2.store.getState();
		assert.ok(state2.sessions[sessionId], 'Session must survive restart');
		assert.ok(state2.runs[runId], 'Run snapshot must survive restart');
		assert.equal(state2.runs[runId].status, 'completed');
		assert.equal(state2.eventsByRun[runId].length, state1.eventsByRun[runId].length);
		runtime2.dispose();
	});

	it('supports cancellation mid-run during mock event generation', async () => {
		const runtime = new SubagentsFoundationRuntime({
			storageDir: tmpDir,
			defaultWorkspaceRoot: tmpDir,
			batchIntervalMs: 0
		});
		const sessionId = runtime.store.getState().activeSessionId!;
		const cts = new SimpleCancellationTokenSource();

		let seen = 0;
		runtime.eventBus.onEvent(() => {
			seen += 1;
			if (seen === 3) {
				cts.cancel();
			}
		});

		await runtime.fakeGenerator.executeMockSequence(
			'run_cancel_mid',
			sessionId,
			'Cancellable run',
			5,
			cts.token
		);
		cts.dispose();

		const events = runtime.store.getState().eventsByRun['run_cancel_mid'];
		assert.ok(events.length <= 4, `Expected cancellation after ~3 events, got ${events.length}`);
		runtime.dispose();
	});
});
