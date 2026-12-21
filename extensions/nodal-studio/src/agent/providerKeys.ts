/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export type DirectProviderId = 'gemini' | 'mistral' | 'groq' | 'openrouter' | 'nvidia';

export const NODAL_AUTO_MODEL_ID = 'nodal';

export interface AutoRouteCandidate {
	readonly provider: DirectProviderId;
	readonly apiModelId: string;
	readonly label: string;
}

export function isNodalAutoModel(modelId: string | undefined): boolean {
	const m = (modelId || '').trim().toLowerCase();
	return !m || m === 'nodal' || m === 'auto' || m === 'nodal-auto';
}

export interface DirectProviderInfo {
	readonly id: DirectProviderId;
	readonly label: string;
	readonly envVars: readonly string[];
	readonly secretKey: string;
	readonly placeholder: string;
	readonly defaultModel: string;
}

export const DIRECT_PROVIDERS: readonly DirectProviderInfo[] = [
	{
		id: 'gemini',
		label: 'Google Gemini',
		envVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
		secretKey: 'nodal.apiKey.gemini',
		placeholder: 'AIza...',
		defaultModel: 'gemini-3.5-flash-lite'
	},
	{
		id: 'mistral',
		label: 'Mistral AI',
		envVars: ['MISTRAL_API_KEY'],
		secretKey: 'nodal.apiKey.mistral',
		placeholder: 'Your Mistral API key',
		defaultModel: 'mistral-large-latest'
	},
	{
		id: 'groq',
		label: 'Groq',
		envVars: ['GROQ_API_KEY'],
		secretKey: 'nodal.apiKey.groq',
		placeholder: 'gsk_...',
		defaultModel: 'groq/llama-3.1-8b-instant'
	},
	{
		id: 'openrouter',
		label: 'OpenRouter',
		envVars: ['OPENROUTER_API_KEY'],
		secretKey: 'nodal.apiKey.openrouter',
		placeholder: 'sk-or-v1-...',
		defaultModel: 'openrouter/free'
	},
	{
		id: 'nvidia',
		label: 'NVIDIA NIM',
		envVars: ['NVIDIA_API_KEY', 'NVIDIA_NIM_API_KEY'],
		secretKey: 'nodal.apiKey.nvidia',
		placeholder: 'nvapi-...',
		defaultModel: 'nvidia/moonshotai/kimi-k3.1-pro'
	}
] as const;

