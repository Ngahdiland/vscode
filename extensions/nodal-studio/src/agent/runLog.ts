/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export type RunLogEntryKind = 'command' | 'process' | 'model' | 'task' | 'gate' | 'preview' | 'info';

export interface RunLogEntry {
	readonly id: string;
	readonly timestamp: string;
	readonly kind: RunLogEntryKind;
	readonly summary: string;
	readonly detail?: string;
	readonly exitCode?: number;
	readonly meta?: Record<string, unknown>;
}

export interface RunLogSink {
	appendLine(line: string): void;
}

const MAX_LOG_ENTRIES = 500;

/**
 * Structured run log backing the "Nodal Run Log" output channel and Summarizer evidence.
 * Never logs secrets.
 */
export class NodalRunLog {
	private readonly entries: RunLogEntry[] = [];
	private sink: RunLogSink | null = null;
	private counter = 0;

	public attachSink(sink: RunLogSink | null): void {
		this.sink = sink;
	}

	public log(
		kind: RunLogEntryKind,
		summary: string,
		options?: { detail?: string; exitCode?: number; meta?: Record<string, unknown> }
	): RunLogEntry {
		this.counter += 1;
		const entry: RunLogEntry = {
			id: `log_${this.counter}`,
			timestamp: new Date().toISOString(),
			kind,
			summary,
			detail: options?.detail,
			exitCode: options?.exitCode,
			meta: options?.meta
		};
		this.entries.push(entry);
		if (this.entries.length > MAX_LOG_ENTRIES) {
			this.entries.splice(0, this.entries.length - MAX_LOG_ENTRIES);
		}

		const exitSuffix = typeof entry.exitCode === 'number' ? ` [exit=${entry.exitCode}]` : '';
		this.sink?.appendLine(`[${entry.timestamp}] [${entry.kind.toUpperCase()}] ${entry.summary}${exitSuffix}`);
		if (entry.detail && entry.detail.trim()) {
			const trimmed = entry.detail.trim().split(/\r?\n/).slice(-40).join('\n');
			this.sink?.appendLine(trimmed);
		}
		return entry;
	}

	public logCommand(command: string, exitCode: number, output: string): RunLogEntry {
		return this.log('command', `$ ${command}`, { exitCode, detail: output });
	}

	public logModelCall(info: {
		role: string;
		taskId?: string;
		provider: string;
		model: string;
		status: 'started' | 'succeeded' | 'failed' | 'fallback';
		reason?: string;
	}): RunLogEntry {
		const safeReason = (info.reason || '').replace(/\r?\n/g, ' ').trim();
		const line = `[model] role=${info.role} task=${info.taskId ?? '-'} provider=${info.provider} model=${info.model} status=${info.status} reason=${safeReason}`;
		console.log(line);
		return this.log('model', line, { meta: info });
	}

	public getEntries(limit = 100): RunLogEntry[] {
		return this.entries.slice(-Math.max(1, limit));
	}

	public formatPlainText(limit = 80): string {
		return this.getEntries(limit)
			.map(e => {
				const exitStr = typeof e.exitCode === 'number' ? ` (exit ${e.exitCode})` : '';
				return `[${e.kind}] ${e.summary}${exitStr}`;
			})
			.join('\n');
	}

	public clear(): void {
		this.entries.length = 0;
	}
}

let sharedRunLog: NodalRunLog | null = null;

export function getSharedRunLog(): NodalRunLog {
	if (!sharedRunLog) {
		sharedRunLog = new NodalRunLog();
	}
	return sharedRunLog;
}
