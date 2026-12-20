/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import {
	AgentEvent,
	RunId,
	Session
} from '../types';
import { EventBus } from '../store/eventBus';
import { FakeEventGenerator } from '../store/fakeEventGenerator';
import { RunStore } from '../store/runStore';
import { ContextInspectorEntry, ModelGateway, ModelProviderAdapter } from '../gateway/modelGateway';
import { SecretRedactor } from '../tools/redactor';
import { ToolExecutor } from '../tools/toolExecutor';
import { AppConcurrencyPool } from '../runtime/concurrencyPool';
import { RunNotification, SubagentOrchestrator } from '../runtime/orchestrator';
import { WorkspaceManager } from '../workspace/workspaceManager';
import { SubagentCommandRouter } from './commandRouter';
import { SubagentStore } from './subagentStore';

export interface SubagentsRuntimeOptions {
	readonly storageDir: string;
	readonly defaultWorkspaceRoot: string;
	readonly batchIntervalMs?: number;
	readonly modelProvider?: ModelProviderAdapter;
	readonly getKnownSecrets?: () => readonly string[];
	readonly isolateWorkspaces?: boolean;
	readonly maxConcurrentAgentsAppWide?: number;
	readonly onNotification?: (note: RunNotification) => void;
}

/**
 * Top-level S0 foundation runtime that coordinates persistence, event streaming,
 * state hydration, crash recovery, and validated command dispatch.
 */
export class SubagentsFoundationRuntime {
	public readonly runStore: RunStore;
	public readonly eventBus: EventBus;
	public readonly store: SubagentStore;
	public readonly fakeGenerator: FakeEventGenerator;
	public readonly redactor: SecretRedactor;
	public readonly concurrencyPool: AppConcurrencyPool;
	public readonly workspaceManager: WorkspaceManager;
	public readonly gateway?: ModelGateway;
	public readonly toolExecutor?: ToolExecutor;
	public readonly orchestrator?: SubagentOrchestrator;
	public readonly router: SubagentCommandRouter;
	private readonly busSub: { dispose(): void };

	constructor(options: SubagentsRuntimeOptions) {
		this.runStore = new RunStore({ storageDir: options.storageDir });
		this.redactor = new SecretRedactor();
		this.concurrencyPool = new AppConcurrencyPool(options.maxConcurrentAgentsAppWide ?? 6);
		this.workspaceManager = new WorkspaceManager(options.storageDir);
		this.eventBus = new EventBus({
			runStore: this.runStore,
			batchIntervalMs: options.batchIntervalMs ?? 50,
			getKnownSecrets: options.getKnownSecrets
		});
		this.store = new SubagentStore();

		// Wire EventBus batches directly into the shared reactive store
		this.busSub = this.eventBus.onBatch(batch => {
			this.store.applyEvents(batch);
		});

		this.fakeGenerator = new FakeEventGenerator({
			eventBus: this.eventBus,
			runStore: this.runStore,
			store: this.store
		});

		if (options.modelProvider) {
			this.gateway = new ModelGateway({
				provider: options.modelProvider,
				eventBus: this.eventBus,
				redactor: this.redactor,
				getKnownSecrets: options.getKnownSecrets
			});
			this.toolExecutor = new ToolExecutor({
				eventBus: this.eventBus,
				redactor: this.redactor,
				getKnownSecrets: options.getKnownSecrets
			});
			this.orchestrator = new SubagentOrchestrator({
				gateway: this.gateway,
				toolExecutor: this.toolExecutor,
				eventBus: this.eventBus,
				runStore: this.runStore,
				store: this.store,
				concurrencyPool: this.concurrencyPool,
				workspaceManager: this.workspaceManager,
				isolateWorkspaces: options.isolateWorkspaces ?? false,
				onNotification: options.onNotification
			});
		}

		this.router = new SubagentCommandRouter({
			runStore: this.runStore,
			eventBus: this.eventBus,
			store: this.store,
			defaultWorkspaceRoot: options.defaultWorkspaceRoot,
			mockRunLauncher: this.fakeGenerator,
			orchestrator: this.orchestrator
		});

		this.initializeFromDisk(options.defaultWorkspaceRoot);
	}

	private initializeFromDisk(defaultWorkspaceRoot: string): void {
		// Crash recovery: mark any previously running runs as paused
		this.runStore.recoverInterruptedRuns();

		let sessions = this.runStore.loadSessions();
		if (sessions.length === 0) {
			const now = Date.now();
			const defaultSession: Session = {
				id: `sess_${crypto.randomBytes(6).toString('hex')}`,
				title: 'Main Session',
				createdAt: now,
				updatedAt: now,
				runIds: [],
				messages: [],
				workspace: {
					kind: 'shared',
					rootPath: defaultWorkspaceRoot
				},
				privacyMode: 'standard',
				autoRun: false
			};
			this.runStore.saveSession(defaultSession);
			sessions = [defaultSession];
		}

		const runs = this.runStore.loadAllRuns();
		const eventsByRun: Record<RunId, readonly AgentEvent[]> = {};
		for (const run of runs) {
			eventsByRun[run.id] = this.runStore.loadRunEvents(run.id);
		}
		const settings = this.runStore.loadSettings();

		this.store.hydrate({
			sessions,
			runs,
			eventsByRun,
			settings,
			activeSessionId: sessions[0]?.id ?? null
		});
	}

	public getContextInspector(runId?: RunId): readonly ContextInspectorEntry[] {
		return this.gateway?.getInspectorEntries(runId) ?? [];
	}

	public dispose(): void {
		this.orchestrator?.dispose();
		this.router.dispose();
		this.busSub.dispose();
		this.eventBus.dispose();
	}
}
