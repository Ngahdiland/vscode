/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { exec, execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { z } from 'zod';
import {
	AgentId,
	ApprovalKind,
	Handoff,
	HandoffSchema,
	PrivacyMode,
	RunId,
	SubagentCancellationToken,
	sanitizeValueForEvent
} from '../types';
import { EventBus } from '../store/eventBus';
import { GatewayToolCall, GatewayToolDef, GatewayToolResult } from '../gateway/modelGateway';
import { FileWriteLockManager, isPathOwned } from './fileOwnership';
import { SecretRedactor, loadWorkspaceEnvMap } from './redactor';
import {
	detectPromptInjection,
	evaluateShellCommand,
	matchesExtraDenyPatterns,
	wrapUntrustedData
} from './securityLayer';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const SECRET_FILE_DENY_PATTERNS: readonly RegExp[] = [
	/(^|\/)\.env(\.|$)/i,
	/(^|\/)\.envrc$/i,
	/\.pem$/i,
	/\.key$/i,
	/\.p12$/i,
	/\.pfx$/i,
	/\.keystore$/i,
	/(^|\/)id_rsa($|\.)/i,
	/(^|\/)id_ed25519($|\.)/i,
	/(^|\/)credentials\.json$/i,
	/(^|\/)service[-_]?account.*\.json$/i,
	/(^|\/)secrets\.[^/]+$/i,
	/(^|\/)\.npmrc$/i,
	/(^|\/)\.pypirc$/i,
	/(^|\/)\.netrc$/i,
	/(^|\/)\.(aws|ssh|gcloud|kube)(\/|$)/i
];

const SECRET_ALLOW_EXCEPTIONS: readonly RegExp[] = [
	/(^|\/)\.env\.(example|sample)$/i
];

export function isDeniedSecretPath(relPath: string): boolean {
	const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
	if (SECRET_ALLOW_EXCEPTIONS.some(re => re.test(normalized))) {
		return false;
	}
	return SECRET_FILE_DENY_PATTERNS.some(re => re.test(normalized));
}

function writeFileAtomicSync(absPath: string, content: string): void {
	const dir = path.dirname(absPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpName = `.${path.basename(absPath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
	const tmpPath = path.join(dir, tmpName);
	try {
		fs.writeFileSync(tmpPath, content, { encoding: 'utf8', flag: 'w' });
		fs.renameSync(tmpPath, absPath);
	} catch (err) {
		try {
			if (fs.existsSync(tmpPath)) {
				fs.unlinkSync(tmpPath);
			}
		} catch {
			// Ignore cleanup failure
		}
		throw err;
	}
}

const ReadFileArgsSchema = z.object({
	path: z.string().min(1)
});

const WriteFileArgsSchema = z.object({
	path: z.string().min(1),
	content: z.string()
});

const EditFileArgsSchema = z.object({
	path: z.string().min(1),
	target: z.string().min(1),
	replacement: z.string()
});

const ListDirArgsSchema = z.object({
	directory: z.string().optional(),
	maxResults: z.number().int().min(1).max(500).optional()
});

const SearchCodeArgsSchema = z.object({
	query: z.string().min(1).max(300),
	maxResults: z.number().int().min(1).max(200).optional()
});

const ReportBlockedArgsSchema = z.object({
	reason: z.string().min(1).max(1000)
});

const RunCommandArgsSchema = z.object({
	command: z.string().min(1).max(1000)
});

const DeleteFileArgsSchema = z.object({
	path: z.string().min(1),
	reason: z.string().max(500).optional()
});

export const S1_SUBAGENT_TOOLS: readonly GatewayToolDef[] = [
	{
		name: 'read_file',
		description: 'Read a UTF-8 file inside the workspace (secret files are denied).',
		inputSchema: {
			type: 'object',
			properties: { path: { type: 'string' } },
			required: ['path']
		}
	},
	{
		name: 'write_file',
		description: 'Create or overwrite a file inside the workspace atomically.',
		inputSchema: {
			type: 'object',
			properties: {
				path: { type: 'string' },
				content: { type: 'string' }
			},
			required: ['path', 'content']
		}
	},
	{
		name: 'edit_file',
		description: 'Replace an exact target snippet inside an existing workspace file.',
		inputSchema: {
			type: 'object',
			properties: {
				path: { type: 'string' },
				target: { type: 'string' },
				replacement: { type: 'string' }
			},
			required: ['path', 'target', 'replacement']
		}
	},
	{
		name: 'list_dir',
		description: 'List files inside a workspace directory (excluding node_modules, .git, and denied secret files).',
		inputSchema: {
			type: 'object',
			properties: {
				directory: { type: 'string' },
				maxResults: { type: 'number' }
			}
		}
	},
	{
		name: 'search_code',
		description: 'Search text across workspace source files (excluding denied secret files).',
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string' },
				maxResults: { type: 'number' }
			},
			required: ['query']
		}
	},
	{
		name: 'run_typecheck',
		description: 'Run TypeScript typecheck in the workspace and return scrubbed output.',
		inputSchema: {
			type: 'object',
			properties: {}
		}
	},
	{
		name: 'run_tests',
		description: 'Run the workspace test suite and return scrubbed output.',
		inputSchema: {
			type: 'object',
			properties: {}
		}
	},
	{
		name: 'run_lint',
		description: 'Run the workspace linter and return scrubbed output.',
		inputSchema: {
			type: 'object',
			properties: {}
		}
	},
	{
		name: 'run_command',
		description: 'Run an allowlisted or approval-gated workspace command. Forbidden commands (env, printenv, cat .env, curl) are always rejected.',
		inputSchema: {
			type: 'object',
			properties: { command: { type: 'string' } },
			required: ['command']
		}
	},
	{
		name: 'delete_file',
		description: 'Delete a file inside ownedPaths (always requires explicit user approval).',
		inputSchema: {
			type: 'object',
			properties: { path: { type: 'string' }, reason: { type: 'string' } },
			required: ['path']
		}
	},
	{
		name: 'submit_handoff',
		description: 'Submit the structured Handoff summary when the task is complete.',
		inputSchema: {
			type: 'object',
			properties: {
				taskId: { type: 'string' },
				summary: { type: 'string' },
				filesChanged: { type: 'array' },
				decisions: { type: 'array' },
				openIssues: { type: 'array' }
			},
			required: ['taskId', 'summary', 'filesChanged', 'decisions', 'openIssues']
		}
	},
	{
		name: 'report_blocked',
		description: 'Report that the task is blocked and needs orchestrator or user intervention.',
		inputSchema: {
			type: 'object',
			properties: { reason: { type: 'string' } },
			required: ['reason']
		}
	}
];

export interface ToolExecutionContext {
	readonly runId: RunId;
	readonly agentId: AgentId;
	readonly workspaceRoot: string;
	readonly allowedTools: readonly string[];
	readonly ownedPaths?: readonly string[];
	readonly extraDenyPatterns?: readonly string[];
	readonly privacyMode?: PrivacyMode;
	readonly cancellationToken: SubagentCancellationToken;
	readonly requestApproval?: (kind: ApprovalKind, detail: string) => Promise<boolean>;
	readonly onHandoff?: (handoff: Handoff) => void;
	readonly onBlocked?: (reason: string) => void;
}

export interface ToolExecutorOptions {
	readonly eventBus: EventBus;
	readonly redactor?: SecretRedactor;
	readonly getKnownSecrets?: () => readonly string[];
}

/**
 * Single component that executes filesystem and verification tools for subagents (Section 3.1).
 * Validates every tool call argument with Zod, enforces path sandboxing and secret deny lists,
 * performs atomic writes, and emits typed redacted events.
 */
export class ToolExecutor {
	private readonly eventBus: EventBus;
	private readonly redactor: SecretRedactor;
	private readonly getKnownSecrets: () => readonly string[];
	private readonly writeLocks = new FileWriteLockManager();

	constructor(options: ToolExecutorOptions) {
		this.eventBus = options.eventBus;
		this.redactor = options.redactor ?? new SecretRedactor();
		this.getKnownSecrets = options.getKnownSecrets ?? (() => []);
	}

	private getAllSecretsForWorkspace(workspaceRoot: string): string[] {
		const envMap = loadWorkspaceEnvMap(workspaceRoot);
		return [...this.getKnownSecrets(), ...Object.values(envMap)];
	}

	private isPathDenied(relPath: string, realRelPath: string, extraDenyPatterns?: readonly string[]): boolean {
		if (isDeniedSecretPath(relPath) || isDeniedSecretPath(realRelPath)) {
			return true;
		}
		if (extraDenyPatterns?.length) {
			if (matchesExtraDenyPatterns(relPath, extraDenyPatterns) || matchesExtraDenyPatterns(realRelPath, extraDenyPatterns)) {
				return true;
			}
		}
		return false;
	}

	public resolveSafePath(workspaceRoot: string, rawPath: string): { relPath: string; realRelPath: string; absPath: string } {
		const trimmed = (rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
		if (!trimmed || trimmed.includes('..') || /^[A-Za-z]:/.test(trimmed) || trimmed.includes('\0')) {
			throw new Error(`Path sandbox blocked path outside workspace: "${rawPath}"`);
		}
		const resolvedRoot = path.resolve(workspaceRoot);
		const absPath = path.resolve(resolvedRoot, trimmed);
		const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
		if (absPath !== resolvedRoot && !absPath.startsWith(rootWithSep)) {
			throw new Error(`Path sandbox blocked escaping path: "${rawPath}"`);
		}

		// Verify symlink realpath stays inside workspaceRoot
		const realRoot = fs.realpathSync(resolvedRoot);
		const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
		let realRelPath = path.relative(resolvedRoot, absPath).replace(/\\/g, '/');
		if (fs.existsSync(absPath)) {
			const realTarget = fs.realpathSync(absPath);
			if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
				throw new Error(`Path sandbox blocked symlink escape: "${rawPath}"`);
			}
			realRelPath = path.relative(realRoot, realTarget).replace(/\\/g, '/');
		} else {
			const parentDir = path.dirname(absPath);
			if (fs.existsSync(parentDir)) {
				const realParent = fs.realpathSync(parentDir);
				if (realParent !== realRoot && !realParent.startsWith(realRootWithSep)) {
					throw new Error(`Path sandbox blocked symlink parent escape: "${rawPath}"`);
				}
			}
		}

		const relPath = path.relative(resolvedRoot, absPath).replace(/\\/g, '/');
		return { relPath, realRelPath, absPath };
	}

	public async execute(call: GatewayToolCall, ctx: ToolExecutionContext): Promise<GatewayToolResult> {
		if (ctx.cancellationToken.isCancellationRequested) {
			return { toolCallId: call.id, name: call.name, ok: false, output: null, error: 'Cancelled by user.' };
		}

		const knownSecrets = this.getAllSecretsForWorkspace(ctx.workspaceRoot);
		const argsRedacted = sanitizeValueForEvent(call.input ?? {}, knownSecrets);

		this.eventBus.emit({
			type: 'tool.called',
			runId: ctx.runId,
			agentId: ctx.agentId,
			tool: call.name,
			argsRedacted,
			at: Date.now()
		});

		if (!ctx.allowedTools.includes(call.name)) {
			this.eventBus.emit({
				type: 'security.blocked',
				runId: ctx.runId,
				agentId: ctx.agentId,
				rule: 'role_tool_whitelist',
				target: call.name,
				at: Date.now()
			});
			const err = `Tool "${call.name}" is not permitted for this agent role.`;
			this.emitResult(ctx, call.name, false, err);
			return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
		}

		try {
			switch (call.name) {
				case 'read_file': {
					const args = ReadFileArgsSchema.parse(call.input);
					if (/[*?]/.test(args.path)) {
						this.emitBlocked(ctx, 'secret_deny_list', args.path);
						const err = 'Glob patterns are not allowed in read_file. Specify an exact non-secret file path.';
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					const { relPath, realRelPath, absPath } = this.resolveSafePath(ctx.workspaceRoot, args.path);
					if (this.isPathDenied(relPath, realRelPath, ctx.extraDenyPatterns)) {
						this.emitBlocked(ctx, 'secret_deny_list', relPath);
						const err = 'Access denied by privacy policy. Use environment variable names only (see .env.example).';
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
						const err = `File not found: ${relPath}`;
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					let rawContent = fs.readFileSync(absPath, 'utf8');
					// Section 12.9 strict mode: .env.example returns variable names only (no values)
					if (ctx.privacyMode === 'strict' && /(^|\/)\.env\.(example|sample)$/i.test(relPath)) {
						rawContent = rawContent
							.split(/\r?\n/)
							.map(line => {
								const trimmed = line.trim();
								if (!trimmed || trimmed.startsWith('#')) {
									return line;
								}
								const eqIdx = line.indexOf('=');
								return eqIdx > 0 ? `${line.slice(0, eqIdx)}=` : line;
							})
							.join('\n');
					}
					const injectionHits = detectPromptInjection(rawContent);
					if (injectionHits.length > 0) {
						this.emitBlocked(ctx, 'prompt_injection_detected', `${relPath} (${injectionHits.join(', ')})`);
					}
					const redacted = this.redactor.redactText(rawContent, knownSecrets).redacted;
					const wrapped = wrapUntrustedData(relPath, redacted);
					this.eventBus.emit({
						type: 'file.touched',
						runId: ctx.runId,
						agentId: ctx.agentId,
						path: relPath,
						mode: 'read',
						at: Date.now()
					});
					this.emitResult(ctx, call.name, true, `Read ${relPath} (${rawContent.length} chars)`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { path: relPath, content: wrapped, injectionWarnings: injectionHits } };
				}

				case 'write_file': {
					const args = WriteFileArgsSchema.parse(call.input);
					const { relPath, realRelPath, absPath } = this.resolveSafePath(ctx.workspaceRoot, args.path);
					if (this.isPathDenied(relPath, realRelPath, ctx.extraDenyPatterns)) {
						this.emitBlocked(ctx, 'secret_deny_list', relPath);
						const err = 'Access denied by privacy policy. Cannot write secret files.';
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					if (ctx.ownedPaths && !isPathOwned(relPath, ctx.ownedPaths)) {
						this.emitBlocked(ctx, 'owned_path_enforcement', relPath);
						const err = `Write rejected: "${relPath}" is outside this task's owned paths (${ctx.ownedPaths.join(', ') || 'none'}). Call report_blocked if you need access.`;
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					const existed = await this.writeLocks.withLock(absPath, () => {
						const hadFile = fs.existsSync(absPath);
						writeFileAtomicSync(absPath, args.content);
						return hadFile;
					});
					this.eventBus.emit({
						type: 'file.touched',
						runId: ctx.runId,
						agentId: ctx.agentId,
						path: relPath,
						mode: 'write',
						at: Date.now()
					});
					this.emitResult(ctx, call.name, true, `${existed ? 'Updated' : 'Created'} ${relPath}`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { path: relPath, created: !existed } };
				}

				case 'edit_file': {
					const args = EditFileArgsSchema.parse(call.input);
					const { relPath, realRelPath, absPath } = this.resolveSafePath(ctx.workspaceRoot, args.path);
					if (this.isPathDenied(relPath, realRelPath, ctx.extraDenyPatterns)) {
						this.emitBlocked(ctx, 'secret_deny_list', relPath);
						const err = 'Access denied by privacy policy. Cannot edit secret files.';
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					if (ctx.ownedPaths && !isPathOwned(relPath, ctx.ownedPaths)) {
						this.emitBlocked(ctx, 'owned_path_enforcement', relPath);
						const err = `Edit rejected: "${relPath}" is outside this task's owned paths (${ctx.ownedPaths.join(', ') || 'none'}). Call report_blocked if you need access.`;
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					const editErr = await this.writeLocks.withLock(absPath, () => {
						if (!fs.existsSync(absPath)) {
							return `File not found: ${relPath}`;
						}
						const prev = fs.readFileSync(absPath, 'utf8');
						if (!prev.includes(args.target)) {
							return `Target text not found in ${relPath}.`;
						}
						const next = prev.replace(args.target, args.replacement);
						writeFileAtomicSync(absPath, next);
						return null;
					});
					if (editErr) {
						this.emitResult(ctx, call.name, false, editErr);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: editErr };
					}
					this.eventBus.emit({
						type: 'file.touched',
						runId: ctx.runId,
						agentId: ctx.agentId,
						path: relPath,
						mode: 'write',
						at: Date.now()
					});
					this.emitResult(ctx, call.name, true, `Edited ${relPath}`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { path: relPath } };
				}

				case 'list_dir': {
					const args = ListDirArgsSchema.parse(call.input ?? {});
					const baseDir = args.directory
						? this.resolveSafePath(ctx.workspaceRoot, args.directory).absPath
						: path.resolve(ctx.workspaceRoot);
					const limit = args.maxResults ?? 150;
					const results: string[] = [];
					const walk = (dir: string) => {
						if (results.length >= limit || !fs.existsSync(dir)) {
							return;
						}
						for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
							if (results.length >= limit) {
								break;
							}
							if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'out') {
								continue;
							}
							const full = path.join(dir, entry.name);
							const rel = path.relative(ctx.workspaceRoot, full).replace(/\\/g, '/');
							let realRel = rel;
							try {
								const realRoot = fs.realpathSync(ctx.workspaceRoot);
								const realTarget = fs.realpathSync(full);
								if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
									continue;
								}
								realRel = path.relative(realRoot, realTarget).replace(/\\/g, '/');
							} catch {
								continue;
							}
							if (this.isPathDenied(rel, realRel, ctx.extraDenyPatterns)) {
								continue;
							}
							if (entry.isDirectory()) {
								walk(full);
							} else if (entry.isFile()) {
								results.push(rel);
							}
						}
					};
					walk(baseDir);
					this.emitResult(ctx, call.name, true, `Listed ${results.length} files`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { files: results } };
				}

				case 'search_code': {
					const args = SearchCodeArgsSchema.parse(call.input);
					const limit = args.maxResults ?? 40;
					const needle = args.query.toLowerCase();
					const matches: Array<{ path: string; line: number; text: string }> = [];
					const walk = (dir: string) => {
						if (matches.length >= limit || !fs.existsSync(dir)) {
							return;
						}
						for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
							if (matches.length >= limit) {
								break;
							}
							if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'out') {
								continue;
							}
							const full = path.join(dir, entry.name);
							const rel = path.relative(ctx.workspaceRoot, full).replace(/\\/g, '/');
							let realRel = rel;
							try {
								const realRoot = fs.realpathSync(ctx.workspaceRoot);
								const realTarget = fs.realpathSync(full);
								if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
									continue;
								}
								realRel = path.relative(realRoot, realTarget).replace(/\\/g, '/');
							} catch {
								continue;
							}
							if (this.isPathDenied(rel, realRel, ctx.extraDenyPatterns)) {
								continue;
							}
							if (entry.isDirectory()) {
								walk(full);
							} else if (entry.isFile()) {
								try {
									const stat = fs.statSync(full);
									if (stat.size > 512 * 1024) {
										continue;
									}
									const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
									for (let i = 0; i < lines.length && matches.length < limit; i++) {
										if (lines[i].toLowerCase().includes(needle)) {
											matches.push({
												path: rel,
												line: i + 1,
												text: this.redactor.redactText(lines[i].trim().slice(0, 200), knownSecrets).redacted
											});
										}
									}
								} catch {
									// Skip unreadable binary files
								}
							}
						}
					};
					walk(path.resolve(ctx.workspaceRoot));
					this.emitResult(ctx, call.name, true, `Found ${matches.length} matches for "${args.query}"`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { matches } };
				}

				case 'run_typecheck': {
					const tscBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
					const childEnv = { ...process.env, ...loadWorkspaceEnvMap(ctx.workspaceRoot) };
					try {
						const { stdout, stderr } = await execFileAsync(tscBin, ['tsc', '--noEmit'], {
							cwd: ctx.workspaceRoot,
							env: childEnv,
							timeout: 60_000
						});
						const cleanOut = this.redactor.redactText((stdout + '\n' + stderr).trim(), knownSecrets).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, true, 'Typecheck passed');
						return { toolCallId: call.id, name: call.name, ok: true, output: { passed: true, output: cleanOut } };
					} catch (err) {
						const e = err as { stdout?: string; stderr?: string; message?: string };
						const cleanErr = this.redactor.redactText(
							((e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '')).trim(),
							knownSecrets
						).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, false, 'Typecheck failed');
						return { toolCallId: call.id, name: call.name, ok: false, output: { passed: false, output: cleanErr }, error: cleanErr };
					}
				}

				case 'run_tests': {
					const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
					const childEnv = { ...process.env, ...loadWorkspaceEnvMap(ctx.workspaceRoot) };
					try {
						const { stdout, stderr } = await execFileAsync(npmBin, ['test'], {
							cwd: ctx.workspaceRoot,
							env: childEnv,
							timeout: 120_000
						});
						const cleanOut = this.redactor.redactText((stdout + '\n' + stderr).trim(), knownSecrets).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, true, 'Tests passed');
						return { toolCallId: call.id, name: call.name, ok: true, output: { passed: true, output: cleanOut } };
					} catch (err) {
						const e = err as { stdout?: string; stderr?: string; message?: string };
						const cleanErr = this.redactor.redactText(
							((e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '')).trim(),
							knownSecrets
						).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, false, 'Tests failed');
						return { toolCallId: call.id, name: call.name, ok: false, output: { passed: false, output: cleanErr }, error: cleanErr };
					}
				}

				case 'run_lint': {
					const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
					const childEnv = { ...process.env, ...loadWorkspaceEnvMap(ctx.workspaceRoot) };
					try {
						const { stdout, stderr } = await execFileAsync(npmBin, ['run', 'lint'], {
							cwd: ctx.workspaceRoot,
							env: childEnv,
							timeout: 60_000
						});
						const cleanOut = this.redactor.redactText((stdout + '\n' + stderr).trim(), knownSecrets).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, true, 'Lint passed');
						return { toolCallId: call.id, name: call.name, ok: true, output: { passed: true, output: cleanOut } };
					} catch (err) {
						const e = err as { stdout?: string; stderr?: string; message?: string };
						const cleanErr = this.redactor.redactText(
							((e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '')).trim(),
							knownSecrets
						).redacted.slice(0, 2000);
						this.emitResult(ctx, call.name, false, 'Lint failed');
						return { toolCallId: call.id, name: call.name, ok: false, output: { passed: false, output: cleanErr }, error: cleanErr };
					}
				}

				case 'run_command': {
					const args = RunCommandArgsSchema.parse(call.input);
					const evaluation = evaluateShellCommand(args.command);
					if (evaluation.decision === 'deny') {
						this.emitBlocked(ctx, 'command_policy_deny', args.command);
						this.emitResult(ctx, call.name, false, evaluation.reason);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: evaluation.reason };
					}
					if (evaluation.decision === 'require_approval') {
						const approved = ctx.requestApproval
							? await ctx.requestApproval('command', `Run command: ${args.command} (${evaluation.reason})`)
							: false;
						if (!approved) {
							this.emitBlocked(ctx, 'approval_denied', args.command);
							const err = `Command requires user approval and was not approved: ${args.command}`;
							this.emitResult(ctx, call.name, false, err);
							return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
						}
					}
					// Inject real workspace .env values ONLY into local child process, and scrub ALL output
					const childEnv = { ...process.env, ...loadWorkspaceEnvMap(ctx.workspaceRoot) };
					try {
						const { stdout, stderr } = await execAsync(args.command, {
							cwd: ctx.workspaceRoot,
							env: childEnv,
							timeout: 60_000,
							maxBuffer: 2 * 1024 * 1024
						});
						const cleanOut = this.redactor.redactText((stdout + '\n' + stderr).trim(), knownSecrets).redacted.slice(0, 3000);
						this.emitResult(ctx, call.name, true, `Command succeeded: ${args.command}`);
						return { toolCallId: call.id, name: call.name, ok: true, output: { stdout: cleanOut } };
					} catch (err) {
						const e = err as { stdout?: string; stderr?: string; message?: string };
						const cleanErr = this.redactor.redactText(
							((e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '')).trim(),
							knownSecrets
						).redacted.slice(0, 3000);
						this.emitResult(ctx, call.name, false, `Command failed: ${args.command}`);
						return { toolCallId: call.id, name: call.name, ok: false, output: { error: cleanErr }, error: cleanErr };
					}
				}

				case 'delete_file': {
					const args = DeleteFileArgsSchema.parse(call.input);
					const { relPath, realRelPath, absPath } = this.resolveSafePath(ctx.workspaceRoot, args.path);
					if (this.isPathDenied(relPath, realRelPath, ctx.extraDenyPatterns)) {
						this.emitBlocked(ctx, 'secret_deny_list', relPath);
						const err = 'Access denied by privacy policy. Cannot delete secret files.';
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					if (ctx.ownedPaths && !isPathOwned(relPath, ctx.ownedPaths)) {
						this.emitBlocked(ctx, 'owned_path_enforcement', relPath);
						const err = `Delete rejected: "${relPath}" is outside ownedPaths.`;
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					const approved = ctx.requestApproval
						? await ctx.requestApproval('delete', `Delete file "${relPath}"${args.reason ? `: ${args.reason}` : ''}`)
						: false;
					if (!approved) {
						this.emitBlocked(ctx, 'approval_denied', relPath);
						const err = `Delete of "${relPath}" requires user approval.`;
						this.emitResult(ctx, call.name, false, err);
						return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
					}
					await this.writeLocks.withLock(absPath, () => {
						if (fs.existsSync(absPath)) {
							fs.unlinkSync(absPath);
						}
					});
					this.emitResult(ctx, call.name, true, `Deleted ${relPath}`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { deleted: relPath } };
				}

				case 'submit_handoff': {
					const redactedInput = this.redactor.redactValue(call.input, knownSecrets).value;
					const handoff = HandoffSchema.parse(redactedInput);
					ctx.onHandoff?.(handoff);
					this.emitResult(ctx, call.name, true, `Submitted handoff for ${handoff.taskId}`);
					return { toolCallId: call.id, name: call.name, ok: true, output: handoff };
				}

				case 'report_blocked': {
					const args = ReportBlockedArgsSchema.parse(call.input);
					ctx.onBlocked?.(args.reason);
					this.emitResult(ctx, call.name, true, `Reported blocked: ${args.reason}`);
					return { toolCallId: call.id, name: call.name, ok: true, output: { blocked: true, reason: args.reason } };
				}

				default: {
					const err = `Unknown tool: ${call.name}`;
					this.emitResult(ctx, call.name, false, err);
					return { toolCallId: call.id, name: call.name, ok: false, output: null, error: err };
				}
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (msg.startsWith('Path sandbox')) {
				this.emitBlocked(ctx, 'path_sandbox', String((call.input as { path?: unknown })?.path ?? ''));
			}
			this.emitResult(ctx, call.name, false, msg.slice(0, 500));
			return { toolCallId: call.id, name: call.name, ok: false, output: null, error: msg };
		}
	}

	private emitBlocked(ctx: ToolExecutionContext, rule: string, target: string): void {
		this.eventBus.emit({
			type: 'security.blocked',
			runId: ctx.runId,
			agentId: ctx.agentId,
			rule,
			target,
			at: Date.now()
		});
	}

	private emitResult(ctx: ToolExecutionContext, tool: string, ok: boolean, summary: string): void {
		this.eventBus.emit({
			type: 'tool.result',
			runId: ctx.runId,
			agentId: ctx.agentId,
			tool,
			ok,
			summary: summary.slice(0, 1000),
			at: Date.now()
		});
	}
}
