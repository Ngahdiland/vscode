/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { URL } from 'url';

const INSPECTOR_SCRIPT = `
<script data-nodal-canvas-inspector="1">
(function() {
  var editMode = false;
  var selectedEl = null;

  var hoverBox = document.createElement('div');
  hoverBox.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483645;border:1.5px dashed rgba(34,197,94,0.8);background:rgba(34,197,94,0.06);border-radius:3px;display:none;transition:all 50ms ease;';
  var hoverTag = document.createElement('div');
  hoverTag.style.cssText = 'position:absolute;top:-20px;left:-1px;background:rgba(15,23,18,0.92);color:#4ADE80;border:1px solid rgba(34,197,94,0.5);font:600 10px/15px system-ui,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap;';
  hoverBox.appendChild(hoverTag);

  var selectedBox = document.createElement('div');
  selectedBox.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #22C55E;background:rgba(34,197,94,0.12);box-shadow:0 0 0 2px rgba(34,197,94,0.22);border-radius:4px;display:none;transition:all 60ms ease;';
  var selectedTag = document.createElement('div');
  selectedTag.style.cssText = 'position:absolute;top:-22px;left:-2px;background:#22C55E;color:#051109;font:600 10px/16px system-ui,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap;';
  selectedBox.appendChild(selectedTag);

  function ensureOverlay() {
    if (!document.body) return;
    if (!hoverBox.parentNode) document.body.appendChild(hoverBox);
    if (!selectedBox.parentNode) document.body.appendChild(selectedBox);
  }

  function isOverlayNode(el) {
    return el === hoverBox || el === hoverTag || el === selectedBox || el === selectedTag;
  }

  function getElementLabel(el) {
    var tag = el.tagName.toLowerCase();
    if (el.id) return tag + '#' + el.id;
    if (el.className && typeof el.className === 'string') {
      var firstCls = el.className.trim().split(/\\s+/)[0];
      if (firstCls) return tag + '.' + firstCls;
    }
    return tag;
  }

  function getDomPath(el) {
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 6) {
      var seg = cur.tagName.toLowerCase();
      if (cur.id) { seg += '#' + cur.id; }
      else if (cur.className && typeof cur.className === 'string') {
        var cls = cur.className.trim().split(/\\s+/).slice(0, 2).join('.');
        if (cls) { seg += '.' + cls; }
      }
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function positionOverlay(box, tagEl, el) {
    ensureOverlay();
    var rect = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = rect.left + 'px';
    box.style.top = rect.top + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
    tagEl.textContent = getElementLabel(el);
  }

  function updateSelectedBox() {
    if (!editMode || !selectedEl || !document.contains(selectedEl)) {
      selectedBox.style.display = 'none';
      return;
    }
    positionOverlay(selectedBox, selectedTag, selectedEl);
  }

  document.addEventListener('mousemove', function(e) {
    if (!editMode) return;
    var t = e.target;
    if (!t || isOverlayNode(t) || t === document.body || t === document.documentElement) return;
    if (t === selectedEl) {
      hoverBox.style.display = 'none';
      return;
    }
    positionOverlay(hoverBox, hoverTag, t);
  }, true);

  document.addEventListener('mouseleave', function() {
    hoverBox.style.display = 'none';
  }, true);

  window.addEventListener('scroll', updateSelectedBox, true);
  window.addEventListener('resize', updateSelectedBox);

  document.addEventListener('click', function(e) {
    if (!editMode) return;
    var t = e.target;
    if (!t || isOverlayNode(t)) return;
    e.preventDefault();
    e.stopPropagation();
    selectedEl = t;
    hoverBox.style.display = 'none';
    positionOverlay(selectedBox, selectedTag, t);
    var cs = window.getComputedStyle(t);
    window.parent.postMessage({
      type: 'nodal-canvas:element-selected',
      element: {
        tagName: t.tagName.toLowerCase(),
        id: t.id || '',
        className: typeof t.className === 'string' ? t.className : '',
        textContent: (t.innerText || t.textContent || '').trim().slice(0, 140),
        domPath: getDomPath(t),
        computedStyles: {
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          padding: cs.padding,
          borderRadius: cs.borderRadius
        },
        pageLayoutSummary: document.title + ' (' + window.innerWidth + 'x' + window.innerHeight + ')'
      }
    }, '*');
  }, true);

  window.addEventListener('message', function(e) {
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'nodal-canvas:set-edit-mode') {
      editMode = Boolean(msg.enabled);
      if (!editMode) {
        selectedEl = null;
        hoverBox.style.display = 'none';
        selectedBox.style.display = 'none';
      } else {
        updateSelectedBox();
      }
    } else if (msg.type === 'nodal-canvas:clear-selection') {
      selectedEl = null;
      selectedBox.style.display = 'none';
    } else if (msg.type === 'nodal-canvas:preview-style' && selectedEl) {
      var p = msg.patch || {};
      if (p.color) selectedEl.style.color = p.color;
      if (p.backgroundColor) selectedEl.style.backgroundColor = p.backgroundColor;
      if (p.fontSize) selectedEl.style.fontSize = p.fontSize;
      if (p.fontWeight) selectedEl.style.fontWeight = p.fontWeight;
      if (p.padding) selectedEl.style.padding = p.padding;
      if (p.borderRadius) selectedEl.style.borderRadius = p.borderRadius;
      if (typeof p.textContent === 'string' && selectedEl.children.length === 0) {
        selectedEl.textContent = p.textContent;
      }
      updateSelectedBox();
    }
  });
})();
</script>`;

