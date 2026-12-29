/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
	FinishGateCommandExecutionEvent,
	formatChecksRunMarkdown,
	runFinishGateChecks
} from '../finishGate';
import { NodalPermissionMode, NodalSafetyWall } from '../safetyWall';

function makeWorkspace(scripts: Record<string, string>): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-fg-perm-test-'));
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({ name: 'fg-perm-fixture', version: '1.0.0', scripts }, null, 2),
		'utf8'
	);
	return dir;
}

/**
 * Mirrors nodalAgentLoop's effectiveSafetyWall.requestCommandApproval for a given permissionMode.
 */
function buildModeApprovalHandler(params: {
	mode: NodalPermissionMode;
	userDecision: 'once' | 'deny';
	permissionEvents: Array<{ commandOrPath: string; mode: NodalPermissionMode; prompted: boolean; decision: string }>;
	skippedCommands: string[];
}): (command: string) => Promise<boolean> {
	const wall = new NodalSafetyWall();
	return async (command: string): Promise<boolean> => {
		const assessment = wall.assessCommandRisk(command);
		const isDestructive = assessment.riskLevel === 'high';
		if (params.mode === 'full-auto' && !isDestructive) {
			params.permissionEvents.push({
				commandOrPath: command,
				mode: params.mode,
				prompted: false,
				decision: 'auto'
			});
			return true;
		}
		params.permissionEvents.push({
			commandOrPath: command,
			mode: params.mode,
			prompted: true,
			decision: params.userDecision
		});
		if (params.userDecision === 'once') {
			return true;
		}
		if (!params.skippedCommands.includes(command)) {
			params.skippedCommands.push(command);
		}
		return false;
	};
}

