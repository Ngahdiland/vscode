/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { NodalLocalToolRunner, rewriteWindowsNpxTscCommand } from '../localToolRunner';
import { NodalRunLog } from '../runLog';
import { NodalSafetyWall } from '../safetyWall';
import { NodalSnapshotManager } from '../snapshotManager';

test('rewriteWindowsNpxTscCommand rewrites npx tsc on Windows only when local typescript bin exists', () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-npx-tsc-test-'));
	try {
		// Without node_modules/typescript/bin/tsc -> no rewrite
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npx tsc --noEmit', tmpDir, 'win32'),
			{ actualCommand: 'npx tsc --noEmit', rewritten: false }
		);

		// Create local typescript bin
		const tscBinDir = path.join(tmpDir, 'node_modules', 'typescript', 'bin');
		fs.mkdirSync(tscBinDir, { recursive: true });
		fs.writeFileSync(path.join(tscBinDir, 'tsc'), '#!/usr/bin/env node\nconsole.log("ok");\n', 'utf8');

		// Windows + local typescript -> rewrites preserving arguments
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npx tsc --noEmit --pretty false', tmpDir, 'win32'),
			{ actualCommand: 'node node_modules/typescript/bin/tsc --noEmit --pretty false', rewritten: true }
		);
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npx tsc', tmpDir, 'win32'),
			{ actualCommand: 'node node_modules/typescript/bin/tsc', rewritten: true }
		);

		// Non-Windows -> no rewrite
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npx tsc --noEmit', tmpDir, 'linux'),
			{ actualCommand: 'npx tsc --noEmit', rewritten: false }
		);

		// Other commands -> no rewrite
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npm run typecheck', tmpDir, 'win32'),
			{ actualCommand: 'npm run typecheck', rewritten: false }
		);
		assert.deepEqual(
			rewriteWindowsNpxTscCommand('npx next build', tmpDir, 'win32'),
			{ actualCommand: 'npx next build', rewritten: false }
		);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('NodalLocalToolRunner keeps permission check on original npx tsc command and reports actual command in output', async () => {
	if (process.platform !== 'win32') {
		return;
	}
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-npx-tsc-runner-'));
	try {
		const tscBinDir = path.join(tmpDir, 'node_modules', 'typescript', 'bin');
		fs.mkdirSync(tscBinDir, { recursive: true });
		fs.writeFileSync(
			path.join(tscBinDir, 'tsc'),
			'console.log("LOCAL_TSC_ARGS=" + process.argv.slice(2).join(" "));\n',
			'utf8'
		);

		const approvedCommands: string[] = [];
		const safetyWall = new NodalSafetyWall();
		safetyWall.requestCommandApproval = async (cmd: string) => {
			approvedCommands.push(cmd);
			return true;
		};
		const runner = new NodalLocalToolRunner({
			workspaceRoot: tmpDir,
			safetyWall,
			snapshots: new NodalSnapshotManager(),
			runLog: new NodalRunLog(),
			sandboxShell: true,
			sanitizedShellEnv: true
		});

		const res = await runner.execute(
			{ id: 'tc1', name: 'run_command', input: { command: 'npx tsc --noEmit' } },
			'snap1'
		);

		assert.equal(res.ok, true);
		// Permission check must receive the original command
		assert.deepEqual(approvedCommands, ['npx tsc --noEmit']);
		const out = res.output as { command: string; actualCommand: string; exitCode: number; output: string };
		assert.equal(out.command, 'npx tsc --noEmit');
		assert.equal(out.actualCommand, 'node node_modules/typescript/bin/tsc --noEmit');
		assert.ok(out.output.includes('[Executed: node node_modules/typescript/bin/tsc --noEmit]'));
		assert.ok(out.output.includes('LOCAL_TSC_ARGS=--noEmit'));
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
