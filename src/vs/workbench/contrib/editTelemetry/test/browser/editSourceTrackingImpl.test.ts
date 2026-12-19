/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { timeout } from '../../../../../base/common/async.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { constObservable, ISettableObservable, observableValue } from '../../../../../base/common/observable.js';
import { URI } from '../../../../../base/common/uri.js';
import { runWithFakedTimers } from '../../../../../base/test/common/timeTravelScheduler.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { OffsetRange } from '../../../../../editor/common/core/ranges/offsetRange.js';
import { computeStringDiffWithMetadata } from '../../../../../editor/common/services/editorWebWorker.js';
import { EditSources, EditSuggestionId } from '../../../../../editor/common/textModelEditSource.js';
import { ProviderId } from '../../../../../editor/common/languages.js';
import { TestLifecycleService } from '../../../../test/common/workbenchTestServices.js';
import { ServiceCollection } from '../../../../../platform/instantiation/common/serviceCollection.js';
import { TestInstantiationService } from '../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { ILogService, NullLogService } from '../../../../../platform/log/common/log.js';
import { ITelemetryService } from '../../../../../platform/telemetry/common/telemetry.js';
import { IUserAttentionService } from '../../../../services/userAttention/common/userAttentionService.js';
import { AnnotatedDocuments, UriVisibilityProvider } from '../../browser/helpers/annotatedDocuments.js';
import { DiffService } from '../../browser/helpers/documentWithAnnotatedEdits.js';
import { StringEditWithReason } from '../../browser/helpers/observableWorkspace.js';
import { IAiEditTelemetryService, IDocumentAuthorship } from '../../browser/telemetry/aiEditTelemetry/aiEditTelemetryService.js';
import { EditSourceTrackingImpl } from '../../browser/telemetry/editSourceTrackingImpl.js';
import { IScmRepoAdapter, ScmAdapter } from '../../browser/telemetry/scmAdapter.js';
import { IRandomService } from '../../browser/randomService.js';
import { MutableObservableWorkspace } from './editTelemetry.test.js';

