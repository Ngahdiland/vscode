/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
	AgentEvent,
	AgentEventSchema,
	DEFAULT_SUBAGENT_SETTINGS,
	Run,
	RunId,
	RunSchema,
	Session,
	SessionId,
	SessionSchema,
	SubagentSettings,
	SubagentSettingsSchema
} from '../types';

const MAX_FULL_RUNS_PER_SESSION = 20;

function sanitizeSegment(id: string): string {
	const cleaned = id.replace(/[^A-Za-z0-9_-]/g, '_');
	if (!cleaned) {
		throw new Error(`Invalid storage identifier: "${id}"`);
	}
	return cleaned;
}

/**
 * Atomic file write: write to a sibling temp file then rename into place.
 * Ensures crashes or kills mid-write never leave corrupted JSON on disk.
 */
function writeFileAtomicSync(targetPath: string, content: string): void {
	const dir = path.dirname(targetPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpName = `.${path.basename(targetPath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
	const tmpPath = path.join(dir, tmpName);
	try {
		fs.writeFileSync(tmpPath, content, { encoding: 'utf8', flag: 'w' });
		fs.renameSync(tmpPath, targetPath);
	} catch (err) {
		try {
			if (fs.existsSync(tmpPath)) {
				fs.unlinkSync(tmpPath);
			}
		} catch {
			// Ignore cleanup failure
		}
		throw err;
	}
}

export interface RunStoreOptions {
	readonly storageDir: string;
	readonly maxFullRunsPerSession?: number;
	readonly encryptionKey?: Buffer;
}

const ENC_PREFIX = 'enc:v1:';

function encryptText(plaintext: string, key: Buffer): string {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
	const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptText(payload: string, key: Buffer): string {
	if (!payload.startsWith(ENC_PREFIX)) {
		return payload;
	}
	const parts = payload.slice(ENC_PREFIX.length).split(':');
	if (parts.length !== 3) {
		throw new Error('Malformed encrypted RunStore payload.');
	}
	const iv = Buffer.from(parts[0], 'hex');
	const tag = Buffer.from(parts[1], 'hex');
	const data = Buffer.from(parts[2], 'hex');
	const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * Persistent JSON-per-session RunStore (Milestone S0-S6).
 * Stores sessions, run snapshots, settings, and append-only event logs per run.
 * Supports optional AES-256-GCM at-rest encryption (Section 12.8).
 */
export class RunStore {
	private readonly storageDir: string;
	private readonly runsDir: string;
	private readonly sessionsFile: string;
	private readonly settingsFile: string;
	private readonly maxFullRunsPerSession: number;
	private readonly encryptionKey?: Buffer;

	constructor(options: RunStoreOptions) {
		this.storageDir = path.resolve(options.storageDir);
		this.runsDir = path.join(this.storageDir, 'runs');
		this.sessionsFile = path.join(this.storageDir, 'sessions.json');
		this.settingsFile = path.join(this.storageDir, 'settings.json');
		this.maxFullRunsPerSession = options.maxFullRunsPerSession ?? MAX_FULL_RUNS_PER_SESSION;
		if (options.encryptionKey) {
			if (options.encryptionKey.length !== 32) {
				throw new Error('RunStore encryptionKey must be a 32-byte Buffer for AES-256-GCM.');
			}
			this.encryptionKey = options.encryptionKey;
		}
		fs.mkdirSync(this.runsDir, { recursive: true });
	}

	private encodeForDisk(plaintext: string): string {
		return this.encryptionKey ? encryptText(plaintext, this.encryptionKey) : plaintext;
	}

	private decodeFromDisk(raw: string): string {
		return this.encryptionKey ? decryptText(raw.trim(), this.encryptionKey) : raw;
	}

	private getRunDir(runId: RunId): string {
		return path.join(this.runsDir, sanitizeSegment(runId));
	}

	private getRunSnapshotPath(runId: RunId): string {
		return path.join(this.getRunDir(runId), 'run.json');
	}

	private getRunEventsPath(runId: RunId): string {
		return path.join(this.getRunDir(runId), 'events.jsonl');
	}

	public loadSettings(): SubagentSettings {
		if (!fs.existsSync(this.settingsFile)) {
			return { ...DEFAULT_SUBAGENT_SETTINGS };
		}
		try {
			const raw = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) as unknown;
			return SubagentSettingsSchema.parse(raw);
		} catch {
			return { ...DEFAULT_SUBAGENT_SETTINGS };
		}
	}

	public saveSettings(settings: SubagentSettings): void {
		const validated = SubagentSettingsSchema.parse(settings);
		writeFileAtomicSync(this.settingsFile, JSON.stringify(validated, null, 2));
	}

	public loadSessions(): Session[] {
		if (!fs.existsSync(this.sessionsFile)) {
			return [];
		}
		try {
			const raw = JSON.parse(fs.readFileSync(this.sessionsFile, 'utf8')) as unknown;
			if (!Array.isArray(raw)) {
				return [];
			}
			const sessions: Session[] = [];
			for (const entry of raw) {
				const parsed = SessionSchema.safeParse(entry);
				if (parsed.success) {
					sessions.push(parsed.data);
				}
			}
			return sessions;
		} catch {
			return [];
		}
	}

	public saveSessions(sessions: readonly Session[]): void {
		const validated = sessions.map(s => SessionSchema.parse(s));
		writeFileAtomicSync(this.sessionsFile, JSON.stringify(validated, null, 2));
	}

	public saveSession(session: Session): void {
		const validated = SessionSchema.parse(session);
		const sessions = this.loadSessions();
		const idx = sessions.findIndex(s => s.id === validated.id);
		if (idx >= 0) {
			sessions[idx] = validated;
		} else {
			sessions.push(validated);
		}
		this.saveSessions(sessions);
		this.enforceRetention(validated);
	}

	public deleteSession(sessionId: SessionId): void {
		const sessions = this.loadSessions();
		const target = sessions.find(s => s.id === sessionId);
		const remaining = sessions.filter(s => s.id !== sessionId);
		this.saveSessions(remaining);

		if (target) {
			for (const runId of target.runIds) {
				const dir = this.getRunDir(runId);
				if (fs.existsSync(dir)) {
					fs.rmSync(dir, { recursive: true, force: true });
				}
			}
		}
	}

	public saveRun(run: Run): void {
		const validated = RunSchema.parse(run);
		writeFileAtomicSync(this.getRunSnapshotPath(validated.id), this.encodeForDisk(JSON.stringify(validated, null, 2)));
	}

	public loadRun(runId: RunId): Run | undefined {
		const snapshotPath = this.getRunSnapshotPath(runId);
		if (!fs.existsSync(snapshotPath)) {
			return undefined;
		}
		try {
			const decoded = this.decodeFromDisk(fs.readFileSync(snapshotPath, 'utf8'));
			const raw = JSON.parse(decoded) as unknown;
			const parsed = RunSchema.safeParse(raw);
			return parsed.success ? parsed.data : undefined;
		} catch {
			return undefined;
		}
	}

	public loadAllRuns(): Run[] {
		if (!fs.existsSync(this.runsDir)) {
			return [];
		}
		const runs: Run[] = [];
		for (const entry of fs.readdirSync(this.runsDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) {
				continue;
			}
			const snapshotPath = path.join(this.runsDir, entry.name, 'run.json');
			if (!fs.existsSync(snapshotPath)) {
				continue;
			}
			try {
				const decoded = this.decodeFromDisk(fs.readFileSync(snapshotPath, 'utf8'));
				const raw = JSON.parse(decoded) as unknown;
				const parsed = RunSchema.safeParse(raw);
				if (parsed.success) {
					runs.push(parsed.data);
				}
			} catch {
				// Skip unreadable run snapshot
			}
		}
		return runs.sort((a, b) => a.createdAt - b.createdAt);
	}

	public appendEvent(event: AgentEvent): void {
		const validated = AgentEventSchema.parse(event);
		const runDir = this.getRunDir(validated.runId);
		fs.mkdirSync(runDir, { recursive: true });
		const eventsPath = this.getRunEventsPath(validated.runId);
		fs.appendFileSync(eventsPath, `${this.encodeForDisk(JSON.stringify(validated))}\n`, 'utf8');
	}

	public loadRunEvents(runId: RunId): AgentEvent[] {
		const eventsPath = this.getRunEventsPath(runId);
		if (!fs.existsSync(eventsPath)) {
			return [];
		}
		const lines = fs.readFileSync(eventsPath, 'utf8').split('\n');
		const events: AgentEvent[] = [];
		for (const rawLine of lines) {
			const line = rawLine.trim();
			if (!line) {
				continue;
			}
			try {
				const decoded = this.decodeFromDisk(line);
				const parsed = AgentEventSchema.safeParse(JSON.parse(decoded));
				if (parsed.success) {
					events.push(parsed.data);
				}
			} catch {
				// Ignore partial/corrupted trailing line after abrupt power loss
			}
		}
		return events;
	}

	/**
	 * Crash recovery on startup (Section 10):
	 * Any Run found in `running` state is marked `paused` with "interrupted by app close".
	 */
	public recoverInterruptedRuns(): Run[] {
		const recovered: Run[] = [];
		for (const run of this.loadAllRuns()) {
			if (run.status === 'running') {
				const updatedTasks = { ...run.tasks };
				for (const [taskId, task] of Object.entries(updatedTasks)) {
					if (task.status === 'running') {
						updatedTasks[taskId] = { ...task, status: 'ready' };
					}
				}
				const pausedRun: Run = {
					...run,
					status: 'paused',
					pauseReason: 'interrupted by app close',
					tasks: updatedTasks
				};
				this.saveRun(pausedRun);
				this.appendEvent({
					type: 'run.status',
					runId: pausedRun.id,
					status: 'paused',
					reason: 'interrupted by app close',
					at: Date.now()
				});
				recovered.push(pausedRun);
			}
		}
		return recovered;
	}

	/**
	 * Retention (Section 10): keep the last N runs per session in full;
	 * compact older runs by clearing their verbose event log while preserving run.json summary.
	 */
	private enforceRetention(session: Session): void {
		if (session.runIds.length <= this.maxFullRunsPerSession) {
			return;
		}
		const toCompact = session.runIds.slice(0, session.runIds.length - this.maxFullRunsPerSession);
		for (const runId of toCompact) {
			const eventsPath = this.getRunEventsPath(runId);
			if (fs.existsSync(eventsPath)) {
				try {
					fs.unlinkSync(eventsPath);
				} catch {
					// Ignore compaction cleanup error
				}
			}
		}
	}
}
