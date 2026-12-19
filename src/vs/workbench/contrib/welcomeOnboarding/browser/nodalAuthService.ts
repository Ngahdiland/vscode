/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { isNative } from '../../../../base/common/platform.js';
import { URI } from '../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IProductService } from '../../../../platform/product/common/productService.js';
import { ISecretStorageService } from '../../../../platform/secrets/common/secrets.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IOpenURLOptions, IURLHandler, IURLService } from '../../../../platform/url/common/url.js';

export const NODAL_SESSION_SECRET_KEY = 'nodal.supabase.session';
export const NODAL_SETUP_COMPLETED_STORAGE_KEY = 'nodal.setupCompleted.v2';
const PENDING_PKCE_STORAGE_KEY = 'nodal.supabase.pendingPkce';

export type NodalAuthProvider = 'github' | 'email';

export interface NodalAuthUser {
	readonly id: string;
	readonly email?: string;
	readonly name?: string;
	readonly avatarUrl?: string;
	readonly provider: NodalAuthProvider;
}

export interface NodalAuthSession {
	readonly accessToken: string;
	readonly refreshToken: string;
	readonly expiresAt: number; // unix epoch ms
	readonly user: NodalAuthUser;
}

export interface NodalSupabaseConfig {
	readonly url: string;
	readonly anonKey: string;
}

export interface NodalAuthResult {
	readonly ok: boolean;
	readonly session?: NodalAuthSession;
	readonly needsEmailConfirmation?: boolean;
	readonly error?: string;
}

export interface INodalAuthService {
	readonly _serviceBrand: undefined;
	readonly onDidChangeSession: Event<NodalAuthSession | undefined>;
	readonly onDidOAuthStatusChange: Event<{ readonly status: 'idle' | 'waiting' | 'success' | 'cancelled' | 'error'; readonly message?: string }>;
	readonly currentSession: NodalAuthSession | undefined;
	readonly isAuthenticated: boolean;
	readonly isSetupCompleted: boolean;
	readonly expiredMessage: string | undefined;

	initialize(): Promise<void>;
	getSupabaseConfig(): NodalSupabaseConfig | undefined;
	markSetupCompleted(completed: boolean): void;
	startGitHubLogin(): Promise<{ readonly ok: boolean; readonly authUrl?: string; readonly error?: string }>;
	cancelPendingLogin(): void;
	signInWithEmail(email: string, password: string): Promise<NodalAuthResult>;
	signUpWithEmail(email: string, password: string, displayName?: string): Promise<NodalAuthResult>;
	logout(): Promise<void>;
	syncProfileToMongoBackend(preferences?: Record<string, unknown>): Promise<void>;
}

export const INodalAuthService = createDecorator<INodalAuthService>('nodalAuthService');

interface IPendingPkceState {
	readonly verifier: string;
	readonly redirectTo: string;
	readonly startedAt: number;
}

interface ISupabaseTokenResponse {
	readonly access_token?: string;
	readonly refresh_token?: string;
	readonly expires_in?: number;
	readonly expires_at?: number;
	readonly user?: {
		readonly id?: string;
		readonly email?: string;
		readonly user_metadata?: {
			readonly full_name?: string;
			readonly name?: string;
			readonly user_name?: string;
			readonly avatar_url?: string;
		};
		readonly app_metadata?: {
			readonly provider?: string;
		};
	};
	readonly error?: string;
	readonly error_description?: string;
	readonly msg?: string;
	readonly message?: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
	const randomBytes = new Uint8Array(48);
	globalThis.crypto.getRandomValues(randomBytes);
	const verifier = base64UrlEncode(randomBytes);
	const data = new TextEncoder().encode(verifier);
	const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
	const challenge = base64UrlEncode(new Uint8Array(digest));
	return { verifier, challenge };
}

function parseSupabaseError(payload: ISupabaseTokenResponse | undefined, status: number): string {
	const raw = payload?.error_description || payload?.msg || payload?.message || payload?.error;
	if (raw && typeof raw === 'string') {
		return raw;
	}
	if (status === 400 || status === 401) {
		return 'Invalid email or password.';
	}
	return `Authentication request failed (HTTP ${status}).`;
}

