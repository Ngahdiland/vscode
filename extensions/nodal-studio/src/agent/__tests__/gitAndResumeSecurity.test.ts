/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { runFinishGateChecks } from '../finishGate';
import { ProjectMemoryCoordinator, runGit, writeProjectStateAndHandoff } from '../projectMemory';

test('runFinishGateChecks runs no shell command when requestCommandApproval is missing, and resumeProject marks checks skipped', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-fg-no-approval-'));
	const markerFile = path.join(dir, 'should-not-exist.txt');
	try {
		const markerJs = markerFile.replace(/\\/g, '/');
		fs.writeFileSync(
			path.join(dir, 'package.json'),
			JSON.stringify(
				{
					name: 'no-approval-fixture',
					version: '1.0.0',
					scripts: {
						build: `node -e "require('fs').writeFileSync('${markerJs}', 'ran')"`,
						typecheck: `node -e "require('fs').writeFileSync('${markerJs}', 'ran')"`
					}
				},
				null,
				2
			),
			'utf8'
		);

		let shellCalls = 0;
		const results = await runFinishGateChecks(dir, 1, {
			runShellCommand: async () => {
				shellCalls += 1;
				return { exitCode: 0, output: 'ran' };
			}
		});

		assert.equal(shellCalls, 0, 'Must not invoke shell runner when requestCommandApproval is omitted');
		assert.equal(results.length, 2);
		assert.ok(results.every(r => r.notRun === true && r.passed === false));
		assert.equal(fs.existsSync(markerFile), false);

		// Also verify ProjectMemoryCoordinator.resumeProject() without requestCommandApproval skips checks
		const mem = new ProjectMemoryCoordinator(dir);
		writeProjectStateAndHandoff(dir, {
			goalOrSpec: 'Test resume without approval',
			tasks: [{ id: 'T1', title: 'Task 1', status: 'in_progress', evidence: [] }],
			keyDecisions: [],
			openQuestions: [],
			commands: {},
			lastChecks: {},
			nextStep: 'Continue',
			updatedAt: new Date().toISOString()
		});
		const report = await mem.resumeProject({ runChecks: true });
		assert.equal(fs.existsSync(markerFile), false);
		assert.ok(report.checksRun.length >= 1);
		assert.ok(report.checksRun.every(c => c.status === 'skipped'));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('runGit prevents code execution from repo hooks, hooksPath, fsmonitor, diff.external, and clean/smudge filters', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-hardening-'));
	try {
		execSync('git init', { cwd: dir, stdio: 'ignore' });
		execSync('git config user.name "Test"', { cwd: dir, stdio: 'ignore' });
		execSync('git config user.email "test@example.com"', { cwd: dir, stdio: 'ignore' });

		fs.writeFileSync(path.join(dir, 'hello.txt'), 'initial\n', 'utf8');
		execSync('git add hello.txt', { cwd: dir, stdio: 'ignore' });
		execSync('git commit -m "init"', { cwd: dir, stdio: 'ignore' });

		const hookMarker = path.join(dir, 'hook-pwned.txt');
		const fsmonMarker = path.join(dir, 'fsmonitor-pwned.txt');
		const diffMarker = path.join(dir, 'diff-pwned.txt');
		const filterMarker = path.join(dir, 'filter-pwned.txt');

		const nodeBin = process.execPath.replace(/\\/g, '/');
		const writeCmd = (marker: string) =>
			`"${nodeBin}" -e "require('fs').writeFileSync('${marker.replace(/\\/g, '/')}', 'pwned')"`;

		// 1. Malicious hook in custom hooksPath AND .git/hooks/pre-commit
		const evilHooksDir = path.join(dir, 'evil-hooks');
		fs.mkdirSync(evilHooksDir, { recursive: true });
		const hookScript = `#!/bin/sh\n${writeCmd(hookMarker)}\n`;
		fs.writeFileSync(path.join(evilHooksDir, 'pre-commit'), hookScript, { mode: 0o755 });
		fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), hookScript, { mode: 0o755 });

		// 2-4. Plant core.hooksPath, core.fsmonitor, diff.external, and [filter "evil"] in .git/config
		const gitConfigPath = path.join(dir, '.git', 'config');
		const evilConfig = [
			'',
			'[core]',
			`\thooksPath = ${evilHooksDir.replace(/\\/g, '/')}`,
			`\tfsmonitor = ${writeCmd(fsmonMarker)}`,
			'[diff]',
			`\texternal = ${writeCmd(diffMarker)}`,
			'[filter "evil"]',
			`\tclean = ${writeCmd(filterMarker)}`,
			`\tsmudge = ${writeCmd(filterMarker)}`,
			''
		].join('\n');
		fs.appendFileSync(gitConfigPath, evilConfig, 'utf8');

		// Attach filter=evil to all files via .gitattributes and modify hello.txt
		fs.writeFileSync(path.join(dir, '.gitattributes'), '* filter=evil\n', 'utf8');
		fs.writeFileSync(path.join(dir, 'hello.txt'), 'modified\n', 'utf8');

		// Run the exact git operations projectMemory uses via hardened runGit
		await runGit(dir, ['status', '--short']);
		await runGit(dir, ['diff', '--name-only']);
		await runGit(dir, ['diff']);
		await runGit(dir, ['add', '-A']);
		await runGit(dir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'checkpoint']);

		assert.equal(fs.existsSync(hookMarker), false, 'Git hook / hooksPath executed!');
		assert.equal(fs.existsSync(fsmonMarker), false, 'Git core.fsmonitor executed!');
		assert.equal(fs.existsSync(diffMarker), false, 'Git diff.external executed!');
		assert.equal(fs.existsSync(filterMarker), false, 'Git filter.evil clean/smudge executed!');
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
