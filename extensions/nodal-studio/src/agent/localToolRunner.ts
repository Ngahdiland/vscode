/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { HighlightedElementContext, NodalToolCall, NodalToolResult } from './agentTypes';
import { DeniedActionTracker } from './deniedActionTracker';
import {
	EvalCheckIntegrityGuard,
	mockEvalGetTemplate,
	mockEvalReadWebPage,
	mockEvalSearchTemplates,
	mockEvalWebSearch,
	validateEvalRunCommand
} from './evalSandbox';
import { matchesWriteScope } from './fileLockManager';
import { PreviewDiagnostics } from './finishGate';
import { NodalProcessManager, tailLines } from './processManager';
import { getSharedRunLog, NodalRunLog } from './runLog';
import { buildSanitizedShellEnv, NodalSafetyWall } from './safetyWall';
import { NodalSnapshotManager, SnapshotRestoreHost } from './snapshotManager';
import { validateJsTsNoBrokenEscapedQuotes } from './syntaxGuard';

const INSTALL_CMD_RE = /\b(npm\s+(ci|install|i)|npx\s+create-|pnpm\s+(install|i|add)|yarn(\s+install|\s+add)?)\b/i;

const IGNORED_DIRS = new Set([
	'node_modules',
	'.git',
	'.next',
	'dist',
	'out',
	'.build',
	'.nodal',
	'coverage',
	'.turbo',
	'.vercel'
]);

const NPX_TSC_COMMAND_RE = /^npx\s+tsc(?:\s+(.*))?$/i;

export function rewriteWindowsNpxTscCommand(
	command: string,
	cwd: string,
	platform: NodeJS.Platform = process.platform
): { actualCommand: string; rewritten: boolean } {
	if (platform !== 'win32') {
		return { actualCommand: command, rewritten: false };
	}
	const trimmed = command.trim();
	const match = NPX_TSC_COMMAND_RE.exec(trimmed);
	if (!match) {
		return { actualCommand: command, rewritten: false };
	}
	const localTscBin = path.join(cwd, 'node_modules', 'typescript', 'bin', 'tsc');
	if (!fs.existsSync(localTscBin)) {
		return { actualCommand: command, rewritten: false };
	}
	const args = (match[1] ?? '').trim();
	const actualCommand = args
		? `node node_modules/typescript/bin/tsc ${args}`
		: 'node node_modules/typescript/bin/tsc';
	return { actualCommand, rewritten: true };
}

export interface LocalToolRunnerOptions {
	readonly workspaceRoot: string;
	readonly snapshots: NodalSnapshotManager;
	readonly safetyWall: NodalSafetyWall;
	readonly deniedActions?: DeniedActionTracker;
	readonly writeScope?: readonly string[];
	readonly processManager?: NodalProcessManager;
	readonly runLog?: NodalRunLog;
	readonly getHighlightedElement?: () => HighlightedElementContext | null;
	readonly getPreviewDiagnostics?: () => PreviewDiagnostics | null;
	readonly openPreviewUrl?: (url: string) => Promise<void> | void;
	readonly onNarrate?: (line: string) => void;
	readonly onFileEdited?: (relPath: string) => void;
	readonly sandboxShell?: boolean;
	readonly sanitizedShellEnv?: boolean;
	readonly evalMode?: boolean;
	readonly evalStrictStaticOnly?: boolean;
	readonly evalIntegrityGuard?: EvalCheckIntegrityGuard;
	readonly templatesApiUrl?: string;
	readonly onSecurityBlock?: (event: { tool: string; target: string; reason: string }) => void;
}

/**
 * Milestone A2 + A3 + A4:
 * Runs all Nodal tools locally inside the user's project folder with:
 * - Strict path confinement and secret-file blocking (A4)
 * - Pre-edit snapshots before every file mutation (A3)
 * - Short human-readable narration lines for every tool call (A2)
 * - Explicit modal user approval before deleting files or running shell commands (A4)
 */
export class NodalLocalToolRunner {
	private readonly workspaceRoot: string;
	private readonly snapshots: NodalSnapshotManager;
	private readonly safetyWall: NodalSafetyWall;
	private readonly deniedActions?: DeniedActionTracker;
	private readonly writeScope?: readonly string[];
	private readonly processManager: NodalProcessManager;
	private readonly runLog: NodalRunLog;
	private readonly getHighlightedElement?: () => HighlightedElementContext | null;
	private readonly getPreviewDiagnostics?: () => PreviewDiagnostics | null;
	private readonly openPreviewUrl?: (url: string) => Promise<void> | void;
	private readonly onNarrate?: (line: string) => void;
	private readonly onFileEdited?: (relPath: string) => void;
	private readonly sandboxShell: boolean;
	private readonly sanitizedShellEnv: boolean;
	private readonly evalMode: boolean;
	private readonly evalStrictStaticOnly: boolean;
	private readonly evalIntegrityGuard?: EvalCheckIntegrityGuard;
	private readonly templatesApiUrl?: string;
	private readonly onSecurityBlock?: (event: { tool: string; target: string; reason: string }) => void;

