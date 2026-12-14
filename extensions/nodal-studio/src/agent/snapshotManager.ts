/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { StepSnapshot } from './agentTypes';

export interface SnapshotRestoreHost {
	readFile: (relPath: string) => Promise<string | null>;
	writeFile: (relPath: string, content: string) => Promise<void>;
	deleteFile: (relPath: string) => Promise<void>;
}

/**
 * Computes a compact line-level unified diff between before and after file contents.
 */
export function computeUnifiedDiff(
	filePath: string,
	before: string | null,
	after: string | null
): string {
	const beforeLines = before === null ? [] : before.replace(/\r\n/g, '\n').split('\n');
	const afterLines = after === null ? [] : after.replace(/\r\n/g, '\n').split('\n');

	const header = [
		`--- ${before === null ? '/dev/null' : `a/${filePath}`}`,
		`+++ ${after === null ? '/dev/null' : `b/${filePath}`}`
	];

	let prefix = 0;
	while (
		prefix < beforeLines.length &&
		prefix < afterLines.length &&
		beforeLines[prefix] === afterLines[prefix]
	) {
		prefix++;
	}

	let suffix = 0;
	while (
		suffix < beforeLines.length - prefix &&
		suffix < afterLines.length - prefix &&
		beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
	) {
		suffix++;
	}

	const removed = beforeLines.slice(prefix, beforeLines.length - suffix);
	const added = afterLines.slice(prefix, afterLines.length - suffix);

	if (removed.length === 0 && added.length === 0) {
		return `${header.join('\n')}\n(no changes)`;
	}

	const contextStart = Math.max(0, prefix - 2);
	const contextEndBefore = Math.min(beforeLines.length, beforeLines.length - suffix + 2);
	const leadingCtx = beforeLines.slice(contextStart, prefix).map(l => ` ${l}`);
	const trailingCtx = beforeLines.slice(beforeLines.length - suffix, contextEndBefore).map(l => ` ${l}`);

	const hunkHeader = `@@ -${contextStart + 1},${removed.length + leadingCtx.length + trailingCtx.length} +${contextStart + 1},${added.length + leadingCtx.length + trailingCtx.length} @@`;

	return [
		...header,
		hunkHeader,
		...leadingCtx,
		...removed.map(l => `-${l}`),
		...added.map(l => `+${l}`),
		...trailingCtx
	].join('\n');
}

/**
 * Milestone A3: Pre-run and per-step snapshots with 1-click Undo for the last run or any single step.
 */
export class NodalSnapshotManager {
	private snapshots: StepSnapshot[] = [];

	public beginStepSnapshot(runId: string, stepIndex: number, stepTitle: string): StepSnapshot {
		const snap: StepSnapshot = {
			id: `snap_${runId}_${stepIndex}_${Date.now().toString(36)}`,
			runId,
			stepIndex,
			stepTitle,
			createdAt: Date.now(),
			files: {}
		};
		this.snapshots.push(snap);
		// Cap in-memory history at 100 step snapshots
		if (this.snapshots.length > 100) {
			this.snapshots = this.snapshots.slice(-100);
		}
		return snap;
	}

	public getSnapshots(): StepSnapshot[] {
		return [...this.snapshots];
	}

	public getLatestRunId(): string | undefined {
		for (let i = this.snapshots.length - 1; i >= 0; i--) {
			if (Object.keys(this.snapshots[i].files).length > 0) {
				return this.snapshots[i].runId;
			}
		}
		return undefined;
	}

	public getSnapshotById(snapshotId: string): StepSnapshot | undefined {
		return this.snapshots.find(s => s.id === snapshotId);
	}

	public async captureBeforeEdit(
		snapshotId: string,
		relPath: string,
		readFile: (path: string) => Promise<string | null>
	): Promise<void> {
		const snap = this.getSnapshotById(snapshotId);
		if (!snap) {
			throw new Error(`Snapshot not found: ${snapshotId}`);
		}
		if (snap.files[relPath]) {
			return;
		}
		const existing = await readFile(relPath);
		snap.files[relPath] = {
			existedBefore: existing !== null,
			beforeContent: existing,
			afterContent: existing
		};
	}

	public recordAfterEdit(snapshotId: string, relPath: string, afterContent: string | null): string {
		const snap = this.getSnapshotById(snapshotId);
		if (!snap || !snap.files[relPath]) {
			throw new Error(`Snapshot entry not captured for ${relPath}`);
		}
		snap.files[relPath].afterContent = afterContent;
		const diff = computeUnifiedDiff(relPath, snap.files[relPath].beforeContent, afterContent);
		snap.files[relPath].diff = diff;
		return diff;
	}

	public persistRunSnapshots(workspaceRoot: string, runId: string): void {
		const runSnaps = this.snapshots.filter(s => s.runId === runId && Object.keys(s.files).length > 0);
		if (runSnaps.length === 0) {
			return;
		}
		try {
			const dir = path.join(workspaceRoot, '.nodal', 'snapshots');
			fs.mkdirSync(dir, { recursive: true });
			const outFile = path.join(dir, `${runId}.json`);
			fs.writeFileSync(outFile, JSON.stringify({ runId, savedAt: Date.now(), snapshots: runSnaps }, null, 2), 'utf8');
		} catch {
			// Best-effort disk persistence; in-memory rollback still works
		}
	}

	public async restoreSnapshot(
		snapshotId: string,
		host: SnapshotRestoreHost
	): Promise<{ restoredFiles: string[]; deletedFiles: string[] }> {
		const idx = this.snapshots.findIndex(s => s.id === snapshotId);
		if (idx === -1) {
			return { restoredFiles: [], deletedFiles: [] };
		}
		const snap = this.snapshots[idx];
		const restoredFiles: string[] = [];
		const deletedFiles: string[] = [];

		for (const [relPath, entry] of Object.entries(snap.files)) {
			if (entry.existedBefore && entry.beforeContent !== null) {
				await host.writeFile(relPath, entry.beforeContent);
				restoredFiles.push(relPath);
			} else if (!entry.existedBefore) {
				await host.deleteFile(relPath);
				deletedFiles.push(relPath);
			}
		}

		this.snapshots.splice(idx, 1);
		return { restoredFiles, deletedFiles };
	}

	public async restoreRun(
		runId: string,
		host: SnapshotRestoreHost
	): Promise<{ restoredFiles: string[]; deletedFiles: string[]; stepsReverted: number }> {
		const runSnaps = this.snapshots.filter(s => s.runId === runId).reverse();
		const restoredSet = new Set<string>();
		const deletedSet = new Set<string>();
		let stepsReverted = 0;

		for (const snap of runSnaps) {
			if (Object.keys(snap.files).length === 0) {
				continue;
			}
			const res = await this.restoreSnapshot(snap.id, host);
			stepsReverted += 1;
			for (const f of res.restoredFiles) {
				restoredSet.add(f);
			}
			for (const f of res.deletedFiles) {
				deletedSet.add(f);
			}
		}

		this.snapshots = this.snapshots.filter(s => s.runId !== runId);
		return {
			restoredFiles: Array.from(restoredSet),
			deletedFiles: Array.from(deletedSet),
			stepsReverted
		};
	}
}