suite('Edit Source Tracking Windows', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('flushes and recreates the long-term tracker on hash and branch changes', () => runWithFakedTimers({}, async () => {
		const context = setup();
		await timeout(10);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('hello'), 'alpha', chatEdit('request-1')));
		await timeout(1500);
		context.headHash.set('hash-2', undefined);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('alpha'), 'beta', chatEdit('request-2')));
		await timeout(1500);
		context.branch.set('feature', undefined);
		await timeout(10);

		assert.deepStrictEqual(context.details.map(event => ({
			trigger: event.trigger,
			requestId: event.requestId,
			modifiedCount: event.modifiedCount,
			deltaModifiedCount: event.deltaModifiedCount,
		})), [
			{ trigger: 'hashChange', requestId: 'request-1', modifiedCount: 5, deltaModifiedCount: 5 },
			{ trigger: 'branchChange', requestId: 'request-2', modifiedCount: 3, deltaModifiedCount: 3 },
		]);

		context.disposables.dispose();
	}));

	test('flushes the long-term tracker when the document closes', () => runWithFakedTimers({}, async () => {
		const context = setup();
		await timeout(10);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('hello'), 'alpha', chatEdit('request-1')));
		await timeout(1500);
		context.document.dispose();
		await timeout(0);

		assert.deepStrictEqual(context.details.map(event => ({
			trigger: event.trigger,
			requestId: event.requestId,
		})), [{ trigger: 'closed', requestId: 'request-1' }]);

		context.disposables.dispose();
	}));

	test('flushes and recreates the long-term tracker after ten hours', () => runWithFakedTimers({}, async () => {
		const context = setup();
		await timeout(10);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('hello'), 'alpha', chatEdit('request-1')));
		await timeout(1500);
		await timeout(10 * 60 * 60 * 1000);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('alpha'), 'beta', chatEdit('request-2')));
		await timeout(1500);
		context.headHash.set('hash-2', undefined);
		await timeout(10);

		assert.deepStrictEqual(context.details.map(event => ({
			trigger: event.trigger,
			requestId: event.requestId,
		})), [
			{ trigger: '10hours', requestId: 'request-1' },
			{ trigger: 'hashChange', requestId: 'request-2' },
		]);

		context.disposables.dispose();
	}));

	test('emits only the top thirty long-term sources by retained count', () => runWithFakedTimers({}, async () => {
		const context = setup();
		await timeout(10);

		for (let i = 1; i <= 31; i++) {
			context.document.applyEdit(StringEditWithReason.replace(
				OffsetRange.emptyAt(context.document.value.get().value.length),
				'x'.repeat(i),
				EditSources.unknown({ name: `source-${i}` }),
			));
		}
		await timeout(10);
		context.headHash.set('hash-2', undefined);
		await timeout(10);

		assert.deepStrictEqual({
			count: context.details.length,
			first: context.details[0].sourceKey,
			last: context.details.at(-1)?.sourceKey,
			containsSmallest: context.details.some(event => event.sourceKey === 'source:unknown-name:source-1'),
		}, {
			count: 30,
			first: 'source:unknown-name:source-31',
			last: 'source:unknown-name:source-2',
			containsSmallest: false,
		});

		context.disposables.dispose();
	}));

	test('Chat.applyEdits reports generated and retained characters by Auto tier', () => runWithFakedTimers({}, async () => {
		const context = setup();
		try {
			await timeout(10);
			const edits = [
				{ text: 'aaaaaa', autoTier: 'efficiency' },
				{ text: 'bbb', autoTier: 'efficiency' },
				{ text: 'ccccc', autoTier: 'balance' },
				{ text: 'dddd', autoTier: 'intelligence' },
				{ text: 'ee', autoTier: 'fast' },
				{ text: 'fff', autoTier: undefined },
				{ text: 'hh', autoTier: undefined, modelId: 'copilot/gpt-5' },
			];
			for (const [index, edit] of edits.entries()) {
				context.document.applyEdit(StringEditWithReason.replace(
					OffsetRange.emptyAt(context.document.value.get().value.length),
					edit.text,
					EditSources.chatApplyEdits({
						modelId: edit.modelId ?? 'copilot/auto',
						autoTier: edit.autoTier,
						sessionId: 'session',
						requestId: `request-${index}`,
						languageId: 'typescript',
						mode: 'agent',
						extensionId: { extensionId: 'github.copilot-chat', version: '1.0.0' },
						codeBlockSuggestionId: undefined,
					}),
				));
				await timeout(1500);
			}
			for (const text of ['aaa', 'ccccc']) {
				context.document.applyEdit(StringEditWithReason.replace(context.document.findRange(text), '', EditSources.cursor({ kind: 'type' })));
				await timeout(10);
			}
			context.document.dispose();
			await timeout(10);

			assert.deepStrictEqual(context.allDetails.filter(event => event.mode === 'longterm' && event.sourceKey.startsWith('source:Chat.applyEdits')).map(event => ({
				sourceKey: event.sourceKey,
				sourceKeyCleaned: event.sourceKeyCleaned,
				modelId: event.modelId,
				autoTier: event.autoTier,
				modifiedCount: event.modifiedCount,
				deltaModifiedCount: event.deltaModifiedCount,
				totalModifiedCount: event.totalModifiedCount,
			})), [
				{ autoTier: 'efficiency', modifiedCount: 6, deltaModifiedCount: 9 },
				{ autoTier: 'balance', modifiedCount: 0, deltaModifiedCount: 5 },
				{ autoTier: 'intelligence', modifiedCount: 4, deltaModifiedCount: 4 },
				{ autoTier: 'fast', modifiedCount: 2, deltaModifiedCount: 2 },
				{ autoTier: undefined, modifiedCount: 3, deltaModifiedCount: 3 },
				{ autoTier: undefined, modifiedCount: 2, deltaModifiedCount: 2, modelId: 'copilot|gpt-5' },
			].map(entry => ({
				...entry,
				modelId: entry.modelId ?? 'copilot|auto',
				sourceKey: `source:Chat.applyEdits-$modelId:${entry.modelId ?? 'copilot|auto'}${entry.autoTier ? `-$autoTier:${entry.autoTier}` : ''}-$extensionId:github.copilot-chat-$extensionVersion:1.0.0`,
				sourceKeyCleaned: 'source:Chat.applyEdits',
				totalModifiedCount: 17,
			})));
		} finally {
			context.disposables.dispose();
		}
	}));

	test('Chat.applyEdits reports HydraFusion models as separate rows after applying the source cap', () => runWithFakedTimers({}, async () => {
		const context = setup();
		try {
			await timeout(10);
			const models = Array.from({ length: 16 }, (_, index) => `model-${index}`);
			const fusionModels = ['hydrafusion', 'hydrafusion-max'];
			let index = 0;
			for (const modelId of models) {
				for (const fusionModel of fusionModels) {
					context.document.applyEdit(StringEditWithReason.replace(
						OffsetRange.emptyAt(context.document.value.get().value.length),
						'x',
						EditSources.chatApplyEdits({
							modelId,
							fusionModel,
							sessionId: 'session',
							requestId: `request-${index++}`,
							languageId: 'typescript',
							mode: 'agent',
							extensionId: undefined,
							codeBlockSuggestionId: undefined,
							origin: 'agentHost',
							harness: 'copilotcli',
						}),
					));
					await timeout(1500);
				}
			}
			context.document.dispose();
			await timeout(10);

			const rows = context.allDetails.filter(event => event.mode === 'longterm' && event.sourceKey.startsWith('source:Chat.applyEdits'));
			assert.deepStrictEqual({
				count: rows.length,
				sample: rows.filter(event => event.modelId === 'model-0').map(event => ({
					sourceKey: event.sourceKey,
					sourceKeyCleaned: event.sourceKeyCleaned,
					fusionModel: event.fusionModel,
				})).sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)),
			}, {
				count: models.length * fusionModels.length,
				sample: fusionModels.map(fusionModel => ({
					sourceKey: `source:Chat.applyEdits-$modelId:model-0-$fusionModel:${fusionModel}-$harness:copilotcli-$origin:agentHost`,
					sourceKeyCleaned: 'source:Chat.applyEdits-$harness:copilotcli-$origin:agentHost',
					fusionModel,
				})),
			});
		} finally {
			context.disposables.dispose();
		}
	}));

	test('starts after first visibility and keeps only the long-term tracker while hidden', () => runWithFakedTimers({}, async () => {
		const visible = observableValue('visible', false);
		const context = setup(visible);
		await timeout(10);

		assert.strictEqual(context.impl.docsState.get().size, 0);

		visible.set(true, undefined);
		const visibleState = context.impl.docsState.get().get(context.document);
		if (!visibleState) {
			throw new Error('Expected visible document state');
		}
		assert.ok(visibleState.longtermTracker.get());
		const firstWindowedTracker = visibleState.windowedTracker.get();
		assert.ok(firstWindowedTracker);
		assert.ok(visibleState.windowedFocusTracker.get());

		visible.set(false, undefined);
		const hiddenState = context.impl.docsState.get().get(context.document);
		if (!hiddenState) {
			throw new Error('Expected hidden document state');
		}
		assert.ok(hiddenState.longtermTracker.get());
		assert.strictEqual(hiddenState.windowedTracker.get(), undefined);
		assert.strictEqual(hiddenState.windowedFocusTracker.get(), undefined);

		visible.set(true, undefined);
		const visibleAgainState = context.impl.docsState.get().get(context.document);
		if (!visibleAgainState) {
			throw new Error('Expected visible document state after reopening');
		}
		assert.ok(visibleAgainState.windowedTracker.get());
		assert.notStrictEqual(visibleAgainState.windowedTracker.get(), firstWindowedTracker);

		context.disposables.dispose();
	}));

	test('reports who wrote the retained characters when the long-term window closes', () => runWithFakedTimers({}, async () => {
		const context = setup(undefined, 'one two');
		await timeout(10);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('one'), 'ONE', chatEdit('request-1')));
		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('two'), 'TWO', EditSources.reloadFromDisk()));
		context.document.applyEdit(StringEditWithReason.replace(OffsetRange.emptyAt(context.document.value.get().value.length), '!', EditSources.cursor({ kind: 'type' })));
		context.document.applyEdit(StringEditWithReason.replace(OffsetRange.emptyAt(context.document.value.get().value.length), ' ok', otherProviderCompletion()));
		await timeout(1500);
		context.headHash.set('hash-2', undefined);
		await timeout(10);

		assert.deepStrictEqual(context.authorship, [{ user: 1, ai: 6, external: 3 }]);

		context.disposables.dispose();
	}));

	test('reports who wrote the retained characters of open documents once shutdown starts, and only then', () => runWithFakedTimers({}, async () => {
		const context = setup(undefined, 'one two');
		await timeout(10);

		context.document.applyEdit(StringEditWithReason.replace(context.document.findRange('one'), 'ONE', chatEdit('request-1')));
		context.document.applyEdit(StringEditWithReason.replace(OffsetRange.emptyAt(context.document.value.get().value.length), '!', EditSources.cursor({ kind: 'type' })));
		await timeout(1500);
		context.lifecycleService.fireShutdown();
		const atShutdown = [...context.authorship];
		context.document.dispose();
		await timeout(10);

		assert.deepStrictEqual({ atShutdown, all: context.authorship }, {
			atShutdown: [{ user: 1, ai: 3, external: 0 }],
			all: [{ user: 1, ai: 3, external: 0 }],
		});

		context.disposables.dispose();
	}));

});

