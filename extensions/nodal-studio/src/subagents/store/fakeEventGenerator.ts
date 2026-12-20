/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import {
	AgentEvent,
	RunId,
	SessionId,
	SubagentCancellationToken,
	Task
} from '../types';
import { EventBus } from './eventBus';
import { RunStore } from './runStore';
import { SubagentStore } from '../ui/subagentStore';
import { MockRunLauncher } from '../ui/commandRouter';

function delayWithCancel(ms: number, token: SubagentCancellationToken): Promise<boolean> {
	if (token.isCancellationRequested) {
		return Promise.resolve(false);
	}
	if (ms <= 0) {
		return Promise.resolve(true);
	}
	return new Promise(resolve => {
		const timer = setTimeout(() => {
			sub.dispose();
			resolve(true);
		}, ms);
		const sub = token.onCancellationRequested(() => {
			clearTimeout(timer);
			sub.dispose();
			resolve(false);
		});
	});
}

export interface FakeEventGeneratorOptions {
	readonly eventBus: EventBus;
	readonly runStore: RunStore;
	readonly store: SubagentStore;
}

/**
 * Deterministic fake event generator for S0 UI development and integration tests.
 * Simulates a parallel UI + Backend + Tester run without real model API calls.
 */
export class FakeEventGenerator implements MockRunLauncher {
	private readonly eventBus: EventBus;
	private readonly runStore: RunStore;
	private readonly store: SubagentStore;

	constructor(options: FakeEventGeneratorOptions) {
		this.eventBus = options.eventBus;
		this.runStore = options.runStore;
		this.store = options.store;
	}

	public async startMockRun(params: {
		sessionId: SessionId;
		request: string;
		stepDelayMs: number;
		cancellationToken: SubagentCancellationToken;
	}): Promise<RunId> {
		const runId = `run_${crypto.randomBytes(6).toString('hex')}`;
		void this.executeMockSequence(runId, params.sessionId, params.request, params.stepDelayMs, params.cancellationToken);
		return runId;
	}

