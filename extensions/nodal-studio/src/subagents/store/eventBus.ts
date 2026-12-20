/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import {
	AgentEvent,
	AgentEventSchema,
	sanitizeValueForEvent
} from '../types';
import { RunStore } from './runStore';

export type EventListener = (event: AgentEvent) => void;
export type EventBatchListener = (events: readonly AgentEvent[]) => void;

export interface EventBusOptions {
	readonly runStore: RunStore;
	readonly batchIntervalMs?: number;
	readonly getKnownSecrets?: () => readonly string[];
}

/**
 * Typed EventBus (Sections 4.1, 10, 11.1).
 * - Sanitizes and validates every event with Zod.
 * - Persists to RunStore BEFORE emitting to subscribers.
 * - Streams batched events (default 50ms) to UI listeners to avoid thrash.
 */
export class EventBus {
	private readonly runStore: RunStore;
	private readonly batchIntervalMs: number;
	private readonly getKnownSecrets: () => readonly string[];
	private readonly immediateListeners = new Set<EventListener>();
	private readonly batchListeners = new Set<EventBatchListener>();
	private pendingBatch: AgentEvent[] = [];
	private batchTimer: ReturnType<typeof setTimeout> | null = null;
	private disposed = false;

	constructor(options: EventBusOptions) {
		this.runStore = options.runStore;
		this.batchIntervalMs = options.batchIntervalMs ?? 50;
		this.getKnownSecrets = options.getKnownSecrets ?? (() => []);
	}

	public onEvent(listener: EventListener): { dispose(): void } {
		this.immediateListeners.add(listener);
		return {
			dispose: () => {
				this.immediateListeners.delete(listener);
			}
		};
	}

	public onBatch(listener: EventBatchListener): { dispose(): void } {
		this.batchListeners.add(listener);
		return {
			dispose: () => {
				this.batchListeners.delete(listener);
			}
		};
	}

	public emit(rawEvent: AgentEvent): AgentEvent {
		if (this.disposed) {
			throw new Error('Cannot emit on a disposed EventBus.');
		}

		const sanitized = sanitizeValueForEvent(rawEvent, this.getKnownSecrets());
		const validated = AgentEventSchema.parse(sanitized);

		// Section 10: every event is persisted before it is emitted.
		this.runStore.appendEvent(validated);

		for (const listener of Array.from(this.immediateListeners)) {
			listener(validated);
		}

		this.pendingBatch.push(validated);
		if (this.batchIntervalMs <= 0) {
			this.flush();
		} else if (!this.batchTimer) {
			this.batchTimer = setTimeout(() => {
				this.batchTimer = null;
				this.flush();
			}, this.batchIntervalMs);
		}

		return validated;
	}

	public flush(): void {
		if (this.batchTimer) {
			clearTimeout(this.batchTimer);
			this.batchTimer = null;
		}
		if (this.pendingBatch.length === 0) {
			return;
		}
		const batch = this.pendingBatch;
		this.pendingBatch = [];
		for (const listener of Array.from(this.batchListeners)) {
			listener(batch);
		}
	}

	public dispose(): void {
		this.flush();
		this.disposed = true;
		this.immediateListeners.clear();
		this.batchListeners.clear();
	}
}
