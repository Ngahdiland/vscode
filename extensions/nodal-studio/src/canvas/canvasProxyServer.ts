/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as http from 'http';
import { URL } from 'url';

const INSPECTOR_SCRIPT = `
<script data-nodal-canvas-inspector="1">
(function() {
  var editMode = false;
  var selectedEl = null;
  var hoverBox = document.createElement('div');
  hoverBox.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #22C55E;background:rgba(34,197,94,0.08);border-radius:3px;display:none;transition:all 60ms ease;';
  var hoverTag = document.createElement('div');
  hoverTag.style.cssText = 'position:absolute;top:-22px;left:-2px;background:#22C55E;color:#051109;font:600 10px/16px system-ui,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap;';
  hoverBox.appendChild(hoverTag);

  function ensureOverlay() {
    if (!hoverBox.parentNode && document.body) {
      document.body.appendChild(hoverBox);
    }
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

  function positionBox(el) {
    ensureOverlay();
    var rect = el.getBoundingClientRect();
    hoverBox.style.display = 'block';
    hoverBox.style.left = rect.left + 'px';
    hoverBox.style.top = rect.top + 'px';
    hoverBox.style.width = rect.width + 'px';
    hoverBox.style.height = rect.height + 'px';
    hoverTag.textContent = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');
  }

  document.addEventListener('mousemove', function(e) {
    if (!editMode) return;
    var t = e.target;
    if (!t || t === hoverBox || t === hoverTag || t === document.body || t === document.documentElement) return;
    positionBox(t);
  }, true);

  document.addEventListener('click', function(e) {
    if (!editMode) return;
    var t = e.target;
    if (!t || t === hoverBox || t === hoverTag) return;
    e.preventDefault();
    e.stopPropagation();
    selectedEl = t;
    positionBox(t);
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
      if (!editMode) { hoverBox.style.display = 'none'; }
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
      positionBox(selectedEl);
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

/**
 * Local-only HTTP proxy (127.0.0.1) that proxies localhost dev servers into
 * Nodal Visual Canvas and injects the live hover/click element inspector script.
 */
export class CanvasPreviewProxy {
	private server: http.Server | null = null;
	private port = 0;
	private targetOrigin = 'http://localhost:3000';

	public async start(targetUrl: string): Promise<string> {
		if (!isLocalhostUrl(targetUrl)) {
			return targetUrl;
		}
		const parsed = new URL(targetUrl);
		this.targetOrigin = parsed.origin;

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

		return `http://127.0.0.1:${this.port}${parsed.pathname}${parsed.search}${parsed.hash}`;
	}

	private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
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

	public dispose(): void {
		if (this.server) {
			this.server.close();
			this.server = null;
			this.port = 0;
		}
	}
}
