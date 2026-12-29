/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { spawn, spawnSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileLockManager, normalizeScopePath } from './fileLockManager';
import { runFinishGateChecks } from './finishGate';
import { buildSanitizedShellEnv } from './safetyWall';

export type ProjectTaskStatus = 'done' | 'interrupted' | 'in_progress' | 'waiting';

export interface ProjectMemoryTask {
	readonly id: string;
	readonly title: string;
	status: ProjectTaskStatus;
	evidence: string[];
	files?: string[];
}

export interface ProjectKeyDecision {
	readonly decision: string;
	readonly reason: string;
}

export interface ProjectCheckRecord {
	readonly status: 'pass' | 'fail' | 'skipped';
	readonly exitCode?: number;
	readonly timestamp: string;
	readonly summary?: string;
}

export interface ProjectMemoryState {
	goalOrSpec: string;
	tasks: ProjectMemoryTask[];
	completedSummary?: string;
	keyDecisions: ProjectKeyDecision[];
	openQuestions: string[];
	commands: {
		install?: string;
		run?: string;
		test?: string;
	};
	lastChecks: {
		build?: ProjectCheckRecord;
		typecheck?: ProjectCheckRecord;
		lint?: ProjectCheckRecord;
	};
	lastCheckpointCommit?: string;
	nextStep: string;
	updatedAt: string;
}

export interface ProjectMapFileEntry {
	readonly summary: string;
	readonly hash: string;
	readonly area: string;
	readonly updatedAt: string;
}

export interface ProjectMapArea {
	folders: Record<string, string>;
	files: Record<string, ProjectMapFileEntry>;
}

export interface ProjectMapIndex {
	updatedAt: string;
	interfaces: {
		apiRoutes: string[];
		sharedTypes: string[];
		dbModels: string[];
	};
	areas: Record<string, ProjectMapArea>;
}

export interface InterruptedTaskInspection {
	readonly taskId: string;
	readonly title: string;
	readonly existingFiles: Array<{ path: string; lineCount: number }>;
	readonly missingFiles: string[];
	readonly recommendation: string;
}

export interface ProjectResumeReport {
	readonly hasState: boolean;
	readonly state: ProjectMemoryState | null;
	readonly trustedNotes: boolean;
	readonly changedFiles: {
		modified: string[];
		added: string[];
		deleted: string[];
	};
	readonly gitStatus: string[];
	readonly gitDiffFiles: string[];
	readonly interruptedInspections: InterruptedTaskInspection[];
	readonly checksRun: Array<{ name: string; status: 'pass' | 'fail' | 'skipped'; exitCode?: number }>;
	readonly whereWeLeftOff: string;
}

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

const SECRET_PATTERNS: RegExp[] = [
	/\b(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9_-]{12,}|nvapi-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,})\b/g,
	/\b(Bearer\s+)[A-Za-z0-9._-]{16,}\b/gi,
	/\b((?:api[_-]?key|secret|password|token|mongodb_uri|admin_key)\s*[:=]\s*["']?)([^\s"'`,;]{6,})/gi
];

const MAX_ACTIVE_DONE_TASKS = 10;

export function scrubSecrets(text: string): string {
	let out = text;
	out = out.replace(SECRET_PATTERNS[0], '[REDACTED_SECRET]');
	out = out.replace(SECRET_PATTERNS[1], '$1[REDACTED_TOKEN]');
	out = out.replace(SECRET_PATTERNS[2], '$1[REDACTED]');
	return out;
}

function isProtectedSecretFile(relPath: string): boolean {
	const norm = normalizeScopePath(relPath).toLowerCase();
	const base = path.basename(norm);
	if (base === '.env.example' || base === '.env.sample' || base === '.env.template') {
		return false;
	}
	return base === '.env' || base.startsWith('.env.') || /\.(pem|key|p12|pfx)$/i.test(base) || base.includes('credentials');
}

function hashContent(content: string): string {
	return crypto.createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16);
}

function inferArea(relPath: string): string {
	const norm = normalizeScopePath(relPath);
	const parts = norm.split('/');
	if (parts.length <= 1) {
		return 'root';
	}
	if (parts[0] === 'src' && parts.length >= 2) {
		if (parts[1] === 'app' && parts[2] === 'api') {
			return 'api';
		}
		return parts[1];
	}
	return parts[0];
}

function summarizeFileOneLine(relPath: string, content: string): string {
	const norm = normalizeScopePath(relPath);
	const base = path.basename(norm);
	if (base === 'package.json') {
		return 'Node package manifest and scripts';
	}
	if (base === 'tsconfig.json') {
		return 'TypeScript compiler configuration';
	}
	if (/\/api\/.+\/route\.[tj]sx?$/i.test(norm)) {
		const methods = Array.from(content.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)).map(m => m[1]);
		return methods.length > 0 ? `API route handler (${methods.join(', ')})` : 'API route handler';
	}
	const exportsList = Array.from(content.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type)\s+([A-Za-z0-9_]+)/g))
		.map(m => m[1])
		.slice(0, 4);
	if (exportsList.length > 0) {
		return scrubSecrets(`Exports ${exportsList.join(', ')}`).slice(0, 110);
	}
	const firstLine = content.split(/\r?\n/).map(l => l.trim()).find(l => l.length > 0 && !l.startsWith('/*') && !l.startsWith('*'));
	if (firstLine) {
		return scrubSecrets(firstLine).slice(0, 110);
	}
	return `${path.extname(base) || 'File'} (${base})`;
}

