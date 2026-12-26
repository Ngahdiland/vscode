/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

export const DEFAULT_DACDRAFT_SITE_URL = 'https://nodal-web-app.vercel.app';

export type DacdraftAuthProviderId = 'google' | 'github' | 'microsoft';

export interface DacdraftCloudEndpoints {
	readonly siteUrl: string;
	readonly loginUrl: string;
	readonly accountUrl: string;
	readonly creditsUrl: string;
	readonly templatesApiUrl: string;
	readonly latestReleaseApiUrl: string;
	readonly agentGatewayUrl: string;
	readonly aiHealthUrl: string;
	readonly meApiUrl: string;
}

/**
 * Resolves the DACdraft Cloud endpoints from Nodal workspace settings,
 * safely falling back to the official default portal URL.
 */
export function getDacdraftCloudEndpoints(): DacdraftCloudEndpoints {
	const configured = vscode.workspace.getConfiguration('nodal.cloud').get<string>('siteUrl', DEFAULT_DACDRAFT_SITE_URL);
	let origin = DEFAULT_DACDRAFT_SITE_URL;

	if (configured && configured.trim()) {
		try {
			const parsed = new URL(configured.trim());
			if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
				origin = parsed.origin;
			}
		} catch {
			// Fall back to default official origin
		}
	}

	return {
		siteUrl: origin,
		loginUrl: `${origin}/login`,
		accountUrl: `${origin}/account`,
		creditsUrl: `${origin}/pricing`,
		templatesApiUrl: `${origin}/api/templates`,
		latestReleaseApiUrl: `${origin}/api/releases/latest`,
		agentGatewayUrl: `${origin}/api/ai/chat`,
		aiHealthUrl: `${origin}/api/ai/health`,
		meApiUrl: `${origin}/api/auth/me`
	};
}