test('finish gate in ask-every-time mode prompts for approval, runs on approve, and marks not run on deny', async () => {
	const dir = makeWorkspace({ typecheck: 'node -e "process.exit(0)"' });
	try {
		// Denied case
		const deniedPermEvents: Array<{ commandOrPath: string; mode: NodalPermissionMode; prompted: boolean; decision: string }> = [];
		const deniedToolExecs: FinishGateCommandExecutionEvent[] = [];
		const deniedSkipped: string[] = [];
		let ranCount = 0;

		const deniedResults = await runFinishGateChecks(dir, 1, {
			skippedCommands: deniedSkipped,
			requestCommandApproval: buildModeApprovalHandler({
				mode: 'ask-every-time',
				userDecision: 'deny',
				permissionEvents: deniedPermEvents,
				skippedCommands: deniedSkipped
			}),
			onCommandExecuted: ev => deniedToolExecs.push(ev),
			runShellCommand: async () => {
				ranCount += 1;
				return { exitCode: 0, output: 'ok' };
			}
		});

		assert.equal(ranCount, 0);
		assert.equal(deniedPermEvents.length, 1);
		assert.equal(deniedPermEvents[0].prompted, true);
		assert.equal(deniedPermEvents[0].decision, 'deny');
		assert.equal(deniedToolExecs.length, 1);
		assert.equal(deniedToolExecs[0].notRun, true);
		assert.equal(deniedResults[0].notRun, true);
		const md = formatChecksRunMarkdown(deniedResults);
		assert.match(md, /not run \(not verified\)/i);
		assert.match(md, /was not run and could not be verified/i);

		// Approved case
		const approvedPermEvents: Array<{ commandOrPath: string; mode: NodalPermissionMode; prompted: boolean; decision: string }> = [];
		const approvedToolExecs: FinishGateCommandExecutionEvent[] = [];
		const approvedResults = await runFinishGateChecks(dir, 1, {
			requestCommandApproval: buildModeApprovalHandler({
				mode: 'ask-every-time',
				userDecision: 'once',
				permissionEvents: approvedPermEvents,
				skippedCommands: []
			}),
			onCommandExecuted: ev => approvedToolExecs.push(ev),
			runShellCommand: async () => {
				ranCount += 1;
				return { exitCode: 0, output: 'ok' };
			}
		});

		assert.equal(ranCount, 1);
		assert.equal(approvedPermEvents[0].prompted, true);
		assert.equal(approvedPermEvents[0].decision, 'once');
		assert.equal(approvedToolExecs[0].ok, true);
		assert.equal(approvedResults[0].passed, true);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('finish gate in risky-only mode prompts for shell commands and respects denial', async () => {
	const dir = makeWorkspace({ lint: 'node -e "process.exit(0)"' });
	try {
		const permEvents: Array<{ commandOrPath: string; mode: NodalPermissionMode; prompted: boolean; decision: string }> = [];
		const toolExecs: FinishGateCommandExecutionEvent[] = [];
		const skipped: string[] = [];
		let ranCount = 0;

		const results = await runFinishGateChecks(dir, 1, {
			skippedCommands: skipped,
			requestCommandApproval: buildModeApprovalHandler({
				mode: 'risky-only',
				userDecision: 'deny',
				permissionEvents: permEvents,
				skippedCommands: skipped
			}),
			onCommandExecuted: ev => toolExecs.push(ev),
			runShellCommand: async () => {
				ranCount += 1;
				return { exitCode: 0, output: 'ok' };
			}
		});

		assert.equal(ranCount, 0);
		assert.equal(permEvents.length, 1);
		assert.equal(permEvents[0].mode, 'risky-only');
		assert.equal(permEvents[0].prompted, true);
		assert.equal(permEvents[0].decision, 'deny');
		assert.equal(results[0].notRun, true);
		assert.equal(toolExecs[0].notRun, true);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('finish gate in full-auto mode auto-approves check commands and runs with sanitized environment', async () => {
	const dir = makeWorkspace({
		typecheck: 'node -e "console.log(process.env.NODAL_SECRET_LEAK_TEST || \'STRIPPED\')"'
	});
	const prevSecret = process.env.NODAL_SECRET_LEAK_TEST;
	process.env.NODAL_SECRET_LEAK_TEST = 'super-secret-value-123';
	try {
		const permEvents: Array<{ commandOrPath: string; mode: NodalPermissionMode; prompted: boolean; decision: string }> = [];
		const toolExecs: FinishGateCommandExecutionEvent[] = [];

		const results = await runFinishGateChecks(dir, 1, {
			requestCommandApproval: buildModeApprovalHandler({
				mode: 'full-auto',
				userDecision: 'deny',
				permissionEvents: permEvents,
				skippedCommands: []
			}),
			onCommandExecuted: ev => toolExecs.push(ev)
		});

		assert.equal(permEvents.length, 1);
		assert.equal(permEvents[0].decision, 'auto');
		assert.equal(results.length, 1);
		assert.equal(results[0].passed, true);
		assert.ok(results[0].output.includes('STRIPPED'), `Expected secret env to be stripped, got: ${results[0].output}`);
		assert.ok(!results[0].output.includes('super-secret-value-123'));
		assert.equal(toolExecs.length, 1);
		assert.equal(toolExecs[0].ok, true);
	} finally {
		if (prevSecret === undefined) {
			delete process.env.NODAL_SECRET_LEAK_TEST;
		} else {
			process.env.NODAL_SECRET_LEAK_TEST = prevSecret;
		}
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('finish gate does not run or re-ask a command denied earlier in the run and reports not verified', async () => {
	const dir = makeWorkspace({ typecheck: 'node -e "process.exit(0)"' });
	// Create pnpm-lock.yaml so finishGate discovers "pnpm run typecheck" while earlier denial was "npm run typecheck"
	fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
	try {
		let promptCalls = 0;
		let shellCalls = 0;
		const toolExecs: FinishGateCommandExecutionEvent[] = [];

		const results = await runFinishGateChecks(dir, 1, {
			skippedCommands: ['npm run typecheck'],
			requestCommandApproval: async () => {
				promptCalls += 1;
				return true;
			},
			onCommandExecuted: ev => toolExecs.push(ev),
			runShellCommand: async () => {
				shellCalls += 1;
				return { exitCode: 0, output: 'ok' };
			}
		});

		assert.equal(promptCalls, 0, 'Must not ask again for a check denied earlier in the run');
		assert.equal(shellCalls, 0, 'Must not execute a check denied earlier in the run');
		assert.equal(results.length, 1);
		assert.equal(results[0].notRun, true);
		assert.equal(toolExecs.length, 1);
		assert.equal(toolExecs[0].notRun, true);
		const md = formatChecksRunMarkdown(results);
		assert.match(md, /not run \(not verified\)/i);
		assert.match(md, /was not run and could not be verified/i);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