function walkWorkspaceFiles(workspaceRoot: string, maxFiles = 500): string[] {
	const results: string[] = [];
	const visit = (dir: string) => {
		if (results.length >= maxFiles) {
			return;
		}
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (results.length >= maxFiles) {
				break;
			}
			if (IGNORED_DIRS.has(entry.name)) {
				continue;
			}
			const full = path.join(dir, entry.name);
			const rel = normalizeScopePath(path.relative(workspaceRoot, full));
			if (entry.isDirectory()) {
				visit(full);
			} else if (entry.isFile() && !isProtectedSecretFile(rel)) {
				results.push(rel);
			}
		}
	};
	visit(workspaceRoot);
	return results.sort();
}

function extractInterfacesFromFiles(workspaceRoot: string, files: string[]): ProjectMapIndex['interfaces'] {
	const apiRoutes = new Set<string>();
	const sharedTypes = new Set<string>();
	const dbModels = new Set<string>();

	for (const rel of files) {
		if (rel.includes('/api/') && /route\.[tj]sx?$/i.test(rel)) {
			const routePath = '/' + rel.replace(/^src\/app\//, '').replace(/\/route\.[tj]sx?$/i, '');
			apiRoutes.add(routePath);
		}
		if (!/\.[tj]sx?$/i.test(rel)) {
			continue;
		}
		try {
			const content = fs.readFileSync(path.join(workspaceRoot, rel), 'utf8').slice(0, 30000);
			if (/types|schema|validation/i.test(rel)) {
				for (const m of content.matchAll(/export\s+(?:interface|type)\s+([A-Za-z0-9_]+)/g)) {
					sharedTypes.add(`${m[1]} (${rel})`);
				}
			}
			if (/mongo|model|schema|db/i.test(rel)) {
				for (const m of content.matchAll(/(?:collection\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)|mongoose\.model\(\s*['"]([A-Za-z0-9_-]+)['"])/g)) {
					const name = m[1] || m[2];
					if (name) {
						dbModels.add(`${name} (${rel})`);
					}
				}
			}
		} catch {
			// Ignore unreadable files
		}
	}

	return {
		apiRoutes: Array.from(apiRoutes).slice(0, 30),
		sharedTypes: Array.from(sharedTypes).slice(0, 40),
		dbModels: Array.from(dbModels).slice(0, 30)
	};
}

function readGitUserIdentityFromConfigFile(configPath: string): { name?: string; email?: string } {
	if (!configPath || !fs.existsSync(configPath)) {
		return {};
	}
	try {
		const raw = fs.readFileSync(configPath, 'utf8');
		let inUserSection = false;
		let name: string | undefined;
		let email: string | undefined;
		for (const rawLine of raw.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith('#') || line.startsWith(';')) {
				continue;
			}
			const sectionMatch = /^\[([^\]]+)\]/.exec(line);
			if (sectionMatch) {
				inUserSection = sectionMatch[1].trim().toLowerCase() === 'user';
				continue;
			}
			if (!inUserSection) {
				continue;
			}
			const kvMatch = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(line);
			if (!kvMatch) {
				continue;
			}
			const key = kvMatch[1].toLowerCase();
			// Strip inline comments outside quotes and surrounding double quotes
			let val = kvMatch[2].trim();
			if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
				val = val.slice(1, -1);
			} else {
				const commentIdx = val.search(/\s+[#;]/);
				if (commentIdx >= 0) {
					val = val.slice(0, commentIdx).trim();
				}
			}
			if (!val) {
				continue;
			}
			if (key === 'name') {
				name = val;
			} else if (key === 'email') {
				email = val;
			}
		}
		return { name, email };
	} catch {
		return {};
	}
}

export function resolveFallbackGlobalGitIdentity(
	workspaceRoot: string,
	env: NodeJS.ProcessEnv = process.env
): { authorName?: string; authorEmail?: string } {
	const localConfigPath = path.join(workspaceRoot, '.git', 'config');
	const localId = readGitUserIdentityFromConfigFile(localConfigPath);
	if (localId.name && localId.email) {
		return {};
	}

	const globalCandidates: string[] = [];
	const explicitGlobal = (env.GIT_CONFIG_GLOBAL ?? '').trim();
	if (explicitGlobal && explicitGlobal.toLowerCase() !== 'nul' && explicitGlobal !== '/dev/null') {
		globalCandidates.push(explicitGlobal);
	} else {
		const homeDir = (env.HOME || env.USERPROFILE || os.homedir() || '').trim();
		if (homeDir) {
			const xdgConfigHome = (env.XDG_CONFIG_HOME || path.join(homeDir, '.config')).trim();
			globalCandidates.push(path.join(xdgConfigHome, 'git', 'config'));
			globalCandidates.push(path.join(homeDir, '.gitconfig'));
		}
	}

	let globalName: string | undefined;
	let globalEmail: string | undefined;
	for (const candidate of globalCandidates) {
		const parsed = readGitUserIdentityFromConfigFile(candidate);
		if (parsed.name) { globalName = parsed.name; }
		if (parsed.email) { globalEmail = parsed.email; }
	}

	return {
		authorName: !localId.name && globalName ? globalName : undefined,
		authorEmail: !localId.email && globalEmail ? globalEmail : undefined
	};
}

export function detectRepoGitFilters(workspaceRoot: string): { usesLfs: boolean; customFilters: string[] } {
	let usesLfs = false;
	const customFilters = new Set<string>();

	const parseAttributesFile = (absPath: string) => {
		if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
			return;
		}
		try {
			const raw = fs.readFileSync(absPath, 'utf8');
			for (const rawLine of raw.split(/\r?\n/)) {
				const line = rawLine.trim();
				if (!line || line.startsWith('#')) {
					continue;
				}
				const filterRe = /(?:^|\s)filter=([^\s]+)/g;
				let m: RegExpExecArray | null;
				while ((m = filterRe.exec(line)) !== null) {
					const name = m[1].trim();
					if (!name || name === '-filter') {
						continue;
					}
					if (name.toLowerCase() === 'lfs') {
						usesLfs = true;
					} else {
						customFilters.add(name);
					}
				}
			}
		} catch {
			// Ignore unreadable attributes file
		}
	};

	parseAttributesFile(path.join(workspaceRoot, '.git', 'info', 'attributes'));

	const walk = (dir: string) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (IGNORED_DIRS.has(entry.name)) {
					continue;
				}
				walk(path.join(dir, entry.name));
			} else if (entry.isFile() && entry.name === '.gitattributes') {
				parseAttributesFile(path.join(dir, entry.name));
			}
		}
	};
	walk(workspaceRoot);

	return { usesLfs, customFilters: Array.from(customFilters).sort() };
}

