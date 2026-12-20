/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DEFAULT_RUN_SAFETY_LIMITS, RunSafetyLimits } from './agentTypes';

const SECRET_FILE_PATTERNS: RegExp[] = [
	/(^|\/)\.env($|\.)/i,
	/\.pem$/i,
	/\.key$/i,
	/\.p12$/i,
	/\.pfx$/i,
	/(^|\/)id_rsa($|\.)/i,
	/(^|\/)id_ed25519($|\.)/i,
	/(^|\/)service[-_]?account.*\.json$/i,
	/(^|\/)credentials\.json$/i,
	/(^|\/)\.npmrc$/i,
	/(^|\/)\.pypirc$/i
];

export interface CommandRiskAssessment {
	readonly riskLevel: 'medium' | 'high';
	readonly reason: string;
}

export type PermissionDecision = 'once' | 'project' | 'app' | 'deny';

export interface PermissionRequestInfo {
	readonly id: string;
	readonly kind: 'command' | 'delete' | 'external_access';
	readonly title: string;
	readonly detail: string;
	readonly commandOrPath: string;
	readonly riskLevel: 'medium' | 'high';
}

export type PermissionPromptHandler = (req: PermissionRequestInfo) => Promise<PermissionDecision>;

/**
 * Milestone A4: Code-enforced safety walls.
 * Prompts are suggestions; this class is the hard wall inside Nodal.
 */
export class NodalSafetyWall {
	public readonly limits: RunSafetyLimits;
	private readonly projectAllowedCommands = new Map<string, Set<string>>();
	private readonly appAllowedCommands = new Set<string>();
	private readonly projectAllowedDeletes = new Set<string>();
	private appAllowedDeletes = false;

	constructor(limits: RunSafetyLimits = DEFAULT_RUN_SAFETY_LIMITS) {
		this.limits = limits;
	}

	private getCommandKey(command: string): string {
		const parts = command.trim().split(/\s+/);
		return parts.slice(0, 2).join(' ').toLowerCase();
	}

	public isCommandPreApproved(command: string, workspaceRoot?: string): boolean {
		const key = this.getCommandKey(command);
		if (this.appAllowedCommands.has(key)) {
			return true;
		}
		if (workspaceRoot && this.projectAllowedCommands.get(workspaceRoot)?.has(key)) {
			return true;
		}
		return false;
	}

	public rememberCommandApproval(command: string, scope: 'project' | 'app', workspaceRoot?: string): void {
		const key = this.getCommandKey(command);
		if (scope === 'app') {
			this.appAllowedCommands.add(key);
		} else if (workspaceRoot) {
			const set = this.projectAllowedCommands.get(workspaceRoot) ?? new Set<string>();
			set.add(key);
			this.projectAllowedCommands.set(workspaceRoot, set);
		}
	}

	public isDeletePreApproved(workspaceRoot?: string): boolean {
		return this.appAllowedDeletes || Boolean(workspaceRoot && this.projectAllowedDeletes.has(workspaceRoot));
	}

	public rememberDeleteApproval(scope: 'project' | 'app', workspaceRoot?: string): void {
		if (scope === 'app') {
			this.appAllowedDeletes = true;
		} else if (workspaceRoot) {
			this.projectAllowedDeletes.add(workspaceRoot);
		}
	}

	/**
	 * Resolves a relative path strictly inside `workspaceRoot`.
	 * Rejects absolute paths, drive letters, `..` traversal, and symlinks escaping the project folder.
	 */
	public resolveSafeWorkspacePath(workspaceRoot: string, rawPath: string): { relPath: string; absPath: string } {
		const trimmed = (rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
		if (!trimmed || trimmed.includes('..') || /^[A-Za-z]:/.test(trimmed) || trimmed.includes('\0')) {
			throw new Error(`Safety wall blocked path outside project folder: "${rawPath}"`);
		}

		const resolvedRoot = path.resolve(workspaceRoot);
		const absPath = path.resolve(resolvedRoot, trimmed);
		const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;

		if (absPath !== resolvedRoot && !absPath.startsWith(rootWithSep)) {
			throw new Error(`Safety wall blocked path escaping project root: "${rawPath}"`);
		}

		// If parent or target exists as a symlink, verify its realpath stays inside workspaceRoot
		try {
			const realRoot = fs.realpathSync(resolvedRoot);
			const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
			if (fs.existsSync(absPath)) {
				const realTarget = fs.realpathSync(absPath);
				if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
					throw new Error(`Safety wall blocked symlink escaping project root: "${rawPath}"`);
				}
			}
		} catch (err) {
			if (err instanceof Error && err.message.startsWith('Safety wall')) {
				throw err;
			}
		}

		const relPath = path.relative(resolvedRoot, absPath).replace(/\\/g, '/');
		return { relPath, absPath };
	}

