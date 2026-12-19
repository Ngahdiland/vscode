/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { IExperimentationFilterProvider } from 'tas-client';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { mapsStrictEqualIgnoreOrder } from '../../../../base/common/map.js';
import { isString } from '../../../../base/common/types.js';
import type { ICopilotTokenInfo, IEntitlementsData } from '../../../../base/common/defaultAccount.js';
import { getInternalOrg, isInternalAccount } from '../../../../platform/assignment/common/assignment.js';
import { IDefaultAccountService } from '../../../../platform/defaultAccount/common/defaultAccount.js';

/**
 * Whether the Copilot token stamp identifies a Proxima (data-residency) deployment.
 */
function isProximaStamp(tokenInfo: ICopilotTokenInfo | null | undefined): boolean {
	return !!tokenInfo?.st && tokenInfo.st !== 'dotcom';
}

/**
 * Returns the universal key of who pays for the user's Copilot, or `undefined` unless the
 * entitlements carry both the key and the account type as non-empty strings.
 */
function parseBillableOwner(entitlements: IEntitlementsData | undefined | null): string | undefined {
	// The response is not validated, so check the shape here.
	const universalKey: unknown = entitlements?.billable_owner?.universal_key;
	const accountType: unknown = entitlements?.billable_owner?.account_type;
	return isString(universalKey) && universalKey && isString(accountType) && accountType ? universalKey : undefined;
}

/**
 * userParam names for the new TAS assignments API (POST /api/v1/assignments) that carry
 * the GitHub account signals available in core. Hex org/business ids are not yet parsed
 * in core, so they are intentionally omitted here.
 */
export enum GitHubAssignmentsFilter {
	CopilotTrackingId = 'copilottrackingid',
	/** Whether the account is staff or belongs to a recognized internal organization. */
	IsGhOrMsftStaff = 'github_core_isghormsftstaff',
	GhMsftOrExternal = 'github_core_ghmsftorexternal',
	CopilotSku = 'github_core_copilotsku',
	CopilotIsSn = 'github_core_issn',
	CopilotIsFcv1 = 'github_core_isfcv1',
	/** The universal key of who pays for the user's Copilot. */
	CopilotBillableEntityId = 'github_core_copilotbillableentityid',
	/** Whether the account belongs to a Proxima deployment. */
	CopilotIsProxima = 'github_core_isproxima',
}

/**
 * Emits the core-available GitHub account filters for the new TAS assignments API using
 * the new userParam key names.
 */
export class GitHubCoreAssignmentsFilterProvider extends Disposable implements IExperimentationFilterProvider {
	private filters: Map<string, string | null>;

	private readonly _onDidChangeFilters = this._register(new Emitter<void>());
	readonly onDidChangeFilters = this._onDidChangeFilters.event;

	constructor(
		@IDefaultAccountService private readonly _defaultAccountService: IDefaultAccountService,
	) {
		super();

		this.filters = this.getFilters();
		this._register(this._defaultAccountService.onDidChangeDefaultAccount(() => this.update()));
		this._register(this._defaultAccountService.onDidChangeCopilotTokenInfo(() => this.update()));
	}

	private update(): void {
		const filters = this.getFilters();
		if (mapsStrictEqualIgnoreOrder(this.filters, filters)) {
			return;
		}
		this.filters = filters;
		this._onDidChangeFilters.fire();
	}

	getFilterValue(filter: string): string | null {
		const account = this._defaultAccountService.currentDefaultAccount;
		const entitlements = account?.entitlementsData;
		const tokenInfo = account ? this._defaultAccountService.copilotTokenInfo : null;
		switch (filter) {
			case GitHubAssignmentsFilter.CopilotTrackingId:
				return entitlements?.analytics_tracking_id ?? null;
			case GitHubAssignmentsFilter.IsGhOrMsftStaff:
				return isInternalAccount(entitlements?.is_staff, entitlements?.organization_login_list) ? '1' : '0';
			case GitHubAssignmentsFilter.GhMsftOrExternal:
				return getInternalOrg(entitlements?.organization_login_list) ?? 'external';
			case GitHubAssignmentsFilter.CopilotSku:
				return entitlements?.access_type_sku ?? null;
			case GitHubAssignmentsFilter.CopilotIsSn:
				return tokenInfo?.sn === '1' ? '1' : '0';
			case GitHubAssignmentsFilter.CopilotIsFcv1:
				return tokenInfo?.fcv1 === '1' ? '1' : '0';
			case GitHubAssignmentsFilter.CopilotBillableEntityId:
				return parseBillableOwner(entitlements) ?? null;
			case GitHubAssignmentsFilter.CopilotIsProxima:
				return isProximaStamp(tokenInfo) ? '1' : '0';
			default:
				return null;
		}
	}

	getFilters(): Map<string, string | null> {
		const filters = new Map<string, string | null>();
		for (const value of Object.values(GitHubAssignmentsFilter)) {
			filters.set(value, this.getFilterValue(value));
		}

		return filters;
	}
}