function buildSessionFromResponse(data: ISupabaseTokenResponse, fallbackProvider: NodalAuthProvider): NodalAuthSession | undefined {
	if (!data.access_token) {
		return undefined;
	}
	const expiresAt = typeof data.expires_at === 'number'
		? data.expires_at * 1000
		: Date.now() + ((typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000);
	const providerRaw = data.user?.app_metadata?.provider;
	const provider: NodalAuthProvider = providerRaw === 'email' || fallbackProvider === 'email' ? 'email' : 'github';
	const meta = data.user?.user_metadata;
	return {
		accessToken: data.access_token,
		refreshToken: data.refresh_token ?? '',
		expiresAt,
		user: {
			id: data.user?.id ?? 'unknown',
			email: data.user?.email,
			name: meta?.full_name || meta?.name || meta?.user_name || data.user?.email?.split('@')[0],
			avatarUrl: meta?.avatar_url,
			provider,
		},
	};
}

export class NodalAuthService extends Disposable implements INodalAuthService, IURLHandler {
	declare readonly _serviceBrand: undefined;

	private readonly _onDidChangeSession = this._register(new Emitter<NodalAuthSession | undefined>());
	readonly onDidChangeSession: Event<NodalAuthSession | undefined> = this._onDidChangeSession.event;

	private readonly _onDidOAuthStatusChange = this._register(new Emitter<{ readonly status: 'idle' | 'waiting' | 'success' | 'cancelled' | 'error'; readonly message?: string }>());
	readonly onDidOAuthStatusChange = this._onDidOAuthStatusChange.event;

	private _currentSession: NodalAuthSession | undefined;
	private _expiredMessage: string | undefined;
	private _initialized = false;
	private _pendingPkce: IPendingPkceState | undefined;

	constructor(
		@ISecretStorageService private readonly secretStorageService: ISecretStorageService,
		@IStorageService private readonly storageService: IStorageService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IProductService private readonly productService: IProductService,
		@IOpenerService private readonly openerService: IOpenerService,
		@IURLService urlService: IURLService,
		@ILogService private readonly logService: ILogService,
	) {
		super();
		this._register(urlService.registerHandler(this));
	}

	get currentSession(): NodalAuthSession | undefined {
		return this._currentSession;
	}

	get isAuthenticated(): boolean {
		return !!this._currentSession?.accessToken;
	}

	get isSetupCompleted(): boolean {
		return this.storageService.getBoolean(NODAL_SETUP_COMPLETED_STORAGE_KEY, StorageScope.APPLICATION, false);
	}

	get expiredMessage(): string | undefined {
		return this._expiredMessage;
	}

	markSetupCompleted(completed: boolean): void {
		if (completed) {
			this.storageService.store(NODAL_SETUP_COMPLETED_STORAGE_KEY, true, StorageScope.APPLICATION, StorageTarget.USER);
		} else {
			this.storageService.remove(NODAL_SETUP_COMPLETED_STORAGE_KEY, StorageScope.APPLICATION);
		}
	}

	getCloudApiUrl(): string {
		const configured = (this.configurationService.getValue<string>('nodal.cloud.apiUrl') ?? '').trim().replace(/\/+$/, '');
		return configured || 'https://nodal-web-app.vercel.app';
	}

	getSupabaseConfig(): NodalSupabaseConfig | undefined {
		const cfgUrl = (this.configurationService.getValue<string>('nodal.auth.supabaseUrl') ?? '').trim();
		const cfgKey = (this.configurationService.getValue<string>('nodal.auth.supabaseAnonKey') ?? '').trim();

		const productExtra = this.productService as unknown as {
			readonly nodalSupabaseUrl?: string;
			readonly nodalSupabaseAnonKey?: string;
		};
		const prodUrl = (productExtra.nodalSupabaseUrl ?? '').trim();
		const prodKey = (productExtra.nodalSupabaseAnonKey ?? '').trim();

		const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
		const envUrl = (procEnv?.['NODAL_SUPABASE_URL'] ?? '').trim();
		const envKey = (procEnv?.['NODAL_SUPABASE_ANON_KEY'] ?? '').trim();

		const url = (cfgUrl || prodUrl || envUrl).replace(/\/+$/, '');
		const anonKey = cfgKey || prodKey || envKey;

		if (!url || !anonKey) {
			return undefined;
		}
		return { url, anonKey };
	}

	async initialize(): Promise<void> {
		if (this._initialized) {
			return;
		}
		this._initialized = true;

		// Restore any pending PKCE state (important for browser-mode redirect returns)
		const storedPkce = this.storageService.get(PENDING_PKCE_STORAGE_KEY, StorageScope.APPLICATION);
		if (storedPkce) {
			try {
				const parsed = JSON.parse(storedPkce) as IPendingPkceState;
				if (parsed.verifier && Date.now() - parsed.startedAt < 15 * 60 * 1000) {
					this._pendingPkce = parsed;
				} else {
					this.clearPendingPkce();
				}
			} catch {
				this.clearPendingPkce();
			}
		}

		// In browser mode, handle Supabase OAuth redirect params in window.location
		if (!isNative && globalThis.location) {
			await this.handleBrowserReturnIfPresent();
		}

		if (this._currentSession) {
			return;
		}

		// Restore persisted session from Electron safeStorage (ISecretStorageService)
		let raw: string | undefined;
		try {
			raw = await this.secretStorageService.get(NODAL_SESSION_SECRET_KEY);
		} catch (err) {
			this.logService.warn('[NodalAuth] Failed to read session from secret storage:', err);
		}

		if (!raw) {
			return;
		}

		let parsed: NodalAuthSession;
		try {
			parsed = JSON.parse(raw) as NodalAuthSession;
		} catch {
			await this.clearStoredSession();
			return;
		}

		if (!parsed.accessToken) {
			await this.clearStoredSession();
			return;
		}

		// If token is expired or within 60s of expiry, try refreshing via Supabase
		if (parsed.expiresAt && parsed.expiresAt <= Date.now() + 60_000) {
			if (parsed.refreshToken) {
				const refreshed = await this.refreshSession(parsed.refreshToken, parsed.user.provider);
				if (refreshed) {
					return;
				}
			}
			this.logService.info('[NodalAuth] Stored session expired and could not be refreshed.');
			await this.clearStoredSession();
			this.markSetupCompleted(false);
			this._expiredMessage = 'Your session expired. Please sign in again.';
			return;
		}

		this._currentSession = parsed;
		this._onDidChangeSession.fire(parsed);
	}

	async startGitHubLogin(): Promise<{ readonly ok: boolean; readonly authUrl?: string; readonly error?: string }> {
		const config = this.getSupabaseConfig();
		const protocol = this.productService.urlProtocol || 'nodal';
		const redirectTo = isNative
			? `${protocol}://auth/callback`
			: `${globalThis.location.origin}${globalThis.location.pathname}`;

		try {
			let authUrl: string;
			if (config) {
				const { verifier, challenge } = await generatePkcePair();
				this._pendingPkce = { verifier, redirectTo, startedAt: Date.now() };
				this.storageService.store(PENDING_PKCE_STORAGE_KEY, JSON.stringify(this._pendingPkce), StorageScope.APPLICATION, StorageTarget.MACHINE);

				const params = new URLSearchParams({
					provider: 'github',
					redirect_to: redirectTo,
					code_challenge: challenge,
					code_challenge_method: 'S256',
				});
				authUrl = `${config.url}/auth/v1/authorize?${params.toString()}`;
			} else {
				const cloudUrl = this.getCloudApiUrl();
				authUrl = `${cloudUrl}/api/auth/oauth/github?redirect=${encodeURIComponent(redirectTo)}`;
			}

			this._onDidOAuthStatusChange.fire({ status: 'waiting', message: 'Waiting for GitHub sign-in in your browser...' });

			if (isNative) {
				await this.openerService.open(URI.parse(authUrl), {
					openExternal: true,
					allowContributedOpeners: false,
					skipValidation: true,
				});
			} else if (globalThis.location) {
				globalThis.location.assign(authUrl);
			}

			return { ok: true, authUrl };
		} catch (err) {
			this.clearPendingPkce();
			const msg = err instanceof Error ? err.message : 'Failed to start GitHub sign-in.';
			this._onDidOAuthStatusChange.fire({ status: 'error', message: msg });
			return { ok: false, error: msg };
		}
	}

	cancelPendingLogin(): void {
		this.clearPendingPkce();
		this._onDidOAuthStatusChange.fire({
			status: 'cancelled',
			message: 'Browser sign-in was cancelled. You can try again anytime.',
		});
	}

	async handleURL(uri: URI, _options?: IOpenURLOptions): Promise<boolean> {
		const isAuthCallback =
			(uri.authority === 'auth' && (uri.path === '/callback' || uri.path === '/callback/')) ||
			uri.path === '/auth/callback' ||
			uri.path === '/auth';

		if (!isAuthCallback) {
			return false;
		}

		this.logService.info('[NodalAuth] Received auth callback URI:', `${uri.scheme}://${uri.authority}${uri.path}`);

		const queryParams = new URLSearchParams(uri.query || '');
		const hashParams = new URLSearchParams((uri.fragment || '').replace(/^#/, ''));
		await this.processOAuthCallbackParams(queryParams, hashParams);
		return true;
	}

	async signInWithEmail(email: string, password: string): Promise<NodalAuthResult> {
		const config = this.getSupabaseConfig();
		if (!config) {
			return this.authenticateViaMongoCloud('login', email, password);
		}

		try {
			const res = await fetch(`${config.url}/auth/v1/token?grant_type=password`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'apikey': config.anonKey,
				},
				body: JSON.stringify({ email: email.trim(), password }),
			});
			const data = await res.json().catch(() => undefined) as ISupabaseTokenResponse | undefined;
			if (!res.ok) {
				return { ok: false, error: parseSupabaseError(data, res.status) };
			}
			const session = data ? buildSessionFromResponse(data, 'email') : undefined;
			if (!session) {
				return { ok: false, error: 'Sign-in succeeded but no session token was returned.' };
			}
			await this.persistSession(session);
			return { ok: true, session };
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error ? `Network error: ${err.message}` : 'Network error while signing in.',
			};
		}
	}

	async signUpWithEmail(email: string, password: string, displayName?: string): Promise<NodalAuthResult> {
		const config = this.getSupabaseConfig();
		if (!config) {
			return this.authenticateViaMongoCloud('register', email, password, displayName);
		}

		try {
			const body: Record<string, unknown> = { email: email.trim(), password };
			if (displayName && displayName.trim()) {
				body['data'] = { full_name: displayName.trim() };
			}
			const res = await fetch(`${config.url}/auth/v1/signup`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'apikey': config.anonKey,
				},
				body: JSON.stringify(body),
			});
			const data = await res.json().catch(() => undefined) as ISupabaseTokenResponse | undefined;
			if (!res.ok) {
				return { ok: false, error: parseSupabaseError(data, res.status) };
			}
			const session = data ? buildSessionFromResponse(data, 'email') : undefined;
			if (session) {
				await this.persistSession(session);
				return { ok: true, session };
			}
			// Supabase email confirmation enabled: user created, awaiting email confirmation
			return { ok: true, needsEmailConfirmation: true };
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error ? `Network error: ${err.message}` : 'Network error while creating account.',
			};
		}
	}

	private async authenticateViaMongoCloud(action: 'login' | 'register', email: string, password: string, displayName?: string): Promise<NodalAuthResult> {
		const cloudUrl = this.getCloudApiUrl();
		const protocol = this.productService.urlProtocol || 'nodal';
		try {
			const res = await fetch(`${cloudUrl}/api/auth/email`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action,
					email: email.trim(),
					password,
					name: displayName?.trim() || undefined,
					redirect: `${protocol}://auth/callback`,
				}),
			});
			const data = await res.json().catch(() => undefined) as {
				readonly ok?: boolean;
				readonly error?: string;
				readonly token?: string;
				readonly redirectUrl?: string;
				readonly user?: {
					readonly email?: string;
					readonly name?: string;
					readonly provider?: string;
				};
			} | undefined;
			if (!res.ok || !data?.ok) {
				return { ok: false, error: data?.error || `Authentication failed (HTTP ${res.status}).` };
			}

			let token = data.token ?? '';
			if (!token && data.redirectUrl) {
				try {
					const outer = new URL(data.redirectUrl);
					const inner = outer.searchParams.get('ide_redirect');
					if (inner) {
						token = new URL(inner).searchParams.get('token') ?? '';
					}
				} catch {
					// Ignore malformed redirect URL
				}
			}
			if (!token) {
				return { ok: false, error: 'Sign-in succeeded but no session token was returned.' };
			}

			const userEmail = data.user?.email || email.trim();
			const session: NodalAuthSession = {
				accessToken: token,
				refreshToken: '',
				expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
				user: {
					id: `email:${userEmail}`,
					email: userEmail,
					name: data.user?.name || displayName?.trim() || userEmail.split('@')[0],
					provider: 'email',
				},
			};
			await this.persistSession(session);
			return { ok: true, session };
		} catch (err) {
			return {
				ok: false,
				error: err instanceof Error ? `Network error: ${err.message}` : 'Network error while signing in.',
			};
		}
	}

	async logout(): Promise<void> {
		const session = this._currentSession;
		const config = this.getSupabaseConfig();
		this.logService.info(`[NodalAuth] logout() called (hasSession=${!!session?.accessToken}, hasConfig=${!!config})`);
		if (session?.accessToken && config) {
			try {
				await fetch(`${config.url}/auth/v1/logout`, {
					method: 'POST',
					headers: {
						'apikey': config.anonKey,
						'Authorization': `Bearer ${session.accessToken}`,
					},
				});
			} catch {
				// Best-effort remote revoke; always clear local session
			}
		}
		this.clearPendingPkce();
		await this.clearStoredSession();
		this.markSetupCompleted(false);
		this._expiredMessage = undefined;
		this._onDidChangeSession.fire(undefined);
	}

	private async handleBrowserReturnIfPresent(): Promise<void> {
		const search = globalThis.location.search || '';
		const hash = globalThis.location.hash || '';
		if (!search.includes('code=') && !search.includes('error=') && !search.includes('token=') && !hash.includes('access_token=')) {
			return;
		}
		const queryParams = new URLSearchParams(search);
		const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
		await this.processOAuthCallbackParams(queryParams, hashParams);
		try {
			const cleanUrl = `${globalThis.location.origin}${globalThis.location.pathname}`;
			globalThis.history?.replaceState({}, '', cleanUrl);
		} catch {
			// Ignore history API restrictions
		}
	}

	private async processOAuthCallbackParams(queryParams: URLSearchParams, hashParams: URLSearchParams): Promise<void> {
		const errorParam = queryParams.get('error') || hashParams.get('error');
		const errorDesc = queryParams.get('error_description') || hashParams.get('error_description');
		if (errorParam) {
			this.clearPendingPkce();
			const isCancel = /cancel|access_denied/i.test(errorParam) || /cancel|denied/i.test(errorDesc ?? '');
			this._onDidOAuthStatusChange.fire({
				status: isCancel ? 'cancelled' : 'error',
				message: errorDesc || (isCancel ? 'Browser sign-in was cancelled.' : `Sign-in failed: ${errorParam}`),
			});
			return;
		}

		// Direct token fallback (MongoDB/nodal-web-app returns `token` in query; Supabase implicit returns `access_token`)
		const directAccessToken = queryParams.get('token') || hashParams.get('access_token') || queryParams.get('access_token');
		if (directAccessToken) {
			const refreshToken = hashParams.get('refresh_token') || queryParams.get('refresh_token') || '';
			const expiresIn = Number(hashParams.get('expires_in') || queryParams.get('expires_in') || String(7 * 24 * 3600));
			const email = queryParams.get('email') || undefined;
			const provider = queryParams.get('provider') === 'email' ? 'email' : 'github';
			const session: NodalAuthSession = {
				accessToken: directAccessToken,
				refreshToken,
				expiresAt: Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 7 * 24 * 3600) * 1000,
				user: {
					id: email ? `${provider}:${email}` : 'oauth-user',
					email,
					name: queryParams.get('name') || email?.split('@')[0] || 'Nodal User',
					provider,
				},
			};
			this.clearPendingPkce();
			await this.persistSession(session);
			this._onDidOAuthStatusChange.fire({ status: 'success', message: `Signed in as ${session.user.name ?? session.user.email ?? 'GitHub user'}` });
			return;
		}

		// Standard Supabase PKCE authorization code exchange
		const authCode = queryParams.get('code');
		if (!authCode) {
			this.clearPendingPkce();
			this._onDidOAuthStatusChange.fire({
				status: 'error',
				message: 'Authentication callback did not include an authorization code.',
			});
			return;
		}

		const config = this.getSupabaseConfig();
		const pending = this._pendingPkce;
		if (!config || !pending?.verifier) {
			this.clearPendingPkce();
			this._onDidOAuthStatusChange.fire({
				status: 'error',
				message: !config
					? 'Supabase auth is not configured.'
					: 'Missing PKCE verifier for this sign-in attempt. Please try signing in again.',
			});
			return;
		}

		try {
			const res = await fetch(`${config.url}/auth/v1/token?grant_type=pkce`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'apikey': config.anonKey,
				},
				body: JSON.stringify({
					auth_code: authCode,
					code_verifier: pending.verifier,
				}),
			});
			const data = await res.json().catch(() => undefined) as ISupabaseTokenResponse | undefined;
			this.clearPendingPkce();
			if (!res.ok) {
				const errMsg = parseSupabaseError(data, res.status);
				this._onDidOAuthStatusChange.fire({ status: 'error', message: errMsg });
				return;
			}
			const session = data ? buildSessionFromResponse(data, 'github') : undefined;
			if (!session) {
				this._onDidOAuthStatusChange.fire({ status: 'error', message: 'Token exchange succeeded but no session was returned.' });
				return;
			}
			await this.persistSession(session);
			this._onDidOAuthStatusChange.fire({
				status: 'success',
				message: `Signed in as ${session.user.name ?? session.user.email ?? 'GitHub user'}`,
			});
		} catch (err) {
			this.clearPendingPkce();
			const msg = err instanceof Error ? `Network error during sign-in: ${err.message}` : 'Network error during sign-in.';
			this._onDidOAuthStatusChange.fire({ status: 'error', message: msg });
		}
	}

	private async refreshSession(refreshToken: string, provider: NodalAuthProvider): Promise<boolean> {
		const config = this.getSupabaseConfig();
		if (!config) {
			return false;
		}
		try {
			const res = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'apikey': config.anonKey,
				},
				body: JSON.stringify({ refresh_token: refreshToken }),
			});
			if (!res.ok) {
				return false;
			}
			const data = await res.json().catch(() => undefined) as ISupabaseTokenResponse | undefined;
			const session = data ? buildSessionFromResponse(data, provider) : undefined;
			if (!session) {
				return false;
			}
			await this.persistSession(session);
			return true;
		} catch {
			return false;
		}
	}

	private async persistSession(session: NodalAuthSession): Promise<void> {
		this._currentSession = session;
		this._expiredMessage = undefined;
		await this.secretStorageService.set(NODAL_SESSION_SECRET_KEY, JSON.stringify(session));
		this._onDidChangeSession.fire(session);
		void this.syncProfileToMongoBackend();
	}

	async syncProfileToMongoBackend(preferences?: Record<string, unknown>): Promise<void> {
		const session = this._currentSession;
		if (!session?.accessToken) {
			return;
		}
		if (this.configurationService.getValue<boolean>('nodal.privacy.localOnlyMode') === true) {
			return;
		}
		const apiBase = (this.configurationService.getValue<string>('nodal.cloud.apiUrl') ?? '').trim().replace(/\/+$/, '');
		if (!apiBase) {
			return;
		}
		try {
			await fetch(`${apiBase}/api/auth/sync-profile`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${session.accessToken}`,
				},
				body: JSON.stringify({
					userId: session.user.id,
					email: session.user.email,
					name: session.user.name,
					provider: session.user.provider,
					database: 'mongodb',
					preferences: preferences ?? {
						theme: this.configurationService.getValue<string>('nodal.theme'),
						aiProvider: this.configurationService.getValue<string>('nodal.ai.provider'),
					},
				}),
			});
		} catch (err) {
			this.logService.trace('[NodalAuth] MongoDB backend profile sync skipped (offline or unavailable):', err);
		}
	}

	private async clearStoredSession(): Promise<void> {
		this._currentSession = undefined;
		try {
			await this.secretStorageService.delete(NODAL_SESSION_SECRET_KEY);
		} catch {
			// Ignore secret deletion errors
		}
	}

	private clearPendingPkce(): void {
		this._pendingPkce = undefined;
		this.storageService.remove(PENDING_PKCE_STORAGE_KEY, StorageScope.APPLICATION);
	}
}