function setup(
	visible: ISettableObservable<boolean> = observableValue('visible', true),
	initialValue = 'hello',
	computeDiff: DiffService['computeDiff'] = async (original, modified) => computeStringDiffWithMetadata(original, modified, { maxComputationTimeMs: 500 }, 'advanced'),
) {
	const disposables = new DisposableStore();
	const headHash = observableValue('headHash', 'hash-1');
	const branch = observableValue('branch', 'main');
	const repo = {
		headCommitHashObs: headHash,
		headBranchNameObs: branch,
		isIgnored: async () => false,
	} satisfies IScmRepoAdapter;
	const details: Array<{ sourceKey: string; trigger: string; requestId: string | undefined; statsUuid: string; modifiedCount: number; deltaModifiedCount: number; totalModifiedCount: number }> = [];
	const allDetails: Array<{
		coarseDiffCount?: number;
		mode: string;
		sourceKey: string;
		sourceKeyCleaned: string;
		origin: string | undefined;
		provider: string | undefined;
		modelId: string | undefined;
		autoTier?: string;
		fusionModel?: string;
		conversationId: string | undefined;
		chatSessionId?: string;
		agentSessionId?: string;
		requestId: string | undefined;
		statsUuid: string;
		modifiedCount: number;
		deltaModifiedCount: number;
		totalModifiedCount: number;
	}> = [];
	const stats: Array<{
		coarseDiffCount?: number;
		statsUuid: string;
		otherAIModifiedCount: number;
		agentHostModifiedCount: number;
		externalModifiedCount: number;
		totalModifiedCharacters: number;
		agentHostAttributionCoverage?: 'complete' | 'partial';
		agentHostUntrackedEditCount?: number;
		agentHostUntrackedInsertedCount?: number;
	}> = [];
	const allStats: Array<typeof stats[number] & { mode: string }> = [];
	let uuid = 0;
	const instantiationService = disposables.add(new TestInstantiationService(new ServiceCollection(), false, undefined, true));
	instantiationService.stub(ITelemetryService, {
		publicLog2(eventName, data) {
			const eventData = data as { mode?: string } | undefined;
			if (eventName === 'editTelemetry.editSources.details') {
				allDetails.push(data as typeof allDetails[number]);
				if (eventData?.mode === 'longterm') {
					details.push(data as typeof details[number]);
				}
			} else if (eventName === 'editTelemetry.editSources.stats') {
				allStats.push(data as typeof allStats[number]);
				if (eventData?.mode === 'longterm') {
					stats.push(data as typeof stats[number]);
				}
			}
		},
	});
	instantiationService.stubInstance(DiffService, { computeDiff });
	instantiationService.stubInstance(ScmAdapter, { getRepo: () => repo });
	instantiationService.stubInstance(UriVisibilityProvider, { isVisible: (_uri, reader) => visible.read(reader) });
	instantiationService.stub(IRandomService, {
		_serviceBrand: undefined,
		generateUuid: () => `stats-${++uuid}`,
		generatePrefixedUuid: namespace => `${namespace}-${++uuid}`,
	});
	const focusTimers = new Map<number, Set<() => void>>();
	instantiationService.stub(IUserAttentionService, {
		_serviceBrand: undefined,
		isVsCodeFocused: constObservable(true),
		isUserActive: constObservable(true),
		hasUserAttention: constObservable(true),
		totalFocusTimeMs: 0,
		fireAfterGivenFocusTimePassed: (duration, callback) => {
			const callbacks = focusTimers.get(duration) ?? new Set();
			focusTimers.set(duration, callbacks);
			callbacks.add(callback);
			return { dispose: () => { callbacks.delete(callback); } };
		},
	});
	const authorship: IDocumentAuthorship[] = [];
	instantiationService.stub(IAiEditTelemetryService, {
		_serviceBrand: undefined,
		createSuggestionId: () => EditSuggestionId.newId(() => 'sgt-test'),
		handleCodeAccepted: () => { },
		handleCodeRejected: () => { },
		reportDocumentAuthorship: data => authorship.push(data),
	});
	instantiationService.stub(ILogService, new NullLogService());

	const workspace = new MutableObservableWorkspace();
	const annotatedDocuments = disposables.add(new AnnotatedDocuments(workspace, instantiationService));
	const lifecycleService = disposables.add(new TestLifecycleService());
	const impl = disposables.add(new EditSourceTrackingImpl(constObservable(true), annotatedDocuments, instantiationService, lifecycleService));
	const document = disposables.add(workspace.createDocument({
		uri: URI.file('C:\\repo\\file.ts'),
		initialValue,
		languageId: 'typescript',
	}));

	return {
		disposables, document, details, stats, allDetails, allStats, authorship, headHash, branch, impl, lifecycleService, fireFocusTimer: (duration: number) => {
			for (const callback of Array.from(focusTimers.get(duration) ?? [])) {
				callback();
			}
		}
	};
}

function otherProviderCompletion() {
	return EditSources.inlineCompletionAccept({
		nes: false,
		requestUuid: 'completion-1',
		languageId: 'typescript',
		providerId: ProviderId.fromExtensionId('acme.completions'),
		correlationId: undefined,
	});
}

function chatEdit(requestId: string) {
	return EditSources.chatApplyEdits({
		modelId: undefined,
		sessionId: 'session-1',
		requestId,
		languageId: 'typescript',
		mode: 'agent',
		extensionId: undefined,
		codeBlockSuggestionId: undefined,
	});
}
