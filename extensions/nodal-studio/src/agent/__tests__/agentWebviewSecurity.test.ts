/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
	DEFAULT_PREVIEW_URL,
	escapeHtml,
	renderNodalAgentUiHtml,
	sanitizePreviewUrl
} from '../../views/agentUiHtml';
import { buildSanitizedShellEnv } from '../safetyWall';

test('renderNodalAgentUiHtml emits strict CSP with nonce, no unsafe-inline, and zero inline event handlers', () => {
	const html = renderNodalAgentUiHtml('agentMode', 'https://example.com/logo.png', 'vscode-webview://test');

	// Strict CSP meta tag with script & style nonce and no unsafe-inline
	const cspMatch = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/);
	assert.ok(cspMatch, 'Missing Content-Security-Policy meta tag');
	const csp = cspMatch[1];
	assert.ok(!csp.includes('unsafe-inline'), `CSP must not allow unsafe-inline: ${csp}`);
	assert.ok(!csp.includes('unsafe-eval'), `CSP must not allow unsafe-eval: ${csp}`);
	assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]+'/);
	assert.match(csp, /style-src 'nonce-[A-Za-z0-9+/=]+'/);
	assert.match(csp, /frame-src http: https:/);

	// Matching nonce on <style> and <script>
	const nonceMatch = csp.match(/script-src 'nonce-([^']+)'/);
	assert.ok(nonceMatch);
	const nonce = nonceMatch[1];
	assert.ok(html.includes(`<style nonce="${nonce}">`), 'Missing nonce on <style>');
	assert.ok(html.includes(`<script nonce="${nonce}">`), 'Missing nonce on <script>');

	// Zero inline event handlers anywhere in HTML/template strings
	assert.equal(/\bon(?:click|submit|change|keydown|keyup|input|focus|blur|error|load)\s*=/i.test(html), false);
	// Zero inline style attributes
	assert.equal(/\sstyle="/i.test(html), false);
});

test('escapeHtml and sanitizePreviewUrl neutralize hostile filenames, IDs, and preview URLs', () => {
	const hostileFilename = `a" autofocus onfocus="post({type:'runTerminalCommand',command:'whoami'})" <script>alert(1)</script>`;
	const escapedFile = escapeHtml(hostileFilename);
	assert.ok(!escapedFile.includes('"'));
	assert.ok(!escapedFile.includes("'"));
	assert.ok(!escapedFile.includes('<'));
	assert.ok(!escapedFile.includes('>'));

	const hostileId = `id'"><img src=x onerror=alert(1)>`;
	const escapedId = escapeHtml(hostileId);
	assert.ok(!escapedId.includes('"'));
	assert.ok(!escapedId.includes("'"));
	assert.ok(!escapedId.includes('<'));

	// Preview URLs: only http and https allowed
	assert.equal(sanitizePreviewUrl('http://localhost:3000/dashboard'), 'http://localhost:3000/dashboard');
	assert.equal(sanitizePreviewUrl('https://example.com/app'), 'https://example.com/app');
	assert.equal(sanitizePreviewUrl('javascript:alert(1)'), DEFAULT_PREVIEW_URL);
	assert.equal(sanitizePreviewUrl('JAVASCRIPT:parent.post({type:"runTerminalCommand"})'), DEFAULT_PREVIEW_URL);
	assert.equal(sanitizePreviewUrl('data:text/html,<script>alert(1)</script>'), DEFAULT_PREVIEW_URL);
	assert.equal(sanitizePreviewUrl('file:///C:/Windows/System32/drivers/etc/hosts'), DEFAULT_PREVIEW_URL);
	assert.equal(sanitizePreviewUrl('vbscript:msgbox(1)'), DEFAULT_PREVIEW_URL);
	assert.equal(sanitizePreviewUrl('not a url'), DEFAULT_PREVIEW_URL);
});

test('agentUiBridge runTerminalCommand requires confirmation and uses sanitized environment', async () => {
	// Verify agentUiBridge source delegates runTerminalCommand through confirmation + buildSanitizedShellEnv
	const bridgeSrc = fs.readFileSync(
		path.resolve(__dirname, '../../../src/views/agentUiBridge.ts'),
		'utf8'
	);
	assert.match(bridgeSrc, /runConfirmedWebviewTerminalCommand/);
	assert.match(bridgeSrc, /vscode\.window\.showWarningMessage/);
	assert.match(bridgeSrc, /env:\s*buildSanitizedShellEnv\(\)/);

	// Verify buildSanitizedShellEnv strips secrets
	const prev = process.env.NODAL_WEBVIEW_SECRET_TEST;
	process.env.NODAL_WEBVIEW_SECRET_TEST = 'secret-value-xyz';
	try {
		const env = buildSanitizedShellEnv();
		assert.equal(env.NODAL_WEBVIEW_SECRET_TEST, undefined);
	} finally {
		if (prev === undefined) {
			delete process.env.NODAL_WEBVIEW_SECRET_TEST;
		} else {
			process.env.NODAL_WEBVIEW_SECRET_TEST = prev;
		}
	}
});