	/**
	 * Runs the full deterministic sequence and resolves when finished or cancelled.
	 * Useful directly in tests to await completion cleanly.
	 */
	public async executeMockSequence(
		runId: RunId,
		sessionId: SessionId,
		request: string,
		stepDelayMs: number,
		token: SubagentCancellationToken
	): Promise<void> {
		const persistSnapshot = () => {
			this.eventBus.flush();
			const state = this.store.getState();
			const run = state.runs[runId];
			if (run) {
				this.runStore.saveRun(run);
			}
			const session = state.sessions[sessionId];
			if (session) {
				this.runStore.saveSession(session);
			}
		};

		const emitStep = async (event: AgentEvent): Promise<boolean> => {
			if (token.isCancellationRequested) {
				return false;
			}
			this.eventBus.emit(event);
			if (event.type === 'run.created' || event.type === 'run.status' || event.type === 'task.status' || event.type === 'plan.proposed') {
				persistSnapshot();
			}
			return delayWithCancel(stepDelayMs, token);
		};

		const tContract = 'task_contract';
		const tUi = 'task_ui';
		const tBackend = 'task_backend';
		const tTester = 'task_tester';

		const tasks: Task[] = [
			{
				id: tContract,
				title: 'Define Auth API & Form Contract',
				goal: 'Specify POST /api/login payload, response shape, and LoginForm props.',
				role: 'orchestrator',
				dependsOn: [],
				ownedPaths: [],
				readPaths: ['src/**'],
				expectedOutputs: ['Shared login contract'],
				status: 'queued',
				attempts: 0,
				maxAttempts: 2
			},
			{
				id: tUi,
				title: 'Build LoginForm Component',
				goal: 'Create responsive LoginForm with validation matching the contract.',
				role: 'ui',
				dependsOn: [tContract],
				ownedPaths: ['src/components/LoginForm.tsx'],
				readPaths: [],
				expectedOutputs: ['LoginForm component'],
				status: 'queued',
				waitingOn: [tContract],
				attempts: 0,
				maxAttempts: 2
			},
			{
				id: tBackend,
				title: 'Implement POST /api/login Route',
				goal: 'Validate credentials and return session token using env var names only.',
				role: 'backend',
				dependsOn: [tContract],
				ownedPaths: ['src/api/login.ts'],
				readPaths: [],
				expectedOutputs: ['POST /api/login handler'],
				status: 'queued',
				waitingOn: [tContract],
				attempts: 0,
				maxAttempts: 2
			},
			{
				id: tTester,
				title: 'Write & Run Login Tests',
				goal: 'Verify LoginForm and POST /api/login integration.',
				role: 'tester',
				dependsOn: [tUi, tBackend],
				ownedPaths: ['tests/login.test.ts'],
				readPaths: [],
				expectedOutputs: ['Passing login test suite'],
				status: 'queued',
				waitingOn: [tUi, tBackend],
				attempts: 0,
				maxAttempts: 2
			}
		];

		const now = () => Date.now();
		const sequence: AgentEvent[] = [
			{ type: 'run.created', runId, sessionId, request, mode: 'parallel', at: now() },
			{
				type: 'plan.proposed',
				runId,
				plan: {
					version: 1,
					rationale: 'Split UI and backend in parallel after defining a shared contract, then verify with tests.',
					taskOrder: [tContract, tUi, tBackend, tTester],
					approvedByUser: false
				},
				tasks,
				at: now()
			},
			{ type: 'run.status', runId, status: 'awaiting_approval', at: now() },
			{ type: 'plan.approved', runId, at: now() },
			{ type: 'run.status', runId, status: 'running', at: now() },
			{ type: 'task.status', runId, taskId: tContract, status: 'running', at: now() },
			{
				type: 'agent.status',
				runId,
				agentId: 'agent_orch_1',
				state: {
					id: 'agent_orch_1',
					runId,
					role: 'orchestrator',
					taskId: tContract,
					status: 'thinking',
					currentAction: 'Authoring shared API and component contract',
					model: 'claude-opus-4-6',
					lastEventAt: now()
				},
				at: now()
			},
			{
				type: 'contract.created',
				runId,
				contract: {
					version: 1,
					routes: [{ method: 'POST', path: '/api/login' }],
					components: [{ name: 'LoginForm', props: { onSuccess: '() => void' } }],
					envVarNames: ['AUTH_JWT_SECRET']
				},
				at: now()
			},
			{ type: 'task.status', runId, taskId: tContract, status: 'done', at: now() },
			{ type: 'task.status', runId, taskId: tUi, status: 'running', waitingOn: [], at: now() },
			{ type: 'task.status', runId, taskId: tBackend, status: 'running', waitingOn: [], at: now() },
			{
				type: 'agent.status',
				runId,
				agentId: 'agent_ui_1',
				state: {
					id: 'agent_ui_1',
					runId,
					role: 'ui',
					taskId: tUi,
					status: 'calling_tool',
					currentAction: 'Writing src/components/LoginForm.tsx',
					model: 'claude-sonnet-4-6',
					lastEventAt: now()
				},
				at: now()
			},
			{
				type: 'agent.status',
				runId,
				agentId: 'agent_backend_1',
				state: {
					id: 'agent_backend_1',
					runId,
					role: 'backend',
					taskId: tBackend,
					status: 'calling_tool',
					currentAction: 'Writing src/api/login.ts',
					model: 'claude-sonnet-4-6',
					lastEventAt: now()
				},
				at: now()
			},
			{ type: 'file.touched', runId, agentId: 'agent_ui_1', path: 'src/components/LoginForm.tsx', mode: 'write', at: now() },
			{ type: 'file.touched', runId, agentId: 'agent_backend_1', path: 'src/api/login.ts', mode: 'write', at: now() },
			{
				type: 'handoff.created',
				runId,
				taskId: tUi,
				handoff: {
					taskId: tUi,
					summary: 'Implemented LoginForm component with client-side validation and submit state.',
					filesChanged: [{ path: 'src/components/LoginForm.tsx', change: 'added' }],
					decisions: ['Used controlled inputs matching the contract props.'],
					openIssues: []
				},
				at: now()
			},
			{ type: 'task.status', runId, taskId: tUi, status: 'done', at: now() },
			{
				type: 'handoff.created',
				runId,
				taskId: tBackend,
				handoff: {
					taskId: tBackend,
					summary: 'Implemented POST /api/login handler referencing process.env.AUTH_JWT_SECRET.',
					filesChanged: [{ path: 'src/api/login.ts', change: 'added' }],
					decisions: ['Validated request body with Zod.'],
					openIssues: []
				},
				at: now()
			},
			{ type: 'task.status', runId, taskId: tBackend, status: 'done', at: now() },
			{ type: 'task.status', runId, taskId: tTester, status: 'running', waitingOn: [], at: now() },
			{
				type: 'agent.status',
				runId,
				agentId: 'agent_tester_1',
				state: {
					id: 'agent_tester_1',
					runId,
					role: 'tester',
					taskId: tTester,
					status: 'calling_tool',
					currentAction: 'Running login test suite',
					model: 'gemini-2.5-flash',
					lastEventAt: now()
				},
				at: now()
			},
			{
				type: 'tool.result',
				runId,
				agentId: 'agent_tester_1',
				tool: 'run_tests',
				ok: true,
				summary: '4 passed, 0 failed',
				at: now()
			},
			{ type: 'task.status', runId, taskId: tTester, status: 'done', at: now() },
			{
				type: 'usage.updated',
				runId,
				usage: {
					tokensIn: 4820,
					tokensOut: 1940,
					credits: 0.42,
					perAgent: {
						agent_orch_1: { tokensIn: 1100, tokensOut: 420, credits: 0.12 },
						agent_ui_1: { tokensIn: 1420, tokensOut: 640, credits: 0.13 },
						agent_backend_1: { tokensIn: 1380, tokensOut: 580, credits: 0.12 },
						agent_tester_1: { tokensIn: 920, tokensOut: 300, credits: 0.05 }
					}
				},
				at: now()
			},
			{
				type: 'run.summary',
				runId,
				summary: 'Mock run completed: defined contract, built LoginForm and POST /api/login in parallel, and verified with 4 passing tests.',
				at: now()
			},
			{ type: 'run.status', runId, status: 'completed', at: now() }
		];

		for (const event of sequence) {
			const shouldContinue = await emitStep(event);
			if (!shouldContinue) {
				break;
			}
		}

		persistSnapshot();
	}
}
