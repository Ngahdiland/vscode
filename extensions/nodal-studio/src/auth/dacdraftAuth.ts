/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

const SESSION_SECRET_KEY = 'nodal.dacdraft.session';

export type DacdraftAuthProvider = 'github' | 'email';

export interface DacdraftSession {
	readonly token: string;
	readonly provider: DacdraftAuthProvider;
	readonly email?: string;
	readonly displayName?: string;
}

/**
 * Syncs Nodal extension state with the workbench-managed Supabase session.
 * All interactive sign-in and logout flows live in the self-contained Nodal Setup UI
 * (no quick-pick, no status bar sign-in item, no vscode.authentication).
 */
export class DacdraftAuthService implements vscode.Disposable {
	private readonly _onDidChangeSession = new vscode.EventEmitter<DacdraftSession | undefined>();
	public readonly onDidChangeSession = this._onDidChangeSession.event;
	private readonly disposables: vscode.Disposable[] = [];
	private currentSession: DacdraftSession | undefined;
	private lastAuthPromptAt = 0;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.disposables.push(this._onDidChangeSession);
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
		const provider: DacdraftAuthProvider = input.provider === 'email' ? 'email' : 'github';
		const session: DacdraftSession = {
			token: input.token,
			provider,
			email: input.email || undefined,
			displayName: input.name || undefined
		};
		this.currentSession = session;
		await this.context.secrets.store(SESSION_SECRET_KEY, JSON.stringify(session));
		this._onDidChangeSession.fire(session);
	}

	public async signOut(): Promise<void> {
		await this.context.secrets.delete(SESSION_SECRET_KEY);
		this.currentSession = undefined;
		this._onDidChangeSession.fire(undefined);
		await vscode.commands.executeCommand('nodal.auth.logout');
	}

	/**
	 * Called when the AI gateway rejects the current session with HTTP 401.
	 * Clears the expired token and asks the user to sign in again.
	 */
	public async handleSessionExpired(reason?: string): Promise<void> {
		if (this.currentSession) {
			await this.context.secrets.delete(SESSION_SECRET_KEY);
			this.currentSession = undefined;
			this._onDidChangeSession.fire(undefined);
		}
		const now = Date.now();
		if (now - this.lastAuthPromptAt < 10_000) {
			return;
		}
		this.lastAuthPromptAt = now;
		const message = reason && reason.trim()
			? reason.trim()
			: 'Your Nodal session has expired. Please sign in again.';
		const choice = await vscode.window.showWarningMessage(message, 'Sign In');
		if (choice === 'Sign In') {
			await vscode.commands.executeCommand('nodal.openSetupWizard');
		}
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
		this._onDidChangeSession.fire(this.currentSession);
	}

	public dispose(): void {
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}
