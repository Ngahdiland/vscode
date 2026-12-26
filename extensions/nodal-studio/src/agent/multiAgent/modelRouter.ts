/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { getSharedRunLog, NodalRunLog } from '../runLog';
import { AgentRole } from './messageBus';

export type DirectProviderId = 'gemini' | 'mistral' | 'groq' | 'openrouter' | 'nvidia';

export type ProviderErrorClass =
	| 'permanent'
	| 'rate_limit'
	| 'request_too_large'
	| 'malformed_request'
	| 'transient';

export class ProviderApiError extends Error {
	public readonly errorClass: ProviderErrorClass;
	public readonly httpStatus?: number;
	public readonly provider: DirectProviderId;
	public readonly model: string;

	constructor(params: {
		message: string;
		errorClass: ProviderErrorClass;
		httpStatus?: number;
		provider: DirectProviderId;
		model: string;
	}) {
		super(params.message);
		this.name = 'ProviderApiError';
		this.errorClass = params.errorClass;
		this.httpStatus = params.httpStatus;
		this.provider = params.provider;
		this.model = params.model;
	}
}

export function classifyProviderError(httpStatus: number | undefined, message: string): ProviderErrorClass {
	const lower = (message || '').toLowerCase();
	if (httpStatus === 413 || lower.includes('request too large') || lower.includes('context length exceeded')) {
		return 'request_too_large';
	}
	if (httpStatus === 401 || httpStatus === 402 || httpStatus === 403 || httpStatus === 404 || lower.includes('model not found')) {
		return 'permanent';
	}
	if (httpStatus === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
		return 'rate_limit';
	}
	if (httpStatus === 400) {
		return 'malformed_request';
	}
	return 'transient';
}

export function formatActionableProviderError(label: string, errorClass: ProviderErrorClass): string {
	switch (errorClass) {
		case 'permanent':
			return `${label} [permanent]: Model unavailable on Nodal Cloud gateway.`;
		case 'rate_limit':
			return `${label} [rate_limit]: Rate limit reached — please wait a moment.`;
		case 'request_too_large':
			return `${label} [request_too_large]: Request exceeds context cap — shorten the prompt.`;
		case 'malformed_request':
			return `${label} [malformed_request]: Request rejected (HTTP 400).`;
		default:
			return `${label} [transient]: Temporary network or gateway error — retry shortly.`;
	}
}

export type ConfigProviderName = 'google' | 'gemini' | 'nvidia' | 'groq' | 'openrouter' | 'mistral';

export interface RoleModelEntry {
	readonly provider: ConfigProviderName;
	readonly model: string;
	readonly sizeB?: number;
	readonly standby?: boolean;
	readonly note?: string;
}

export interface ModelsRouterConfig {
	readonly roles: Record<AgentRole, RoleModelEntry[]>;
	readonly minimumModelSize: string;
	readonly fallbackOn: string[];
	readonly providerTpmCaps?: Partial<Record<ConfigProviderName, number>>;
	readonly providerDailyCaps?: Partial<Record<ConfigProviderName, number>>;
}

export interface ProviderUsageStats {
	requestsToday: number;
	tokensToday: number;
	dayKey: string;
	lastError?: string;
	lastSuccessAt?: number;
}

export interface ResolvedCandidate {
	readonly provider: DirectProviderId;
	readonly configProvider: ConfigProviderName;
	readonly model: string;
	readonly sizeB?: number;
}

export type RoleCallExecutor<T> = (candidate: ResolvedCandidate) => Promise<{ result: T; tokensUsed?: number }>;

const STRICT_MIN_SIZE_ROLES = new Set<AgentRole>(['orchestrator', 'ui', 'backend', 'reviewer']);

export function normalizeProviderName(p: ConfigProviderName): DirectProviderId {
	return p === 'google' ? 'gemini' : p;
}

export function parseMinSizeB(spec: string): number {
	const match = (spec || '').trim().match(/^(\d+(?:\.\d+)?)\s*b?$/i);
	return match ? Number(match[1]) : 10;
}

export function inferModelSizeB(modelId: string, explicitSizeB?: number): number | undefined {
	if (typeof explicitSizeB === 'number' && explicitSizeB > 0) {
		return explicitSizeB;
	}
	const match = modelId.match(/(?:^|[-/_:])(\d+(?:\.\d+)?)b(?:$|[-/_:])/i);
	return match ? Number(match[1]) : undefined;
}

function todayKey(): string {
	return new Date().toISOString().slice(0, 10);
}

/**
 * Stage 5 Per-Role Model Router:
 * - Reads per-role priority lists from models.config.json (no rebuild needed to edit).
 * - Enforces minimumModelSize (10B) for orchestrator, ui, backend, reviewer.
 * - Tracks per-provider daily usage and demotes near-cap providers to the end.
 * - Pins a model per taskId so retries stay on the same model unless it fails.
 * - Falls back on HTTP 429, timeout, empty response, or schema_invalid_twice.
 * - Logs every call to NodalRunLog as role, taskId, provider, model, status, reason.
 */
