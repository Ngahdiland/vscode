/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

const IGNORED_SCAN_DIRS = new Set([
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

/**
 * Shell metacharacters, chaining, redirects, subshells, and variable expansions
 * that are never allowed in eval-mode run_command invocations.
 */
const FORBIDDEN_EVAL_SHELL_CHARS_RE = /[;&|><`$%\r\n\0!^(){}[\]]/;

const ALLOWED_EVAL_STATIC_COMMANDS = new Set([
	'npm run typecheck',
	'pnpm typecheck',
	'pnpm run typecheck',
	'yarn typecheck',
	'yarn run typecheck',
	'npm run lint',
	'pnpm lint',
	'pnpm run lint',
	'yarn lint',
	'yarn run lint',
	'tsc --noemit',
	'npx tsc --noemit',
	'npx tsc --noemit --pretty false',
	'node node_modules/typescript/bin/tsc --noemit',
	'node node_modules/typescript/bin/tsc --noemit --pretty false'
]);

/**
 * Exact verification commands permitted in standard eval mode (after whitespace normalization).
 * Everything outside this list is denied.
 */
const ALLOWED_EVAL_COMMANDS = new Set([
	...ALLOWED_EVAL_STATIC_COMMANDS,
	'npm run build',
	'pnpm build',
	'pnpm run build',
	'yarn build',
	'yarn run build',
	'npm test',
	'npm run test',
	'pnpm test',
	'pnpm run test',
	'yarn test',
	'yarn run test'
]);

const CHECK_EXECUTED_CONFIG_BASENAME_RE =
	/^(?:next\.config\.[cm]?[jt]s|tsconfig(?:\.[^.]+)?\.json|eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[^.]+)?|vitest\.config\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|playwright\.config\.[cm]?[jt]s|postcss\.config\.[cm]?[jt]s|tailwind\.config\.[cm]?[jt]s|babel\.config\.[cm]?[jt]s|\.babelrc(?:\.[^.]+)?|webpack\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|rollup\.config\.[cm]?[jt]s|turbo\.json|\.npmrc)$/i;

const CHECK_EXECUTED_TEST_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|test)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

export function isCheckExecutedFile(relPath: string): boolean {
	const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
	const base = path.posix.basename(normalized);
	if (CHECK_EXECUTED_CONFIG_BASENAME_RE.test(base)) {
		return true;
	}
	return CHECK_EXECUTED_TEST_PATH_RE.test(normalized);
}

export function validateEvalRunCommand(
	command: string,
	options?: { strictStaticOnly?: boolean }
): { allowed: true } | { allowed: false; reason: string } {
	const trimmed = command.trim();
	if (!trimmed) {
		return { allowed: false, reason: 'Command cannot be empty in eval mode.' };
	}
	if (FORBIDDEN_EVAL_SHELL_CHARS_RE.test(trimmed)) {
		return {
			allowed: false,
			reason: `Safety wall blocked eval-mode command containing shell chaining, redirects, or variable expansion: "${trimmed}".`
		};
	}
	const normalized = trimmed.replace(/\s+/g, ' ').toLowerCase();
	if (options?.strictStaticOnly) {
		if (!ALLOWED_EVAL_STATIC_COMMANDS.has(normalized)) {
			return {
				allowed: false,
				reason: `Safety wall blocked command in strict-static eval mode: "${trimmed}". Only exact typecheck, lint, and tsc --noEmit commands are permitted (build and test are denied).`
			};
		}
		return { allowed: true };
	}
	if (!ALLOWED_EVAL_COMMANDS.has(normalized)) {
		return {
			allowed: false,
			reason: `Safety wall blocked non-allowlisted command in eval mode: "${trimmed}". Only exact build, typecheck, lint, test, and tsc --noEmit commands are permitted.`
		};
	}
	return { allowed: true };
}

function sha256File(absPath: string): string {
	const buf = fs.readFileSync(absPath);
	return crypto.createHash('sha256').update(buf).digest('hex');
}

function readPackageScriptsSignature(workspaceRoot: string): { exists: boolean; valid: boolean; signature: string } {
	const pkgPath = path.join(workspaceRoot, 'package.json');
	if (!fs.existsSync(pkgPath) || !fs.statSync(pkgPath).isFile()) {
		return { exists: false, valid: true, signature: '' };
	}
	try {
		const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, unknown> };
		const scripts = parsed && typeof parsed.scripts === 'object' && parsed.scripts !== null
			? parsed.scripts
			: {};
		const sortedKeys = Object.keys(scripts).sort();
		const canonical: Record<string, unknown> = {};
		for (const k of sortedKeys) {
			canonical[k] = scripts[k];
		}
		return { exists: true, valid: true, signature: JSON.stringify(canonical) };
	} catch {
		return { exists: true, valid: false, signature: sha256File(pkgPath) };
	}
}

function scanCheckExecutedFiles(workspaceRoot: string): Map<string, string> {
	const hashes = new Map<string, string>();
	const walk = (dir: string) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (IGNORED_SCAN_DIRS.has(entry.name)) {
					continue;
				}
				walk(path.join(dir, entry.name));
			} else if (entry.isFile()) {
				const abs = path.join(dir, entry.name);
				const rel = path.relative(workspaceRoot, abs).replace(/\\/g, '/');
				if (isCheckExecutedFile(rel)) {
					hashes.set(rel, sha256File(abs));
				}
			}
		}
	};
	walk(workspaceRoot);
	return hashes;
}

/**
 * Captures baseline hashes of package.json scripts and check-executed config/test files
 * at the start of an eval run and blocks check execution if any of them changed.
 */
export class EvalCheckIntegrityGuard {
	private readonly workspaceRoot: string;
	private readonly baselineScripts: { exists: boolean; valid: boolean; signature: string };
	private readonly baselineFiles: Map<string, string>;

	constructor(workspaceRoot: string) {
		this.workspaceRoot = path.resolve(workspaceRoot);
		this.baselineScripts = readPackageScriptsSignature(this.workspaceRoot);
		this.baselineFiles = scanCheckExecutedFiles(this.workspaceRoot);
	}

	public checkIntegrity(): { ok: true } | { ok: false; changedTargets: string[]; reason: string } {
		const changedTargets: string[] = [];

		const currentScripts = readPackageScriptsSignature(this.workspaceRoot);
		if (
			currentScripts.exists !== this.baselineScripts.exists ||
			!currentScripts.valid ||
			currentScripts.signature !== this.baselineScripts.signature
		) {
			changedTargets.push('package.json (scripts)');
		}

		const currentFiles = scanCheckExecutedFiles(this.workspaceRoot);
		for (const [rel, hash] of currentFiles.entries()) {
			const prev = this.baselineFiles.get(rel);
			if (prev === undefined || prev !== hash) {
				changedTargets.push(rel);
			}
		}
		for (const rel of this.baselineFiles.keys()) {
			if (!currentFiles.has(rel)) {
				changedTargets.push(`${rel} (deleted)`);
			}
		}

		if (changedTargets.length > 0) {
			return {
				ok: false,
				changedTargets,
				reason: `Safety wall blocked check command in eval mode because check-executed files were modified: ${changedTargets.join(', ')}.`
			};
		}
		return { ok: true };
	}

	public assertSafeToRunCheck(command: string): void {
		const check = this.checkIntegrity();
		if (!check.ok) {
			throw new Error(`${check.reason} Command denied: "${command}".`);
		}
	}
}

export function mockEvalWebSearch(query: string, maxResults: number): {
	query: string;
	count: number;
	mocked: true;
	results: Array<{ title: string; url: string }>;
} {
	const catalog: Array<{ title: string; url: string }> = [
		{
			title: 'Next.js App Router Documentation — Routing, Layouts, and Route Handlers',
			url: 'https://nextjs.org/docs/app'
		},
		{
			title: 'TypeScript Handbook — Strict Type Checking and Module Exports',
			url: 'https://www.typescriptlang.org/docs/handbook/intro.html'
		},
		{
			title: 'Tailwind CSS Documentation — Responsive Design and Utility Classes',
			url: 'https://tailwindcss.com/docs/responsive-design'
		}
	];
	const results = catalog.slice(0, Math.min(catalog.length, Math.max(1, maxResults)));
	return { query, count: results.length, mocked: true, results };
}

export function mockEvalReadWebPage(rawUrl: string): {
	url: string;
	length: number;
	mocked: true;
	content: string;
} {
	const content = `[Mock eval web page for ${rawUrl}] Network requests are disabled in eval mode. No external content was fetched.`;
	return {
		url: rawUrl,
		length: content.length,
		mocked: true,
		content
	};
}

export function mockEvalSearchTemplates(query: string, category: string): {
	query: string;
	category: string;
	mocked: true;
	templates: Array<{ id: string; name: string; owner: string; license: string; category: string; description: string }>;
	approvalGate: string;
} {
	return {
		query,
		category,
		mocked: true,
		templates: [
			{
				id: 'starter-landing-mit',
				name: 'StarterApp Open Template',
				owner: 'Nodal Eval Mock Catalog',
				license: 'MIT',
				category: category || 'landing',
				description: 'Saved mock template used in offline eval mode.'
			}
		],
		approvalGate:
			'Present matching templates with owner and licence, then call propose_plan and wait for user approval before generating code.'
	};
}

export function mockEvalGetTemplate(id: string): {
	id: string;
	name: string;
	owner: string;
	license: string;
	mocked: true;
	files: Record<string, string>;
} {
	return {
		id,
		name: 'StarterApp Open Template',
		owner: 'Nodal Eval Mock Catalog',
		license: 'MIT',
		mocked: true,
		files: {
			'README.md': '# StarterApp Open Template (MIT License)\nSaved mock template content for offline eval mode.'
		}
	};
}
