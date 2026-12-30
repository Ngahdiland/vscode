/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

// Provide a minimal 'vscode' stub so webview HTML renderers can be imported and tested under node --test
const origLoad = (Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load = function (
	request: string,
	parent: unknown,
	isMain: boolean
) {
	if (request === 'vscode') {
		return {
			workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
			window: {},
			commands: {},
			ViewColumn: { One: 1, Active: -1, Beside: -2 },
			ConfigurationTarget: { Global: 1 }
		};
	}
	return origLoad.call(this, request, parent, isMain);
};

export function assertStrictWebviewHtml(
	html: string,
	label: string,
	opts: { expectFrameSrc?: boolean } = {}
): void {
	const cspMatch = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"\s*\/?>/i);
	assert.ok(cspMatch, `${label}: missing Content-Security-Policy meta tag`);
	const csp = cspMatch[1];
	assert.ok(!csp.includes('unsafe-inline'), `${label}: CSP must not contain unsafe-inline: ${csp}`);
	assert.ok(!csp.includes('unsafe-eval'), `${label}: CSP must not contain unsafe-eval: ${csp}`);
	assert.match(csp, /default-src 'none'/, `${label}: CSP must set default-src 'none'`);
	assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]+'/, `${label}: CSP must use script-src nonce`);
	assert.match(csp, /style-src 'nonce-[A-Za-z0-9+/=]+'/, `${label}: CSP must use style-src nonce`);
	if (opts.expectFrameSrc) {
		assert.match(csp, /frame-src http: https:/, `${label}: CSP must restrict frame-src to http: https:`);
	}

	const nonceMatch = csp.match(/script-src 'nonce-([^']+)'/);
	assert.ok(nonceMatch, `${label}: missing script nonce`);
	const nonce = nonceMatch[1];
	assert.ok(html.includes(`<style nonce="${nonce}">`), `${label}: missing matching nonce on <style>`);
	assert.ok(html.includes(`<script nonce="${nonce}">`), `${label}: missing matching nonce on <script>`);

	// Zero inline event handlers
	assert.equal(
		/\bon(?:click|submit|change|keydown|keyup|input|focus|blur|error|load)\s*=/i.test(html),
		false,
		`${label}: found inline event handler`
	);
	// Zero inline style attributes
	assert.equal(/\sstyle="/i.test(html), false, `${label}: found inline style attribute`);
}

test('sidebarViews webviews enforce strict nonce CSP, zero inline handlers, and escape hostile template data', () => {
	const {
		renderAgentSidebarHtml,
		renderCanvasControlsHtml,
		renderStoreEditorHtml,
		renderTemplateStoreSidebarHtml
	} = require('../../views/sidebarViews') as typeof import('../../views/sidebarViews');

	assertStrictWebviewHtml(renderAgentSidebarHtml(), 'NodalAgentViewProvider');
	const canvasControlsHtml = renderCanvasControlsHtml();
	assertStrictWebviewHtml(canvasControlsHtml, 'NodalCanvasControlsViewProvider');
	assert.ok(canvasControlsHtml.includes('Open Canvas'));
	assert.equal(canvasControlsHtml.includes('Split Canvas'), false);
	assert.equal(canvasControlsHtml.includes('Full Preview'), false);
	assert.equal(canvasControlsHtml.includes('Code View'), false);
	assertStrictWebviewHtml(renderStoreEditorHtml({ mode: 'all' }, []), 'NodalStoreEditorPanel (clean)');
	assertStrictWebviewHtml(renderTemplateStoreSidebarHtml([]), 'NodalTemplateStoreViewProvider (clean)');

	const hostileTemplate = {
		id: `tpl" onclick="alert(1)</script>`,
		name: `Evil <script>alert(1)</script> ' "`,
		category: `Cat</script><img src=x onerror=alert(1)>`,
		owner: `owner" onload="x()`,
		licence: `MIT'`,
		sourceLink: 'https://example.com',
		palette: ['#000000', 'red; background:url(javascript:alert(1))'],
		fonts: 'Inter</script>',
		imageUrl: 'javascript:alert(1)'
	};

	const storeHtml = renderStoreEditorHtml({ mode: 'detail', templateId: hostileTemplate.id }, [hostileTemplate]);
	assert.equal(storeHtml.includes('</script><img'), false, 'hostile </script> must be escaped in embedded JSON');
	assert.equal(storeHtml.includes('<script>alert(1)</script>'), false, 'hostile <script> must be escaped in embedded JSON');
	const storeMarkupOnly = storeHtml.slice(0, storeHtml.indexOf('<script'));
	assert.equal(/\bon(?:click|submit|change|keydown|keyup|input|focus|blur|error|load)\s*=/i.test(storeMarkupOnly), false);

	const sidebarStoreHtml = renderTemplateStoreSidebarHtml([hostileTemplate]);
	assert.equal(sidebarStoreHtml.includes('</script><img'), false, 'hostile </script> must be escaped in embedded JSON');
	const sidebarMarkupOnly = sidebarStoreHtml.slice(0, sidebarStoreHtml.indexOf('<script'));
	assert.equal(/\bon(?:click|submit|change|keydown|keyup|input|focus|blur|error|load)\s*=/i.test(sidebarMarkupOnly), false);
});