export class NodalModelRouter {
	private config: ModelsRouterConfig;
	private readonly usage = new Map<DirectProviderId, ProviderUsageStats>();
	private readonly pinnedByTask = new Map<string, ResolvedCandidate>();
	private readonly schemaInvalidCounts = new Map<string, number>();
	private readonly sessionUnavailable = new Set<string>();
	private readonly runLog: NodalRunLog;
	private readonly configPath?: string;

	constructor(options?: { config?: ModelsRouterConfig; configPath?: string; runLog?: NodalRunLog }) {
		this.runLog = options?.runLog ?? getSharedRunLog();
		this.configPath = options?.configPath;
		this.config = options?.config ?? this.loadConfig(options?.configPath);
	}

	public reloadConfig(): void {
		if (this.configPath) {
			this.config = this.loadConfig(this.configPath);
		}
	}

	public getConfig(): ModelsRouterConfig {
		return this.config;
	}

	public getUsageSnapshot(): Record<string, ProviderUsageStats> {
		const out: Record<string, ProviderUsageStats> = {};
		for (const [k, v] of this.usage.entries()) {
			out[k] = { ...v };
		}
		return out;
	}

	public getUnverifiedModels(): Array<{ role: AgentRole; provider: ConfigProviderName; note?: string }> {
		const missing: Array<{ role: AgentRole; provider: ConfigProviderName; note?: string }> = [];
		for (const [role, entries] of Object.entries(this.config.roles) as Array<[AgentRole, RoleModelEntry[]]>) {
			for (const e of entries) {
				if (!e.model.trim()) {
					missing.push({ role, provider: e.provider, note: e.note });
				}
			}
		}
		return missing;
	}

	public getCandidatesForRole(role: AgentRole, availableProviders?: Set<DirectProviderId>): ResolvedCandidate[] {
		const entries = this.config.roles[role] ?? [];
		const minB = parseMinSizeB(this.config.minimumModelSize);
		const enforceMin = STRICT_MIN_SIZE_ROLES.has(role);

		const healthy: ResolvedCandidate[] = [];
		const nearCap: ResolvedCandidate[] = [];

		for (const entry of entries) {
			if (entry.standby || !entry.model.trim()) {
				continue;
			}
			const provider = normalizeProviderName(entry.provider);
			if (this.sessionUnavailable.has(`${provider}:${entry.model.trim()}`)) {
				continue;
			}
			if (availableProviders && !availableProviders.has(provider)) {
				continue;
			}
			const sizeB = inferModelSizeB(entry.model, entry.sizeB);
			if (enforceMin && typeof sizeB === 'number' && sizeB < minB) {
				continue;
			}
			const candidate: ResolvedCandidate = {
				provider,
				configProvider: entry.provider,
				model: entry.model.trim(),
				sizeB
			};
			if (this.isProviderNearCap(provider, entry.provider)) {
				nearCap.push(candidate);
			} else {
				healthy.push(candidate);
			}
		}

		return [...healthy, ...nearCap];
	}

	public recordSchemaInvalid(taskId: string, candidate: ResolvedCandidate): boolean {
		const key = `${taskId}:${candidate.provider}:${candidate.model}`;
		const count = (this.schemaInvalidCounts.get(key) ?? 0) + 1;
		this.schemaInvalidCounts.set(key, count);
		if (count >= 2) {
			this.pinnedByTask.delete(taskId);
			return true; // Trigger fallback
		}
		return false;
	}

	public clearTaskPin(taskId: string): void {
		this.pinnedByTask.delete(taskId);
	}

