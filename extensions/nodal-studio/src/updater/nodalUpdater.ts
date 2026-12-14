/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { getDacdraftCloudEndpoints } from '../cloudConfig';

interface LatestReleaseResponse {
	readonly version?: string;
	readonly downloadUrl?: string;
	readonly releaseNotes?: string;
}

/**
 * Checks DACdraft for newer Nodal releases and surfaces an unobtrusive corner
 * status bar button so users can download and restart in-app.
 */
export class NodalUpdaterService implements vscode.Disposable {
	private readonly statusBarItem: vscode.StatusBarItem;
	private latestRelease: LatestReleaseResponse | undefined;
	private readonly currentVersion: string;

	constructor(context: vscode.ExtensionContext) {
		this.currentVersion = String(context.extension.packageJSON.version ?? '2.0.0');
		this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
		this.statusBarItem.command = 'nodal.checkForUpdates';

		const autoCheck = vscode.workspace.getConfiguration('nodal.updates').get<boolean>('autoCheck', true);
		if (autoCheck) {
			void this.checkForUpdates(true);
		}
	}

	public async checkForUpdates(silent: boolean): Promise<void> {
		const endpoints = getDacdraftCloudEndpoints();

		try {
			const response = await fetch(`${endpoints.latestReleaseApiUrl}?app=nodal`, {
				headers: { 'Accept': 'application/json' }
			});

			if (!response.ok) {
				if (!silent) {
					void vscode.window.showInformationMessage(`Nodal ${this.currentVersion} is up to date (release service returned ${response.status}).`);
				}
				return;
			}

			const payload = await response.json() as LatestReleaseResponse;
			if (payload.version && payload.version !== this.currentVersion) {
				this.latestRelease = payload;
				this.statusBarItem.text = `$(cloud-download) Update Nodal (${payload.version})`;
				this.statusBarItem.tooltip = 'A new Nodal release is available. Click to install and restart.';
				this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.prominentBackground');
				this.statusBarItem.show();

				if (!silent) {
					await this.promptInstallUpdate();
				}
			} else {
				this.statusBarItem.hide();
				if (!silent) {
					void vscode.window.showInformationMessage(`Nodal ${this.currentVersion} is already on the latest release.`);
				}
			}
		} catch {
			if (!silent) {
				void vscode.window.showInformationMessage(`Unable to reach ${endpoints.siteUrl} right now. You are running Nodal ${this.currentVersion}.`);
			}
		}
	}

	private async promptInstallUpdate(): Promise<void> {
		if (!this.latestRelease?.version) {
			return;
		}

		const action = await vscode.window.showInformationMessage(
			`Nodal ${this.latestRelease.version} is ready to install. Restart Nodal to apply the update.`,
			'Download and Restart',
			'Later'
		);

		if (action !== 'Download and Restart') {
			return;
		}

		if (this.latestRelease.downloadUrl) {
			await vscode.env.openExternal(vscode.Uri.parse(this.latestRelease.downloadUrl));
		}
		await vscode.commands.executeCommand('workbench.action.reloadWindow');
	}

	public dispose(): void {
		this.statusBarItem.dispose();
	}
}
