/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { AgentRole } from '../types';

export interface SubagentRoleProfile {
	readonly role: AgentRole;
	readonly purpose: string;
	readonly allowedTools: readonly string[];
	readonly defaultOwnedPaths: readonly string[];
	readonly modelClass: 'strongest' | 'strong' | 'fast';
	readonly systemPromptGuidance: string;
}

/**
 * Role definitions from Section 7 of SUBAGENTS_SPEC.md.
 * Tools are enforced strictly in code by ToolExecutor.
 */
export const ROLE_PROFILES: Record<AgentRole, SubagentRoleProfile> = {
	orchestrator: {
		role: 'orchestrator',
		purpose: 'Planning, contract authoring, and coordination. Never edits feature code.',
		allowedTools: ['read_file', 'list_dir', 'search_code'],
		defaultOwnedPaths: [],
		modelClass: 'strongest',
		systemPromptGuidance: 'Plan clean task graphs with disjoint ownedPaths, define shared contracts before parallel UI/backend work, and synthesize handoffs.'
	},
	ui: {
		role: 'ui',
		purpose: 'Components, pages, styles, and client logic.',
		allowedTools: ['read_file', 'write_file', 'edit_file', 'list_dir', 'search_code', 'run_typecheck', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: ['app/**', 'src/app/**', 'components/**', 'src/components/**', 'styles/**', 'src/styles/**'],
		modelClass: 'strong',
		systemPromptGuidance: 'Build clean, responsive UI components matching the shared contract props and routes. Never write outside your owned UI paths. Use icons only, never emojis.'
	},
	backend: {
		role: 'backend',
		purpose: 'API routes, server logic, validation, and data access.',
		allowedTools: ['read_file', 'write_file', 'edit_file', 'list_dir', 'search_code', 'run_typecheck', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: ['app/api/**', 'src/app/api/**', 'src/api/**', 'lib/server/**', 'src/server/**', 'db/**'],
		modelClass: 'strong',
		systemPromptGuidance: 'Implement server routes, validation, and data models matching the shared contract. Reference environment variables by name only (process.env.NAME); never read or hardcode secret values.'
	},
	tester: {
		role: 'tester',
		purpose: 'Write and run tests, verify integration, and report failures with causes.',
		allowedTools: ['read_file', 'write_file', 'edit_file', 'list_dir', 'search_code', 'run_tests', 'run_typecheck', 'run_lint', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: ['**/*.test.*', '**/*.spec.*', 'tests/**', '__tests__/**'],
		modelClass: 'fast',
		systemPromptGuidance: 'Verify completed UI and backend handoffs, write focused tests inside your owned test paths, run tests/typecheck/lint, and report exact failure causes in your handoff.'
	},
	reviewer: {
		role: 'reviewer',
		purpose: 'Read-only code review and security review.',
		allowedTools: ['read_file', 'list_dir', 'search_code', 'run_lint', 'run_typecheck', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: [],
		modelClass: 'strong',
		systemPromptGuidance: 'Perform a thorough read-only code and security review. Report findings by severity with proposed patches in your handoff.'
	},
	docs: {
		role: 'docs',
		purpose: 'README, API documentation, and changelogs.',
		allowedTools: ['read_file', 'write_file', 'edit_file', 'list_dir', 'search_code', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: ['docs/**', '*.md', '**/*.md'],
		modelClass: 'fast',
		systemPromptGuidance: 'Write concise, accurate documentation matching the implemented code and handoffs. Never use emojis.'
	},
	explorer: {
		role: 'explorer',
		purpose: 'Read-only codebase investigation.',
		allowedTools: ['read_file', 'list_dir', 'search_code', 'submit_handoff', 'report_blocked'],
		defaultOwnedPaths: [],
		modelClass: 'fast',
		systemPromptGuidance: 'Investigate the codebase read-only and return concise, verified file paths, symbol names, and findings in your handoff.'
	}
};
