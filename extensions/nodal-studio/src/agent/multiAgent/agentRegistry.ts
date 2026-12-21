/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { NODAL_CORE_TOOLS, NodalToolDefinition, NodalToolName } from '../agentTypes';
import { AgentRole } from './messageBus';

export interface AgentRoleDefinition {
	readonly role: AgentRole;
	readonly label: string;
	readonly promptFile: string;
	readonly allowedTools: readonly NodalToolName[];
	readonly defaultWriteScope: readonly string[];
	readonly commandAllowPattern?: RegExp;
	readonly freshContextAlways?: boolean;
}

const TYPECHECK_OR_LINT_CMD_RE = /^\s*(npx\s+tsc|tsc|npm\s+run\s+(typecheck|lint|check)|pnpm\s+(run\s+)?(typecheck|lint)|yarn\s+(typecheck|lint)|npx\s+eslint|eslint)\b/i;

/**
 * Stage 4 Agent Registry:
 * Exact tool permissions and default write scopes per role from docs/AGENT_ARCHITECTURE.md.
 */
export const AGENT_REGISTRY: Record<AgentRole, AgentRoleDefinition> = {
	orchestrator: {
		role: 'orchestrator',
		label: 'Orchestrator',
		promptFile: 'agents/prompts/orchestrator.md',
		allowedTools: ['update_checklist', 'propose_plan', 'propose_diagnosis'],
		defaultWriteScope: []
	},
	setup: {
		role: 'setup',
		label: 'Setup Agent',
		promptFile: 'agents/prompts/setup.md',
		allowedTools: [
			'run_command',
			'start_process',
			'read_process_output',
			'stop_process',
			'list_files',
			'read_file',
			'create_file',
			'edit_file'
		],
		defaultWriteScope: [
			'package.json',
			'.env.example',
			'.env.local',
			'.gitignore',
			'tsconfig.json',
			'next.config.*',
			'tailwind.config.*',
			'postcss.config.*'
		]
	},
	ui: {
		role: 'ui',
		label: 'UI Agent',
		promptFile: 'agents/prompts/ui.md',
		allowedTools: [
			'list_files',
			'read_file',
			'search_project',
			'create_file',
			'edit_file',
			'read_highlighted_element',
			'run_command'
		],
		defaultWriteScope: [
			'src/app/**',
			'!src/app/api/**',
			'src/components/**',
			'src/styles/**',
			'public/**'
		],
		commandAllowPattern: TYPECHECK_OR_LINT_CMD_RE
	},
	backend: {
		role: 'backend',
		label: 'Backend Agent',
		promptFile: 'agents/prompts/backend.md',
		allowedTools: [
			'list_files',
			'read_file',
			'search_project',
			'create_file',
			'edit_file',
			'run_command'
		],
		defaultWriteScope: [
			'src/app/api/**',
			'src/lib/**',
			'.env.example'
		],
		commandAllowPattern: TYPECHECK_OR_LINT_CMD_RE
	},
	test: {
		role: 'test',
		label: 'Test Agent',
		promptFile: 'agents/prompts/test.md',
		allowedTools: [
			'run_command',
			'start_process',
			'read_process_output',
			'stop_process',
			'preview_report',
			'list_files',
			'read_file',
			'search_project',
			'create_file',
			'edit_file'
		],
		defaultWriteScope: ['tests/**']
	},
	reviewer: {
		role: 'reviewer',
		label: 'Reviewer Agent',
		promptFile: 'agents/prompts/reviewer.md',
		allowedTools: ['list_files', 'read_file', 'search_project'],
		defaultWriteScope: [],
		freshContextAlways: true
	},
	research: {
		role: 'research',
		label: 'Research Agent',
		promptFile: 'agents/prompts/research.md',
		allowedTools: ['web_search', 'read_web_page'],
		defaultWriteScope: []
	},
	summarizer: {
		role: 'summarizer',
		label: 'Summarizer',
		promptFile: 'agents/prompts/summarizer.md',
		allowedTools: [],
		defaultWriteScope: []
	}
};

export function getAgentRoleDefinition(role: AgentRole): AgentRoleDefinition {
	return AGENT_REGISTRY[role];
}

export function getToolsForRole(role: AgentRole): NodalToolDefinition[] {
	const allowed = new Set<NodalToolName>(AGENT_REGISTRY[role].allowedTools);
	return NODAL_CORE_TOOLS.filter(t => allowed.has(t.name));
}

export function isToolAllowedForRole(role: AgentRole, toolName: string): boolean {
	return (AGENT_REGISTRY[role].allowedTools as readonly string[]).includes(toolName);
}

export function isCommandAllowedForRole(role: AgentRole, command: string): boolean {
	if (!isToolAllowedForRole(role, 'run_command')) {
		return false;
	}
	const pat = AGENT_REGISTRY[role].commandAllowPattern;
	if (!pat) {
		return true;
	}
	return pat.test(command);
}

/**
 * Loads the exact verbatim system prompt markdown file for a role from agents/prompts/<role>.md.
 */
export function loadAgentPrompt(role: AgentRole, baseDir?: string): string {
	const def = AGENT_REGISTRY[role];
	const candidates = [
		baseDir ? path.join(baseDir, def.promptFile) : '',
		// Relative to compiled extensions/nodal-studio/out/agent/multiAgent/
		path.resolve(__dirname, '..', '..', '..', def.promptFile),
		// Relative to workspace root
		path.resolve(__dirname, '..', '..', '..', '..', '..', def.promptFile)
	].filter(Boolean);

	for (const candidate of candidates) {
		try {
			if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
				return fs.readFileSync(candidate, 'utf8').trim();
			}
		} catch {
			// Try next candidate
		}
	}
	throw new Error(`Prompt file not found for role "${role}": ${def.promptFile}`);
}