export const NODAL_AUTO_CANDIDATES: readonly AutoRouteCandidate[] = [
	{ provider: 'gemini', apiModelId: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
	{ provider: 'groq', apiModelId: 'openai/gpt-oss-20b', label: 'Groq GPT-OSS 20B' },
	{ provider: 'mistral', apiModelId: 'mistral-small-latest', label: 'Mistral Small' },
	{ provider: 'openrouter', apiModelId: 'openrouter/free', label: 'OpenRouter Free' }
] as const;

export interface ResolvedModelRoute {
	readonly provider: DirectProviderId;
	readonly apiModelId: string;
}

export type KeySource = 'secretStorage' | 'env' | 'envFile' | 'none';

export interface ProviderKeyStatus {
	readonly id: DirectProviderId;
	readonly label: string;
	readonly envVar: string;
	readonly configured: boolean;
	readonly source: KeySource;
}

/**
 * Maps a Nodal model ID to a direct provider and the upstream model ID expected by that API.
 */
export function resolveDirectModelRoute(modelId: string): ResolvedModelRoute | null {
	const trimmed = (modelId || '').trim();
	if (!trimmed) {
		return null;
	}
	const lower = trimmed.toLowerCase();

	if (lower.startsWith('gemini-')) {
		return { provider: 'gemini', apiModelId: trimmed };
	}
	if (
		lower.startsWith('mistral-') ||
		lower.startsWith('codestral-') ||
		lower.startsWith('devstral-') ||
		lower.startsWith('ministral-') ||
		lower.startsWith('pixtral-')
	) {
		return { provider: 'mistral', apiModelId: trimmed };
	}
	if (lower.startsWith('groq/')) {
		return { provider: 'groq', apiModelId: trimmed.slice('groq/'.length) };
	}
	if (lower.startsWith('openrouter/')) {
		return { provider: 'openrouter', apiModelId: trimmed.slice('openrouter/'.length) };
	}
	if (lower.startsWith('nvidia/')) {
		return { provider: 'nvidia', apiModelId: trimmed.slice('nvidia/'.length) };
	}

	return null;
}

/**
 * Parses a standard .env / .env.local file into key-value pairs.
 */
export function parseDotEnv(content: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
		const eqIdx = withoutExport.indexOf('=');
		if (eqIdx <= 0) {
			continue;
		}
		const key = withoutExport.slice(0, eqIdx).trim();
		let value = withoutExport.slice(eqIdx + 1).trim();
		if (
			(value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
			(value.startsWith("'") && value.endsWith("'") && value.length >= 2)
		) {
			value = value.slice(1, -1);
		}
		if (key && value) {
			out[key] = value;
		}
	}
	return out;
}

export class NodalProviderKeyManager implements vscode.Disposable {
	private readonly cachedSecretValues = new Map<DirectProviderId, string>();
	private readonly routeCooldownUntil = new Map<string, number>();
	private readonly sessionUnavailableModels = new Map<string, string>();
	private readonly validModelsByProvider = new Map<DirectProviderId, string[]>();
	private readonly validationErrorByProvider = new Map<DirectProviderId, string>();
	private readonly _onDidChange = new vscode.EventEmitter<void>();
	public readonly onDidChange = this._onDidChange.event;
	private readonly secretChangeSub?: vscode.Disposable;

	constructor(
		private readonly secrets?: vscode.SecretStorage,
		private readonly extensionPath?: string
	) {
		if (this.secrets) {
			this.secretChangeSub = this.secrets.onDidChange(e => {
				if (DIRECT_PROVIDERS.some(p => p.secretKey === e.key)) {
					void this.refreshCache();
				}
			});
			void this.refreshCache();
		}
	}

	public dispose(): void {
		this.secretChangeSub?.dispose();
		this._onDidChange.dispose();
	}

	public async refreshCache(): Promise<void> {
		if (!this.secrets) {
			return;
		}
		for (const info of DIRECT_PROVIDERS) {
			const val = (await this.secrets.get(info.secretKey))?.trim();
			if (val) {
				this.cachedSecretValues.set(info.id, val);
			} else {
				this.cachedSecretValues.delete(info.id);
			}
		}
		this._onDidChange.fire();
	}

	public async setKey(provider: DirectProviderId, rawKey: string): Promise<void> {
		const info = DIRECT_PROVIDERS.find(p => p.id === provider);
		if (!info || !this.secrets) {
			return;
		}
		const trimmed = rawKey.trim();
		if (!trimmed) {
			await this.deleteKey(provider);
			return;
		}
		await this.secrets.store(info.secretKey, trimmed);
		this.cachedSecretValues.set(provider, trimmed);
		this._onDidChange.fire();
	}

	public async deleteKey(provider: DirectProviderId): Promise<void> {
		const info = DIRECT_PROVIDERS.find(p => p.id === provider);
		if (!info || !this.secrets) {
			return;
		}
		await this.secrets.delete(info.secretKey);
		this.cachedSecretValues.delete(provider);
		this._onDidChange.fire();
	}

	private getCandidateEnvFiles(): string[] {
		const files: string[] = [];
		const workspaceRoot = vscode.workspace?.workspaceFolders?.[0]?.uri.fsPath;
		if (workspaceRoot) {
			files.push(path.join(workspaceRoot, '.env.local'));
			files.push(path.join(workspaceRoot, '.env'));
		}
		if (this.extensionPath) {
			files.push(path.join(this.extensionPath, '.env.local'));
			files.push(path.join(this.extensionPath, '.env'));
			const repoRoot = path.resolve(this.extensionPath, '..', '..');
			files.push(path.join(repoRoot, '.env.local'));
		}
		return Array.from(new Set(files));
	}

	private readEnvFileKey(envVars: readonly string[]): string | null {
		for (const filePath of this.getCandidateEnvFiles()) {
			try {
				if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
					continue;
				}
				const parsed = parseDotEnv(fs.readFileSync(filePath, 'utf8'));
				for (const envVar of envVars) {
					const val = parsed[envVar]?.trim();
					if (val) {
						return val;
					}
				}
			} catch {
				// Ignore unreadable env file
			}
		}
		return null;
	}

	public async resolveKey(provider: DirectProviderId): Promise<{ key: string; source: Exclude<KeySource, 'none'> } | null> {
		const info = DIRECT_PROVIDERS.find(p => p.id === provider);
		if (!info) {
			return null;
		}

		// 1. VS Code SecretStorage (encrypted OS keychain)
		if (this.secrets) {
			const stored = (await this.secrets.get(info.secretKey))?.trim();
			if (stored) {
				this.cachedSecretValues.set(provider, stored);
				return { key: stored, source: 'secretStorage' };
			}
		} else {
			const cached = this.cachedSecretValues.get(provider);
			if (cached) {
				return { key: cached, source: 'secretStorage' };
			}
		}

		// 2. Process environment variables
		for (const envVar of info.envVars) {
			const envVal = process.env[envVar]?.trim();
			if (envVal) {
				return { key: envVal, source: 'env' };
			}
		}

		// 3. Local gitignored .env.local / .env files
		const fileVal = this.readEnvFileKey(info.envVars);
		if (fileVal) {
			return { key: fileVal, source: 'envFile' };
		}

		return null;
	}

	public markModelUnavailableForSession(provider: DirectProviderId, apiModelId: string, reason: string): void {
		this.sessionUnavailableModels.set(`${provider}:${apiModelId}`, reason);
	}

	public isModelUnavailableForSession(provider: DirectProviderId, apiModelId: string): boolean {
		return this.sessionUnavailableModels.has(`${provider}:${apiModelId}`);
	}

	public getSessionUnavailableReason(provider: DirectProviderId, apiModelId: string): string | undefined {
		return this.sessionUnavailableModels.get(`${provider}:${apiModelId}`);
	}

	public getValidatedModelsSnapshot(): Record<string, { validIds: string[]; error?: string }> {
		const out: Record<string, { validIds: string[]; error?: string }> = {};
		for (const info of DIRECT_PROVIDERS) {
			const validIds = this.validModelsByProvider.get(info.id);
			const error = this.validationErrorByProvider.get(info.id);
			if (validIds || error) {
				out[info.id] = { validIds: validIds ? [...validIds] : [], error };
			}
		}
		return out;
	}

	/**
	 * Startup validation: calls each configured provider's list-models endpoint,
	 * stores the returned valid IDs for Settings, and marks any configured model
	 * not returned by the provider as unavailable for the session.
	 */
	public async validateConfiguredModelsOnStartup(): Promise<Record<string, { validIds: string[]; unavailable: string[]; error?: string }>> {
		const report: Record<string, { validIds: string[]; unavailable: string[]; error?: string }> = {};
		const providersToCheck: DirectProviderId[] = ['gemini', 'groq', 'openrouter', 'mistral'];

		await Promise.all(providersToCheck.map(async provider => {
			const resolved = await this.resolveKey(provider);
			if (!resolved?.key) {
				return;
			}
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 10_000);
			try {
				let ids: string[] = [];
				if (provider === 'gemini') {
					const resp = await fetch(
						`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(resolved.key)}`,
						{ method: 'GET', signal: controller.signal }
					);
					if (!resp.ok) {
						throw new Error(`HTTP ${resp.status}`);
					}
					const data = await resp.json() as { models?: Array<{ name?: string }> };
					ids = (data.models ?? [])
						.map(m => (m.name || '').replace(/^models\//, '').trim())
						.filter(Boolean);
				} else {
					const url = provider === 'groq'
						? 'https://api.groq.com/openai/v1/models'
						: provider === 'openrouter'
							? 'https://openrouter.ai/api/v1/models'
							: 'https://api.mistral.ai/v1/models';
					const resp = await fetch(url, {
						method: 'GET',
						headers: { 'Authorization': `Bearer ${resolved.key}` },
						signal: controller.signal
					});
					if (!resp.ok) {
						throw new Error(`HTTP ${resp.status}`);
					}
					const data = await resp.json() as { data?: Array<{ id?: string }> };
					ids = (data.data ?? [])
						.map(m => (m.id || '').trim())
						.filter(Boolean);
				}

				this.validModelsByProvider.set(provider, ids);
				this.validationErrorByProvider.delete(provider);
				const idSet = new Set(ids);
				const unavailable: string[] = [];
				for (const cand of NODAL_AUTO_CANDIDATES) {
					if (cand.provider !== provider) {
						continue;
					}
					// OpenRouter meta-router "openrouter/free" is a virtual alias not always listed in /models
					if (provider === 'openrouter' && cand.apiModelId === 'openrouter/free') {
						continue;
					}
					if (!idSet.has(cand.apiModelId)) {
						this.markModelUnavailableForSession(provider, cand.apiModelId, 'Not returned by provider list-models endpoint');
						unavailable.push(cand.apiModelId);
					}
				}
				report[provider] = { validIds: ids, unavailable };
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				this.validationErrorByProvider.set(provider, msg);
				report[provider] = { validIds: [], unavailable: [], error: msg };
			} finally {
				clearTimeout(timer);
			}
		}));

		this._onDidChange.fire();
		return report;
	}

	public markProviderFailed(provider: DirectProviderId, apiModelId?: string, cooldownMs = 60_000): void {
		const key = apiModelId ? `${provider}:${apiModelId}` : provider;
		this.routeCooldownUntil.set(key, Date.now() + cooldownMs);
	}

	public markProviderHealthy(provider: DirectProviderId, apiModelId?: string): void {
		const key = apiModelId ? `${provider}:${apiModelId}` : provider;
		this.routeCooldownUntil.delete(key);
		this.routeCooldownUntil.delete(provider);
	}

	/**
	 * Returns all configured direct providers ordered with healthy routes first
	 * and recently failed/rate-limited routes last as a fallback.
	 */
	public async getAvailableAutoRoutes(): Promise<Array<AutoRouteCandidate & { readonly apiKey: string }>> {
		const now = Date.now();
		const healthy: Array<AutoRouteCandidate & { readonly apiKey: string }> = [];
		const coolingDown: Array<{ item: AutoRouteCandidate & { readonly apiKey: string }; until: number }> = [];

		for (const candidate of NODAL_AUTO_CANDIDATES) {
			if (this.isModelUnavailableForSession(candidate.provider, candidate.apiModelId)) {
				continue;
			}
			const resolved = await this.resolveKey(candidate.provider);
			if (!resolved?.key) {
				continue;
			}
			// Never call an ID that was not returned by startup list-models validation
			const validated = this.validModelsByProvider.get(candidate.provider);
			if (
				validated &&
				validated.length > 0 &&
				!(candidate.provider === 'openrouter' && candidate.apiModelId === 'openrouter/free') &&
				!validated.includes(candidate.apiModelId)
			) {
				continue;
			}
			const item = { ...candidate, apiKey: resolved.key };
			const routeKey = `${candidate.provider}:${candidate.apiModelId}`;
			const until = Math.max(
				this.routeCooldownUntil.get(routeKey) ?? 0,
				this.routeCooldownUntil.get(candidate.provider) ?? 0
			);
			if (until > now) {
				coolingDown.push({ item, until });
			} else {
				healthy.push(item);
			}
		}

		coolingDown.sort((a, b) => a.until - b.until);
		return [...healthy, ...coolingDown.map(c => c.item)];
	}

	public async hasKeyForModel(modelId: string): Promise<boolean> {
		if (isNodalAutoModel(modelId)) {
			const routes = await this.getAvailableAutoRoutes();
			return routes.length > 0;
		}
		const route = resolveDirectModelRoute(modelId);
		if (!route) {
			return false;
		}
		const resolved = await this.resolveKey(route.provider);
		return Boolean(resolved?.key);
	}

	public async getStatus(): Promise<ProviderKeyStatus[]> {
		const statuses: ProviderKeyStatus[] = [];
		for (const info of DIRECT_PROVIDERS) {
			const resolved = await this.resolveKey(info.id);
			statuses.push({
				id: info.id,
				label: info.label,
				envVar: info.envVars[0],
				configured: Boolean(resolved),
				source: resolved?.source ?? 'none'
			});
		}
		return statuses;
	}

	/**
	 * Synchronous list of all currently known API keys so ModelGateway/EventBus
	 * SecretRedactor can guarantee they never leak into logs or outbound prompts.
	 */
	public getKnownSecrets(): string[] {
		const secrets = new Set<string>();
		for (const val of this.cachedSecretValues.values()) {
			if (val) {
				secrets.add(val);
			}
		}
		for (const info of DIRECT_PROVIDERS) {
			for (const envVar of info.envVars) {
				const envVal = process.env[envVar]?.trim();
				if (envVal) {
					secrets.add(envVal);
				}
			}
			const fileVal = this.readEnvFileKey(info.envVars);
			if (fileVal) {
				secrets.add(fileVal);
			}
		}
		return Array.from(secrets);
	}

	public async promptSetKey(provider?: DirectProviderId): Promise<void> {
		let target = provider;
		if (!target) {
			const statuses = await this.getStatus();
			const picked = await vscode.window.showQuickPick(
				statuses.map(s => ({
					label: s.label,
					description: s.configured ? `Configured (${s.source})` : 'Not set',
					detail: `Env var: ${s.envVar}`,
					id: s.id
				})),
				{
					title: 'Nodal: Set Provider API Key',
					placeHolder: 'Choose an AI provider to configure securely in VS Code SecretStorage'
				}
			);
			if (!picked) {
				return;
			}
			target = picked.id;
		}

		const info = DIRECT_PROVIDERS.find(p => p.id === target);
		if (!info) {
			return;
		}

		const entered = await vscode.window.showInputBox({
			title: `Set ${info.label} API Key`,
			prompt: `Stored encrypted in VS Code SecretStorage (leave empty to clear).`,
			placeHolder: info.placeholder,
			password: true,
			ignoreFocusOut: true
		});

		if (entered === undefined) {
			return;
		}

		if (!entered.trim()) {
			await this.deleteKey(info.id);
			void vscode.window.showInformationMessage(`Cleared ${info.label} API key from SecretStorage.`);
			return;
		}

		await this.setKey(info.id, entered);
		void vscode.window.showInformationMessage(`Saved ${info.label} API key securely in VS Code SecretStorage.`);
	}
}

let activeKeyManager: NodalProviderKeyManager | null = null;

export function registerProviderKeyManager(manager: NodalProviderKeyManager): void {
	activeKeyManager = manager;
}

export function getProviderKeyManager(): NodalProviderKeyManager | null {
	return activeKeyManager;
}
