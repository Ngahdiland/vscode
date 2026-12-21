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
import { NodalMessageBus, TaskResultMessage } from '../messageBus';
import { TaskBoard } from '../taskBoard';
import { TaskScheduler } from '../taskScheduler';

describe('Stage 3: TaskBoard, MessageBus, and TaskScheduler', () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		for (const d of tempDirs.splice(0)) {
			fs.rmSync(d, { recursive: true, force: true });
		}
	});

	it('respects dependencies and runs independent non-overlapping tasks in parallel', async () => {
		const board = new TaskBoard({
			chatId: 'chat_parallel',
			request: 'Build app',
			size: 'large',
			projectChecklist: ['build passes'],
			tasks: [
				{ id: 'T1', title: 'Setup project', owner: 'setup', writeScope: ['package.json'], dependsOn: [], checks: ['setup exits 0'] },
				{ id: 'T2', title: 'Build backend', owner: 'backend', writeScope: ['src/app/api/**', 'src/lib/**'], dependsOn: ['T1'], checks: ['tsc passes'] },
				{ id: 'T3', title: 'Build UI', owner: 'ui', writeScope: ['src/components/**', 'src/app/page.tsx'], dependsOn: ['T1'], checks: ['tsc passes'] },
				{ id: 'T4', title: 'Run tests', owner: 'test', writeScope: [], dependsOn: ['T2', 'T3'], checks: ['all tests pass'] }
			]
		});

		const locks = new FileLockManager();
		const bus = new NodalMessageBus();
		const scheduler = new TaskScheduler({ board, locks, bus });

		let concurrentCount = 0;
		let maxConcurrent = 0;
		const order: string[] = [];

		const state = await scheduler.run(async (brief, task): Promise<TaskResultMessage> => {
			concurrentCount += 1;
			maxConcurrent = Math.max(maxConcurrent, concurrentCount);
			order.push(`start:${task.id}`);
			await new Promise(r => setTimeout(r, 30));
			order.push(`end:${task.id}`);
			concurrentCount -= 1;
			return {
				type: 'task_result',
				taskId: brief.taskId,
				status: 'done',
				filesChanged: [],
				evidence: brief.checks.map(c => ({ check: c, output: 'ok', exitCode: 0 })),
				unverified: [],
				notes: 'completed'
			};
		});

		assert.equal(board.isAllDone(), true);
		assert.equal(maxConcurrent, 2, 'T2 and T3 must run in parallel');
		assert.ok(order.indexOf('end:T1') < order.indexOf('start:T2'));
		assert.ok(order.indexOf('end:T1') < order.indexOf('start:T3'));
		assert.ok(order.indexOf('end:T2') < order.indexOf('start:T4'));
		assert.ok(order.indexOf('end:T3') < order.indexOf('start:T4'));
		assert.equal(state.tasks.every(t => t.status === 'done'), true);
	});

	it('serializes tasks with overlapping write scopes via FileLockManager', async () => {
		const board = new TaskBoard({
			chatId: 'chat_overlap',
			request: 'Edit same component',
			size: 'medium',
			projectChecklist: ['tsc passes'],
			tasks: [
				{ id: 'A', title: 'Update header', owner: 'ui', writeScope: ['src/components/**'], dependsOn: [], checks: ['tsc passes'] },
				{ id: 'B', title: 'Update button', owner: 'ui', writeScope: ['src/components/Button.tsx'], dependsOn: [], checks: ['tsc passes'] }
			]
		});

		const locks = new FileLockManager();
		const bus = new NodalMessageBus();
		const scheduler = new TaskScheduler({ board, locks, bus });

		let active = 0;
		let maxActive = 0;
		await scheduler.run(async (brief): Promise<TaskResultMessage> => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await new Promise(r => setTimeout(r, 25));
			active -= 1;
			return {
				type: 'task_result',
				taskId: brief.taskId,
				status: 'done',
				filesChanged: [],
				evidence: [{ check: 'tsc passes', output: '0 errors', exitCode: 0 }],
				unverified: [],
				notes: 'ok'
			};
		});

		assert.equal(maxActive, 1, 'Overlapping write scopes must never run concurrently');
		assert.equal(board.isAllDone(), true);
	});

	it('stops early on repeated identical error and enforces retryLimit', async () => {
		const board = new TaskBoard({
			chatId: 'chat_retries',
			request: 'Test retries',
			size: 'small',
			projectChecklist: [],
			tasks: [
				{ id: 'R1', title: 'Repeated error task', owner: 'ui', writeScope: ['a.ts'], dependsOn: [], checks: ['build'], retryLimit: 5 },
				{ id: 'R2', title: 'Distinct errors hitting limit', owner: 'backend', writeScope: ['b.ts'], dependsOn: [], checks: ['build'], retryLimit: 3 },
				{ id: 'R3', title: 'Dependent stays waiting', owner: 'test', writeScope: [], dependsOn: ['R1'], checks: ['test'] }
			]
		});

		const locks = new FileLockManager();
		const bus = new NodalMessageBus();
		const scheduler = new TaskScheduler({ board, locks, bus });

		let r2Attempt = 0;
		const state = await scheduler.run(async (brief): Promise<TaskResultMessage> => {
			if (brief.taskId === 'R1') {
				return {
					type: 'task_result',
					taskId: 'R1',
					status: 'failed',
					filesChanged: [],
					evidence: [{ check: 'build', output: 'TS2304: Cannot find name Foo', exitCode: 1 }],
					unverified: [],
					notes: 'TS2304: Cannot find name Foo'
				};
			}
			r2Attempt += 1;
			return {
				type: 'task_result',
				taskId: 'R2',
				status: 'failed',
				filesChanged: [],
				evidence: [{ check: 'build', output: `Error #${r2Attempt}`, exitCode: 1 }],
				unverified: [],
				notes: `Error #${r2Attempt}`
			};
		});

		const r1 = state.tasks.find(t => t.id === 'R1')!;
		const r2 = state.tasks.find(t => t.id === 'R2')!;
		const r3 = state.tasks.find(t => t.id === 'R3')!;
		assert.equal(r1.status, 'failed');
		assert.equal(r1.stopReason, 'repeated_error');
		assert.equal(r1.attempts, 2);
		assert.equal(r2.status, 'failed');
		assert.equal(r2.stopReason, 'retry_limit');
		assert.equal(r2.attempts, 3);
		assert.equal(r3.status, 'waiting');
	});

	it('rejects done without required evidence, rejects invalid messages, and persists per chat', async () => {
		const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-board-'));
		tempDirs.push(storageDir);

		const board = new TaskBoard({
			chatId: 'chat_evidence',
			request: 'Verify evidence rule',
			size: 'small',
			projectChecklist: ['lint passes'],
			tasks: [
				{ id: 'E1', title: 'Missing evidence then fixed', owner: 'ui', writeScope: ['x.ts'], dependsOn: [], checks: ['lint passes'], retryLimit: 3 }
			]
		});
		const bus = new NodalMessageBus();
		const badPublish = bus.publish({ type: 'task_result', taskId: '' });
		assert.equal(badPublish.success, false);
		assert.equal(bus.getRejectedCount(), 1);

		const scheduler = new TaskScheduler({ board, locks: new FileLockManager(), bus, storageDir });
		let calls = 0;
		const state = await scheduler.run(async (): Promise<TaskResultMessage> => {
			calls += 1;
			if (calls === 1) {
				// Claims done with NO evidence -> must be rejected by TaskBoard
				return {
					type: 'task_result',
					taskId: 'E1',
					status: 'done',
					filesChanged: ['x.ts'],
					evidence: [],
					unverified: [],
					notes: 'I promise it works'
				};
			}
			return {
				type: 'task_result',
				taskId: 'E1',
				status: 'done',
				filesChanged: ['x.ts'],
				evidence: [{ check: 'lint passes', output: '0 problems', exitCode: 0 }],
				unverified: [],
				notes: 'Verified'
			};
		});

		assert.equal(calls, 2);
		assert.equal(state.tasks[0].status, 'done');

		const reloaded = TaskBoard.loadFromDisk(storageDir, 'chat_evidence');
		assert.ok(reloaded);
		assert.equal(reloaded!.getState().tasks[0].status, 'done');
	});
});
