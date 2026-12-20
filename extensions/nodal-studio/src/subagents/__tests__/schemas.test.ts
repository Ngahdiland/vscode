/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
	AgentEventSchema,
	ContractSchema,
	HandoffSchema,
	PlanSchema,
	RunBudgetSchema,
	SubagentCommandSchema,
	TaskSchema
} from '../types';

describe('Subagents Zod Schemas (S0)', () => {
	it('validates a valid Plan, Task, Contract, and Handoff', () => {
		const plan = PlanSchema.parse({
			version: 1,
			rationale: 'Build UI and backend in parallel.',
			taskOrder: ['t1', 't2'],
			approvedByUser: false
		});
		assert.equal(plan.version, 1);

		const task = TaskSchema.parse({
			id: 't1',
			title: 'Create login route',
			goal: 'Add POST /api/login',
			role: 'backend',
			dependsOn: [],
			ownedPaths: ['src/api/login.ts'],
			status: 'queued'
		});
		assert.equal(task.maxAttempts, 2);
		assert.equal(task.attempts, 0);

		const contract = ContractSchema.parse({
			version: 1,
			routes: [{ method: 'POST', path: '/api/login' }],
			envVarNames: ['JWT_SECRET', 'DB_URL']
		});
		assert.deepEqual(contract.envVarNames, ['JWT_SECRET', 'DB_URL']);

		const handoff = HandoffSchema.parse({
			taskId: 't1',
			summary: 'Implemented login handler with Zod validation.',
			filesChanged: [{ path: 'src/api/login.ts', change: 'added' }],
			decisions: ['Used HTTP-only cookies.'],
			openIssues: []
		});
		assert.equal(handoff.filesChanged.length, 1);
	});

	it('rejects invalid envVarNames containing values or lowercase characters', () => {
		const bad = ContractSchema.safeParse({
			version: 1,
			envVarNames: ['JWT_SECRET=supersecretvalue']
		});
		assert.equal(bad.success, false);
	});

	it('enforces RunBudget concurrency bounds (1-6)', () => {
		assert.equal(RunBudgetSchema.safeParse({ maxConcurrentAgents: 0 }).success, false);
		assert.equal(RunBudgetSchema.safeParse({ maxConcurrentAgents: 7 }).success, false);
		assert.equal(RunBudgetSchema.safeParse({ maxConcurrentAgents: 3 }).success, true);
	});

	it('validates AgentEvent discriminated union and rejects unknown event types', () => {
		const valid = AgentEventSchema.safeParse({
			type: 'task.status',
			runId: 'run_1',
			taskId: 't1',
			status: 'running',
			at: Date.now()
		});
		assert.equal(valid.success, true);

		const invalid = AgentEventSchema.safeParse({
			type: 'unknown.event',
			runId: 'run_1',
			at: Date.now()
		});
		assert.equal(invalid.success, false);
	});

	it('validates SubagentCommandSchema and rejects malformed commands', () => {
		assert.equal(
			SubagentCommandSchema.safeParse({ command: 'session.create', title: 'Feature X' }).success,
			true
		);
		assert.equal(
			SubagentCommandSchema.safeParse({ command: 'session.switch', sessionId: '' }).success,
			false
		);
		assert.equal(
			SubagentCommandSchema.safeParse({ command: 'shell.exec', cmd: 'rm -rf /' }).success,
			false
		);
	});
});
