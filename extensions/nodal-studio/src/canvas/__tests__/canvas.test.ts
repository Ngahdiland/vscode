/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { resolveElementSource } from '../../agent/sourceMapper';
import { CanvasPreviewProxy, injectInspectorScript, isLocalhostUrl } from '../canvasProxyServer';
import { applyVisualPatchToSource } from '../canvasStyleWriter';

describe('Nodal Visual Canvas (Style Writer, Source Mapper, Localhost Proxy)', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-canvas-test-'));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it('maps selected DOM element hints to exact TSX source file and writes visual edits atomically', () => {
		const heroRel = 'src/components/Hero.tsx';
		const heroAbs = path.join(tmpDir, heroRel);
		fs.mkdirSync(path.dirname(heroAbs), { recursive: true });
		fs.writeFileSync(
			heroAbs,
			[
				'export function Hero() {',
				'  return (',
				'    <button id="hero-cta" className="btn-primary">Get Started</button>',
				'  );',
				'}'
			].join('\n'),
			'utf8'
		);

		const mapped = resolveElementSource(tmpDir, {
			tagName: 'button',
			id: 'hero-cta',
			textContent: 'Get Started'
		});
		assert.ok(mapped);
		assert.equal(mapped.sourceFile, 'src/components/Hero.tsx');
		assert.equal(mapped.startLine, 3);

		const writeRes = applyVisualPatchToSource(tmpDir, mapped.sourceFile, mapped.startLine, {
			originalTextContent: 'Get Started',
			textContent: 'Launch Now',
			backgroundColor: '#22C55E',
			borderRadius: '10px'
		});
		assert.equal(writeRes.ok, true);
		assert.equal(writeRes.changed, true);

		const updated = fs.readFileSync(heroAbs, 'utf8');
		assert.match(updated, /Launch Now/);
		assert.match(updated, /backgroundColor: '#22C55E'/);
		assert.match(updated, /borderRadius: '10px'/);
	});

	it('writes inline styles cleanly to HTML files and blocks path traversal', () => {
		const htmlAbs = path.join(tmpDir, 'index.html');
		fs.writeFileSync(htmlAbs, '<html><body>\n<h1 class="title">Welcome</h1>\n</body></html>', 'utf8');

		const res = applyVisualPatchToSource(tmpDir, 'index.html', 2, {
			color: '#4ADE80',
			fontSize: '32px'
		});
		assert.equal(res.ok, true);
		assert.equal(res.changed, true);
		assert.match(fs.readFileSync(htmlAbs, 'utf8'), /style="color: #4ADE80; font-size: 32px;"/);

		const bad = applyVisualPatchToSource(tmpDir, '../escape.html', 1, { color: 'red' });
		assert.equal(bad.ok, false);
	});

	it('proxies localhost HTML with injected inspector script and leaves non-HTML and remote URLs untouched', async () => {
		assert.equal(isLocalhostUrl('http://localhost:3000/dashboard'), true);
		assert.equal(isLocalhostUrl('https://evil.example.com'), false);
		assert.match(injectInspectorScript('<html><body><h1>Hi</h1></body></html>'), /data-nodal-canvas-inspector="1"/);

		const upstream = http.createServer((req, res) => {
			if (req.url === '/api/data') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ ok: true }));
				return;
			}
			res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
			res.end('<!DOCTYPE html><html><body><h1>Live App</h1></body></html>');
		});

		await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', () => resolve()));
		const addr = upstream.address();
		const port = addr && typeof addr === 'object' ? addr.port : 0;

		const proxy = new CanvasPreviewProxy();
		try {
			// Remote URL is returned directly (never proxied)
			assert.equal(await proxy.start('https://example.com'), 'https://example.com');

			const proxiedHtmlUrl = await proxy.start(`http://127.0.0.1:${port}/`);
			const htmlRes = await fetch(proxiedHtmlUrl);
			const htmlText = await htmlRes.text();
			assert.match(htmlText, /<h1>Live App<\/h1>/);
			assert.match(htmlText, /data-nodal-canvas-inspector="1"/);

			const proxiedApiUrl = await proxy.start(`http://127.0.0.1:${port}/api/data`);
			const apiRes = await fetch(proxiedApiUrl);
			const apiJson = await apiRes.json() as { ok: boolean };
			assert.equal(apiJson.ok, true);
		} finally {
			proxy.dispose();
			upstream.close();
		}
	});
});
