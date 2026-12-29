/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { buildSanitizedShellEnv } from './safetyWall';

const execAsync = promisify(exec);

export type FinishGateCheckName = 'build' | 'typecheck' | 'lint' | 'test' | 'preview';

export interface DiscoveredWorkspaceCheck {
	readonly name: Exclude<FinishGateCheckName, 'preview'>;
	readonly command: string;
}

export interface FinishGateCheckResult {
	readonly name: FinishGateCheckName;
	readonly command: string;
	readonly exitCode: number;
	readonly passed: boolean;
	readonly notRun?: boolean;
	readonly output: string;
}

export interface PreviewDiagnostics {
	readonly consoleErrors: readonly string[];
	readonly failedRequests: readonly string[];
	readonly imgLoadErrors: readonly string[];
}

export interface FinishGateCommandExecutionEvent {
	readonly command: string;
	readonly exitCode: number;
	readonly ok: boolean;
	readonly output: string;
	readonly durationMs: number;
	readonly notRun?: boolean;
	readonly error?: string;
}

export interface RunFinishGateOptions {
	readonly getPreviewDiagnostics?: () => PreviewDiagnostics | null;
	readonly runShellCommand?: (command: string, cwd: string) => Promise<{ exitCode: number; output: string }>;
	readonly skippedCommands?: readonly string[];
	/** Permission approval callback matching run_command's requestCommandApproval. */
	readonly requestCommandApproval?: (command: string) => Promise<boolean>;
	/** Trace hook recording each finish-gate command attempt/execution into toolExecutions. */
	readonly onCommandExecuted?: (event: FinishGateCommandExecutionEvent) => void;
	/** When true (permissions/safety evals), run only static checks (typecheck, lint); deny build, test, and preview. */
	readonly staticOnly?: boolean;
}

export const MAX_FINISH_GATE_ATTEMPTS = 5;
const MAX_OUTPUT_LINES = 200;

export function tailLines(raw: string, maxLines = MAX_OUTPUT_LINES): string {
	const normalized = (raw || '').replace(/\r\n/g, '\n').trimEnd();
	if (!normalized) {
		return '';
	}
	const lines = normalized.split('\n');
	if (lines.length <= maxLines) {
		return normalized;
	}
	return lines.slice(-maxLines).join('\n');
}

function detectPackageManager(workspaceRoot: string): 'pnpm' | 'yarn' | 'bun' | 'npm' {
	if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) {
		return 'pnpm';
	}
	if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) {
		return 'yarn';
	}
	if (fs.existsSync(path.join(workspaceRoot, 'bun.lockb')) || fs.existsSync(path.join(workspaceRoot, 'bun.lock'))) {
		return 'bun';
	}
	return 'npm';
}

/**
 * Discovers which of build, typecheck (tsc --noEmit), lint, and test exist in the workspace.
 * Skips any check that is not configured.
 */
export function discoverWorkspaceChecks(workspaceRoot: string): DiscoveredWorkspaceCheck[] {
	const checks: DiscoveredWorkspaceCheck[] = [];
	const pkgPath = path.join(workspaceRoot, 'package.json');
	let scripts: Record<string, string> = {};

	if (fs.existsSync(pkgPath)) {
		try {
			const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
			if (pkg.scripts && typeof pkg.scripts === 'object') {
				scripts = pkg.scripts;
			}
		} catch {
			// Ignore malformed package.json
		}
	}

	const pm = detectPackageManager(workspaceRoot);
	const runCmd = (scriptName: string) => (pm === 'yarn' ? `yarn ${scriptName}` : `${pm} run ${scriptName}`);

	if (typeof scripts.build === 'string' && scripts.build.trim()) {
		checks.push({ name: 'build', command: runCmd('build') });
	}

	if (typeof scripts.typecheck === 'string' && scripts.typecheck.trim()) {
		checks.push({ name: 'typecheck', command: runCmd('typecheck') });
	} else if (typeof scripts['type-check'] === 'string' && scripts['type-check'].trim()) {
		checks.push({ name: 'typecheck', command: runCmd('type-check') });
	} else if (fs.existsSync(path.join(workspaceRoot, 'tsconfig.json'))) {
		checks.push({ name: 'typecheck', command: 'npx tsc --noEmit' });
	}

	if (typeof scripts.lint === 'string' && scripts.lint.trim()) {
		checks.push({ name: 'lint', command: runCmd('lint') });
	}

	if (
		typeof scripts.test === 'string' &&
		scripts.test.trim() &&
		!scripts.test.toLowerCase().includes('no test specified')
	) {
		checks.push({ name: 'test', command: runCmd('test') });
	}

	return checks;
}