export function isGitLfsAvailable(): boolean {
	try {
		const res = spawnSync('git-lfs', ['version'], {
			stdio: 'ignore',
			timeout: 5000,
			env: buildSanitizedShellEnv()
		});
		return res.status === 0;
	} catch {
		return false;
	}
}

function extractGitConfigDriverNames(workspaceRoot: string): { filters: string[]; diffs: string[] } {
	const filters = new Set<string>(['lfs']);
	const diffs = new Set<string>();
	const gitConfigPath = path.join(workspaceRoot, '.git', 'config');
	if (fs.existsSync(gitConfigPath)) {
		try {
			const raw = fs.readFileSync(gitConfigPath, 'utf8');
			let m: RegExpExecArray | null;
			const filterRe = /^\s*\[filter\s+"([^"]+)"\]/gim;
			while ((m = filterRe.exec(raw)) !== null) {
				if (m[1]) { filters.add(m[1]); }
			}
			const diffRe = /^\s*\[diff\s+"([^"]+)"\]/gim;
			while ((m = diffRe.exec(raw)) !== null) {
				if (m[1]) { diffs.add(m[1]); }
			}
		} catch {
			// Ignore unreadable .git/config
		}
	}
	return { filters: Array.from(filters), diffs: Array.from(diffs) };
}

export interface RunGitOptions {
	readonly timeoutMs?: number;
	/** When true, configure trusted Nodal git-lfs filter commands instead of disabling filter.lfs. */
	readonly enableTrustedLfs?: boolean;
}

export function buildSafeGitArgs(
	workspaceRoot: string,
	args: readonly string[],
	platform: NodeJS.Platform = process.platform,
	options?: { enableTrustedLfs?: boolean }
): string[] {
	const nullDevice = platform === 'win32' ? 'NUL' : '/dev/null';
	const { filters, diffs } = extractGitConfigDriverNames(workspaceRoot);
	const hardened: string[] = [
		'-c', `core.hooksPath=${nullDevice}`,
		'-c', 'core.fsmonitor=false',
		'-c', 'core.untrackedCache=false',
		'-c', 'diff.external=',
		'-c', 'core.pager=cat',
		'-c', 'core.sshCommand=false',
		'-c', 'credential.helper=',
		'-c', 'core.symlinks=false'
	];
	for (const name of filters) {
		if (name.toLowerCase() === 'lfs' && options?.enableTrustedLfs) {
			hardened.push(
				'-c', 'filter.lfs.clean=git-lfs clean -- %f',
				'-c', 'filter.lfs.smudge=git-lfs smudge -- %f',
				'-c', 'filter.lfs.process=git-lfs filter-process',
				'-c', 'filter.lfs.required=true'
			);
			continue;
		}
		hardened.push(
			'-c', `filter.${name}.clean=`,
			'-c', `filter.${name}.smudge=`,
			'-c', `filter.${name}.process=`,
			'-c', `filter.${name}.required=false`
		);
	}
	for (const name of diffs) {
		hardened.push(
			'-c', `diff.${name}.command=`,
			'-c', `diff.${name}.textconv=`
		);
	}

	const finalArgs = [...args];
	const subcmd = (finalArgs[0] ?? '').toLowerCase();
	if (subcmd === 'diff') {
		if (!finalArgs.includes('--no-ext-diff')) {
			finalArgs.splice(1, 0, '--no-ext-diff');
		}
		if (!finalArgs.includes('--no-textconv')) {
			finalArgs.splice(1, 0, '--no-textconv');
		}
	} else if (subcmd === 'commit') {
		if (!finalArgs.includes('--no-verify')) {
			finalArgs.splice(1, 0, '--no-verify');
		}
	}

	return [...hardened, ...finalArgs];
}