	public async executeWithFallback<T>(params: {
		role: AgentRole;
		taskId: string;
		estimatedTokens?: number;
		availableProviders?: Set<DirectProviderId>;
		run: RoleCallExecutor<T>;
	}): Promise<{ result: T; candidate: ResolvedCandidate }> {
		let candidates = this.getCandidatesForRole(params.role, params.availableProviders);
		if (candidates.length === 0) {
			throw new Error(`No eligible models configured for role "${params.role}".`);
		}

		// Pin model within a task unless it fails
		const pinned = this.pinnedByTask.get(params.taskId);
		if (pinned) {
			const pinnedIdx = candidates.findIndex(c => c.provider === pinned.provider && c.model === pinned.model);
			if (pinnedIdx > 0) {
				candidates = [candidates[pinnedIdx], ...candidates.slice(0, pinnedIdx), ...candidates.slice(pinnedIdx + 1)];
			}
		}

		const summaryLines: string[] = [];
		const skippedProviders = new Set<DirectProviderId>();

		for (let i = 0; i < candidates.length; i++) {
			const candidate = candidates[i];
			const hasNext = i < candidates.length - 1;

			if (skippedProviders.has(candidate.provider)) {
				summaryLines.push(formatActionableProviderError(`${candidate.provider}/${candidate.model}`, 'request_too_large'));
				continue;
			}

			// Size pre-check against editable providerTpmCaps
			const tpmCap = this.config.providerTpmCaps?.[candidate.configProvider] ?? this.config.providerTpmCaps?.[candidate.provider as ConfigProviderName];
			if (typeof params.estimatedTokens === 'number' && tpmCap && tpmCap > 0 && params.estimatedTokens > tpmCap) {
				skippedProviders.add(candidate.provider);
				this.runLog.logModelCall({
					role: params.role,
					taskId: params.taskId,
					provider: candidate.provider,
					model: candidate.model,
					status: hasNext ? 'fallback' : 'failed',
					reason: `request_too_large (estimated ~${params.estimatedTokens} > cap ${tpmCap})`
				});
				summaryLines.push(formatActionableProviderError(`${candidate.provider}/${candidate.model}`, 'request_too_large'));
				continue;
			}

			this.runLog.logModelCall({
				role: params.role,
				taskId: params.taskId,
				provider: candidate.provider,
				model: candidate.model,
				status: 'started'
			});

			try {
				const { result, tokensUsed } = await params.run(candidate);
				this.recordSuccess(candidate.provider, tokensUsed ?? 0);
				this.pinnedByTask.set(params.taskId, candidate);
				this.runLog.logModelCall({
					role: params.role,
					taskId: params.taskId,
					provider: candidate.provider,
					model: candidate.model,
					status: 'succeeded'
				});
				return { result, candidate };
			} catch (err) {
				const reason = err instanceof Error ? err.message : String(err);
				const errorClass: ProviderErrorClass = err instanceof ProviderApiError
					? err.errorClass
					: classifyProviderError(undefined, reason);

				if (errorClass === 'permanent') {
					this.sessionUnavailable.add(`${candidate.provider}:${candidate.model}`);
				} else if (errorClass === 'request_too_large' || errorClass === 'malformed_request') {
					skippedProviders.add(candidate.provider);
				}

				this.recordError(candidate.provider, reason);
				this.pinnedByTask.delete(params.taskId);
				this.runLog.logModelCall({
					role: params.role,
					taskId: params.taskId,
					provider: candidate.provider,
					model: candidate.model,
					status: hasNext ? 'fallback' : 'failed',
					reason: `${errorClass}: ${reason}`
				});
				summaryLines.push(formatActionableProviderError(`${candidate.provider}/${candidate.model}`, errorClass));
			}
		}

		throw new Error(`No model succeeded for role "${params.role}":\n- ${summaryLines.join('\n- ')}`);
	}

	private isProviderNearCap(provider: DirectProviderId, configProvider: ConfigProviderName): boolean {
		const stats = this.getOrInitUsage(provider);
		const cap = this.config.providerDailyCaps?.[configProvider] ?? this.config.providerDailyCaps?.[provider as ConfigProviderName];
		if (!cap || cap <= 0) {
			return false;
		}
		return stats.requestsToday >= Math.floor(cap * 0.9);
	}

	private getOrInitUsage(provider: DirectProviderId): ProviderUsageStats {
		const day = todayKey();
		const existing = this.usage.get(provider);
		if (existing && existing.dayKey === day) {
			return existing;
		}
		const fresh: ProviderUsageStats = { requestsToday: 0, tokensToday: 0, dayKey: day };
		this.usage.set(provider, fresh);
		return fresh;
	}

	private recordSuccess(provider: DirectProviderId, tokens: number): void {
		const stats = this.getOrInitUsage(provider);
		stats.requestsToday += 1;
		stats.tokensToday += Math.max(0, tokens);
		stats.lastSuccessAt = Date.now();
	}

	private recordError(provider: DirectProviderId, reason: string): void {
		const stats = this.getOrInitUsage(provider);
		stats.requestsToday += 1;
		stats.lastError = reason;
	}

	private loadConfig(explicitPath?: string): ModelsRouterConfig {
		const candidates = [
			explicitPath ?? '',
			path.resolve(__dirname, '..', '..', '..', 'models.config.json'),
			path.resolve(__dirname, '..', '..', '..', '..', '..', 'models.config.json')
		].filter(Boolean);

		for (const file of candidates) {
			try {
				if (fs.existsSync(file) && fs.statSync(file).isFile()) {
					return JSON.parse(fs.readFileSync(file, 'utf8')) as ModelsRouterConfig;
				}
			} catch {
				// Try next candidate
			}
		}
		throw new Error('models.config.json not found.');
	}
}
