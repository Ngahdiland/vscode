/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { getDacdraftCloudEndpoints } from '../cloudConfig';

const SESSION_SECRET_KEY = 'nodal.dacdraft.session';
// Temporary dev bypass while building core features; set to false when returning to login flow.
const DEV_AUTO_SIGN_IN = true;
const DEV_FALLBACK_SESSION: DacdraftSession = {
	token: 'dev-local-session',
	provider: 'github',
	email: 'dev@nodal.local',
	displayName: 'Nodal Dev'
};

export type DacdraftAuthProvider = 'google' | 'github' | 'microsoft' | 'email';

export interface DacdraftSession {
	readonly token: string;
	readonly provider: DacdraftAuthProvider;
	readonly email?: string;
	readonly displayName?: string;
}

/**
 * Handles "Sign in to Nodal" via a fast native pop-up picker (Google, GitHub,
 * Microsoft, or Email). OAuth choices redirect directly through DACdraft to
 * the provider's account chooser and return the user session back to Nodal.
 */
export class DacdraftAuthService implements vscode.Disposable {
	private readonly statusBarItem: vscode.StatusBarItem;
	private readonly _onDidChangeSession = new vscode.EventEmitter<DacdraftSession | undefined>();
	public readonly onDidChangeSession = this._onDidChangeSession.event;
	private readonly disposables: vscode.Disposable[] = [];
	private currentSession: DacdraftSession | undefined;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
		this.statusBarItem.command = 'nodal.signIn';
		this.disposables.push(this.statusBarItem, this._onDidChangeSession);

		this.disposables.push(
			vscode.window.registerUriHandler({
				handleUri: uri => this.handleAuthCallbackUri(uri)
			})
		);

		void this.restoreSession();
	}

	public getSession(): DacdraftSession | undefined {
		return this.currentSession;
	}

	public async setSessionFromWebHandoff(input: {
		token: string;
		provider?: string;
		email?: string;
		name?: string;
	}): Promise<void> {
		if (!input?.token) {
			return;
		}
		const provider = (input.provider === 'google' || input.provider === 'github' || input.provider === 'microsoft' || input.provider === 'email')
			? input.provider
			: 'github';
		const session: DacdraftSession = {
			token: input.token,
			provider,
			email: input.email || undefined,
			displayName: input.name || undefined
		};
		this.currentSession = session;
		await this.context.secrets.store(SESSION_SECRET_KEY, JSON.stringify(session));
		this.updateStatusBar();
		this._onDidChangeSession.fire(session);
	}

	public async signIn(): Promise<void> {
		const items: Array<vscode.QuickPickItem & { action: DacdraftAuthProvider | 'signOut' }> = [];

		if (this.currentSession) {
			items.push({
				label: `$(sign-out) Sign Out (${this.currentSession.displayName ?? this.currentSession.email ?? this.currentSession.provider})`,
				description: 'End current Nodal session',
				action: 'signOut'
			});
		}

		items.push(
			{
				label: '$(github) Continue with GitHub',
				description: 'Sign in directly with your GitHub account',
				action: 'github'
			},
			{
				label: '$(mail) Continue with Email',
				description: 'Sign in or create an account with your email and password',
				action: 'email'
			}
		);

		const picked = await vscode.window.showQuickPick(items, {
			title: 'Sign in to Nodal',
			placeHolder: 'Choose how you want to sign in to Nodal'
		});

		if (!picked) {
			return;
		}

		if (picked.action === 'signOut') {
			await this.signOut();
			return;
		}

		const endpoints = getDacdraftCloudEndpoints();
		const callbackUri = await vscode.env.asExternalUri(
			vscode.Uri.parse(`${vscode.env.uriScheme}://nodal.nodal-studio/auth`)
		);
		const callbackStr = callbackUri.toString(true);

		if (picked.action === 'email') {
			const email = await vscode.window.showInputBox({
				title: 'Sign in to Nodal with Email',
				prompt: 'Enter your email address to continue on DACdraft',
				placeHolder: 'you@company.com',
				validateInput: value => {
					const trimmed = value.trim();
					if (!trimmed || !trimmed.includes('@')) {
						return 'Enter a valid email address.';
					}
					return undefined;
				}
			});
			if (!email) {
				return;
			}
			const emailUrl = `${endpoints.loginUrl}?mode=email&client=nodal-ide&email=${encodeURIComponent(email.trim())}&redirect=${encodeURIComponent(callbackStr)}`;
			await vscode.env.openExternal(vscode.Uri.parse(emailUrl));
			return;
		}

		// Direct OAuth route on DACdraft -> immediately redirects to Google / GitHub / Microsoft account chooser
		const directOAuthUrl = `${endpoints.siteUrl}/api/auth/oauth/${picked.action}?redirect=${encodeURIComponent(callbackStr)}`;
		await vscode.env.openExternal(vscode.Uri.parse(directOAuthUrl));
	}

	public async signOut(): Promise<void> {
		await this.context.secrets.delete(SESSION_SECRET_KEY);
		this.currentSession = undefined;
		this.updateStatusBar();
		this._onDidChangeSession.fire(undefined);
		void vscode.window.showInformationMessage('Signed out of Nodal.');
	}

	private async handleAuthCallbackUri(uri: vscode.Uri): Promise<void> {
		if (uri.path !== '/auth') {
			return;
		}

		const params = new URLSearchParams(uri.query);
		const token = params.get('token') ?? params.get('code');
		const providerParam = params.get('provider');
		const provider: DacdraftAuthProvider =
			providerParam === 'github' || providerParam === 'microsoft' || providerParam === 'email'
				? providerParam
				: 'google';

		if (!token) {
			void vscode.window.showWarningMessage('Nodal sign-in callback did not include a session token.');
			return;
		}

		const session: DacdraftSession = {
			token,
			provider,
			email: params.get('email') ?? undefined,
			displayName: params.get('name') ?? undefined
		};

		await this.context.secrets.store(SESSION_SECRET_KEY, JSON.stringify(session));
		this.currentSession = session;
		this.updateStatusBar();
		this._onDidChangeSession.fire(session);
		void vscode.window.showInformationMessage(`Signed in to Nodal as ${session.displayName ?? session.email ?? session.provider}.`);
	}

	private async restoreSession(): Promise<void> {
		const raw = await this.context.secrets.get(SESSION_SECRET_KEY);
		if (raw) {
			try {
				this.currentSession = JSON.parse(raw) as DacdraftSession;
			} catch {
				await this.context.secrets.delete(SESSION_SECRET_KEY);
			}
		}
		if (!this.currentSession && DEV_AUTO_SIGN_IN) {
			this.currentSession = DEV_FALLBACK_SESSION;
		}
		this.updateStatusBar();
		this._onDidChangeSession.fire(this.currentSession);
	}

	private updateStatusBar(): void {
		if (this.currentSession) {
			const label = this.currentSession.displayName ?? this.currentSession.email ?? 'Signed In';
			this.statusBarItem.text = `$(account) Nodal: ${label}`;
			this.statusBarItem.tooltip = 'Manage your Nodal account and credits';
		} else {
			this.statusBarItem.text = '$(account) Sign in to Nodal';
			this.statusBarItem.tooltip = 'Sign in to Nodal with Google, GitHub, Microsoft, or Email';
		}
		this.statusBarItem.show();
	}

	public dispose(): void {
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}