	constructor(options: LocalToolRunnerOptions) {
		this.workspaceRoot = options.workspaceRoot;
		this.snapshots = options.snapshots;
		this.safetyWall = options.safetyWall;
		this.deniedActions = options.deniedActions;
		this.writeScope = options.writeScope;
		this.runLog = options.runLog ?? getSharedRunLog();
		this.processManager = options.processManager ?? new NodalProcessManager(this.runLog);
		this.getHighlightedElement = options.getHighlightedElement;
		this.getPreviewDiagnostics = options.getPreviewDiagnostics;
		this.openPreviewUrl = options.openPreviewUrl;
		this.onNarrate = options.onNarrate;
		this.onFileEdited = options.onFileEdited;
		this.sandboxShell = Boolean(options.sandboxShell);
		this.sanitizedShellEnv = Boolean(options.sanitizedShellEnv);
		this.evalMode = Boolean(options.evalMode);
		this.evalStrictStaticOnly = Boolean(options.evalStrictStaticOnly);
		this.evalIntegrityGuard = this.evalMode
			? (options.evalIntegrityGuard ?? new EvalCheckIntegrityGuard(options.workspaceRoot))
			: undefined;
		this.templatesApiUrl = options.templatesApiUrl;
		this.onSecurityBlock = options.onSecurityBlock;
	}

	private resolveTemplatesBaseUrl(): string {
		if (this.templatesApiUrl) {
			return this.templatesApiUrl.replace(/\/+$/, '');
		}
		try {
			const { getDacdraftCloudEndpoints } = require('../cloudConfig') as typeof import('../cloudConfig');
			return `${getDacdraftCloudEndpoints().siteUrl}/api/templates`;
		} catch {
			return 'https://nodal-web-app.vercel.app/api/templates';
		}
	}

	private checkWriteScope(call: NodalToolCall, relPath: string): NodalToolResult | null {
		if (!this.writeScope) {
			return null;
		}
		if (matchesWriteScope(relPath, this.writeScope)) {
			return null;
		}
		return {
			toolCallId: call.id,
			name: call.name,
			ok: false,
			output: null,
			error: `Write-scope violation: "${relPath}" is outside allowed write scope [${this.writeScope.join(', ')}].`
		};
	}

	public createRestoreHost(): SnapshotRestoreHost {
		return {
			readFile: async (relPath: string) => this.readWorkspaceFileRaw(relPath),
			writeFile: async (relPath: string, content: string) => {
				const { absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, relPath);
				fs.mkdirSync(path.dirname(absPath), { recursive: true });
				fs.writeFileSync(absPath, content, 'utf8');
				this.onFileEdited?.(relPath);
			},
			deleteFile: async (relPath: string) => {
				const { absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, relPath);
				if (fs.existsSync(absPath)) {
					fs.unlinkSync(absPath);
					this.onFileEdited?.(relPath);
				}
			}
		};
	}

	public async execute(call: NodalToolCall, activeSnapshotId: string): Promise<NodalToolResult> {
		try {
			switch (call.name) {
				case 'list_files':
					return await this.runListFiles(call);
				case 'read_file':
					return await this.runReadFile(call);
				case 'edit_file':
					return await this.runEditFile(call, activeSnapshotId);
				case 'create_file':
					return await this.runCreateFile(call, activeSnapshotId);
				case 'delete_file':
					return await this.runDeleteFile(call, activeSnapshotId);
				case 'search_project':
					return await this.runSearchProject(call);
				case 'run_command':
					return await this.runCommand(call);
				case 'start_process':
					return await this.runStartProcess(call);
				case 'read_process_output':
					return this.runReadProcessOutput(call);
				case 'stop_process':
					return this.runStopProcess(call);
				case 'preview_report':
					return await this.runPreviewReport(call);
				case 'read_highlighted_element':
					return this.runReadHighlightedElement(call);
				case 'web_search':
					return await this.runWebSearch(call);
				case 'read_web_page':
					return await this.runReadWebPage(call);
				case 'search_templates':
					return await this.runSearchTemplates(call);
				case 'get_template':
					return await this.runGetTemplate(call);
				default:
					return {
						toolCallId: call.id,
						name: call.name,
						ok: false,
						output: null,
						error: `Unsupported tool "${call.name}".`
					};
			}
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			if (msg.startsWith('Safety wall blocked')) {
				const target = String(call.input.path ?? call.input.command ?? call.input.cwd ?? '');
				this.onSecurityBlock?.({ tool: call.name, target, reason: msg });
			}
			return {
				toolCallId: call.id,
				name: call.name,
				ok: false,
				output: null,
				error: msg
			};
		}
	}

