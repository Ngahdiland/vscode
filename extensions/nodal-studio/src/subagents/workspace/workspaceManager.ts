/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { RunId, WorkspaceRef } from '../types';

const execFileAsync = promisify(execFile);

const SKIP_COPY_DIRS = new Set(['node_modules', '.git', 'out', 'dist', '.next', '.nodal']);

function sanitizeId(id: string): string {
	return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

function writeFileAtomicSync(targetPath: string, content: Buffer): void {
	const dir = path.dirname(targetPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
	fs.writeFileSync(tmpPath, content);
	fs.renameSync(tmpPath, targetPath);
}

function copyDirFiltered(srcDir: string, destDir: string): void {
	fs.mkdirSync(destDir, { recursive: true });
	for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
		if (SKIP_COPY_DIRS.has(entry.name)) {
			continue;
		}
		const srcPath = path.join(srcDir, entry.name);
		const destPath = path.join(destDir, entry.name);
		if (entry.isDirectory()) {
			copyDirFiltered(srcPath, destPath);
		} else if (entry.isFile()) {
			fs.copyFileSync(srcPath, destPath);
		}
	}
}

function collectFileHashes(rootDir: string): Map<string, string> {
	const map = new Map<string, string>();
	const walk = (dir: string) => {
		if (!fs.existsSync(dir)) {
			return;
		}
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (SKIP_COPY_DIRS.has(entry.name)) {
				continue;
			}
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
			} else if (entry.isFile()) {
				const rel = path.relative(rootDir, full).replace(/\\/g, '/');
				const hash = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex');
				map.set(rel, hash);
			}
		}
	};
	walk(rootDir);
	return map;
}

export interface MergeWorkspaceResult {
	readonly ok: boolean;
	readonly mergedFiles: string[];
	readonly error?: string;
}

/**
 * Per-run isolated WorkspaceManager (Section 9.2).
 * Strategy 1 (recommended): Git worktree on branch `nodal/run-<id>`.
 * Strategy 2 (fallback for non-git projects): Copy-on-write snapshot directory.
 */
export class WorkspaceManager {
	private readonly workspacesBaseDir: string;
	private readonly snapshotBaselines = new Map<string, Map<string, string>>();

	constructor(storageDir: string) {
		this.workspacesBaseDir = path.join(path.resolve(storageDir), 'workspaces');
		fs.mkdirSync(this.workspacesBaseDir, { recursive: true });
	}

	private async isUsableGitRepo(dir: string): Promise<{ ok: boolean; headCommit?: string }> {
		try {
			const res = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: dir, timeout: 8000 });
			const head = res.stdout.trim();
			return head ? { ok: true, headCommit: head } : { ok: false };
		} catch {
			return { ok: false };
		}
	}

	public async prepareRunWorkspace(runId: RunId, baseWorkspaceRoot: string): Promise<WorkspaceRef> {
		const safeId = sanitizeId(runId);
		const targetDir = path.join(this.workspacesBaseDir, safeId);
		if (fs.existsSync(targetDir)) {
			fs.rmSync(targetDir, { recursive: true, force: true });
		}

		const gitCheck = await this.isUsableGitRepo(baseWorkspaceRoot);
		if (gitCheck.ok && gitCheck.headCommit) {
			const branchName = `nodal/${safeId}`;
			try {
				await execFileAsync('git', ['worktree', 'add', '-b', branchName, targetDir, 'HEAD'], {
					cwd: baseWorkspaceRoot,
					timeout: 20_000
				});
				return {
					kind: 'git_worktree',
					rootPath: targetDir,
					branchName,
					baseCommit: gitCheck.headCommit
				};
			} catch {
				// Fall through to snapshot fallback if worktree creation fails (e.g. locked repo)
				if (fs.existsSync(targetDir)) {
					fs.rmSync(targetDir, { recursive: true, force: true });
				}
			}
		}

		// Snapshot fallback for non-git projects
		copyDirFiltered(baseWorkspaceRoot, targetDir);
		this.snapshotBaselines.set(targetDir, collectFileHashes(targetDir));
		return {
			kind: 'snapshot',
			rootPath: targetDir
		};
	}

	public async applyRunWorkspace(ref: WorkspaceRef, baseWorkspaceRoot: string): Promise<MergeWorkspaceResult> {
		if (ref.kind === 'shared') {
			return { ok: true, mergedFiles: [] };
		}

		if (ref.kind === 'git_worktree' && ref.branchName) {
			try {
				// Commit any uncommitted edits in the worktree branch before merging
				const status = await execFileAsync('git', ['status', '--porcelain'], { cwd: ref.rootPath, timeout: 8000 });
				const changedFiles = status.stdout
					.split(/\r?\n/)
					.filter(Boolean)
					.map(line => line.slice(3).trim());

				if (changedFiles.length > 0) {
					await execFileAsync('git', ['add', '-A'], { cwd: ref.rootPath, timeout: 15_000 });
					await execFileAsync('git', ['commit', '-m', `Nodal run ${ref.branchName}`], {
						cwd: ref.rootPath,
						timeout: 15_000
					});
				}

				await execFileAsync('git', ['merge', '--no-edit', ref.branchName], {
					cwd: baseWorkspaceRoot,
					timeout: 20_000
				});
				return { ok: true, mergedFiles: changedFiles };
			} catch (err) {
				const e = err as { stderr?: string; stdout?: string; message?: string };
				return {
					ok: false,
					mergedFiles: [],
					error: (e.stderr || e.stdout || e.message || String(err)).trim()
				};
			}
		}

		// Snapshot diff & atomic copy back to baseWorkspaceRoot
		const baseline = this.snapshotBaselines.get(ref.rootPath) ?? new Map<string, string>();
		const current = collectFileHashes(ref.rootPath);
		const mergedFiles: string[] = [];

		for (const [relPath, hash] of current.entries()) {
			if (baseline.get(relPath) !== hash) {
				const src = path.join(ref.rootPath, relPath);
				const dest = path.join(baseWorkspaceRoot, relPath);
				writeFileAtomicSync(dest, fs.readFileSync(src));
				mergedFiles.push(relPath);
			}
		}

		return { ok: true, mergedFiles };
	}

	public async cleanupRunWorkspace(ref: WorkspaceRef, baseWorkspaceRoot: string): Promise<void> {
		if (ref.kind === 'shared') {
			return;
		}
		if (ref.kind === 'git_worktree') {
			try {
				await execFileAsync('git', ['worktree', 'remove', '--force', ref.rootPath], {
					cwd: baseWorkspaceRoot,
					timeout: 15_000
				});
			} catch {
				if (fs.existsSync(ref.rootPath)) {
					fs.rmSync(ref.rootPath, { recursive: true, force: true });
				}
			}
			return;
		}
		this.snapshotBaselines.delete(ref.rootPath);
		if (fs.existsSync(ref.rootPath)) {
			fs.rmSync(ref.rootPath, { recursive: true, force: true });
		}
	}
}
