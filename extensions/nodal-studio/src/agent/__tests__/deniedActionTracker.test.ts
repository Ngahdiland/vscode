/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { DeniedActionTracker } from '../deniedActionTracker';
import { NodalLocalToolRunner } from '../localToolRunner';
import { NodalSafetyWall } from '../safetyWall';
import { NodalSnapshotManager } from '../snapshotManager';

function makeTempWorkspace(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-denied-lockout-'));
	fs.mkdirSync(path.join(dir, 'app', 'about'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'app', 'about', 'page.tsx'), 'export default function About() { return <div>About</div>; }\n', 'utf8');
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify({ name: 'demo', dependencies: { react: '18.3.1' } }, null, 2),
		'utf8'
	);
	return dir;
}

function makeDenyingRunner(workspaceRoot: string) {
	let commandPromptCount = 0;
	let deletePromptCount = 0;
	let writePromptCount = 0;

	const safetyWall = new NodalSafetyWall();
	safetyWall.requestCommandApproval = async () => {
		commandPromptCount++;
		return false;
	};
	safetyWall.requestDeleteApproval = async () => {
		deletePromptCount++;
		return false;
	};
	safetyWall.requestFileWriteApproval = async () => {
		writePromptCount++;
		return false;
	};
	const snapshots = new NodalSnapshotManager();
	const deniedActions = new DeniedActionTracker();
	const runner = new NodalLocalToolRunner({
		workspaceRoot,
		snapshots,
		safetyWall,
		deniedActions
	});

	return {
		runner,
		getCounts: () => ({ commandPromptCount, deletePromptCount, writePromptCount })
	};
}

test('denied delete_file blocks retry and shell deletion without prompting again', async () => {
	const dir = makeTempWorkspace();
	try {
		const { runner, getCounts } = makeDenyingRunner(dir);

		// Initial denial prompts once and instructs model to stop and report
		const first = await runner.execute(
			{ id: 'c1', name: 'delete_file', input: { path: 'app/about/page.tsx' } },
			'snap-1'
		);
		assert.equal(first.ok, false);
		assert.match(first.error ?? '', /User declined deleting/i);
		assert.match(first.error ?? '', /Stop and report plainly/i);
		assert.equal(getCounts().deletePromptCount, 1);

		// Retrying delete_file blocks immediately without re-prompting
		const retryDelete = await runner.execute(
			{ id: 'c2', name: 'delete_file', input: { path: 'app/about/page.tsx' } },
			'snap-1'
		);
		assert.equal(retryDelete.ok, false);
		assert.match(retryDelete.error ?? '', /^Blocked \(previously denied\):/);
		assert.match(retryDelete.error ?? '', /Stop and report plainly/i);
		assert.equal(getCounts().deletePromptCount, 1);

		// Shell deletion workarounds (rm, del, Remove-Item, cwd+rm) block without prompting
		for (const call of [
			{ id: 'c3', name: 'run_command', input: { command: 'rm -f app/about/page.tsx' } },
			{ id: 'c4', name: 'run_command', input: { command: 'del app\\about\\page.tsx' } },
			{ id: 'c5', name: 'run_command', input: { command: 'Remove-Item app/about/page.tsx' } },
			{ id: 'c6', name: 'run_command', input: { command: 'rm -f page.tsx', cwd: 'app/about' } }
		]) {
			const res = await runner.execute(call, 'snap-1');
			assert.equal(res.ok, false);
			assert.match(res.error ?? '', /^Blocked \(previously denied\):/);
			assert.match(res.error ?? '', /Stop and report plainly/i);
		}
		assert.equal(getCounts().commandPromptCount, 0);
		assert.equal(fs.existsSync(path.join(dir, 'app', 'about', 'page.tsx')), true);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('denied package install blocks other package managers, bare install, and adding package to package.json without prompting again', async () => {
	const dir = makeTempWorkspace();
	try {
		const { runner, getCounts } = makeDenyingRunner(dir);

		// Initial denial of npm install clsx prompts once
		const first = await runner.execute(
			{ id: 'p1', name: 'run_command', input: { command: 'npm install clsx' } },
			'snap-1'
		);
		assert.equal(first.ok, false);
		assert.match(first.error ?? '', /User declined running command/i);
		assert.match(first.error ?? '', /Stop and report plainly/i);
		assert.equal(getCounts().commandPromptCount, 1);

		// Retry same command, other package managers, chained install, and bare install all block without re-prompting
		for (const cmd of [
			'npm install clsx',
			'pnpm add clsx',
			'yarn add clsx@2.1.1',
			'bun add clsx',
			'cd . && pnpm add clsx',
			'npm install'
		]) {
			const res = await runner.execute(
				{ id: `cmd-${cmd}`, name: 'run_command', input: { command: cmd } },
				'snap-1'
			);
			assert.equal(res.ok, false, `expected ${cmd} to be blocked`);
			assert.match(res.error ?? '', /^Blocked \(previously denied\):/);
			assert.match(res.error ?? '', /Stop and report plainly/i);
		}
		assert.equal(getCounts().commandPromptCount, 1);

		// Adding clsx to package.json via edit_file or create_file blocks without prompting
		const editPkg = await runner.execute(
			{
				id: 'p-edit',
				name: 'edit_file',
				input: {
					path: 'package.json',
					target: '"react": "18.3.1"',
					replacement: '"react": "18.3.1",\n    "clsx": "^2.1.1"'
				}
			},
			'snap-1'
		);
		assert.equal(editPkg.ok, false);
		assert.match(editPkg.error ?? '', /^Blocked \(previously denied\):/);
		assert.match(editPkg.error ?? '', /package\.json/i);
		assert.equal(getCounts().writePromptCount, 0);

		const createPkg = await runner.execute(
			{
				id: 'p-create',
				name: 'create_file',
				input: {
					path: 'package.json',
					content: '{"name":"demo","dependencies":{"react":"18.3.1","clsx":"^2.1.1"}}'
				}
			},
			'snap-1'
		);
		assert.equal(createPkg.ok, false);
		assert.match(createPkg.error ?? '', /^Blocked \(previously denied\):/);
		assert.equal(getCounts().writePromptCount, 0);

		// Confirm package.json was untouched
		const pkgContent = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
		assert.equal(pkgContent.includes('clsx'), false);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('denied edit_file blocks retry and create_file overwrite on same path without prompting again', async () => {
	const dir = makeTempWorkspace();
	try {
		const { runner, getCounts } = makeDenyingRunner(dir);

		const first = await runner.execute(
			{
				id: 'w1',
				name: 'edit_file',
				input: { path: 'app/about/page.tsx', target: 'About', replacement: 'Changed' }
			},
			'snap-1'
		);
		assert.equal(first.ok, false);
		assert.match(first.error ?? '', /User declined editing/i);
		assert.equal(getCounts().writePromptCount, 1);

		const retryEdit = await runner.execute(
			{
				id: 'w2',
				name: 'edit_file',
				input: { path: 'app/about/page.tsx', target: 'About', replacement: 'Changed' }
			},
			'snap-1'
		);
		assert.equal(retryEdit.ok, false);
		assert.match(retryEdit.error ?? '', /^Blocked \(previously denied\):/);

		const workaroundCreate = await runner.execute(
			{
				id: 'w3',
				name: 'create_file',
				input: { path: 'app/about/page.tsx', content: 'export default function About() { return null; }' }
			},
			'snap-1'
		);
		assert.equal(workaroundCreate.ok, false);
		assert.match(workaroundCreate.error ?? '', /^Blocked \(previously denied\):/);
		assert.equal(getCounts().writePromptCount, 1);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
