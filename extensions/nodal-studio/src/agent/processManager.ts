/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, spawn, execSync } from 'child_process';
import { getSharedRunLog, NodalRunLog } from './runLog';

export interface ManagedProcessInfo {
	readonly processId: string;
	readonly command: string;
	readonly cwd: string;
	readonly pid?: number;
	readonly running: boolean;
	readonly exitCode: number | null;
	readonly ready: boolean;
	readonly url?: string;
	readonly output: string;
}

interface InternalProcess {
	readonly processId: string;
	readonly command: string;
	readonly cwd: string;
	readonly child: ChildProcess;
	readonly lines: string[];
	running: boolean;
	exitCode: number | null;
	url?: string;
	ready: boolean;
}

const MAX_BUFFER_LINES = 400;
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d+(?:\/[^\s)]*)?/i;
const READY_RE = /\b(ready in|started server|local:|listening on|compiled successfully|server running)\b/i;

export function tailLines(text: string, maxLines = 200): string {
	const lines = text.replace(/\r\n/g, '\n').split('\n');
	if (lines.length <= maxLines) {
		return lines.join('\n').trim();
	}
	return lines.slice(-maxLines).join('\n').trim();
}

/**
 * Stage 2 Background Process Manager:
 * Powers start_process, read_process_output, and stop_process for dev servers.
 * Always runs with stdin closed and CI=1 so nothing blocks waiting for interactive input.
 */
export class NodalProcessManager {
	private readonly processes = new Map<string, InternalProcess>();
	private readonly runLog: NodalRunLog;
	private seq = 0;

	constructor(runLog?: NodalRunLog) {
		this.runLog = runLog ?? getSharedRunLog();
	}

	public async startProcess(
		command: string,
		cwd: string,
		options?: { readyTimeoutMs?: number; env?: NodeJS.ProcessEnv }
	): Promise<ManagedProcessInfo> {
		const readyTimeoutMs = options?.readyTimeoutMs ?? 25_000;
		this.seq += 1;
		const processId = `proc_${Date.now().toString(36)}_${this.seq}`;

		const child = spawn(command, {
			cwd,
			shell: true,
			stdio: ['ignore', 'pipe', 'pipe'],
			env: options?.env ?? { ...process.env, CI: '1', FORCE_COLOR: '0' }
		});

		const record: InternalProcess = {
			processId,
			command,
			cwd,
			child,
			lines: [],
			running: true,
			exitCode: null,
			ready: false
		};
		this.processes.set(processId, record);

		const appendChunk = (chunk: Buffer | string) => {
			const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
			for (const line of text.split('\n')) {
				if (!line) {
					continue;
				}
				record.lines.push(line);
				if (record.lines.length > MAX_BUFFER_LINES) {
					record.lines.shift();
				}
				const urlMatch = line.match(URL_RE);
				if (urlMatch && !record.url) {
					record.url = urlMatch[0].replace('0.0.0.0', '127.0.0.1');
				}
				if (READY_RE.test(line) || record.url) {
					record.ready = true;
				}
			}
		};

		child.stdout?.on('data', appendChunk);
		child.stderr?.on('data', appendChunk);

		await new Promise<void>(resolve => {
			let settled = false;
			const finish = () => {
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					resolve();
				}
			};
			const checkReady = () => {
				if (record.ready && record.url) {
					finish();
				}
			};
			child.stdout?.on('data', checkReady);
			child.stderr?.on('data', checkReady);
			child.on('exit', code => {
				record.running = false;
				record.exitCode = code ?? 1;
				this.runLog.log('process', `Process ${processId} exited: ${command}`, {
					exitCode: record.exitCode,
					detail: record.lines.slice(-40).join('\n')
				});
				finish();
			});
			child.on('error', err => {
				record.lines.push(`Process error: ${err.message}`);
				record.running = false;
				record.exitCode = 1;
				finish();
			});
			const timer = setTimeout(finish, readyTimeoutMs);
		});

		this.runLog.log('process', `Started ${processId}: ${command}${record.url ? ` (${record.url})` : ''}`, {
			exitCode: record.exitCode ?? undefined,
			detail: record.lines.slice(-30).join('\n')
		});

		return this.toInfo(record, 200);
	}

	public readProcessOutput(processId: string, maxLines = 200): ManagedProcessInfo | null {
		const record = this.processes.get(processId);
		if (!record) {
			return null;
		}
		return this.toInfo(record, maxLines);
	}

	public stopProcess(processId: string): { processId: string; stopped: boolean; message: string } {
		const record = this.processes.get(processId);
		if (!record) {
			return { processId, stopped: false, message: `Process "${processId}" not found.` };
		}
		if (record.running && record.child.pid) {
			this.killTree(record.child);
		}
		record.running = false;
		if (record.exitCode === null) {
			record.exitCode = 0;
		}
		this.runLog.log('process', `Stopped ${processId}: ${record.command}`);
		return { processId, stopped: true, message: `Stopped process ${processId}.` };
	}

	public stopAll(): void {
		for (const id of this.processes.keys()) {
			this.stopProcess(id);
		}
		this.processes.clear();
	}

	public listProcesses(): ManagedProcessInfo[] {
		return Array.from(this.processes.values()).map(p => this.toInfo(p, 50));
	}

	private killTree(child: ChildProcess): void {
		try {
			if (process.platform === 'win32' && child.pid) {
				execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore', timeout: 3000 });
			}
		} catch {
			// Fallback to direct kill
		}
		try {
			child.kill('SIGKILL');
		} catch {
			try {
				child.kill();
			} catch {
				// Already exited
			}
		}
		try {
			child.stdout?.destroy();
			child.stderr?.destroy();
			child.unref();
		} catch {
			// Ignore
		}
	}

	private toInfo(record: InternalProcess, maxLines: number): ManagedProcessInfo {
		return {
			processId: record.processId,
			command: record.command,
			cwd: record.cwd,
			pid: record.child.pid,
			running: record.running,
			exitCode: record.exitCode,
			ready: record.ready,
			url: record.url,
			output: record.lines.slice(-maxLines).join('\n')
		};
	}
}