test('agent webview DOM handles hostile filenames, IDs, preview URLs, and button clicks cleanly under strict CSP', async () => {
	let playwright: any = null;
	for (const candidate of [
		path.resolve(__dirname, '../../../../../node_modules/playwright'),
		'playwright'
	]) {
		try {
			playwright = require(candidate);
			break;
		} catch {
			// try next
		}
	}
	if (!playwright) {
		return; // skip browser check if playwright is not installed
	}

	const html = renderNodalAgentUiHtml('agentMode', 'https://example.com/logo.png', 'https:');
	// Inject a tiny acquireVsCodeApi shim with the same nonce so the webview script can run in Chromium
	const nonceMatch = html.match(/script-src 'nonce-([^']+)'/);
	assert.ok(nonceMatch);
	const nonce = nonceMatch[1];
	const instrumentedHtml = html.replace(
		`<script nonce="${nonce}">`,
		`<script nonce="${nonce}">
window.__posted = [];
window.__xssTriggered = false;
window.acquireVsCodeApi = () => ({ postMessage: (m) => window.__posted.push(m) });
</script>
<script nonce="${nonce}">`
	);

	const tmpHtml = path.join(os.tmpdir(), `nodal-webview-test-${Date.now()}.html`);
	fs.writeFileSync(tmpHtml, instrumentedHtml, 'utf8');
	const browser = await playwright.chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		const pageErrors: string[] = [];
		page.on('pageerror', (err: Error) => pageErrors.push(err.message));
		await page.goto(`file:///${tmpHtml.replace(/\\/g, '/')}`, { waitUntil: 'load' });

		// Send signed-in state with hostile conversation ID, runId, model ID, and message content
		const hostileFile = `evil" autofocus onfocus="window.__xssTriggered=true;post({type:'runTerminalCommand',command:'pwn'})".tsx`;
		const hostileRunId = `run" onclick="window.__xssTriggered=true`;
		const hostileConvId = `conv'"><img src=x onerror="window.__xssTriggered=true">`;
		const hostileModelId = `model" onmouseover="window.__xssTriggered=true`;

		await page.evaluate(
			(arg: { hostileRunId: string; hostileConvId: string; hostileModelId: string; hostileFile: string }) => {
				const w = globalThis as any;
				w.dispatchEvent(new w.MessageEvent('message', {
					data: {
						type: 'state',
						workspaceName: 'test-ws',
						mode: 'small',
						model: arg.hostileModelId,
						models: [{ id: arg.hostileModelId, label: 'Test Model', bestFor: 'Testing' }],
						session: { name: 'Tester', email: 'test@example.com', provider: 'email', credits: 100 },
						diffs: [],
						checklist: [],
						isRunning: false,
						conversations: [{ id: arg.hostileConvId, title: 'Chat 1' }],
						activeConversation: {
							id: arg.hostileConvId,
							title: 'Chat 1',
							messages: [
								{
									id: 'm1',
									role: 'assistant',
									content: 'Done <script>window.__xssTriggered=true</script>',
									runId: arg.hostileRunId,
									modifiedFiles: ['app/page.tsx']
								}
							]
						}
					}
				}));
				w.dispatchEvent(new w.MessageEvent('message', {
					data: { type: 'workspaceFiles', files: [arg.hostileFile] }
				}));
			},
			{ hostileRunId, hostileConvId, hostileModelId, hostileFile }
		);

		// Click Files tab, then click the hostile file button
		await page.click('[data-action="openRightTab"][data-tab="files"]');
		await page.click('[data-action="openWorkspaceFile"]');

		// Click Undo button with hostile runId
		await page.click('[data-action="undoRun"]');

		// Click Conversation with hostile convId
		await page.click('[data-action="selectConversation"]');

		// Click Settings -> Models -> Select hostile model -> close
		await page.click('[data-action="toggleSettings"][data-open="true"]');
		await page.click('[data-action="setSettingsTab"][data-settings-tab="models"]');
		await page.click('[data-action="setModel"]');
		await page.click('[data-action="toggleSettings"][data-open="false"]');

		// Click Browser tab and submit a hostile javascript: URL
		await page.click('[data-action="openRightTab"][data-tab="browser"]');
		await page.fill('#previewUrlInput', 'javascript:window.__xssTriggered=true');
		await page.click('form[data-form="previewUrl"] button[type="submit"]');
		const iframeSrc = await page.getAttribute('iframe.preview-frame', 'src');
		assert.equal(iframeSrc, `${DEFAULT_PREVIEW_URL}/`);

		// Click Terminal tab and submit a command
		await page.click('[data-action="openRightTab"][data-tab="terminal"]');
		await page.fill('#termInput', 'git status');
		await page.click('form[data-form="terminal"] button[type="submit"]');

		const { xssTriggered, posted } = await page.evaluate(() => ({
			xssTriggered: (globalThis as any).__xssTriggered,
			posted: (globalThis as any).__posted
		}));

		assert.equal(xssTriggered, false, 'XSS must never execute');
		assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
		assert.ok(posted.some((m: any) => m.type === 'openWorkspaceFile' && m.path === hostileFile));
		assert.ok(posted.some((m: any) => m.type === 'undoRun' && m.runId === hostileRunId));
		assert.ok(posted.some((m: any) => m.type === 'selectConversation' && m.id === hostileConvId));
		assert.ok(posted.some((m: any) => m.type === 'setModel' && m.model === hostileModelId));
		assert.ok(posted.some((m: any) => m.type === 'runTerminalCommand' && m.command === 'git status'));
	} finally {
		await browser.close();
		fs.rmSync(tmpHtml, { force: true });
	}
});
