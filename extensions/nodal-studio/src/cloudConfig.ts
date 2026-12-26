/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

export const DEFAULT_DACDRAFT_SITE_URL = 'https://nodal-web-app.vercel.app';

export type DacdraftAuthProviderId = 'google' | 'github' | 'microsoft';

export interface DacdraftCloudEndpoints {
	readonly siteUrl: string;
	readonly isLocalOverride: boolean;
	readonly loginUrl: string;
	readonly accountUrl: string;
	readonly creditsUrl: string;
	readonly templatesApiUrl: string;
	readonly latestReleaseApiUrl: string;
	readonly agentGatewayUrl: string;
	readonly aiTranscribeUrl: string;
	readonly aiHealthUrl: string;
	readonly meApiUrl: string;
}

function parseValidOrigin(raw: string | undefined): string | null {
	if (!raw || !raw.trim()) {
		return null;
	}
	try {
		const parsed = new URL(raw.trim());
		if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
			return parsed.origin;
		}
	} catch {
		// Invalid URL
	}
	return null;
}

/**
 * Resolves the Nodal Cloud gateway endpoints from VS Code settings only
 * (never from a shipped .env file):
 * 1. `nodal.cloud.localDevUrl` (optional local development override)
 * 2. `nodal.cloud.siteUrl` (production default: https://nodal-web-app.vercel.app)
 */
export function getDacdraftCloudEndpoints(): DacdraftCloudEndpoints {
	const cfg = vscode.workspace.getConfiguration('nodal.cloud');
	const localOverride = parseValidOrigin(cfg.get<string>('localDevUrl', ''));
	const configuredProd = parseValidOrigin(cfg.get<string>('siteUrl', DEFAULT_DACDRAFT_SITE_URL));

	const isLocalOverride = Boolean(localOverride);
	const origin = localOverride ?? configuredProd ?? DEFAULT_DACDRAFT_SITE_URL;

	return {
		siteUrl: origin,
		isLocalOverride,
		loginUrl: `${origin}/login`,
		accountUrl: `${origin}/account`,
		creditsUrl: `${origin}/pricing`,
		templatesApiUrl: `${origin}/api/templates`,
		latestReleaseApiUrl: `${origin}/api/releases/latest`,
		agentGatewayUrl: `${origin}/api/ai/chat`,
		aiTranscribeUrl: `${origin}/api/ai/transcribe`,
		aiHealthUrl: `${origin}/api/ai/health`,
		meApiUrl: `${origin}/api/auth/me`
	};
}
