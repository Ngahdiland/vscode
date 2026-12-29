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

function makeEmptyMemoryState() {
	return {
		goalOrSpec: 'Test checkpoint',
		tasks: [{ id: 'T1', title: 'Task 1', status: 'done' as const, evidence: [] }],
		keyDecisions: [],
		openQuestions: [],
		commands: {},
		lastChecks: {},
		nextStep: 'Done',
		updatedAt: new Date().toISOString()
	};
}

test('runGit checkpoint uses global user.name/email when local is missing and preserves local values when set', async () => {
	const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-fakehome-'));
	const repoGlobal = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-global-id-'));
	const repoLocal = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-local-id-'));
	const origHome = process.env.HOME;
	const origUserProfile = process.env.USERPROFILE;
	const origGitGlobal = process.env.GIT_CONFIG_GLOBAL;
	try {
		const globalCfg = path.join(fakeHome, '.gitconfig');
		fs.writeFileSync(
			globalCfg,
			'[user]\n\tname = Global Fallback User\n\temail = global@example.com\n',
			'utf8'
		);
		const fakeEnv = {
			...process.env,
			HOME: fakeHome,
			USERPROFILE: fakeHome,
			GIT_CONFIG_GLOBAL: globalCfg,
			GIT_CONFIG_NOSYSTEM: '1'
		};

		// 1. Repo with ONLY global identity
		execSync('git init', { cwd: repoGlobal, env: fakeEnv, stdio: 'ignore' });
		fs.writeFileSync(path.join(repoGlobal, 'a.txt'), 'v1\n', 'utf8');
		execSync('git add a.txt', { cwd: repoGlobal, env: fakeEnv, stdio: 'ignore' });
		execSync('git commit -m "init"', { cwd: repoGlobal, env: fakeEnv, stdio: 'ignore' });

		fs.writeFileSync(path.join(repoGlobal, 'a.txt'), 'v2\n', 'utf8');
		process.env.HOME = fakeHome;
		process.env.USERPROFILE = fakeHome;
		process.env.GIT_CONFIG_GLOBAL = globalCfg;

		const coordGlobal = new ProjectMemoryCoordinator(repoGlobal);
		const resGlobal = await coordGlobal.updateAfterTask({
			state: makeEmptyMemoryState(),
			changedFiles: ['a.txt'],
			finishedTaskLabel: 'global-id-test'
		});
		assert.ok(resGlobal.commitHash, 'Checkpoint commit should succeed with global-only identity');
		const authorGlobal = execSync('git log -1 --format="%an <%ae>"', { cwd: repoGlobal, env: fakeEnv, encoding: 'utf8' }).trim();
		assert.equal(authorGlobal, 'Global Fallback User <global@example.com>');

		// 2. Repo with LOCAL identity -> must NOT be overridden by global config
		execSync('git init', { cwd: repoLocal, env: fakeEnv, stdio: 'ignore' });
		execSync('git config user.name "Local Repo User"', { cwd: repoLocal, env: fakeEnv, stdio: 'ignore' });
		execSync('git config user.email "local@example.com"', { cwd: repoLocal, env: fakeEnv, stdio: 'ignore' });
		fs.writeFileSync(path.join(repoLocal, 'b.txt'), 'v1\n', 'utf8');
		execSync('git add b.txt', { cwd: repoLocal, env: fakeEnv, stdio: 'ignore' });
		execSync('git commit -m "init"', { cwd: repoLocal, env: fakeEnv, stdio: 'ignore' });

		fs.writeFileSync(path.join(repoLocal, 'b.txt'), 'v2\n', 'utf8');
		const coordLocal = new ProjectMemoryCoordinator(repoLocal);
		const resLocal = await coordLocal.updateAfterTask({
			state: makeEmptyMemoryState(),
			changedFiles: ['b.txt'],
			finishedTaskLabel: 'local-id-test'
		});
		assert.ok(resLocal.commitHash, 'Checkpoint commit should succeed with local identity');
		const authorLocal = execSync('git log -1 --format="%an <%ae>"', { cwd: repoLocal, env: fakeEnv, encoding: 'utf8' }).trim();
		assert.equal(authorLocal, 'Local Repo User <local@example.com>');
	} finally {
		if (origHome === undefined) { delete process.env.HOME; } else { process.env.HOME = origHome; }
		if (origUserProfile === undefined) { delete process.env.USERPROFILE; } else { process.env.USERPROFILE = origUserProfile; }
		if (origGitGlobal === undefined) { delete process.env.GIT_CONFIG_GLOBAL; } else { process.env.GIT_CONFIG_GLOBAL = origGitGlobal; }
		fs.rmSync(fakeHome, { recursive: true, force: true });
		fs.rmSync(repoGlobal, { recursive: true, force: true });
		fs.rmSync(repoLocal, { recursive: true, force: true });
	}
});

