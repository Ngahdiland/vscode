/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

/**
 * Normalizes a workspace-relative path to forward slashes without leading "./" or "/".
 */
export function normalizeScopePath(p: string): string {
	return p
		.replace(/\\/g, '/')
		.replace(/^\.\//, '')
		.replace(/^\/+/, '')
		.replace(/\/+$/, '');
}

function globToRegExp(pattern: string): RegExp {
	const norm = normalizeScopePath(pattern);
	let re = '^';
	for (let i = 0; i < norm.length; i++) {
		const ch = norm[i];
		if (ch === '*') {
			if (norm[i + 1] === '*') {
				if (norm[i + 2] === '/') {
					re += '(?:.*/)?';
					i += 2;
				} else {
					re += '.*';
					i += 1;
				}
			} else {
				re += '[^/]*';
			}
		} else if (ch === '?') {
			re += '[^/]';
		} else if (/[.+^${}()|[\]\\]/.test(ch)) {
			re += `\\${ch}`;
		} else {
			re += ch;
		}
	}
	re += '$';
	return new RegExp(re, 'i');
}

/**
 * Checks whether a workspace-relative path is permitted by a task's writeScope.
 * Supports:
 * - exact paths: "package.json", "src/app/page.tsx"
 * - directory globs: "src/components/**", "src/app/**"
 * - negation exclusions: "!src/app/api/**"
 */
export function matchesWriteScope(relPath: string, writeScope: readonly string[]): boolean {
	if (!writeScope || writeScope.length === 0) {
		return false;
	}
	const norm = normalizeScopePath(relPath);
	if (!norm) {
		return false;
	}

	const positives: string[] = [];
	const negatives: string[] = [];
	for (const raw of writeScope) {
		const trimmed = raw.trim();
		if (!trimmed) {
			continue;
		}
		if (trimmed.startsWith('!')) {
			negatives.push(trimmed.slice(1));
		} else {
			positives.push(trimmed);
		}
	}

	if (positives.length === 0) {
		return false;
	}

	const matchedPositive = positives.some(pattern => {
		const clean = normalizeScopePath(pattern);
		if (clean === '*' || clean === '**') {
			return true;
		}
		if (!clean.includes('*') && !clean.includes('?')) {
			return norm.toLowerCase() === clean.toLowerCase() || norm.toLowerCase().startsWith(`${clean.toLowerCase()}/`);
		}
		return globToRegExp(clean).test(norm);
	});

	if (!matchedPositive) {
		return false;
	}

	const excluded = negatives.some(pattern => {
		const clean = normalizeScopePath(pattern);
		if (!clean.includes('*') && !clean.includes('?')) {
			return norm.toLowerCase() === clean.toLowerCase() || norm.toLowerCase().startsWith(`${clean.toLowerCase()}/`);
		}
		return globToRegExp(clean).test(norm);
	});

	return !excluded;
}

function getScopeBasePrefix(pattern: string): string {
	const clean = normalizeScopePath(pattern);
	const starIdx = clean.search(/[*?]/);
	if (starIdx === -1) {
		return clean.toLowerCase();
	}
	return clean.slice(0, starIdx).replace(/\/+$/, '').toLowerCase();
}

/**
 * Determines whether two writeScope lists could touch any of the same files.
 * Conservative: returns true whenever two positive scopes overlap or nest,
 * unless one explicitly excludes the other.
 */
export function scopesOverlap(scopeA: readonly string[], scopeB: readonly string[]): boolean {
	if (scopeA.length === 0 || scopeB.length === 0) {
		return false;
	}
	const posA = scopeA.filter(p => p.trim() && !p.trim().startsWith('!'));
	const posB = scopeB.filter(p => p.trim() && !p.trim().startsWith('!'));
	if (posA.length === 0 || posB.length === 0) {
		return false;
	}

	for (const a of posA) {
		const baseA = getScopeBasePrefix(a);
		for (const b of posB) {
			const baseB = getScopeBasePrefix(b);

			// Exact file test against the other scope (handles negations like src/app/** + !src/app/api/** vs src/app/api/**)
			const sampleA = baseA ? `${baseA}/__sample__.ts` : '__sample__.ts';
			const sampleB = baseB ? `${baseB}/__sample__.ts` : '__sample__.ts';
			const exactA = !a.includes('*') && !a.includes('?');
			const exactB = !b.includes('*') && !b.includes('?');

			if (exactA && exactB) {
				if (baseA === baseB) {
					return true;
				}
				continue;
			}
			if (exactA) {
				if (matchesWriteScope(a, scopeB)) {
					return true;
				}
				continue;
			}
			if (exactB) {
				if (matchesWriteScope(b, scopeA)) {
					return true;
				}
				continue;
			}

			// Both are globs: check if their base prefixes nest AND the nested sample is not excluded
			if (!baseA || !baseB) {
				return true;
			}
			if (baseA === baseB) {
				return true;
			}
			if (baseA.startsWith(`${baseB}/`) && matchesWriteScope(sampleA, scopeB)) {
				return true;
			}
			if (baseB.startsWith(`${baseA}/`) && matchesWriteScope(sampleB, scopeA)) {
				return true;
			}
		}
	}
	return false;
}

export interface ActiveScopeLock {
	readonly lockId: string;
	readonly chatId: string;
	readonly taskId: string;
	readonly writeScope: readonly string[];
	readonly acquiredAt: number;
}

interface PendingLockRequest {
	readonly chatId: string;
	readonly taskId: string;
	readonly writeScope: readonly string[];
	readonly resolve: (lock: ActiveScopeLock) => void;
}

/**
 * Coordinates write-scope locks across parallel tasks and multiple concurrent chat sessions.
 * A task locks its writeScope before starting and releases it when finished.
 * Overlapping scopes wait FIFO until conflicting locks release.
 */
export class FileLockManager {
	private readonly activeLocks = new Map<string, ActiveScopeLock>();
	private readonly waitQueue: PendingLockRequest[] = [];
	private seq = 0;

	public findConflicts(writeScope: readonly string[], excludeTaskId?: string): ActiveScopeLock[] {
		const conflicts: ActiveScopeLock[] = [];
		for (const lock of this.activeLocks.values()) {
			if (excludeTaskId && lock.taskId === excludeTaskId) {
				continue;
			}
			if (scopesOverlap(lock.writeScope, writeScope)) {
				conflicts.push(lock);
			}
		}
		return conflicts;
	}

	public tryAcquire(chatId: string, taskId: string, writeScope: readonly string[]): ActiveScopeLock | null {
		if (writeScope.length === 0) {
			this.seq += 1;
			return {
				lockId: `noop_${this.seq}`,
				chatId,
				taskId,
				writeScope: [],
				acquiredAt: Date.now()
			};
		}
		if (this.findConflicts(writeScope, taskId).length > 0) {
			return null;
		}
		this.seq += 1;
		const lock: ActiveScopeLock = {
			lockId: `lock_${this.seq}`,
			chatId,
			taskId,
			writeScope: [...writeScope],
			acquiredAt: Date.now()
		};
		this.activeLocks.set(lock.lockId, lock);
		return lock;
	}

	public acquire(chatId: string, taskId: string, writeScope: readonly string[]): Promise<ActiveScopeLock> {
		const immediate = this.tryAcquire(chatId, taskId, writeScope);
		if (immediate) {
			return Promise.resolve(immediate);
		}
		return new Promise<ActiveScopeLock>(resolve => {
			this.waitQueue.push({ chatId, taskId, writeScope: [...writeScope], resolve });
		});
	}

	public release(lockId: string): void {
		if (!this.activeLocks.has(lockId)) {
			return;
		}
		this.activeLocks.delete(lockId);
		this.drainQueue();
	}

	public releaseAllForChat(chatId: string): void {
		for (const [id, lock] of this.activeLocks.entries()) {
			if (lock.chatId === chatId) {
				this.activeLocks.delete(id);
			}
		}
		this.drainQueue();
	}

	public getActiveLocks(): ActiveScopeLock[] {
		return Array.from(this.activeLocks.values());
	}

	private drainQueue(): void {
		let i = 0;
		while (i < this.waitQueue.length) {
			const req = this.waitQueue[i];
			const lock = this.tryAcquire(req.chatId, req.taskId, req.writeScope);
			if (lock) {
				this.waitQueue.splice(i, 1);
				req.resolve(lock);
			} else {
				i += 1;
			}
		}
	}
}