export function isLocalhostUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		return (
			(parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
			(parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
		);
	} catch {
		return false;
	}
}

export function injectInspectorScript(html: string): string {
	if (html.includes('data-nodal-canvas-inspector="1"')) {
		return html;
	}
	if (/<\/body>/i.test(html)) {
		return html.replace(/<\/body>/i, `${INSPECTOR_SCRIPT}\n</body>`);
	}
	return `${html}\n${INSPECTOR_SCRIPT}`;
}

const STATIC_MIME_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.htm': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.txt': 'text/plain; charset=utf-8'
};

/**
 * Local-only HTTP server/proxy (127.0.0.1) that either:
 * 1. Proxies localhost dev servers (Next.js, Vite, Flask, etc.) into Nodal Visual Canvas, OR
 * 2. Serves static HTML/CSS/JS workspace files directly without requiring any external dev server,
 * injecting the live hover/click element inspector script into HTML responses in both modes.
 */
export class CanvasPreviewProxy {
	private server: http.Server | null = null;
	private port = 0;
	private mode: 'proxy' | 'static' = 'proxy';
	private targetOrigin = 'http://localhost:3000';
	private staticRoot = '';

	private async ensureServer(): Promise<void> {
		if (!this.server) {
			this.server = http.createServer((req, res) => this.handleRequest(req, res));
			await new Promise<void>((resolve, reject) => {
				this.server!.once('error', reject);
				this.server!.listen(0, '127.0.0.1', () => {
					const addr = this.server!.address();
					if (addr && typeof addr === 'object') {
						this.port = addr.port;
					}
					resolve();
				});
			});
		}
	}

	public async start(targetUrl: string): Promise<string> {
		if (!isLocalhostUrl(targetUrl)) {
			return targetUrl;
		}
		const parsed = new URL(targetUrl);
		this.mode = 'proxy';
		this.targetOrigin = parsed.origin;
		await this.ensureServer();
		return `http://127.0.0.1:${this.port}${parsed.pathname}${parsed.search}${parsed.hash}`;
	}

	public async startStaticWorkspace(workspaceRoot: string, entryRelPath: string): Promise<string> {
		this.mode = 'static';
		this.staticRoot = path.resolve(workspaceRoot);
		await this.ensureServer();
		const normalized = entryRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
		const encodedPath = normalized.split('/').map(encodeURIComponent).join('/');
		return `http://127.0.0.1:${this.port}/${encodedPath}`;
	}