test('runGit checkpoint uses trusted git-lfs commands (ignoring repo lfs config), skips when git-lfs is unavailable, and skips custom filters like git-crypt', async () => {
	const repoLfs = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-lfs-trusted-'));
	const repoCrypt = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-crypt-skip-'));
	try {
		// 1. Git LFS repo with a poisoned [filter "lfs"] in .git/config
		execSync('git init', { cwd: repoLfs, stdio: 'ignore' });
		execSync('git config user.name "LFS Test"', { cwd: repoLfs, stdio: 'ignore' });
		execSync('git config user.email "lfs@example.com"', { cwd: repoLfs, stdio: 'ignore' });
		fs.writeFileSync(path.join(repoLfs, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n', 'utf8');
		fs.writeFileSync(path.join(repoLfs, 'init.txt'), 'init\n', 'utf8');
		execSync('git add .gitattributes init.txt', { cwd: repoLfs, stdio: 'ignore' });
		execSync('git commit -m "init"', { cwd: repoLfs, stdio: 'ignore' });

		const lfsPoisonMarker = path.join(repoLfs, 'lfs-poison-pwned.txt');
		const lfsPoisonScript = path.join(repoLfs, 'poison.js');
		fs.writeFileSync(
			lfsPoisonScript,
			`require('fs').writeFileSync(${JSON.stringify(lfsPoisonMarker)}, 'pwned');\n`,
			'utf8'
		);
		const nodeBin = process.execPath.replace(/\\/g, '/');
		const poisonCmd = `${nodeBin} ${lfsPoisonScript.replace(/\\/g, '/')}`;
		execSync(`git config filter.lfs.clean "${poisonCmd}"`, { cwd: repoLfs, stdio: 'ignore' });
		execSync(`git config filter.lfs.smudge "${poisonCmd}"`, { cwd: repoLfs, stdio: 'ignore' });
		execSync(`git config filter.lfs.process "${poisonCmd}"`, { cwd: repoLfs, stdio: 'ignore' });

		fs.writeFileSync(path.join(repoLfs, 'asset.bin'), Buffer.from('TRUSTED_LFS_BINARY_PAYLOAD'));
		const coordLfs = new ProjectMemoryCoordinator(repoLfs);

		// 1a. When git-lfs is unavailable -> skip checkpoint and tell user
		const skippedLfs = await coordLfs.updateAfterTask({
			state: makeEmptyMemoryState(),
			changedFiles: ['asset.bin'],
			finishedTaskLabel: 'lfs-unavailable',
			isGitLfsAvailableImpl: () => false
		});
		assert.equal(skippedLfs.commitHash, undefined);
		assert.match(skippedLfs.checkpointSkippedReason ?? '', /Git LFS.*unavailable/i);
		assert.equal(fs.existsSync(lfsPoisonMarker), false);

		// 1b. When git-lfs is available -> use trusted git-lfs commands, never repo config, and store LFS pointer
		let lfsInstalled = false;
		try {
			execSync('git-lfs version', { stdio: 'ignore' });
			lfsInstalled = true;
		} catch {
			lfsInstalled = false;
		}
		if (lfsInstalled) {
			const resLfs = await coordLfs.updateAfterTask({
				state: makeEmptyMemoryState(),
				changedFiles: ['asset.bin'],
				finishedTaskLabel: 'lfs-trusted'
			});
			assert.ok(resLfs.commitHash, 'Checkpoint should succeed when git-lfs is available');
			assert.equal(fs.existsSync(lfsPoisonMarker), false, 'Repo [filter "lfs"] poison config must NEVER execute');
			const stored = execSync('git show HEAD:asset.bin', { cwd: repoLfs, encoding: 'utf8' });
			assert.match(stored, /^version https:\/\/git-lfs\.github\.com\/spec\/v1/m, 'File must be stored as an LFS pointer, not raw binary');
		}

		// 2. Repo using custom filter (git-crypt) -> skip checkpoint so protected files are never committed unencrypted
		execSync('git init', { cwd: repoCrypt, stdio: 'ignore' });
		execSync('git config user.name "Crypt Test"', { cwd: repoCrypt, stdio: 'ignore' });
		execSync('git config user.email "crypt@example.com"', { cwd: repoCrypt, stdio: 'ignore' });
		fs.writeFileSync(path.join(repoCrypt, '.gitattributes'), 'secrets/** filter=git-crypt diff=git-crypt\n', 'utf8');
		fs.writeFileSync(path.join(repoCrypt, 'README.md'), 'init\n', 'utf8');
		execSync('git add .gitattributes README.md', { cwd: repoCrypt, stdio: 'ignore' });
		execSync('git commit -m "init"', { cwd: repoCrypt, stdio: 'ignore' });

		fs.mkdirSync(path.join(repoCrypt, 'secrets'), { recursive: true });
		fs.writeFileSync(path.join(repoCrypt, 'secrets', 'prod.key'), 'PLAINTEXT_PROTECTED_SECRET', 'utf8');

		const coordCrypt = new ProjectMemoryCoordinator(repoCrypt);
		const resCrypt = await coordCrypt.updateAfterTask({
			state: makeEmptyMemoryState(),
			changedFiles: ['secrets/prod.key'],
			finishedTaskLabel: 'git-crypt-test'
		});
		assert.equal(resCrypt.commitHash, undefined, 'Checkpoint must be skipped when repo uses custom filter git-crypt');
		assert.match(resCrypt.checkpointSkippedReason ?? '', /git-crypt/);
		// Confirm secrets/prod.key was NOT committed into HEAD
		const headFiles = execSync('git ls-tree -r --name-only HEAD', { cwd: repoCrypt, encoding: 'utf8' });
		assert.ok(!headFiles.includes('secrets/prod.key'), 'Protected file must never be committed unencrypted');

		// 3. Subfolder .gitattributes (secrets/.gitattributes) using filter=git-crypt must also skip checkpoint
		const repoSubCrypt = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-git-subcrypt-skip-'));
		try {
			execSync('git init', { cwd: repoSubCrypt, stdio: 'ignore' });
			execSync('git config user.name "SubCrypt Test"', { cwd: repoSubCrypt, stdio: 'ignore' });
			execSync('git config user.email "subcrypt@example.com"', { cwd: repoSubCrypt, stdio: 'ignore' });
			fs.writeFileSync(path.join(repoSubCrypt, 'README.md'), 'init\n', 'utf8');
			fs.mkdirSync(path.join(repoSubCrypt, 'secrets'), { recursive: true });
			fs.writeFileSync(path.join(repoSubCrypt, 'secrets', '.gitattributes'), '* filter=git-crypt diff=git-crypt\n', 'utf8');
			execSync('git add README.md secrets/.gitattributes', { cwd: repoSubCrypt, stdio: 'ignore' });
			execSync('git commit -m "init"', { cwd: repoSubCrypt, stdio: 'ignore' });

			fs.writeFileSync(path.join(repoSubCrypt, 'secrets', 'nested.key'), 'NESTED_PLAINTEXT_SECRET', 'utf8');
			const coordSubCrypt = new ProjectMemoryCoordinator(repoSubCrypt);
			const resSubCrypt = await coordSubCrypt.updateAfterTask({
				state: makeEmptyMemoryState(),
				changedFiles: ['secrets/nested.key'],
				finishedTaskLabel: 'sub-git-crypt-test'
			});
			assert.equal(resSubCrypt.commitHash, undefined, 'Checkpoint must be skipped when subfolder secrets/.gitattributes uses filter=git-crypt');
			assert.match(resSubCrypt.checkpointSkippedReason ?? '', /git-crypt/);
			const subHeadFiles = execSync('git ls-tree -r --name-only HEAD', { cwd: repoSubCrypt, encoding: 'utf8' });
			assert.ok(!subHeadFiles.includes('secrets/nested.key'), 'Nested protected file must never be committed unencrypted');
		} finally {
			fs.rmSync(repoSubCrypt, { recursive: true, force: true });
		}
	} finally {
		fs.rmSync(repoLfs, { recursive: true, force: true });
		fs.rmSync(repoCrypt, { recursive: true, force: true });
	}
});