export function runGit(
	workspaceRoot: string,
	args: string[],
	timeoutOrOptions: number | RunGitOptions = 15000
): Promise<{ exitCode: number; output: string }> {
	const timeoutMs = typeof timeoutOrOptions === 'number' ? timeoutOrOptions : (timeoutOrOptions.timeoutMs ?? 15000);
	const enableTrustedLfs = typeof timeoutOrOptions === 'object' ? Boolean(timeoutOrOptions.enableTrustedLfs) : false;
	const safeArgs = buildSafeGitArgs(workspaceRoot, args, process.platform, { enableTrustedLfs });
	const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';
	const fallbackId = resolveFallbackGlobalGitIdentity(workspaceRoot, process.env);
	const safeEnv: NodeJS.ProcessEnv = {
		...buildSanitizedShellEnv(),
		CI: '1',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_CONFIG_GLOBAL: nullDevice,
		GIT_TERMINAL_PROMPT: '0',
		GIT_PAGER: 'cat',
		GIT_EXTERNAL_DIFF: '',
		GIT_SSH_COMMAND: 'false'
	};
	if (fallbackId.authorName) {
		safeEnv.GIT_AUTHOR_NAME = fallbackId.authorName;
		safeEnv.GIT_COMMITTER_NAME = fallbackId.authorName;
	}
	if (fallbackId.authorEmail) {
		safeEnv.GIT_AUTHOR_EMAIL = fallbackId.authorEmail;
		safeEnv.GIT_COMMITTER_EMAIL = fallbackId.authorEmail;
	}
	return new Promise(resolve => {
		const child = spawn('git', safeArgs, {
			cwd: workspaceRoot,
			stdio: ['ignore', 'pipe', 'pipe'],
			env: safeEnv
		});
		let out = '';
		const timer = setTimeout(() => {
			try { child.kill(); } catch { /* ignore */ }
		}, timeoutMs);
		const onData = (chunk: Buffer | string) => { out += chunk.toString('utf8'); };
		child.stdout?.on('data', onData);
		child.stderr?.on('data', onData);
		child.on('error', err => {
			clearTimeout(timer);
			resolve({ exitCode: 1, output: err.message });
		});
		child.on('close', code => {
			clearTimeout(timer);
			resolve({ exitCode: code ?? 1, output: out.trim() });
		});
	});
}

function foldCompletedTasks(state: ProjectMemoryState): void {
	const doneTasks = state.tasks.filter(t => t.status === 'done');
	if (doneTasks.length <= MAX_ACTIVE_DONE_TASKS) {
		return;
	}
	const overflow = doneTasks.slice(0, doneTasks.length - MAX_ACTIVE_DONE_TASKS);
	const overflowIds = new Set(overflow.map(t => t.id));
	const foldedLines = overflow.map(t => `${t.id}: ${t.title}`).join('; ');
	state.completedSummary = scrubSecrets(
		state.completedSummary ? `${state.completedSummary}; ${foldedLines}` : foldedLines
	).slice(0, 600);
	state.tasks = state.tasks.filter(t => !overflowIds.has(t.id));
}

export function getNodalDir(workspaceRoot: string): string {
	return path.join(workspaceRoot, '.nodal');
}

export function getProjectMemoryPaths(workspaceRoot: string): {
	dir: string;
	statePath: string;
	mapPath: string;
	handoffPath: string;
} {
	const dir = getNodalDir(workspaceRoot);
	return {
		dir,
		statePath: path.join(dir, 'state.json'),
		mapPath: path.join(dir, 'map.json'),
		handoffPath: path.join(dir, 'handoff.md')
	};
}

