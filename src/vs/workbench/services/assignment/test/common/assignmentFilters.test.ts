/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ICopilotTokenInfo, IDefaultAccount, IEntitlementsData } from '../../../../../base/common/defaultAccount.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IDefaultAccountService } from '../../../../../platform/defaultAccount/common/defaultAccount.js';
import { TestInstantiationService } from '../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { mock } from '../../../../test/common/workbenchTestServices.js';
import { GitHubAssignmentsFilter, GitHubCoreAssignmentsFilterProvider } from '../../common/assignmentFilters.js';

suite('GitHubCoreAssignmentsFilterProvider', () => {

	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	class TestDefaultAccountService extends mock<IDefaultAccountService>() {
		private readonly accountChanged = disposables.add(new Emitter<IDefaultAccount | null>());
		override readonly onDidChangeDefaultAccount = this.accountChanged.event;
		override readonly onDidChangeCopilotTokenInfo = Event.None;
		override copilotTokenInfo: ICopilotTokenInfo | null = null;
		override currentDefaultAccount: IDefaultAccount | null = null;

		setEntitlements(entitlements?: Partial<IEntitlementsData>): void {
			this.currentDefaultAccount = entitlements ? new class extends mock<IDefaultAccount>() {
				override readonly entitlementsData = Object.assign(new class extends mock<IEntitlementsData>() { }(), entitlements);
			}() : null;
			this.accountChanged.fire(this.currentDefaultAccount);
		}
	}

	function createProvider(account: TestDefaultAccountService): GitHubCoreAssignmentsFilterProvider {
		const instantiationService = disposables.add(new TestInstantiationService());
		instantiationService.stub(IDefaultAccountService, account);
		return disposables.add(instantiationService.createInstance(GitHubCoreAssignmentsFilterProvider));
	}

	test('emits the core GitHub assignment filters map', () => {
		const account = new TestDefaultAccountService();
		account.setEntitlements({ analytics_tracking_id: 'tid-1', organization_login_list: ['github'], access_type_sku: 'pro', billable_owner: { universal_key: 'ea:dotcom:42', account_type: 'Enterprise Account' } });
		account.copilotTokenInfo = { sn: '1', fcv1: '0', st: 'proxima' };
		const provider = createProvider(account);

		const filters = provider.getFilters();
		assert.deepStrictEqual([...filters.entries()], [
			[GitHubAssignmentsFilter.CopilotTrackingId, 'tid-1'],
			[GitHubAssignmentsFilter.IsGhOrMsftStaff, '1'],
			[GitHubAssignmentsFilter.GhMsftOrExternal, 'github'],
			[GitHubAssignmentsFilter.CopilotSku, 'pro'],
			[GitHubAssignmentsFilter.CopilotIsSn, '1'],
			[GitHubAssignmentsFilter.CopilotIsFcv1, '0'],
			[GitHubAssignmentsFilter.CopilotBillableEntityId, 'ea:dotcom:42'],
			[GitHubAssignmentsFilter.CopilotIsProxima, '1'],
		]);
	});

	test('clears account filters on sign-out even before token info is cleared', () => {
		const account = new TestDefaultAccountService();
		account.setEntitlements({ analytics_tracking_id: 'old-user', access_type_sku: 'enterprise', organization_login_list: ['github'], billable_owner: { universal_key: 'ea:dotcom:42', account_type: 'Enterprise Account' } });
		account.copilotTokenInfo = { sn: '1', fcv1: '1', st: 'proxima' };
		const provider = createProvider(account);
		let changes = 0;
		disposables.add(provider.onDidChangeFilters(() => changes++));
		account.setEntitlements();
		assert.deepStrictEqual({ filters: Object.fromEntries(provider.getFilters()), changes }, {
			filters: {
				copilottrackingid: null,
				github_core_isghormsftstaff: '0',
				github_core_ghmsftorexternal: 'external',
				github_core_copilotsku: null,
				github_core_issn: '0',
				github_core_isfcv1: '0',
				github_core_copilotbillableentityid: null,
				github_core_isproxima: '0',
			},
			changes: 1,
		});
	});

	test('does not retain another account tracking id while the next account has no entitlements', () => {
		const account = new TestDefaultAccountService();
		const provider = createProvider(account);
		const values = [{ analytics_tracking_id: 'first' }, {}, { analytics_tracking_id: 'second' }, undefined];
		assert.deepStrictEqual(values.map(value => {
			account.setEntitlements(value);
			return provider.getFilterValue(GitHubAssignmentsFilter.CopilotTrackingId);
		}), ['first', null, 'second', null]);
	});

	test('reflects organization classification changes', () => {
		const account = new TestDefaultAccountService();
		const provider = createProvider(account);
		const organizations = [
			undefined,
			['microsoft'],
			['github'],
			['Visual-Studio-Code'],
			['microsoft', 'github', 'Visual-Studio-Code'],
			['unrecognized-org'],
			[],
			undefined,
		];

		assert.deepStrictEqual(organizations.map(organisations => {
			account.setEntitlements({ organization_login_list: organisations });
			const filters = provider.getFilters();
			return [
				filters.get(GitHubAssignmentsFilter.GhMsftOrExternal),
				filters.get(GitHubAssignmentsFilter.IsGhOrMsftStaff),
			];
		}), [
			['external', '0'],
			['microsoft', '1'],
			['github', '1'],
			['vscode', '1'],
			['vscode', '1'],
			['external', '0'],
			['external', '0'],
			['external', '0'],
		]);
	});

	test('includes staff without internal organizations and notifies on staff-only changes', () => {
		const account = new TestDefaultAccountService();
		account.setEntitlements({ organization_login_list: ['contoso'], is_staff: true });
		const provider = createProvider(account);
		let changes = 0;
		disposables.add(provider.onDidChangeFilters(() => changes++));

		assert.deepStrictEqual([true, false, false, true, undefined].map(isStaff => {
			account.setEntitlements({ organization_login_list: ['contoso'], is_staff: isStaff });
			const filters = provider.getFilters();
			return [
				filters.get(GitHubAssignmentsFilter.IsGhOrMsftStaff),
				filters.get(GitHubAssignmentsFilter.GhMsftOrExternal),
				changes,
			];
		}), [
			['1', 'external', 0],
			['0', 'external', 1],
			['0', 'external', 1],
			['1', 'external', 2],
			['0', 'external', 3],
		]);
	});

	test('sends the billable owner only while known and notifies when only it changes', () => {
		const account = new TestDefaultAccountService();
		const provider = createProvider(account);
		let changes = 0;
		disposables.add(provider.onDidChangeFilters(() => changes++));

		assert.deepStrictEqual(['ea:dotcom:42', 'ea:dotcom:42', 'user:dotcom:7', undefined].map(universalKey => {
			account.setEntitlements({ billable_owner: universalKey ? { universal_key: universalKey, account_type: 'Enterprise Account' } : null });
			return [provider.getFilters().get(GitHubAssignmentsFilter.CopilotBillableEntityId), changes];
		}), [
			['ea:dotcom:42', 1],
			['ea:dotcom:42', 1],
			['user:dotcom:7', 2],
			[null, 3],
		]);
	});

	test('omits a billable owner without a non-empty key and account type', () => {
		const account = new TestDefaultAccountService();
		const provider = createProvider(account);
		const billableOwners = [
			{ universal_key: 'ea:dotcom:42', account_type: '' },
			{ universal_key: 'ea:dotcom:42' },
			{ universal_key: '', account_type: 'User' },
			{ universal_key: 42, account_type: 'User' },
			'ea:dotcom:42',
		];

		assert.deepStrictEqual(billableOwners.map(billableOwner => {
			// Malformed values are what an unvalidated server response can contain.
			account.setEntitlements({ billable_owner: billableOwner as IEntitlementsData['billable_owner'] });
			return provider.getFilterValue(GitHubAssignmentsFilter.CopilotBillableEntityId);
		}), [null, null, null, null, null]);
	});

	test('fires onDidChangeFilters only when relevant inputs change', () => {
		const account = new TestDefaultAccountService();
		account.setEntitlements({ analytics_tracking_id: 'tid-1', organization_login_list: ['github'] });
		const provider = createProvider(account);

		let changes = 0;
		disposables.add(provider.onDidChangeFilters(() => changes++));

		// No relevant change -> no event.
		account.setEntitlements({ analytics_tracking_id: 'tid-1', organization_login_list: ['github'] });
		assert.strictEqual(changes, 0);

		// Org change -> event.
		account.setEntitlements({ analytics_tracking_id: 'tid-1', organization_login_list: ['microsoft'] });
		assert.strictEqual(changes, 1);

		// Tracking id change -> event.
		account.setEntitlements({ analytics_tracking_id: 'tid-2', organization_login_list: ['microsoft'] });
		assert.strictEqual(changes, 2);
	});
});