	private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
		if (this.mode === 'static' && this.staticRoot) {
			this.handleStaticRequest(req, res);
			return;
		}
		const upstreamUrl = new URL(req.url || '/', this.targetOrigin);
		const headers: Record<string, string | string[] | undefined> = { ...req.headers };
		headers.host = upstreamUrl.host;
		// Request uncompressed response so HTML injection is clean and fast
		delete headers['accept-encoding'];

		const proxyReq = http.request(
			{
				hostname: upstreamUrl.hostname,
				port: upstreamUrl.port || 80,
				path: `${upstreamUrl.pathname}${upstreamUrl.search}`,
				method: req.method,
				headers
			},
			proxyRes => {
				const contentType = String(proxyRes.headers['content-type'] || '').toLowerCase();
				const respHeaders: Record<string, string | string[] | undefined> = { ...proxyRes.headers };
				// Allow framing inside VS Code webview
				delete respHeaders['x-frame-options'];
				delete respHeaders['content-security-policy'];

				if (contentType.includes('text/html')) {
					const chunks: Buffer[] = [];
					proxyRes.on('data', chunk => chunks.push(Buffer.from(chunk)));
					proxyRes.on('end', () => {
						const html = Buffer.concat(chunks).toString('utf8');
						const injected = injectInspectorScript(html);
						const buf = Buffer.from(injected, 'utf8');
						delete respHeaders['transfer-encoding'];
						respHeaders['content-length'] = String(buf.length);
						res.writeHead(proxyRes.statusCode || 200, respHeaders);
						res.end(buf);
					});
				} else {
					res.writeHead(proxyRes.statusCode || 200, respHeaders);
					proxyRes.pipe(res);
				}
			}
		);

		proxyReq.on('error', err => {
			res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
			res.end(`<!DOCTYPE html><html><body style="background:#0B0F0C;color:#94A3B8;font-family:system-ui,sans-serif;padding:32px;">
				<h3 style="color:#E6EDE8;margin:0 0 8px;">Preview Server Not Running</h3>
				<p style="margin:0;font-size:13px;">Could not connect to <code>${this.targetOrigin}</code> (${err.message}). Start your dev server and click Reload.</p>
			</body></html>`);
		});

		req.pipe(proxyReq);
	}

	private handleStaticRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
		try {
			const parsed = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
			let relPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
			if (!relPath) {
				relPath = 'index.html';
			}
			const resolved = path.resolve(this.staticRoot, relPath);
			const relCheck = path.relative(this.staticRoot, resolved);
			if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
				res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('Forbidden');
				return;
			}
			let targetFile = resolved;
			if (fs.existsSync(targetFile) && fs.statSync(targetFile).isDirectory()) {
				targetFile = path.join(targetFile, 'index.html');
			}
			if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end(`Not found: ${relPath}`);
				return;
			}
			const ext = path.extname(targetFile).toLowerCase();
			const mime = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
			if (ext === '.html' || ext === '.htm') {
				const rawHtml = fs.readFileSync(targetFile, 'utf8');
				const injected = injectInspectorScript(rawHtml);
				const buf = Buffer.from(injected, 'utf8');
				res.writeHead(200, {
					'Content-Type': mime,
					'Content-Length': String(buf.length),
					'Cache-Control': 'no-store'
				});
				res.end(buf);
				return;
			}
			const data = fs.readFileSync(targetFile);
			res.writeHead(200, {
				'Content-Type': mime,
				'Content-Length': String(data.length),
				'Cache-Control': 'no-store'
			});
			res.end(data);
		} catch (err) {
			res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end(err instanceof Error ? err.message : 'Static server error');
		}
	}

	public dispose(): void {
		if (this.server) {
			this.server.close();
			this.server = null;
			this.port = 0;
		}
	}
}