export function renderHandoffMarkdown(
	state: ProjectMemoryState,
	changedSinceLastTime: string[] = []
): string {
	const done = state.tasks.filter(t => t.status === 'done');
	const active = state.tasks.filter(t => t.status === 'in_progress' || t.status === 'interrupted');

	const lines: string[] = [
		'# Project Handoff',
		'',
		`**Goal:** ${scrubSecrets(state.goalOrSpec)}`,
		`**Updated:** ${state.updatedAt}`,
		'',
		'## What Is Done'
	];

	if (state.completedSummary) {
		lines.push(`- Earlier completed work: ${scrubSecrets(state.completedSummary)}`);
	}
	if (done.length === 0 && !state.completedSummary) {
		lines.push('- Nothing finished yet.');
	} else {
		for (const t of done) {
			const ev = t.evidence.length > 0 ? ` (${scrubSecrets(t.evidence[0]).slice(0, 80)})` : '';
			lines.push(`- [x] **${t.id}** ${scrubSecrets(t.title)}${ev}`);
		}
	}

	lines.push('', '## In Progress / Interrupted');
	if (active.length === 0) {
		lines.push('- None.');
	} else {
		for (const t of active) {
			const tag = t.status === 'interrupted' ? 'INTERRUPTED' : 'IN PROGRESS';
			lines.push(`- [ ] **${t.id}** [${tag}] ${scrubSecrets(t.title)}`);
		}
	}

	lines.push('', '## Changed Since Last Time');
	if (changedSinceLastTime.length === 0) {
		lines.push('- No external changes detected.');
	} else {
		for (const item of changedSinceLastTime.slice(0, 20)) {
			lines.push(`- ${scrubSecrets(item)}`);
		}
	}

	lines.push('', '## Next Step');
	lines.push(`- ${scrubSecrets(state.nextStep || 'Ready for your next instruction.')}`);
	lines.push('');

	return lines.join('\n');
}

export function readProjectState(workspaceRoot: string): ProjectMemoryState | null {
	const { statePath } = getProjectMemoryPaths(workspaceRoot);
	if (!fs.existsSync(statePath)) {
		return null;
	}
	try {
		return JSON.parse(fs.readFileSync(statePath, 'utf8')) as ProjectMemoryState;
	} catch {
		return null;
	}
}

export function readProjectMap(workspaceRoot: string): ProjectMapIndex | null {
	const { mapPath } = getProjectMemoryPaths(workspaceRoot);
	if (!fs.existsSync(mapPath)) {
		return null;
	}
	try {
		return JSON.parse(fs.readFileSync(mapPath, 'utf8')) as ProjectMapIndex;
	} catch {
		return null;
	}
}

/**
 * Loads only the requested map sections so the agent never loads an entire large project index.
 */
export function loadMapSections(workspaceRoot: string, areaNames: string[]): Partial<ProjectMapIndex> | null {
	const full = readProjectMap(workspaceRoot);
	if (!full) {
		return null;
	}
	const areas: Record<string, ProjectMapArea> = {};
	for (const name of areaNames) {
		if (full.areas[name]) {
			areas[name] = full.areas[name];
		}
	}
	return {
		updatedAt: full.updatedAt,
		interfaces: full.interfaces,
		areas
	};
}

export function writeProjectStateAndHandoff(
	workspaceRoot: string,
	state: ProjectMemoryState,
	changedSinceLastTime: string[] = []
): void {
	const paths = getProjectMemoryPaths(workspaceRoot);
	fs.mkdirSync(paths.dir, { recursive: true });

	const cleanState: ProjectMemoryState = {
		goalOrSpec: scrubSecrets(state.goalOrSpec).slice(0, 300),
		tasks: state.tasks.map(t => ({
			id: t.id,
			title: scrubSecrets(t.title).slice(0, 140),
			status: t.status,
			evidence: t.evidence.map(e => scrubSecrets(e).slice(0, 160)).slice(0, 4),
			files: t.files ? [...t.files] : undefined
		})),
		completedSummary: state.completedSummary ? scrubSecrets(state.completedSummary).slice(0, 600) : undefined,
		keyDecisions: state.keyDecisions.slice(-10).map(d => ({
			decision: scrubSecrets(d.decision).slice(0, 120),
			reason: scrubSecrets(d.reason).slice(0, 140)
		})),
		openQuestions: state.openQuestions.slice(-8).map(q => scrubSecrets(q).slice(0, 160)),
		commands: {
			install: state.commands.install ? scrubSecrets(state.commands.install) : undefined,
			run: state.commands.run ? scrubSecrets(state.commands.run) : undefined,
			test: state.commands.test ? scrubSecrets(state.commands.test) : undefined
		},
		lastChecks: state.lastChecks,
		lastCheckpointCommit: state.lastCheckpointCommit,
		nextStep: scrubSecrets(state.nextStep).slice(0, 200),
		updatedAt: new Date().toISOString()
	};
	foldCompletedTasks(cleanState);

	fs.writeFileSync(paths.statePath, JSON.stringify(cleanState, null, 2) + '\n', 'utf8');
	fs.writeFileSync(paths.handoffPath, renderHandoffMarkdown(cleanState, changedSinceLastTime), 'utf8');
}

