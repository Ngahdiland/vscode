/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { SubagentCancellationToken } from '../types';

/**
 * App-wide concurrency semaphore across all active sessions (Section 6.2).
 * Prevents many simultaneous background chats from overwhelming the machine or API rate limits.
 */
export class AppConcurrencyPool {
	private inUse = 0;
	private maxSlots: number;
	private readonly waiters: Array<{
		resolve: (release: () => void) => void;
		reject: (err: Error) => void;
		cleanup: () => void;
	}> = [];

	constructor(maxSlots = 6) {
		this.maxSlots = Math.max(1, maxSlots);
	}

	public setMaxSlots(maxSlots: number): void {
		this.maxSlots = Math.max(1, maxSlots);
		this.drain();
	}

	public getActiveCount(): number {
		return this.inUse;
	}

	public getQueuedCount(): number {
		return this.waiters.length;
	}

	public async acquire(token: SubagentCancellationToken): Promise<() => void> {
		if (token.isCancellationRequested) {
			throw new Error('Cancelled while waiting for app-wide concurrency slot.');
		}
		if (this.inUse < this.maxSlots) {
			this.inUse += 1;
			return this.makeRelease();
		}

		return new Promise<() => void>((resolve, reject) => {
			const cancelSub = token.onCancellationRequested(() => {
				const idx = this.waiters.findIndex(w => w.resolve === resolve);
				if (idx >= 0) {
					this.waiters.splice(idx, 1);
				}
				cancelSub.dispose();
				reject(new Error('Cancelled while waiting for app-wide concurrency slot.'));
			});

			this.waiters.push({
				resolve,
				reject,
				cleanup: () => cancelSub.dispose()
			});
		});
	}

	private makeRelease(): () => void {
		let released = false;
		return () => {
			if (released) {
				return;
			}
			released = true;
			this.inUse = Math.max(0, this.inUse - 1);
			this.drain();
		};
	}

	private drain(): void {
		while (this.inUse < this.maxSlots && this.waiters.length > 0) {
			const next = this.waiters.shift()!;
			next.cleanup();
			this.inUse += 1;
			next.resolve(this.makeRelease());
		}
	}
}
