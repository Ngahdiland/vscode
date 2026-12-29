/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { NodalAgentUiController } from './agentUiBridge';
import { renderNodalAgentUiHtml } from './agentUiHtml';

/**
 * Full-screen 3-pane Agent Mode WebviewPanel (Images 1–4).
 * Entering Agent Mode hides IDE sidebars/panels for a clean distraction-free workspace;
 * clicking "Open IDE" restores the full VS Code IDE layout.
 */
export class NodalAgentModePanel {
	private static instance: NodalAgentModePanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private readonly attachment: vscode.Disposable;

	public static async enter(
		context: vscode.ExtensionContext,
		controller: NodalAgentUiController
	): Promise<void> {
		// Collapse IDE chrome so Agent Mode fills the window cleanly
		await vscode.commands.executeCommand('workbench.action.closeSidebar');
		await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
		await vscode.commands.executeCommand('workbench.action.closePanel');

		if (NodalAgentModePanel.instance) {
			NodalAgentModePanel.instance.panel.reveal(vscode.ViewColumn.Active);
			await vscode.commands.executeCommand('nodal.workbench.setAgentModeShell', true);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'nodal.agentModeWorkspace',
			'Nodal Agent Mode',
			vscode.ViewColumn.Active,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')]
			}
		);

		NodalAgentModePanel.instance = new NodalAgentModePanel(panel, context, controller);
		await vscode.commands.executeCommand('nodal.workbench.setAgentModeShell', true);
	}

	public static async exitToIde(): Promise<void> {
		await vscode.commands.executeCommand('nodal.workbench.setAgentModeShell', false);
		if (NodalAgentModePanel.instance) {
			NodalAgentModePanel.instance.panel.dispose();
		}
		await vscode.commands.executeCommand('workbench.view.explorer');
		await vscode.commands.executeCommand('nodal.agentSidebarView.focus');
	}

	private constructor(
		panel: vscode.WebviewPanel,
		context: vscode.ExtensionContext,
		controller: NodalAgentUiController
	) {
		this.panel = panel;
		const logoUri = panel.webview.asWebviewUri(
			vscode.Uri.joinPath(context.extensionUri, 'media', 'Nodal_Network_icon.png')
		).toString();
		panel.webview.html = renderNodalAgentUiHtml('agentMode', logoUri, panel.webview.cspSource);
		this.attachment = controller.attachWebview(panel.webview);

		panel.onDidDispose(() => {
			void vscode.commands.executeCommand('nodal.workbench.setAgentModeShell', false);
			this.attachment.dispose();
			NodalAgentModePanel.instance = undefined;
		}, undefined, context.subscriptions);
	}
}

/**
 * IDE Mode Right-Hand Nodal Agent Sidebar View (Image 5 Boxes 2 & 4).
 * Shows the animated Nodal green/dark gradient Sign-In view when logged out,
 * and the clean Nodal Agent chat + Voice Record + Live Voice Chat composer when logged in.
 */
export class NodalAgentSidebarProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.agentSidebarView';

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly controller: NodalAgentUiController
	) { }

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')]
		};

		const logoUri = webviewView.webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'media', 'Nodal_Network_icon.png')
		).toString();

		webviewView.webview.html = renderNodalAgentUiHtml('ideSidebar', logoUri, webviewView.webview.cspSource);
		const sub = this.controller.attachWebview(webviewView.webview);
		webviewView.onDidDispose(() => sub.dispose());
	}
}