export function updateProjectMap(workspaceRoot: string, changedPaths?: string[]): ProjectMapIndex {
	const paths = getProjectMemoryPaths(workspaceRoot);
	fs.mkdirSync(paths.dir, { recursive: true });

	const existing = readProjectMap(workspaceRoot);
	const allFiles = walkWorkspaceFiles(workspaceRoot);
	const now = new Date().toISOString();

	const areas: Record<string, ProjectMapArea> = existing?.areas ? JSON.parse(JSON.stringify(existing.areas)) : {};
	const targetFiles = (changedPaths && changedPaths.length > 0 && existing)
		? changedPaths.map(normalizeScopePath).filter(p => !isProtectedSecretFile(p))
		: allFiles;

	// Remove deleted files from map when doing incremental or full update
	const existingDiskSet = new Set(allFiles);
	for (const areaName of Object.keys(areas)) {
		const area = areas[areaName];
		for (const f of Object.keys(area.files)) {
			if (!existingDiskSet.has(f)) {
				delete area.files[f];
			}
		}
	}

	for (const rel of targetFiles) {
		const abs = path.join(workspaceRoot, rel);
		if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
			continue;
		}
		let content = '';
		try {
			content = fs.readFileSync(abs, 'utf8');
		} catch {
			continue;
		}
		const areaName = inferArea(rel);
		if (!areas[areaName]) {
			areas[areaName] = { folders: {}, files: {} };
		}
		const folder = normalizeScopePath(path.dirname(rel));
		if (folder && folder !== '.') {
			areas[areaName].folders[folder] = areas[areaName].folders[folder] || `Files under ${folder}`;
		}
		areas[areaName].files[rel] = {
			summary: summarizeFileOneLine(rel, content),
			hash: hashContent(content),
			area: areaName,
			updatedAt: now
		};
	}

	const mapIndex: ProjectMapIndex = {
		updatedAt: now,
		interfaces: extractInterfacesFromFiles(workspaceRoot, allFiles),
		areas
	};
	fs.writeFileSync(paths.mapPath, JSON.stringify(mapIndex, null, 2) + '\n', 'utf8');
	return mapIndex;
}

export function resetProjectMemory(workspaceRoot: string): void {
	const paths = getProjectMemoryPaths(workspaceRoot);
	for (const file of [paths.statePath, paths.mapPath, paths.handoffPath]) {
		if (fs.existsSync(file)) {
			fs.unlinkSync(file);
		}
	}
}

/**
 * Shared coordinator per workspace root so multiple chats on the same project
 * share .nodal/ state and FileLockManager locks without overwriting each other.
 */
export class ProjectMemoryCoordinator {
	public readonly workspaceRoot: string;
	public readonly locks: FileLockManager;
	private writeChain: Promise<void> = Promise.resolve();

	constructor(workspaceRoot: string, locks?: FileLockManager) {
		this.workspaceRoot = path.resolve(workspaceRoot);
		this.locks = locks ?? new FileLockManager();
	}

