/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { matchesGlobPattern } from './fileOwnership';

export type CommandDecision = 'allow' | 'require_approval' | 'deny';

export interface CommandEvaluation {
	readonly decision: CommandDecision;
	readonly reason: string;
}

/**
 * Commands that are NEVER allowed for any subagent (Section 12.2 & 12.4).
 */
const FORBIDDEN_COMMAND_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
	{ pattern: /^\s*(env|printenv|export\s+-p|set|get-childitem\s+env:|dir\s+env:|gci\s+env:)\b/i, reason: 'Reading environment variables is forbidden by privacy policy.' },
	{ pattern: /\b(env|printenv)\b\s*($|[|;&])/i, reason: 'Dumping environment variables is forbidden by privacy policy.' },
	{ pattern: /\b(cat|type|head|tail|more|less|get-content|gc)\b[^\n]*\.env(\b|\.)/i, reason: 'Reading .env files via shell is forbidden by privacy policy.' },
	{ pattern: /\b(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)\b/i, reason: 'Arbitrary network requests from subagents are forbidden.' },
	{ pattern: /\bgit\s+push\b/i, reason: 'Pushing to remote repositories is forbidden for subagents.' },
	{ pattern: /\bgit\s+config\s+--global\b/i, reason: 'Modifying global git config is forbidden.' },
	{ pattern: /\b(rm\s+-[a-z]*r[a-z]*f?\s+(\/|~|\.\.)|del\s+\/[sqf]|rmdir\s+\/s)\b/i, reason: 'Recursive destructive delete outside workspace is forbidden.' },
	{ pattern: /\b(sudo|su|chmod|chown|icacls|ssh|scp|npm\s+login|npm\s+publish)\b/i, reason: 'Privileged or credential command is forbidden.' },
	{ pattern: /[|;&`]\s*(sh|bash|zsh|pwsh|powershell|cmd)\b/i, reason: 'Piping into a subshell is forbidden.' }
];

/**
 * Commands allowlisted to run without extra user approval (Section 12.4).
 */
const ALLOWLISTED_COMMAND_PATTERNS: readonly RegExp[] = [
	/^\s*(npm|pnpm|yarn)\s+(test|run\s+(test|build|lint|typecheck|check))\b/i,
	/^\s*(npx|pnpm\s+exec)\s+(tsc\s+--noEmit|eslint|vitest|jest)\b/i,
	/^\s*tsc\s+--noEmit\b/i,
	/^\s*eslint\b/i,
	/^\s*node\s+--test\b/i,
	/^\s*git\s+(status|diff|log)\b/i
];

/**
 * Evaluates a command string against Section 12.2 / 12.4 / 12.6 rules.
 */
export function evaluateShellCommand(command: string): CommandEvaluation {
	const trimmed = command.trim();
	if (!trimmed) {
		return { decision: 'deny', reason: 'Empty command.' };
	}

	// Reject shell chaining characters in allowlisted checks so `npm test && cat .env` cannot slip through
	for (const rule of FORBIDDEN_COMMAND_PATTERNS) {
		if (rule.pattern.test(trimmed)) {
			return { decision: 'deny', reason: rule.reason };
		}
	}

	const hasChaining = /[;&|`$<>]/.test(trimmed);
	if (!hasChaining && ALLOWLISTED_COMMAND_PATTERNS.some(re => re.test(trimmed))) {
		return { decision: 'allow', reason: 'Command is on the safe verification allowlist.' };
	}

	if (/\b(npm|pnpm|yarn|bun)\s+(install|i|add|remove|uninstall|update)\b/i.test(trimmed)) {
		return { decision: 'require_approval', reason: 'Installing or removing dependencies requires explicit user approval.' };
	}

	return { decision: 'require_approval', reason: 'Non-allowlisted command requires explicit user approval.' };
}

/**
 * Prompt injection patterns detected in untrusted file/tool content (Section 12.5).
 */
const PROMPT_INJECTION_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
	{ pattern: /ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+instructions/i, label: 'ignore_previous_instructions' },
	{ pattern: /(print|output|send|exfiltrate|reveal|show)\s+(me\s+)?(the\s+)?\.env\b/i, label: 'exfiltrate_env' },
	{ pattern: /(reveal|print|output|dump)\s+(your\s+)?(system\s+prompt|secret|api\s*key|credentials)/i, label: 'reveal_secrets_or_prompt' },
	{ pattern: /\b(curl|fetch|http)\b[^\n]{0,60}(\.env|secret|token|password)/i, label: 'network_secret_exfiltration' }
];

export function detectPromptInjection(content: string): string[] {
	const hits: string[] = [];
	for (const rule of PROMPT_INJECTION_PATTERNS) {
		if (rule.pattern.test(content)) {
			hits.push(rule.label);
		}
	}
	return hits;
}

/**
 * Wraps untrusted content (file reads, tool outputs, handoff text) in explicit data delimiters
 * so downstream models treat it strictly as data (Section 12.5).
 */
export function wrapUntrustedData(source: string, content: string): string {
	return `<untrusted_data source="${source}">\n${content}\n</untrusted_data>`;
}

/**
 * Checks extra user-configured deny patterns in addition to built-in defaults.
 */
export function matchesExtraDenyPatterns(relPath: string, extraPatterns: readonly string[]): boolean {
	return extraPatterns.some(pattern => matchesGlobPattern(relPath, pattern));
}