test('nodalSettings webview enforces strict nonce CSP, zero inline handlers, and escapes hostile user/memory data', () => {
	const { renderNodalSettingsHtml } = require('../../settings/nodalSettings') as typeof import('../../settings/nodalSettings');

	const baseParams = {
		startTab: 'general',
		model: 'nodal',
		mode: 'large',
		sendShortcut: 'enter',
		queueBehavior: 'queue',
		autoOpenAgent: true,
		currentTheme: 'Nodal Dark',
		fontSize: 14,
		notifyComplete: true,
		notifyApproval: true,
		approvalMode: 'risky',
		previewUrl: 'http://localhost:3000',
		memData: { global: [], project: [] },
		displayName: 'Jane Doe',
		displayEmail: 'jane@example.com',
		sessionProvider: 'email',
		gatewayUrl: 'https://nodal-web-app.vercel.app/api/ai/chat',
		isLocalOverride: false,
		siteUrl: 'https://nodal-web-app.vercel.app'
	};

	assertStrictWebviewHtml(renderNodalSettingsHtml(baseParams), 'NodalSettings (clean)');

	const hostileHtml = renderNodalSettingsHtml({
		...baseParams,
		previewUrl: 'http://localhost:3000" autofocus onfocus="alert(1)',
		memData: {
			global: [
				{
					id: `m1" onclick="alert(1)`,
					text: `Use pnpm <img src=x onerror=alert(1)> ' "`,
					scope: 'global',
					status: 'confirmed',
					seenCount: 2,
					createdAt: 1700000000000,
					updatedAt: 1700000000000
				}
			],
			project: []
		},
		displayName: `<script>alert(1)</script> ' "`,
		displayEmail: `evil@example.com"><svg onload=alert(1)>`,
		sessionProvider: `email"`
	});

	assert.equal(hostileHtml.includes('<script>alert(1)</script>'), false);
	assert.equal(hostileHtml.includes('<img src=x onerror=alert(1)>'), false);
	assert.equal(hostileHtml.includes('<svg onload=alert(1)>'), false);
	assert.ok(hostileHtml.includes('data-mem-id="m1&quot; onclick=&quot;alert(1)"'));
});

test('canvasPanel webview enforces strict nonce CSP with http(s) frame-src, zero inline handlers, and escapes hostile data', () => {
	const { renderCanvasPanelHtml } = require('../../views/canvasPanel') as typeof import('../../views/canvasPanel');

	const cleanHtml = renderCanvasPanelHtml({
		viewport: 'desktop',
		canvasEditEnabled: false,
		promptPickerEnabled: false,
		previewUrl: 'http://localhost:3000',
		proxiedUrl: 'http://127.0.0.1:45555/',
		activeStaticFile: null,
		detectedProject: {
			kind: 'dev-server',
			framework: 'Next.js',
			language: 'TypeScript',
			previewUrl: 'http://localhost:3000',
			devCommand: 'npm run dev',
			runHint: 'Run npm run dev',
			htmlFiles: ['index.html', 'about.html']
		},
		serverReachable: true,
		serverStarting: false,
		highlightedElement: null,
		reloadNonce: 1
	});
	assertStrictWebviewHtml(cleanHtml, 'NodalCanvasPanel (clean)', { expectFrameSrc: true });
	assert.ok(cleanHtml.includes('<iframe id="previewFrame" src="http://127.0.0.1:45555/?_nodal_r=1"'));

	const hostileHtml = renderCanvasPanelHtml({
		viewport: 'desktop',
		canvasEditEnabled: true,
		promptPickerEnabled: false,
		previewUrl: 'javascript:alert(1)',
		proxiedUrl: 'javascript:alert(1)',
		activeStaticFile: null,
		detectedProject: {
			kind: 'dev-server',
			framework: 'Next.js<script>alert(1)</script>',
			language: 'TS',
			previewUrl: 'http://localhost:3000',
			devCommand: 'npm run dev" onclick="alert(1)',
			runHint: 'Run npm run dev',
			htmlFiles: ['a.html', `b"><img src=x onerror=alert(1)>.html`]
		},
		serverReachable: true,
		serverStarting: false,
		highlightedElement: {
			tagName: 'div',
			label: '</script><script>alert(1)</script>',
			capturedAt: 1700000000000
		},
		reloadNonce: 2
	});
	// javascript: proxiedUrl must not render an iframe
	assert.equal(hostileHtml.includes('<iframe'), false);
	assert.equal(hostileHtml.includes('<script>alert(1)</script>'), false);
	assert.equal(hostileHtml.includes('<img src=x onerror=alert(1)>'), false);

	// Compact single-line pinpoint prompt bar with selected label, mic button, and send button
	assert.ok(cleanHtml.includes('<input type="text" id="pinpointInput"'));
	assert.ok(cleanHtml.includes('id="pinpointRecBtn"'));
	assert.ok(cleanHtml.includes('id="pinpointTag"'));
	assert.equal(cleanHtml.includes('<textarea id="pinpointInput"'), false);

	// Inspector script maintains persistent selectedBox highlight separately from hoverBox
	const { injectInspectorScript } = require('../../canvas/canvasProxyServer') as typeof import('../../canvas/canvasProxyServer');
	const injected = injectInspectorScript('<html><body><button id="cta">Go</button></body></html>');
	assert.ok(injected.includes('selectedBox'));
	assert.ok(injected.includes('nodal-canvas:clear-selection'));
});

test('nodalVoice webview enforces strict nonce CSP and zero inline handlers in dictate and live modes', () => {
	const { renderVoiceWebview } = require('../../voice/nodalVoice') as typeof import('../../voice/nodalVoice');

	assertStrictWebviewHtml(renderVoiceWebview('dictate'), 'NodalVoice (dictate)');
	assertStrictWebviewHtml(renderVoiceWebview('live'), 'NodalVoice (live)');
});
