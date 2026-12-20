/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import * as vscode from 'vscode';
import { AgentRole, ROLE_VISUAL_METADATA } from '../types';
import { FileTouchRecord, SubagentStore } from './subagentStore';

const ROLE_BADGE_LETTER: Record<AgentRole, string> = {
	orchestrator: 'O',
	ui: 'U',
	backend: 'B',
	tester: 'T',
	reviewer: 'R',
	docs: 'D',
	explorer: 'E'
};

/**
 * Milestone S4 IDE File Tree & Editor Tab Markers (Section 13.2).
 * Decorates files touched by subagents with their role badge and tooltip,
 * reading from the same shared SubagentStore.
 */
export class SubagentFileDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
	private readonly _onDidChangeFileDecorations = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
	public readonly onDidChangeFileDecorations = this._onDidChangeFileDecorations.event;
	private readonly storeSub: { dispose(): void };

	constructor(private readonly store: SubagentStore) {
		this.storeSub = this.store.subscribe(() => {
			this._onDidChangeFileDecorations.fire(undefined);
		});
	}

	public provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
		const state = this.store.getState();
		const activeSess = state.activeSessionId ? state.sessions[state.activeSessionId] : undefined;
		const activeRunId = activeSess?.activeRunId;
		if (!activeSess || !activeRunId) {
			return undefined;
		}
		const touchedMap = state.filesByRun[activeRunId];
		if (!touchedMap) {
			return undefined;
		}

		const rel = path.relative(activeSess.workspace.rootPath, uri.fsPath).replace(/\\/g, '/');
		const record: FileTouchRecord | undefined = touchedMap[rel];
		if (!record) {
			return undefined;
		}

		const role = (record.role in ROLE_VISUAL_METADATA ? record.role : 'ui') as AgentRole;
		const meta = ROLE_VISUAL_METADATA[role];
		const badge = ROLE_BADGE_LETTER[role] ?? 'A';

		return new vscode.FileDecoration(
			badge,
			`Nodal ${meta.label} Agent (${record.mode})`,
			record.mode === 'write'
				? new vscode.ThemeColor('gitDecoration.modifiedResourceForeground')
				: new vscode.ThemeColor('gitDecoration.untrackedResourceForeground')
		);
	}

	public dispose(): void {
		this.storeSub.dispose();
		this._onDidChangeFileDecorations.dispose();
	}
}
