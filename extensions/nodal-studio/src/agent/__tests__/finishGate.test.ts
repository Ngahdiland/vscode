/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
	buildFinishGateErrorSignature,
	discoverWorkspaceChecks,
	formatChecksRunMarkdown,
	formatFinishGateFailurePayload,
	runFinishGateChecks,
	tailLines
} from '../finishGate';

const tmpDirs: string[] = [];

function makeTempWorkspace(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-finish-gate-'));
	tmpDirs.push(dir);
	return dir;
}

describe('Finish Gate Checks', () => {
	afterEach(() => {
		while (tmpDirs.length > 0) {
			const dir = tmpDirs.pop()!;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it('discovers only configured checks and falls back to tsc --noEmit for tsconfig.json', () => {
		const dir = makeTempWorkspace();
		fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
			scripts: {
				build: 'vite build',
				lint: 'eslint .',
				test: 'echo "Error: no test specified" && exit 1'
			}
		}), 'utf8');
		fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}', 'utf8');

		const checks = discoverWorkspaceChecks(dir);
		assert.deepEqual(checks.map(c => c.name), ['build', 'typecheck', 'lint']);
		assert.equal(checks[1].command, 'npx tsc --noEmit');
	});

	it('truncates check output to the last 200 lines', () => {
		const lines = Array.from({ length: 260 }, (_, i) => `line-${i + 1}`);
		const tailed = tailLines(lines.join('\n'), 200);
		const outLines = tailed.split('\n');
		assert.equal(outLines.length, 200);
		assert.equal(outLines[0], 'line-61');
		assert.equal(outLines[199], 'line-260');
	});

	it('runs checks, includes preview diagnostics, and formats Checks run + failure payload', async () => {
		const dir = makeTempWorkspace();
		fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
			scripts: {
				build: 'echo ok',
				test: 'echo fail'
			}
		}), 'utf8');

		const results = await runFinishGateChecks(dir, 1, {
			requestCommandApproval: async () => true,
			runShellCommand: async (cmd) => {
				if (cmd.includes('build')) {
					return { exitCode: 0, output: 'built cleanly' };
				}
				return { exitCode: 2, output: 'AssertionError: expected 1 to equal 2' };
			},
			getPreviewDiagnostics: () => ({
				consoleErrors: ['Uncaught ReferenceError: foo is not defined'],
				failedRequests: ['404 /api/missing'],
				imgLoadErrors: ['Failed to load image /hero.png']
			})
		});

		assert.equal(results.length, 3);
		assert.equal(results[0].name, 'build');
		assert.equal(results[0].passed, true);
		assert.equal(results[1].name, 'test');
		assert.equal(results[1].passed, false);
		assert.equal(results[1].exitCode, 2);
		assert.equal(results[2].name, 'preview');
		assert.equal(results[2].passed, false);
		assert.match(results[2].output, /\[img error\]/);
		assert.match(results[2].output, /\[failed request\]/);
		assert.match(results[2].output, /\[console error\]/);

		const payload = formatFinishGateFailurePayload(results);
		assert.ok(payload.startsWith('Checks failed, fix these, then finish'));
		const md = formatChecksRunMarkdown(results);
		assert.match(md, /### Checks run/);
		assert.match(md, /\*\*build\*\*.*pass/);
		assert.match(md, /\*\*test\*\*.*fail \(exit 2\)/);
		assert.match(md, /\*\*preview\*\*.*fail/);

		// Same error signature matches identically for repeat-error detection
		assert.equal(buildFinishGateErrorSignature(results), buildFinishGateErrorSignature(results));
	});
});