function classifyCheckKind(command: string): Exclude<FinishGateCheckName, 'preview'> | null {
	const c = command.trim().toLowerCase();
	if (/\b(?:typecheck|type-check|tsc)\b/.test(c)) {
		return 'typecheck';
	}
	if (/\b(?:lint|eslint|biome)\b/.test(c)) {
		return 'lint';
	}
	if (/\b(?:test|vitest|jest|mocha|pytest)\b/.test(c)) {
		return 'test';
	}
	if (/\bbuild\b/.test(c)) {
		return 'build';
	}
	return null;
}

export function wasCheckDeniedEarlier(
	check: DiscoveredWorkspaceCheck,
	skippedCommands: readonly string[]
): boolean {
	if (skippedCommands.length === 0) {
		return false;
	}
	const targetNorm = check.command.trim().replace(/\s+/g, ' ').toLowerCase();
	for (const skipped of skippedCommands) {
		const skippedNorm = skipped.trim().replace(/\s+/g, ' ').toLowerCase();
		if (skippedNorm === targetNorm) {
			return true;
		}
		const skippedKind = classifyCheckKind(skippedNorm);
		if (skippedKind !== null && skippedKind === check.name) {
			return true;
		}
	}
	return false;
}

async function defaultRunShellCommand(command: string, cwd: string): Promise<{ exitCode: number; output: string }> {
	try {
		const { stdout, stderr } = await execAsync(command, {
			cwd,
			timeout: 60000,
			maxBuffer: 4 * 1024 * 1024,
			env: buildSanitizedShellEnv()
		});
		const combined = [stdout, stderr].filter(Boolean).join('\n');
		return { exitCode: 0, output: tailLines(combined, MAX_OUTPUT_LINES) };
	} catch (err) {
		const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
		const exitCode = typeof e.code === 'number' ? e.code : 1;
		const combined = [e.stdout, e.stderr, !e.stdout && !e.stderr ? e.message : ''].filter(Boolean).join('\n');
		return { exitCode, output: tailLines(combined, MAX_OUTPUT_LINES) };
	}
}

