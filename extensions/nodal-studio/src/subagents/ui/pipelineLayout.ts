/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { Task, TaskId } from '../types';

export interface PipelineColumn {
	readonly depth: number;
	readonly taskIds: TaskId[];
}

/**
 * Groups tasks into left-to-right topological columns for the Overview Pipeline DAG Board.
 * Independent tasks (e.g. UI and Backend) share the same column; downstream tasks (e.g. Tester)
 * appear in the column strictly to the right of their deepest dependency.
 */
export function computePipelineLayers(
	tasks: Record<TaskId, Task>,
	taskOrder: readonly TaskId[]
): PipelineColumn[] {
	const ids = taskOrder.length > 0 ? taskOrder : Object.keys(tasks);
	const memo = new Map<TaskId, number>();
	const visiting = new Set<TaskId>();

	const layerOf = (id: TaskId): number => {
		if (memo.has(id)) {
			return memo.get(id)!;
		}
		if (visiting.has(id)) {
			return 0;
		}
		visiting.add(id);
		const t = tasks[id];
		let depth = 0;
		if (t) {
			for (const dep of t.dependsOn) {
				if (tasks[dep]) {
					depth = Math.max(depth, 1 + layerOf(dep));
				}
			}
		}
		visiting.delete(id);
		memo.set(id, depth);
		return depth;
	};

	const byDepth = new Map<number, TaskId[]>();
	for (const id of ids) {
		if (!tasks[id]) {
			continue;
		}
		const d = layerOf(id);
		const arr = byDepth.get(d) ?? [];
		arr.push(id);
		byDepth.set(d, arr);
	}

	return Array.from(byDepth.entries())
		.sort((a, b) => a[0] - b[0])
		.map(([depth, taskIds]) => ({ depth, taskIds }));
}
