/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';

const SHARED_PROTECTED_PATTERNS: readonly RegExp[] = [
	/(^|\/)package\.json$/i,
	/(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb)$/i,
	/(^|\/)tsconfig(\.[^/]+)?\.json$/i,
	/(^|\/)(next|vite|tailwind|postcss|eslint)\.config\.[^/]+$/i,
	/(^|\/)(app|src\/app)\/layout\.(t|j)sx?$/i,
	/(^|\/)\.gitignore$/i
];

function normalizeRel(p: string): string {
	return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

function globToRegExp(pattern: string): RegExp {
	const norm = normalizeRel(pattern);
	let regex = '^';
	let i = 0;
	while (i < norm.length) {
		const ch = norm[i];
		if (ch === '*') {
			if (norm[i + 1] === '*') {
				if (norm[i + 2] === '/') {
					regex += '(?:.*/)?';
					i += 3;
				} else {
					regex += '.*';
					i += 2;
				}
			} else {
				regex += '[^/]*';
				i += 1;
			}
		} else if (ch === '?') {
			regex += '[^/]';
			i += 1;
		} else if (/[.+^${}()|[\]\\]/.test(ch)) {
			regex += '\\' + ch;
			i += 1;
		} else {
			regex += ch;
			i += 1;
		}
	}
	regex += '$';
	return new RegExp(regex, 'i');
}

export function matchesGlobPattern(relPath: string, pattern: string): boolean {
	const normPath = normalizeRel(relPath);
	const normPattern = normalizeRel(pattern);
	if (!normPath || !normPattern) {
		return false;
	}
	if (normPattern === '**' || normPattern === '**/*') {
		return true;
	}
	// Directory shorthand (e.g. "src/components/")
	if (normPattern.endsWith('/')) {
		return normPath.toLowerCase().startsWith(normPattern.toLowerCase());
	}
	return globToRegExp(normPattern).test(normPath);
}

export function isPathOwned(relPath: string, ownedPaths: readonly string[]): boolean {
	if (ownedPaths.length === 0) {
		return false;
	}
	return ownedPaths.some(pattern => matchesGlobPattern(relPath, pattern));
}

export function isSharedProtectedFile(relPath: string): boolean {
	const norm = normalizeRel(relPath);
	return SHARED_PROTECTED_PATTERNS.some(re => re.test(norm));
}

function staticPrefix(pattern: string): string {
	const norm = normalizeRel(pattern);
	const wildcardIdx = norm.search(/[*?]/);
	if (wildcardIdx === -1) {
		return norm.toLowerCase();
	}
	return norm.slice(0, wildcardIdx).toLowerCase();
}

/**
 * Conservative overlap check between two task ownedPath lists (Section 5.2 & 8.1).
 * Returns true if the two glob sets could match the same file, ensuring tasks with
 * overlapping owned paths are never scheduled in parallel.
 */
export function doOwnedPathsOverlap(pathsA: readonly string[], pathsB: readonly string[]): boolean {
	if (pathsA.length === 0 || pathsB.length === 0) {
		return false;
	}
	for (const a of pathsA) {
		const normA = normalizeRel(a);
		const prefA = staticPrefix(a);
		for (const b of pathsB) {
			const normB = normalizeRel(b);
			const prefB = staticPrefix(b);
			if (normA.toLowerCase() === normB.toLowerCase()) {
				return true;
			}
			if (matchesGlobPattern(normA, normB) || matchesGlobPattern(normB, normA)) {
				return true;
			}
			// If either has a wildcard whose static prefix is a prefix of the other's static prefix
			if ((normA.includes('*') || normB.includes('*')) && (prefA === '' || prefB === '' || prefA.startsWith(prefB) || prefB.startsWith(prefA))) {
				// Avoid false positives for disjoint sibling extensions like **/*.test.* vs src/api/**
				if (prefA === '' && prefB === '') {
					if (normA === '**/*' || normB === '**/*' || normA === '**' || normB === '**') {
						return true;
					}
					continue;
				}
				return true;
			}
		}
	}
	return false;
}

/**
 * Per-file async mutex (Section 8.4).
 * Ensures two agents can never write to the same file simultaneously.
 */
export class FileWriteLockManager {
	private readonly queues = new Map<string, Promise<void>>();

	public async withLock<T>(absPath: string, fn: () => Promise<T> | T): Promise<T> {
		const key = path.resolve(absPath).toLowerCase();
		const previous = this.queues.get(key) ?? Promise.resolve();
		let release!: () => void;
		const next = new Promise<void>(resolve => {
			release = resolve;
		});
		const chained = previous.then(() => next);
		this.queues.set(key, chained);

		await previous;
		try {
			return await fn();
		} finally {
			release();
			if (this.queues.get(key) === chained) {
				this.queues.delete(key);
			}
		}
	}
}