	private serialize<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.writeChain.then(fn, fn);
		this.writeChain = next.then(() => undefined, () => undefined);
		return next;
	}

	public async updateAfterTask(params: {
		state: ProjectMemoryState;
		changedFiles: string[];
		finishedTaskLabel?: string;
		createGitCheckpoint?: boolean;
		/** Optional override for testing git-lfs unavailability deterministically. */
		isGitLfsAvailableImpl?: () => boolean;
	}): Promise<{ state: ProjectMemoryState; map: ProjectMapIndex; commitHash?: string; checkpointSkippedReason?: string }> {
		return this.serialize(async () => {
			const map = updateProjectMap(this.workspaceRoot, params.changedFiles);
			const nextState: ProjectMemoryState = { ...params.state };
			let commitHash: string | undefined;
			let checkpointSkippedReason: string | undefined;

			// Rule 4: Make a git commit after each finished task if the project uses git
			if (params.createGitCheckpoint !== false && fs.existsSync(path.join(this.workspaceRoot, '.git'))) {
				const { usesLfs, customFilters } = detectRepoGitFilters(this.workspaceRoot);
				if (customFilters.length > 0) {
					checkpointSkippedReason =
						`Skipped git checkpoint: repository uses custom Git filter(s) (${customFilters.join(', ')}) which are disabled for security so protected files are not committed unfiltered or unencrypted.`;
				} else if (usesLfs && !(params.isGitLfsAvailableImpl ?? isGitLfsAvailable)()) {
					checkpointSkippedReason =
						'Skipped git checkpoint: repository uses Git LFS, but git-lfs is unavailable. Install git-lfs or commit manually.';
				} else {
					const gitOpts: RunGitOptions = { enableTrustedLfs: usesLfs };
					await runGit(this.workspaceRoot, ['add', '-A'], gitOpts);
					const statusRes = await runGit(this.workspaceRoot, ['status', '--porcelain'], gitOpts);
					if (statusRes.exitCode === 0 && statusRes.output.trim().length > 0) {
						const msg = scrubSecrets(`nodal: checkpoint ${params.finishedTaskLabel || 'task'}`).slice(0, 120);
						const commitRes = await runGit(this.workspaceRoot, ['commit', '-m', msg], gitOpts);
						if (commitRes.exitCode === 0) {
							const rev = await runGit(this.workspaceRoot, ['rev-parse', '--short', 'HEAD'], gitOpts);
							if (rev.exitCode === 0 && rev.output) {
								commitHash = rev.output.trim();
								nextState.lastCheckpointCommit = commitHash;
							}
						}
					}
				}
			}

			const recentNotes = params.changedFiles.map(f => `Updated ${f}`);
			if (checkpointSkippedReason) {
				recentNotes.push(checkpointSkippedReason);
			}
			writeProjectStateAndHandoff(this.workspaceRoot, nextState, recentNotes);
			return { state: nextState, map, commitHash, checkpointSkippedReason };
		});
	}

	public async markRunningTasksInterrupted(): Promise<ProjectMemoryState | null> {
		return this.serialize(async () => {
			const state = readProjectState(this.workspaceRoot);
			if (!state) {
				return null;
			}
			let changed = false;
			for (const task of state.tasks) {
				if (task.status === 'in_progress') {
					task.status = 'interrupted';
					changed = true;
				}
			}
			if (changed) {
				writeProjectStateAndHandoff(this.workspaceRoot, state, ['App closed while task was running — marked interrupted.']);
			}
			return state;
		});
	}

	/**
	 * Resume flow (Step 3a-3e):
	 * a. Read state.json only.
	 * b. Freshness check: compare hashes vs map.json, run git status/diff if git is used, run typecheck & build.
	 * c. Trust notes if unchanged; if files changed, re-read ONLY those changed files and update map.json (files win!).
	 * d. Re-check every interrupted task by inspecting its half-finished files before redoing anything.
	 * e. Build short "where we left off" summary for user confirmation or redirect.
	 */
	public async resumeProject(options?: {
		runChecks?: boolean;
		requestCommandApproval?: (command: string) => Promise<boolean>;
	}): Promise<ProjectResumeReport> {
		return this.serialize(async () => {
			// Step a: Read state.json only
			const state = readProjectState(this.workspaceRoot);
			if (!state) {
				return {
					hasState: false,
					state: null,
					trustedNotes: false,
					changedFiles: { modified: [], added: [], deleted: [] },
					gitStatus: [],
					gitDiffFiles: [],
					interruptedInspections: [],
					checksRun: [],
					whereWeLeftOff: 'No previous `.nodal/state.json` found. Ready to start fresh.'
				};
			}

			// Any task left in_progress across an abrupt close becomes interrupted
			for (const task of state.tasks) {
				if (task.status === 'in_progress') {
					task.status = 'interrupted';
				}
			}

			// Step b: Freshness check — compare disk file hashes with map.json
			const map = readProjectMap(this.workspaceRoot);
			const indexedFiles = new Map<string, ProjectMapFileEntry>();
			if (map) {
				for (const area of Object.values(map.areas)) {
					for (const [rel, entry] of Object.entries(area.files)) {
						indexedFiles.set(rel, entry);
					}
				}
			}

			const diskFiles = walkWorkspaceFiles(this.workspaceRoot);
			const diskSet = new Set(diskFiles);
			const modified: string[] = [];
			const added: string[] = [];
			const deleted: string[] = [];

			for (const rel of diskFiles) {
				const prev = indexedFiles.get(rel);
				let currentHash = '';
				try {
					currentHash = hashContent(fs.readFileSync(path.join(this.workspaceRoot, rel), 'utf8'));
				} catch {
					continue;
				}
				if (!prev) {
					added.push(rel);
				} else if (prev.hash !== currentHash) {
					modified.push(rel);
				}
			}
			for (const rel of indexedFiles.keys()) {
				if (!diskSet.has(rel)) {
					deleted.push(rel);
				}
			}

			// Git status & diff since last checkpoint if git is used
			const gitStatus: string[] = [];
			const gitDiffFiles: string[] = [];
			if (fs.existsSync(path.join(this.workspaceRoot, '.git'))) {
				const st = await runGit(this.workspaceRoot, ['status', '--short']);
				if (st.exitCode === 0 && st.output) {
					gitStatus.push(...st.output.split(/\r?\n/).filter(Boolean));
				}
				const diffArgs = state.lastCheckpointCommit
					? ['diff', '--name-only', state.lastCheckpointCommit]
					: ['diff', '--name-only'];
				const df = await runGit(this.workspaceRoot, diffArgs);
				if (df.exitCode === 0 && df.output) {
					gitDiffFiles.push(...df.output.split(/\r?\n/).map(normalizeScopePath).filter(Boolean));
				}
			}

			// Typecheck and build freshness check
			const checksRun: Array<{ name: string; status: 'pass' | 'fail' | 'skipped'; exitCode?: number }> = [];
			if (options?.runChecks !== false) {
				const results = await runFinishGateChecks(this.workspaceRoot, 1, {
					requestCommandApproval: options?.requestCommandApproval
				});
				const nowIso = new Date().toISOString();
				for (const r of results) {
					if (r.name === 'build' || r.name === 'typecheck' || r.name === 'lint') {
						const checkStatus: 'pass' | 'fail' | 'skipped' = r.notRun ? 'skipped' : (r.passed ? 'pass' : 'fail');
						state.lastChecks[r.name] = {
							status: checkStatus,
							exitCode: r.notRun ? undefined : r.exitCode,
							timestamp: nowIso,
							summary: scrubSecrets(r.output.split(/\r?\n/).slice(-3).join(' ')).slice(0, 140)
						};
						checksRun.push({ name: r.name, status: checkStatus, exitCode: r.notRun ? undefined : r.exitCode });
					}
				}
			}

			// Step c: Files win over notes — re-read ONLY changed files and update map.json
			const externalChanges = Array.from(new Set([...modified, ...added, ...deleted]));
			const trustedNotes = externalChanges.length === 0;
			if (!trustedNotes) {
				updateProjectMap(this.workspaceRoot, [...modified, ...added]);
			}

			// Step d: Re-check every interrupted task by inspecting half-finished files on disk
			const interruptedInspections: InterruptedTaskInspection[] = [];
			for (const task of state.tasks) {
				if (task.status !== 'interrupted') {
					continue;
				}
				const existingFiles: Array<{ path: string; lineCount: number }> = [];
				const missingFiles: string[] = [];
				for (const f of task.files ?? []) {
					const norm = normalizeScopePath(f);
					const abs = path.join(this.workspaceRoot, norm);
					if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
						const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
						existingFiles.push({ path: norm, lineCount: lines });
					} else {
						missingFiles.push(norm);
					}
				}
				const recommendation = existingFiles.length > 0
					? `Inspect existing work (${existingFiles.map(e => `${e.path} (${e.lineCount} lines)`).join(', ')}) and complete remaining parts without overwriting good code.`
					: 'No partial files on disk yet; safe to start from the beginning of this task.';
				interruptedInspections.push({
					taskId: task.id,
					title: task.title,
					existingFiles,
					missingFiles,
					recommendation
				});
			}

			const changeNotes: string[] = [
				...modified.map(f => `Hand-edited / modified: ${f}`),
				...added.map(f => `Added: ${f}`),
				...deleted.map(f => `Deleted: ${f}`)
			];
			writeProjectStateAndHandoff(this.workspaceRoot, state, changeNotes);

			// Step e: Build short "Where We Left Off" summary for user confirmation or redirect
			const doneTasks = state.tasks.filter(t => t.status === 'done');
			const interruptedTasks = state.tasks.filter(t => t.status === 'interrupted');
			const summaryLines: string[] = [
				'### Where We Left Off',
				`**Goal:** ${state.goalOrSpec}`,
				'',
				`**Done (${doneTasks.length}):** ${doneTasks.length > 0 ? doneTasks.map(t => `${t.id} (${t.title})`).join(', ') : 'None yet'}`,
				`**Interrupted / In Progress:** ${interruptedTasks.length > 0 ? interruptedTasks.map(t => `${t.id} (${t.title})`).join(', ') : 'None'}`,
				`**Changed since last time:** ${changeNotes.length > 0 ? changeNotes.join('; ') : 'No external file changes (notes match disk)'}`
			];
			if (interruptedInspections.length > 0) {
				for (const insp of interruptedInspections) {
					summaryLines.push(`- **${insp.taskId} check:** ${insp.recommendation}`);
				}
			}
			if (checksRun.length > 0) {
				summaryLines.push(`**Freshness checks:** ${checksRun.map(c => `${c.name}: ${c.status}`).join(', ')}`);
			}
			summaryLines.push(`**Next step:** ${state.nextStep}`);
			summaryLines.push('', 'Reply to confirm continuing from here, or tell me if you want to redirect.');

			return {
				hasState: true,
				state,
				trustedNotes,
				changedFiles: { modified, added, deleted },
				gitStatus,
				gitDiffFiles,
				interruptedInspections,
				checksRun,
				whereWeLeftOff: summaryLines.join('\n')
			};
		});
	}
}

const coordinatorsByWorkspace = new Map<string, ProjectMemoryCoordinator>();

/**
 * Returns the single shared ProjectMemoryCoordinator for a workspace root,
 * ensuring two chats sharing a project share state and file locks.
 */
export function getSharedProjectMemory(workspaceRoot: string): ProjectMemoryCoordinator {
	const key = path.resolve(workspaceRoot).toLowerCase();
	let coord = coordinatorsByWorkspace.get(key);
	if (!coord) {
		coord = new ProjectMemoryCoordinator(workspaceRoot);
		coordinatorsByWorkspace.set(key, coord);
	}
	return coord;
}