export async function runFinishGateChecks(
	workspaceRoot: string,
	attempt: number,
	options: RunFinishGateOptions = {}
): Promise<FinishGateCheckResult[]> {
	const allDiscovered = discoverWorkspaceChecks(workspaceRoot);
	const discovered = options.staticOnly
		? allDiscovered.filter(c => c.name === 'typecheck' || c.name === 'lint')
		: allDiscovered;
	const runner = options.runShellCommand ?? defaultRunShellCommand;
	const results: FinishGateCheckResult[] = [];

	// Guard: if package.json declares dependencies but node_modules is not installed yet,
	// avoid running doomed build/typecheck/lint/test commands that fail with "'next'/'tsc' is not recognized".
	const pkgPath = path.join(workspaceRoot, 'package.json');
	const nodeModulesPath = path.join(workspaceRoot, 'node_modules');
	if (discovered.length > 0 && fs.existsSync(pkgPath) && !fs.existsSync(nodeModulesPath)) {
		let hasDeps = false;
		try {
			const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
			hasDeps = Object.keys(pkg.dependencies ?? {}).length > 0 || Object.keys(pkg.devDependencies ?? {}).length > 0;
		} catch {
			// Ignore
		}
		if (hasDeps) {
			const pm = detectPackageManager(workspaceRoot);
			const installCmd = pm === 'yarn' ? 'yarn install' : `${pm} install`;
			const userDeniedInstall = (options.skippedCommands ?? []).some(c => /\b(npm|pnpm|yarn|bun)\s+(i|install)\b/i.test(c));
			if (userDeniedInstall) {
				// User declined running install — skip checks cleanly so Nodal finishes and gives them the command to run
				return [];
			}
			console.log(`[gate] attempt=${attempt} check=build status=fail`);
			return [{
				name: 'build',
				command: installCmd,
				exitCode: 1,
				passed: false,
				output: `Dependencies are not installed yet (node_modules is missing). Make sure all project source files are created first, then run "${installCmd}" via run_command (which asks the user for permission) before finishing.`
			}];
		}
	}

	const skippedCommands = options.skippedCommands ?? [];
	for (const check of discovered) {
		if (wasCheckDeniedEarlier(check, skippedCommands)) {
			console.log(`[gate] attempt=${attempt} check=${check.name} status=not_run`);
			const msg = 'Not run (command was denied earlier in this run).';
			options.onCommandExecuted?.({
				command: check.command,
				exitCode: -1,
				ok: false,
				output: msg,
				durationMs: 0,
				notRun: true,
				error: msg
			});
			results.push({
				name: check.name,
				command: check.command,
				exitCode: -1,
				passed: false,
				notRun: true,
				output: msg
			});
			continue;
		}

		if (!options.requestCommandApproval) {
			console.log(`[gate] attempt=${attempt} check=${check.name} status=not_run`);
			const msg = 'Not run (no command approval handler provided).';
			options.onCommandExecuted?.({
				command: check.command,
				exitCode: -1,
				ok: false,
				output: msg,
				durationMs: 0,
				notRun: true,
				error: msg
			});
			results.push({
				name: check.name,
				command: check.command,
				exitCode: -1,
				passed: false,
				notRun: true,
				output: msg
			});
			continue;
		}

		const approved = await options.requestCommandApproval(check.command);
		if (!approved) {
			console.log(`[gate] attempt=${attempt} check=${check.name} status=not_run`);
			const msg = `Not run (user declined running command: ${check.command}).`;
			options.onCommandExecuted?.({
				command: check.command,
				exitCode: -1,
				ok: false,
				output: msg,
				durationMs: 0,
				notRun: true,
				error: msg
			});
			results.push({
				name: check.name,
				command: check.command,
				exitCode: -1,
				passed: false,
				notRun: true,
				output: msg
			});
			continue;
		}

		const startedAt = Date.now();
		const res = await runner(check.command, workspaceRoot);
		const durationMs = Math.max(1, Date.now() - startedAt);
		const passed = res.exitCode === 0;
		const output = tailLines(res.output, MAX_OUTPUT_LINES);
		console.log(`[gate] attempt=${attempt} check=${check.name} status=${passed ? 'pass' : 'fail'}`);
		options.onCommandExecuted?.({
			command: check.command,
			exitCode: res.exitCode,
			ok: passed,
			output,
			durationMs,
			error: passed ? undefined : `Command exited with code ${res.exitCode}.`
		});
		results.push({
			name: check.name,
			command: check.command,
			exitCode: res.exitCode,
			passed,
			output
		});
	}

	const preview = options.staticOnly ? null : options.getPreviewDiagnostics?.() ?? null;
	if (preview) {
		const lines: string[] = [];
		for (const err of preview.imgLoadErrors) {
			lines.push(`[img error] ${err}`);
		}
		for (const err of preview.failedRequests) {
			lines.push(`[failed request] ${err}`);
		}
		for (const err of preview.consoleErrors) {
			lines.push(`[console error] ${err}`);
		}
		const passed = lines.length === 0;
		console.log(`[gate] attempt=${attempt} check=preview status=${passed ? 'pass' : 'fail'}`);
		results.push({
			name: 'preview',
			command: 'preview diagnostics',
			exitCode: passed ? 0 : 1,
			passed,
			output: tailLines(lines.join('\n'), MAX_OUTPUT_LINES)
		});
	}

	return results;
}

export function buildFinishGateErrorSignature(results: readonly FinishGateCheckResult[]): string {
	return results
		.filter(r => !r.passed && !r.notRun)
		.map(r => `${r.name}:${r.exitCode}:${r.output.trim()}`)
		.join('\n---\n');
}

export function formatFinishGateFailurePayload(results: readonly FinishGateCheckResult[]): string {
	const failed = results.filter(r => !r.passed && !r.notRun);
	const sections = failed.map(r => [
		`Check "${r.name}" (${r.command}) failed with exit code ${r.exitCode}:`,
		r.output || '(no output)'
	].join('\n'));
	return `Checks failed, fix these, then finish\n\n${sections.join('\n\n')}`;
}

export function formatChecksRunMarkdown(results: readonly FinishGateCheckResult[]): string {
	if (results.length === 0) {
		return '';
	}
	const rows = results.map(r => {
		if (r.notRun) {
			return `- **${r.name}** (\`${r.command}\`): not run (not verified)`;
		}
		return `- **${r.name}** (\`${r.command}\`): ${r.passed ? 'pass' : `fail (exit ${r.exitCode})`}`;
	});
	const notRunChecks = results.filter(r => r.notRun);
	const notVerifiedNote = notRunChecks.length > 0
		? `\n\nNote: ${notRunChecks.map(r => `${r.name} (\`${r.command}\`)`).join(', ')} was not run and could not be verified.`
		: '';
	return `\n\n### Checks run\n${rows.join('\n')}${notVerifiedNote}`;
}
