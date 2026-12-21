/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { NodalRunLog } from '../../runLog';
import {
	AGENT_REGISTRY,
	isCommandAllowedForRole,
	isToolAllowedForRole,
	loadAgentPrompt
} from '../agentRegistry';
import { AgentRole } from '../messageBus';
import { NodalModelRouter } from '../modelRouter';

describe('Stage 4 & 5: Agent Registry, Verbatim Prompts, and Per-Role Model Router', () => {
	it('loads all 8 verbatim prompt files and enforces per-role tool permissions', () => {
		const roles: AgentRole[] = ['orchestrator', 'setup', 'ui', 'backend', 'test', 'reviewer', 'research', 'summarizer'];
		for (const role of roles) {
			const prompt = loadAgentPrompt(role);
			assert.ok(prompt.length > 100, `Expected prompt for ${role} to be non-empty`);
			assert.ok(AGENT_REGISTRY[role].promptFile.endsWith(`${role}.md`));
		}

		// Tool permission checks from Stage 4 #3
		assert.equal(isToolAllowedForRole('orchestrator', 'edit_file'), false);
		assert.equal(isToolAllowedForRole('orchestrator', 'run_command'), false);
		assert.equal(isToolAllowedForRole('reviewer', 'edit_file'), false);
		assert.equal(isToolAllowedForRole('reviewer', 'read_file'), true);
		assert.equal(isToolAllowedForRole('research', 'web_search'), true);
		assert.equal(isToolAllowedForRole('research', 'edit_file'), false);
		assert.equal(isToolAllowedForRole('summarizer', 'edit_file'), false);

		// UI and Backend can only run typecheck/lint commands
		assert.equal(isCommandAllowedForRole('ui', 'npx tsc --noEmit'), true);
		assert.equal(isCommandAllowedForRole('ui', 'npm run lint'), true);
		assert.equal(isCommandAllowedForRole('ui', 'npm install axios'), false);
		assert.equal(isCommandAllowedForRole('backend', 'npm run typecheck'), true);
		assert.equal(isCommandAllowedForRole('backend', 'rm -rf src'), false);
	});

	it('enforces minimumModelSize, pins model per task, falls back on 429, and logs to RunLog', async () => {
		const runLog = new NodalRunLog();
		const router = new NodalModelRouter({
			runLog,
			config: {
				minimumModelSize: '10B',
				fallbackOn: ['429', 'timeout', 'empty_response', 'schema_invalid_twice'],
				providerDailyCaps: { openrouter: 2, groq: 100 },
				roles: {
					orchestrator: [
						{ provider: 'groq', model: 'llama-3.1-8b-instant', sizeB: 8 }, // must be excluded (< 10B)
						{ provider: 'groq', model: 'qwen/qwen3-32b', sizeB: 32 },
						{ provider: 'openrouter', model: 'openrouter/free', sizeB: 32 }
					],
					ui: [{ provider: 'groq', model: 'qwen/qwen3-32b', sizeB: 32 }],
					backend: [{ provider: 'groq', model: 'qwen/qwen3-32b', sizeB: 32 }],
					setup: [{ provider: 'google', model: 'gemini-3.5-flash-lite', sizeB: 15 }],
					test: [{ provider: 'google', model: 'gemini-3.5-flash-lite', sizeB: 15 }],
					research: [{ provider: 'google', model: 'gemini-3.5-flash-lite', sizeB: 15 }],
					reviewer: [{ provider: 'groq', model: 'qwen/qwen3-32b', sizeB: 32 }],
					summarizer: [
						{ provider: 'groq', model: 'llama-3.1-8b-instant', sizeB: 8 } // allowed for summarizer
					]
				}
			}
		});

		const orchCandidates = router.getCandidatesForRole('orchestrator');
		assert.deepEqual(orchCandidates.map(c => c.model), ['qwen/qwen3-32b', 'openrouter/free']);
		const sumCandidates = router.getCandidatesForRole('summarizer');
		assert.deepEqual(sumCandidates.map(c => c.model), ['llama-3.1-8b-instant']);

		// Force fallback on 429 from first candidate to second candidate
		const tried: string[] = [];
		const res = await router.executeWithFallback({
			role: 'orchestrator',
			taskId: 'T_FALLBACK',
			run: async candidate => {
				tried.push(`${candidate.provider}/${candidate.model}`);
				if (candidate.model === 'qwen/qwen3-32b') {
					throw new Error('HTTP 429 rate limit exceeded');
				}
				return { result: 'fallback-succeeded', tokensUsed: 120 };
			}
		});

		assert.equal(res.result, 'fallback-succeeded');
		assert.equal(res.candidate.model, 'openrouter/free');
		assert.deepEqual(tried, ['groq/qwen/qwen3-32b', 'openrouter/openrouter/free']);

		// Verify run log captured started -> fallback -> started -> succeeded
		const modelLogs = runLog.getEntries(20).filter(e => e.kind === 'model');
		assert.equal(modelLogs.length, 4);
		assert.match(modelLogs[1].summary, /status=fallback/);
		assert.match(modelLogs[3].summary, /status=succeeded/);
	});
});