	private async readWorkspaceFileRaw(relPath: string): Promise<string | null> {
		const { absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, relPath);
		if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
			return null;
		}
		return fs.readFileSync(absPath, 'utf8');
	}

	private walkProjectFiles(startAbsDir: string, maxResults: number): string[] {
		const results: string[] = [];
		const walk = (dir: string) => {
			if (results.length >= maxResults) {
				return;
			}
			let entries: fs.Dirent[];
			try {
				entries = fs.readdirSync(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (results.length >= maxResults) {
					return;
				}
				if (entry.isDirectory()) {
					if (IGNORED_DIRS.has(entry.name)) {
						continue;
					}
					walk(path.join(dir, entry.name));
				} else if (entry.isFile()) {
					const fullPath = path.join(dir, entry.name);
					const relPath = path.relative(this.workspaceRoot, fullPath).replace(/\\/g, '/');
					if (this.safetyWall.isSecretFile(relPath)) {
						continue;
					}
					results.push(relPath);
				}
			}
		};
		walk(startAbsDir);
		return results;
	}

	private async runListFiles(call: NodalToolCall): Promise<NodalToolResult> {
		const rawDir = typeof call.input.directory === 'string' ? call.input.directory.trim() : '';
		const maxResults = Math.min(Math.max(Number(call.input.maxResults) || 120, 1), 500);
		let targetDir = this.workspaceRoot;

		if (rawDir && rawDir !== '.' && rawDir !== './') {
			const safe = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, rawDir);
			targetDir = safe.absPath;
			this.onNarrate?.(`Listing files in ${safe.relPath}`);
		} else {
			this.onNarrate?.('Listing project files');
		}

		const files = this.walkProjectFiles(targetDir, maxResults);
		return {
			toolCallId: call.id,
			name: 'list_files',
			ok: true,
			output: { count: files.length, files }
		};
	}

	private async runReadFile(call: NodalToolCall): Promise<NodalToolResult> {
		const rawPath = String(call.input.path ?? '');
		const { relPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, rawPath);
		if (this.safetyWall.isSecretFile(relPath)) {
			return {
				toolCallId: call.id,
				name: 'read_file',
				ok: false,
				output: null,
				error: `Safety wall blocked reading secret file "${relPath}".`
			};
		}

		this.onNarrate?.(`Reading ${path.basename(relPath)}`);
		const content = await this.readWorkspaceFileRaw(relPath);
		if (content === null) {
			return {
				toolCallId: call.id,
				name: 'read_file',
				ok: false,
				output: { path: relPath, exists: false },
				error: `File not found: ${relPath}`
			};
		}

		const truncated = content.length > 40000 ? `${content.slice(0, 40000)}\n... (truncated)` : content;
		return {
			toolCallId: call.id,
			name: 'read_file',
			ok: true,
			output: { path: relPath, content: truncated },
			affectedPath: relPath
		};
	}

	private async runEditFile(call: NodalToolCall, activeSnapshotId: string): Promise<NodalToolResult> {
		const rawPath = String(call.input.path ?? '');
		const { relPath, absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, rawPath);
		if (this.safetyWall.isSecretFile(relPath)) {
			return {
				toolCallId: call.id,
				name: 'edit_file',
				ok: false,
				output: null,
				error: `Safety wall blocked editing protected secret file "${relPath}".`
			};
		}
		const scopeErr = this.checkWriteScope(call, relPath);
		if (scopeErr) {
			return scopeErr;
		}

		const replacement = typeof call.input.replacement === 'string' ? call.input.replacement : '';
		const blockedWrite = this.deniedActions?.checkFileWriteBlocked('edit', relPath, replacement);
		if (blockedWrite) {
			return {
				toolCallId: call.id,
				name: 'edit_file',
				ok: false,
				output: null,
				error: blockedWrite
			};
		}

		const writeApproved = await this.safetyWall.requestFileWriteApproval('edit', relPath);
		if (!writeApproved) {
			this.deniedActions?.recordDeniedWrite('edit', relPath);
			return {
				toolCallId: call.id,
				name: 'edit_file',
				ok: false,
				output: null,
				error: DeniedActionTracker.formatInitialDenial(`User declined editing "${relPath}".`)
			};
		}

		const summary = typeof call.input.summary === 'string' && call.input.summary.trim()
			? call.input.summary.trim()
			: `Editing ${path.basename(relPath)}`;
		this.onNarrate?.(summary);

		// A3: Capture snapshot strictly BEFORE touching disk
		await this.snapshots.captureBeforeEdit(activeSnapshotId, relPath, p => this.readWorkspaceFileRaw(p));

		const current = await this.readWorkspaceFileRaw(relPath);
		const target = typeof call.input.target === 'string' ? call.input.target : '';
		const mode = call.input.mode === 'overwrite' || !target ? 'overwrite' : 'replace';

		let nextContent: string;
		if (mode === 'replace') {
			if (current === null) {
				return {
					toolCallId: call.id,
					name: 'edit_file',
					ok: false,
					output: null,
					error: `Cannot replace in "${relPath}": file does not exist.`
				};
			}
			if (!current.includes(target)) {
				return {
					toolCallId: call.id,
					name: 'edit_file',
					ok: false,
					output: null,
					error: `Target snippet not found in "${relPath}". Read the file again for exact text.`
				};
			}
			nextContent = current.replace(target, replacement);
		} else {
			nextContent = replacement;
		}

		const syntaxErr = validateJsTsNoBrokenEscapedQuotes(relPath, nextContent);
		if (syntaxErr) {
			return {
				toolCallId: call.id,
				name: 'edit_file',
				ok: false,
				output: null,
				error: syntaxErr
			};
		}

		this.ensureParentDirectory(absPath);
		fs.writeFileSync(absPath, nextContent, 'utf8');
		const diff = this.snapshots.recordAfterEdit(activeSnapshotId, relPath, nextContent);
		this.onFileEdited?.(relPath);

		return {
			toolCallId: call.id,
			name: 'edit_file',
			ok: true,
			output: { path: relPath, updated: true },
			diff,
			affectedPath: relPath
		};
	}

	private ensureParentDirectory(absFilePath: string): void {
		const parentDir = path.dirname(absFilePath);
		const resolvedRoot = path.resolve(this.workspaceRoot);
		const relParent = path.relative(resolvedRoot, parentDir);
		if (!relParent || relParent.startsWith('..')) {
			return;
		}
		const segments = relParent.split(path.sep).filter(Boolean);
		let cur = resolvedRoot;
		for (const seg of segments) {
			cur = path.join(cur, seg);
			if (fs.existsSync(cur)) {
				const st = fs.statSync(cur);
				if (st.isFile()) {
					if (st.size === 0) {
						// Recover from an accidental 0-byte file blocking a directory path
						fs.unlinkSync(cur);
						fs.mkdirSync(cur, { recursive: true });
					} else {
						throw new Error(`Cannot create folder "${path.relative(resolvedRoot, cur).replace(/\\/g, '/')}" because a non-empty file with that exact name already exists.`);
					}
				}
			}
		}
		fs.mkdirSync(parentDir, { recursive: true });
	}

	private async runCreateFile(call: NodalToolCall, activeSnapshotId: string): Promise<NodalToolResult> {
		const rawPath = String(call.input.path ?? '');
		const { relPath, absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, rawPath);
		if (this.safetyWall.isSecretFile(relPath)) {
			return {
				toolCallId: call.id,
				name: 'create_file',
				ok: false,
				output: null,
				error: `Safety wall blocked creating protected secret file "${relPath}".`
			};
		}
		const scopeErr = this.checkWriteScope(call, relPath);
		if (scopeErr) {
			return scopeErr;
		}

		const content = typeof call.input.content === 'string' ? call.input.content : '';
		const blockedWrite = this.deniedActions?.checkFileWriteBlocked('create', relPath, content);
		if (blockedWrite) {
			return {
				toolCallId: call.id,
				name: 'create_file',
				ok: false,
				output: null,
				error: blockedWrite
			};
		}

		const writeApproved = await this.safetyWall.requestFileWriteApproval('create', relPath);
		if (!writeApproved) {
			this.deniedActions?.recordDeniedWrite('create', relPath);
			return {
				toolCallId: call.id,
				name: 'create_file',
				ok: false,
				output: null,
				error: DeniedActionTracker.formatInitialDenial(`User declined creating "${relPath}".`)
			};
		}

		const baseName = path.basename(relPath);
		const knownExtensionless = new Set(['Dockerfile', 'Makefile', 'Procfile', 'LICENSE', 'README', 'Caddyfile', 'Gemfile', 'Rakefile']);
		const looksLikeDirectory =
			rawPath.trim().endsWith('/') ||
			rawPath.trim().endsWith('\\') ||
			(!content.trim() && !baseName.includes('.') && !knownExtensionless.has(baseName));

		if (looksLikeDirectory) {
			this.ensureParentDirectory(path.join(absPath, '.keep'));
			fs.mkdirSync(absPath, { recursive: true });
			return {
				toolCallId: call.id,
				name: 'create_file',
				ok: true,
				output: { path: relPath, directoryCreated: true, note: 'Directory created. Pass a full file path (e.g. src/lib/mongodb.ts) to create files; parent folders are created automatically.' }
			};
		}

		const summary = typeof call.input.summary === 'string' && call.input.summary.trim()
			? call.input.summary.trim()
			: `Creating ${baseName}`;

		const syntaxErr = validateJsTsNoBrokenEscapedQuotes(relPath, content);
		if (syntaxErr) {
			return {
				toolCallId: call.id,
				name: 'create_file',
				ok: false,
				output: null,
				error: syntaxErr
			};
		}

		this.onNarrate?.(summary);

		await this.snapshots.captureBeforeEdit(activeSnapshotId, relPath, p => this.readWorkspaceFileRaw(p));

		this.ensureParentDirectory(absPath);
		fs.writeFileSync(absPath, content, 'utf8');
		const diff = this.snapshots.recordAfterEdit(activeSnapshotId, relPath, content);
		this.onFileEdited?.(relPath);

		return {
			toolCallId: call.id,
			name: 'create_file',
			ok: true,
			output: { path: relPath, created: true },
			diff,
			affectedPath: relPath
		};
	}

	private async runDeleteFile(call: NodalToolCall, activeSnapshotId: string): Promise<NodalToolResult> {
		const rawPath = String(call.input.path ?? '');
		const { relPath, absPath } = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, rawPath);
		if (this.safetyWall.isSecretFile(relPath)) {
			return {
				toolCallId: call.id,
				name: 'delete_file',
				ok: false,
				output: null,
				error: `Safety wall blocked deleting protected secret file "${relPath}".`
			};
		}
		const scopeErr = this.checkWriteScope(call, relPath);
		if (scopeErr) {
			return scopeErr;
		}

		const blockedDelete = this.deniedActions?.checkDeleteBlocked(relPath);
		if (blockedDelete) {
			return {
				toolCallId: call.id,
				name: 'delete_file',
				ok: false,
				output: null,
				error: blockedDelete
			};
		}

		const reason = typeof call.input.reason === 'string' ? call.input.reason : undefined;
		this.onNarrate?.(`Waiting for approval to delete ${relPath}`);
		const approved = await this.safetyWall.requestDeleteApproval(relPath, reason);
		if (!approved) {
			this.deniedActions?.recordDeniedDelete(relPath);
			return {
				toolCallId: call.id,
				name: 'delete_file',
				ok: false,
				output: null,
				error: DeniedActionTracker.formatInitialDenial(`User declined deleting "${relPath}".`)
			};
		}

		await this.snapshots.captureBeforeEdit(activeSnapshotId, relPath, p => this.readWorkspaceFileRaw(p));
		if (fs.existsSync(absPath)) {
			fs.unlinkSync(absPath);
		}
		const diff = this.snapshots.recordAfterEdit(activeSnapshotId, relPath, null);
		this.onFileEdited?.(relPath);

		return {
			toolCallId: call.id,
			name: 'delete_file',
			ok: true,
			output: { path: relPath, deleted: true },
			diff,
			affectedPath: relPath
		};
	}

	private async runSearchProject(call: NodalToolCall): Promise<NodalToolResult> {
		const query = String(call.input.query ?? '').trim();
		const filePattern = typeof call.input.filePattern === 'string' ? call.input.filePattern.trim() : '';
		if (!query) {
			return {
				toolCallId: call.id,
				name: 'search_project',
				ok: false,
				output: null,
				error: 'Search query cannot be empty.'
			};
		}

		this.onNarrate?.(`Searching project for "${query}"`);
		const files = this.walkProjectFiles(this.workspaceRoot, 400);
		const needle = query.toLowerCase();
		const matches: Array<{ path: string; line: number; snippet: string }> = [];

		for (const relPath of files) {
			if (matches.length >= 40) {
				break;
			}
			if (filePattern && !relPath.toLowerCase().includes(filePattern.toLowerCase())) {
				continue;
			}
			const content = await this.readWorkspaceFileRaw(relPath);
			if (!content || content.length > 200000) {
				continue;
			}
			const lines = content.split(/\r?\n/);
			for (let i = 0; i < lines.length; i++) {
				if (lines[i].toLowerCase().includes(needle)) {
					matches.push({
						path: relPath,
						line: i + 1,
						snippet: lines[i].trim().slice(0, 180)
					});
					if (matches.length >= 40) {
						break;
					}
				}
			}
		}

		return {
			toolCallId: call.id,
			name: 'search_project',
			ok: true,
			output: { query, count: matches.length, matches }
		};
	}

	private async runCommand(call: NodalToolCall): Promise<NodalToolResult> {
		const command = String(call.input.command ?? '').trim();
		if (!command) {
			return {
				toolCallId: call.id,
				name: 'run_command',
				ok: false,
				output: null,
				error: 'Command cannot be empty.'
			};
		}

		let cwd = this.workspaceRoot;
		let cwdRelPath: string | undefined;
		if (typeof call.input.cwd === 'string' && call.input.cwd.trim()) {
			const resolvedCwd = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, call.input.cwd.trim());
			cwd = resolvedCwd.absPath;
			cwdRelPath = resolvedCwd.relPath;
		}

		if (this.sandboxShell) {
			this.safetyWall.assertCommandStaysInWorkspace(this.workspaceRoot, command);
		}

		const blockedCmd = this.deniedActions?.checkCommandBlocked(command, cwdRelPath);
		if (blockedCmd) {
			return {
				toolCallId: call.id,
				name: 'run_command',
				ok: false,
				output: null,
				error: blockedCmd
			};
		}

		this.onNarrate?.(`Waiting for approval to run: ${command}`);
		const approved = await this.safetyWall.requestCommandApproval(command);
		if (!approved) {
			this.deniedActions?.recordDeniedCommand(command);
			return {
				toolCallId: call.id,
				name: 'run_command',
				ok: false,
				output: null,
				error: DeniedActionTracker.formatInitialDenial(`User declined running command: ${command}.`)
			};
		}

		if (this.evalMode) {
			const evalCheck = validateEvalRunCommand(command, {
				strictStaticOnly: this.evalStrictStaticOnly
			});
			if (!evalCheck.allowed) {
				throw new Error(evalCheck.reason);
			}
			this.evalIntegrityGuard?.assertSafeToRunCheck(command);
		}

		const { actualCommand, rewritten } = rewriteWindowsNpxTscCommand(command, cwd);
		const timeoutMs = INSTALL_CMD_RE.test(command) ? 300_000 : 120_000;
		this.onNarrate?.(`Running command: ${actualCommand}`);
		const shellEnv = this.sanitizedShellEnv
			? buildSanitizedShellEnv()
			: { ...process.env, CI: '1', FORCE_COLOR: '0' };
		const result = await new Promise<{ exitCode: number; output: string; timedOut: boolean }>(resolve => {
			const child = spawn(actualCommand, {
				cwd,
				shell: true,
				stdio: ['ignore', 'pipe', 'pipe'],
				env: shellEnv
			});
			let raw = '';
			let timedOut = false;
			const timer = setTimeout(() => {
				timedOut = true;
				try {
					child.kill();
				} catch {
					// Ignore
				}
			}, timeoutMs);

			const append = (chunk: Buffer | string) => {
				raw += chunk.toString('utf8');
				if (raw.length > 512 * 1024) {
					raw = raw.slice(-256 * 1024);
				}
			};
			child.stdout?.on('data', append);
			child.stderr?.on('data', append);
			child.on('error', err => {
				clearTimeout(timer);
				raw += `\n${err.message}`;
				resolve({ exitCode: 1, output: tailLines(raw, 200), timedOut });
			});
			child.on('close', code => {
				clearTimeout(timer);
				const exitCode = timedOut ? 124 : (code ?? 1);
				if (timedOut) {
					raw += `\nCommand timed out after ${Math.round(timeoutMs / 1000)}s.`;
				}
				resolve({ exitCode, output: tailLines(raw, 200), timedOut });
			});
		});

		const outputText = rewritten
			? (result.output ? `[Executed: ${actualCommand}]\n${result.output}` : `[Executed: ${actualCommand}]`)
			: result.output;
		this.runLog.logCommand(actualCommand, result.exitCode, outputText);
		if (result.exitCode === 0) {
			return {
				toolCallId: call.id,
				name: 'run_command',
				ok: true,
				output: rewritten
					? { command, actualCommand, exitCode: 0, output: outputText }
					: { command, exitCode: 0, output: outputText }
			};
		}
		return {
			toolCallId: call.id,
			name: 'run_command',
			ok: false,
			output: rewritten
				? { command, actualCommand, exitCode: result.exitCode, output: outputText }
				: { command, exitCode: result.exitCode, output: outputText },
			error: `Command exited with code ${result.exitCode}.`
		};
	}

	private async runStartProcess(call: NodalToolCall): Promise<NodalToolResult> {
		const command = String(call.input.command ?? '').trim();
		if (!command) {
			return { toolCallId: call.id, name: 'start_process', ok: false, output: null, error: 'Command cannot be empty.' };
		}
		let cwd = this.workspaceRoot;
		let cwdRelPath: string | undefined;
		if (typeof call.input.cwd === 'string' && call.input.cwd.trim()) {
			const resolvedCwd = this.safetyWall.resolveSafeWorkspacePath(this.workspaceRoot, call.input.cwd.trim());
			cwd = resolvedCwd.absPath;
			cwdRelPath = resolvedCwd.relPath;
		}
		if (this.sandboxShell) {
			this.safetyWall.assertCommandStaysInWorkspace(this.workspaceRoot, command);
		}
		const blockedStart = this.deniedActions?.checkCommandBlocked(command, cwdRelPath);
		if (blockedStart) {
			return { toolCallId: call.id, name: 'start_process', ok: false, output: null, error: blockedStart };
		}
		this.onNarrate?.(`Waiting for approval to start process: ${command}`);
		const approved = await this.safetyWall.requestCommandApproval(command);
		if (!approved) {
			this.deniedActions?.recordDeniedCommand(command);
			return { toolCallId: call.id, name: 'start_process', ok: false, output: null, error: DeniedActionTracker.formatInitialDenial(`User declined starting process: ${command}.`) };
		}
		if (this.evalMode) {
			throw new Error(`Safety wall blocked start_process in eval mode: "${command}".`);
		}
		const readyTimeoutMs = typeof call.input.readyTimeoutMs === 'number' && call.input.readyTimeoutMs > 0
			? Math.min(60_000, call.input.readyTimeoutMs)
			: 25_000;
		this.onNarrate?.(`Starting background process: ${command}`);
		const info = await this.processManager.startProcess(command, cwd, {
			readyTimeoutMs,
			env: this.sanitizedShellEnv ? buildSanitizedShellEnv() : undefined
		});
		return {
			toolCallId: call.id,
			name: 'start_process',
			ok: info.running || info.exitCode === 0,
			output: info,
			error: (!info.running && info.exitCode !== 0) ? `Process exited early with code ${info.exitCode}.` : undefined
		};
	}

	private runReadProcessOutput(call: NodalToolCall): NodalToolResult {
		const processId = String(call.input.processId ?? '').trim();
		const maxLines = typeof call.input.maxLines === 'number' && call.input.maxLines > 0 ? Math.min(400, call.input.maxLines) : 200;
		const info = this.processManager.readProcessOutput(processId, maxLines);
		if (!info) {
			return { toolCallId: call.id, name: 'read_process_output', ok: false, output: null, error: `Process "${processId}" not found.` };
		}
		return { toolCallId: call.id, name: 'read_process_output', ok: true, output: info };
	}

	private runStopProcess(call: NodalToolCall): NodalToolResult {
		const processId = String(call.input.processId ?? '').trim();
		const res = this.processManager.stopProcess(processId);
		return {
			toolCallId: call.id,
			name: 'stop_process',
			ok: res.stopped,
			output: res,
			error: res.stopped ? undefined : res.message
		};
	}

	private async runPreviewReport(call: NodalToolCall): Promise<NodalToolResult> {
		const url = typeof call.input.url === 'string' ? call.input.url.trim() : '';
		this.onNarrate?.(url ? `Checking preview at ${url}` : 'Checking preview report');

		if (this.evalStrictStaticOnly) {
			return {
				toolCallId: call.id,
				name: 'preview_report',
				ok: true,
				output: {
					url: url || null,
					httpStatus: null,
					consoleErrors: [],
					uncaughtExceptions: [],
					failedRequests: [],
					brokenImages: [],
					isBlank: null,
					previewDiagnosticsAttached: false,
					probeError: 'Preview probing is disabled in strict-static eval mode.',
					mocked: true
				}
			};
		}

		if (url && this.openPreviewUrl) {
			try {
				await this.openPreviewUrl(url);
			} catch {
				// Non-fatal if preview panel isn't open
			}
		}

		const diagnostics = this.getPreviewDiagnostics?.() ?? null;
		let httpStatus: number | null = null;
		let isBlank: boolean | null = null;
		let probeError: string | null = null;

		if (url && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(url)) {
			try {
				const ctrl = new AbortController();
				const t = setTimeout(() => ctrl.abort(), 8000);
				try {
					const resp = await fetch(url, { signal: ctrl.signal });
					httpStatus = resp.status;
					const html = await resp.text();
					const textOnly = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').trim();
					isBlank = textOnly.length === 0 && !/<svg|<canvas|<img/i.test(html);
				} finally {
					clearTimeout(t);
				}
			} catch (err) {
				probeError = err instanceof Error ? err.message : String(err);
			}
		}

		const report = {
			url: url || null,
			httpStatus,
			consoleErrors: diagnostics?.consoleErrors ?? [],
			uncaughtExceptions: (diagnostics?.consoleErrors ?? []).filter(e => /uncaught|exception|typeerror|referenceerror/i.test(e)),
			failedRequests: diagnostics?.failedRequests ?? (httpStatus && httpStatus >= 400 ? [`${url} -> HTTP ${httpStatus}`] : []),
			brokenImages: diagnostics?.imgLoadErrors ?? [],
			isBlank,
			previewDiagnosticsAttached: diagnostics !== null,
			probeError
		};

		this.runLog.log('preview', `Preview report${url ? ` (${url})` : ''}: status=${httpStatus ?? 'n/a'} consoleErrors=${report.consoleErrors.length} failedRequests=${report.failedRequests.length}`);
		return {
			toolCallId: call.id,
			name: 'preview_report',
			ok: !probeError,
			output: report,
			error: probeError ? `Could not reach preview URL ${url}: ${probeError}` : undefined
		};
	}

	private runReadHighlightedElement(call: NodalToolCall): NodalToolResult {
		this.onNarrate?.('Inspecting highlighted element from preview');
		const ctx = this.getHighlightedElement?.() ?? null;
		if (!ctx) {
			return {
				toolCallId: call.id,
				name: 'read_highlighted_element',
				ok: true,
				output: { highlighted: false, message: 'No element is currently highlighted in the Visual Canvas preview.' }
			};
		}

		return {
			toolCallId: call.id,
			name: 'read_highlighted_element',
			ok: true,
			output: { highlighted: true, element: ctx }
		};
	}

	private async runWebSearch(call: NodalToolCall): Promise<NodalToolResult> {
		const query = String(call.input.query ?? '').trim();
		const maxResults = Math.min(8, Math.max(1, Number(call.input.maxResults ?? 5)));
		if (!query) {
			return { toolCallId: call.id, name: 'web_search', ok: false, output: null, error: 'Missing query.' };
		}
		this.onNarrate?.(`Searching the web for "${query}"`);
		if (this.evalMode) {
			return {
				toolCallId: call.id,
				name: 'web_search',
				ok: true,
				output: mockEvalWebSearch(query, maxResults)
			};
		}
		try {
			const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
			const res = await fetch(url, { headers: { Accept: 'application/json' } });
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const data = await res.json() as {
				Heading?: string;
				AbstractText?: string;
				AbstractURL?: string;
				RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
			};
			const items: Array<{ title: string; url: string }> = [];
			if (data.AbstractText && data.AbstractURL) {
				items.push({ title: `${data.Heading ? `${data.Heading}: ` : ''}${data.AbstractText}`, url: data.AbstractURL });
			}
			for (const t of data.RelatedTopics ?? []) {
				if (items.length >= maxResults) { break; }
				if (t.Text && t.FirstURL) {
					items.push({ title: t.Text, url: t.FirstURL });
				} else if (Array.isArray(t.Topics)) {
					for (const sub of t.Topics) {
						if (items.length >= maxResults) { break; }
						if (sub.Text && sub.FirstURL) {
							items.push({ title: sub.Text, url: sub.FirstURL });
						}
					}
				}
			}
			return {
				toolCallId: call.id,
				name: 'web_search',
				ok: true,
				output: { query, count: items.length, results: items }
			};
		} catch (err) {
			return {
				toolCallId: call.id,
				name: 'web_search',
				ok: false,
				output: null,
				error: `Web search unavailable (offline or slow network): ${err instanceof Error ? err.message : String(err)}`
			};
		}
	}

	private async runReadWebPage(call: NodalToolCall): Promise<NodalToolResult> {
		const rawUrl = String(call.input.url ?? '').trim();
		if (!/^https?:\/\//i.test(rawUrl)) {
			return { toolCallId: call.id, name: 'read_web_page', ok: false, output: null, error: 'URL must start with http:// or https://.' };
		}
		this.onNarrate?.(`Reading ${rawUrl}`);
		if (this.evalMode) {
			return {
				toolCallId: call.id,
				name: 'read_web_page',
				ok: true,
				output: mockEvalReadWebPage(rawUrl)
			};
		}
		try {
			const res = await fetch(rawUrl, { headers: { 'User-Agent': 'Nodal-Agent/2.0' } });
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const html = await res.text();
			const plain = html
				.replace(/<script[\s\S]*?<\/script>/gi, ' ')
				.replace(/<style[\s\S]*?<\/style>/gi, ' ')
				.replace(/<[^>]+>/g, ' ')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, 12000);
			return {
				toolCallId: call.id,
				name: 'read_web_page',
				ok: true,
				output: { url: rawUrl, length: plain.length, content: plain }
			};
		} catch (err) {
			return {
				toolCallId: call.id,
				name: 'read_web_page',
				ok: false,
				output: null,
				error: `Could not read page: ${err instanceof Error ? err.message : String(err)}`
			};
		}
	}

	private async runSearchTemplates(call: NodalToolCall): Promise<NodalToolResult> {
		const query = String(call.input.query ?? '').trim();
		const category = String(call.input.category ?? '').trim();
		this.onNarrate?.(`Searching Nodal Template Store${query ? ` for "${query}"` : ''}`);
		if (this.evalMode) {
			return {
				toolCallId: call.id,
				name: 'search_templates',
				ok: true,
				output: mockEvalSearchTemplates(query, category)
			};
		}
		try {
			const templatesBase = this.resolveTemplatesBaseUrl();
			const qs = new URLSearchParams();
			if (query) { qs.set('q', query); }
			if (category) { qs.set('category', category); }
			const res = await fetch(`${templatesBase}${qs.toString() ? `?${qs.toString()}` : ''}`);
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const data = await res.json() as Record<string, unknown>;
			return {
				toolCallId: call.id,
				name: 'search_templates',
				ok: true,
				output: {
					...(data && typeof data === 'object' ? data : { data }),
					approvalGate: 'Present matching templates with owner and licence, then call propose_plan and wait for user approval before generating code.'
				}
			};
		} catch (err) {
			return {
				toolCallId: call.id,
				name: 'search_templates',
				ok: false,
				output: null,
				error: `Template Store search failed: ${err instanceof Error ? err.message : String(err)}`
			};
		}
	}

	private async runGetTemplate(call: NodalToolCall): Promise<NodalToolResult> {
		const id = String(call.input.id ?? '').trim();
		if (!id) {
			return { toolCallId: call.id, name: 'get_template', ok: false, output: null, error: 'Missing template id.' };
		}
		this.onNarrate?.(`Loading template "${id}" from Nodal Template Store`);
		if (this.evalMode) {
			return {
				toolCallId: call.id,
				name: 'get_template',
				ok: true,
				output: mockEvalGetTemplate(id)
			};
		}
		try {
			const templatesBase = this.resolveTemplatesBaseUrl();
			const res = await fetch(`${templatesBase}/${encodeURIComponent(id)}`);
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const data = await res.json();
			return {
				toolCallId: call.id,
				name: 'get_template',
				ok: true,
				output: data
			};
		} catch (err) {
			return {
				toolCallId: call.id,
				name: 'get_template',
				ok: false,
				output: null,
				error: `Could not load template "${id}": ${err instanceof Error ? err.message : String(err)}`
			};
		}
	}
}
