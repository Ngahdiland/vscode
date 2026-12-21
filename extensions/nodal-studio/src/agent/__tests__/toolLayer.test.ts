/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Lightweight vscode stub for standalone Node unit tests
// eslint-disable-next-line @typescript-eslint/no-var-requires
const NodeModule = require('module') as { _load: (...args: unknown[]) => unknown };
const origLoad = NodeModule._load;
NodeModule._load = function (...args: unknown[]) {
	if (args[0] === 'vscode') {
		return {
			workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
			window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined }
		};
	}
	return origLoad.apply(this, args);
};

/* eslint-disable @typescript-eslint/no-var-requires */
const { FileLockManager, matchesWriteScope, scopesOverlap } = require('../fileLockManager') as typeof import('../fileLockManager');
const { NodalLocalToolRunner } = require('../localToolRunner') as typeof import('../localToolRunner');
const { NodalProcessManager } = require('../processManager') as typeof import('../processManager');
const { NodalRunLog } = require('../runLog') as typeof import('../runLog');
const { NodalSafetyWall } = require('../safetyWall') as typeof import('../safetyWall');
const { NodalSnapshotManager } = require('../snapshotManager') as typeof import('../snapshotManager');

describe('Stage 2: Tool Layer (run_command, processes, preview_report, write-scope, file locks)', () => {
	const tempDirs: string[] = [];
	const procManagers: Array<InstanceType<typeof NodalProcessManager>> = [];

	function makeWorkspace(): string {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-stage2-'));
		fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"test-ws","type":"commonjs"}\n', 'utf8');
		tempDirs.push(dir);
		return dir;
	}

	function makeAutoApproveSafetyWall(): InstanceType<typeof NodalSafetyWall> {
		const wall = new NodalSafetyWall();
		wall.requestCommandApproval = async () => true;
		wall.requestDeleteApproval = async () => true;
		return wall;
	}

	afterEach(() => {
		for (const pm of procManagers.splice(0)) {
			pm.stopAll();
		}
		for (const dir of tempDirs.splice(0)) {
			try {
				fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
			} catch {
				// Windows may hold cwd handle briefly after SIGKILL
			}
		}
	});

	it('enforces writeScope in create_file and edit_file', async () => {
		const root = makeWorkspace();
		const snaps = new NodalSnapshotManager();
		const snap = snaps.beginStepSnapshot('run1', 1, 'test');
		const runner = new NodalLocalToolRunner({
			workspaceRoot: root,
			snapshots: snaps,
			safetyWall: makeAutoApproveSafetyWall(),
			writeScope: ['src/components/**', '!src/components/locked/**']
		});

		const allowed = await runner.execute({
			id: 'c1',
			name: 'create_file',
			input: { path: 'src/components/Button.tsx', content: 'export const Button = () => null;\n' }
		}, snap.id);
		assert.equal(allowed.ok, true);

		const rejected = await runner.execute({
			id: 'c2',
			name: 'create_file',
			input: { path: 'src/app/api/route.ts', content: 'export async function GET() {}' }
		}, snap.id);
		assert.equal(rejected.ok, false);
		assert.match(rejected.error ?? '', /write-scope violation/i);

		const negated = await runner.execute({
			id: 'c3',
			name: 'create_file',
			input: { path: 'src/components/locked/Secret.tsx', content: 'x' }
		}, snap.id);
		assert.equal(negated.ok, false);
		assert.match(negated.error ?? '', /write-scope violation/i);
	});

	it('detects overlapping scopes and queues conflicting FileLockManager acquisitions', async () => {
		assert.equal(matchesWriteScope('src/app/page.tsx', ['src/app/**', '!src/app/api/**']), true);
		assert.equal(matchesWriteScope('src/app/api/responses/route.ts', ['src/app/**', '!src/app/api/**']), false);
		assert.equal(scopesOverlap(['src/app/**', '!src/app/api/**'], ['src/app/api/**']), false);
		assert.equal(scopesOverlap(['src/components/**'], ['src/components/Button.tsx']), true);

		const locks = new FileLockManager();
		const lock1 = await locks.acquire('chat1', 'T1', ['src/components/**']);
		assert.equal(locks.tryAcquire('chat1', 'T2', ['src/components/RunawayChoice.tsx']), null);

		let lock2Acquired = false;
		const lock2Promise = locks.acquire('chat1', 'T2', ['src/components/RunawayChoice.tsx']).then(l => {
			lock2Acquired = true;
			return l;
		});
		await new Promise(r => setTimeout(r, 20));
		assert.equal(lock2Acquired, false);

		locks.release(lock1.lockId);
		const lock2 = await lock2Promise;
		assert.equal(lock2Acquired, true);
		locks.release(lock2.lockId);
	});

	it('runs run_command with CI=1, closed stdin, exitCode, and logs to RunLog', async () => {
		const root = makeWorkspace();
		const runLog = new NodalRunLog();
		const snaps = new NodalSnapshotManager();
		const snap = snaps.beginStepSnapshot('run2', 1, 'cmd');
		const runner = new NodalLocalToolRunner({
			workspaceRoot: root,
			snapshots: snaps,
			safetyWall: makeAutoApproveSafetyWall(),
			runLog
		});

		const res = await runner.execute({
			id: 'cmd1',
			name: 'run_command',
			input: { command: 'node -e "console.log(\'CI=\' + process.env.CI)"' }
		}, snap.id);

		assert.equal(res.ok, true);
		const out = res.output as { exitCode: number; output: string };
		assert.equal(out.exitCode, 0);
		assert.match(out.output, /CI=1/);
		assert.equal(runLog.getEntries(10).some(e => e.kind === 'command' && e.exitCode === 0), true);
	});

	it('starts, reads, probes via preview_report, and stops a background process', async () => {
		const root = makeWorkspace();
		const runLog = new NodalRunLog();
		const pm = new NodalProcessManager(runLog);
		procManagers.push(pm);
		const snaps = new NodalSnapshotManager();
		const snap = snaps.beginStepSnapshot('run3', 1, 'proc');

		const serverScript = path.join(root, 'mini-server.js');
		fs.writeFileSync(serverScript, [
			'console.log("Ready in 10ms - Local: http://127.0.0.1:4321");',
			'setTimeout(() => process.exit(0), 2000);'
		].join('\n'), 'utf8');

		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () => new Response('<html><body><h1>Hello Nodal</h1></body></html>', { status: 200 })) as typeof fetch;

		try {
			const runner = new NodalLocalToolRunner({
				workspaceRoot: root,
				snapshots: snaps,
				safetyWall: makeAutoApproveSafetyWall(),
				processManager: pm,
				runLog,
				getPreviewDiagnostics: () => ({ consoleErrors: [], failedRequests: [], imgLoadErrors: [] })
			});

			const started = await runner.execute({
				id: 'p1',
				name: 'start_process',
				input: { command: 'node mini-server.js', readyTimeoutMs: 5000 }
			}, snap.id);
			assert.equal(started.ok, true, JSON.stringify(started));
			const startOut = started.output as { processId: string; url?: string; ready: boolean; running: boolean };
			assert.equal(startOut.running, true);
			assert.equal(startOut.ready, true);
			assert.equal(startOut.url, 'http://127.0.0.1:4321');

			const readRes = await runner.execute({
				id: 'p2',
				name: 'read_process_output',
				input: { processId: startOut.processId }
			}, snap.id);
			assert.equal(readRes.ok, true);

			const previewRes = await runner.execute({
				id: 'p3',
				name: 'preview_report',
				input: { url: startOut.url }
			}, snap.id);
			assert.equal(previewRes.ok, true);
			const previewOut = previewRes.output as { httpStatus: number; isBlank: boolean; consoleErrors: string[] };
			assert.equal(previewOut.httpStatus, 200);
			assert.equal(previewOut.isBlank, false);
			assert.equal(previewOut.consoleErrors.length, 0);

			const stopRes = await runner.execute({
				id: 'p4',
				name: 'stop_process',
				input: { processId: startOut.processId }
			}, snap.id);
			assert.equal(stopRes.ok, true);
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