	public isSecretFile(relPath: string): boolean {
		const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
		// Allow safe, non-secret env template files
		if (/(^|\/)\.env\.(example|sample|template)(\.txt)?$/i.test(normalized)) {
			return false;
		}
		return SECRET_FILE_PATTERNS.some(re => re.test(normalized));
	}

	public assessCommandRisk(command: string): CommandRiskAssessment {
		const trimmed = command.trim();
		const checks: Array<{ pattern: RegExp; level: 'medium' | 'high'; reason: string }> = [
			{
				pattern: /(^|[;&|]\s*)(rm|rmdir|del|erase|rd|remove-item|unlink)\b/i,
				level: 'high',
				reason: 'Deletes files or directories from disk'
			},
			{
				pattern: /\b(sudo|su|chmod|chown|icacls|reg\s+delete|format|mkfs)\b/i,
				level: 'high',
				reason: 'Modifies system permissions or runs privileged operations'
			},
			{
				pattern: /\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f|branch\s+-D)\b/i,
				level: 'high',
				reason: 'Pushes remote changes or discards local Git history'
			},
			{
				pattern: /\b(vercel|render|netlify|flyctl|fly|heroku|firebase|aws|gcloud|railway)\b.*\b(deploy|publish|up|delete|destroy)\b/i,
				level: 'high',
				reason: 'Deploys or modifies remote hosting infrastructure'
			},
			{
				pattern: /\b(npm|pnpm|yarn|bun)\s+(install|i|add|remove|uninstall|update|dlx|publish)\b|\bpip3?\s+install\b|\bcargo\s+(add|install)\b/i,
				level: 'medium',
				reason: 'Installs, updates, or removes project packages'
			},
			{
				pattern: /\b(curl|wget|invoke-webrequest|iwr)\b.*\|\s*(sh|bash|zsh|pwsh|powershell)/i,
				level: 'high',
				reason: 'Downloads and executes remote scripts'
			}
		];

		for (const check of checks) {
			if (check.pattern.test(trimmed)) {
				return { riskLevel: check.level, reason: check.reason };
			}
		}

		return { riskLevel: 'medium', reason: 'Runs a shell command inside your project folder' };
	}

	/**
	 * Milestone A4: Always require explicit user approval before deleting any file.
	 */
	public async requestDeleteApproval(relPath: string, reason?: string): Promise<boolean> {
		const detail = reason ? `Reason: ${reason}` : 'This file will be deleted from your project folder (reversible via Undo).';
		const choice = await vscode.window.showWarningMessage(
			`Nodal Agent wants to delete "${relPath}".`,
			{ modal: true, detail },
			'Approve Delete'
		);
		return choice === 'Approve Delete';
	}

	/**
	 * Milestone A4: Always require explicit user approval before running any shell command or package install.
	 */
	public async requestCommandApproval(command: string): Promise<boolean> {
		const assessment = this.assessCommandRisk(command);
		const choice = await vscode.window.showWarningMessage(
			`Nodal Agent wants to run a command (${assessment.riskLevel.toUpperCase()} risk):`,
			{
				modal: true,
				detail: `${command}\n\n${assessment.reason}`
			},
			'Allow Command'
		);
		return choice === 'Allow Command';
	}

	public assertWithinRunLimits(stepsCompleted: number, creditsSpent: number): void {
		if (stepsCompleted >= this.limits.maxSteps) {
			throw new Error(`Safety wall stopped run: reached maximum step limit (${this.limits.maxSteps} steps).`);
		}
		if (creditsSpent >= this.limits.maxCreditsPerRun) {
			throw new Error(`Safety wall stopped run: reached per-run credit cap (${this.limits.maxCreditsPerRun} credits).`);
		}
	}
}
