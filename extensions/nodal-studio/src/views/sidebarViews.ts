/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { NodalCanvasPanel } from './canvasPanel';

export interface NodalTemplateCard {
	id: string;
	name: string;
	category: string;
	owner: string;
	licence: string;
	sourceLink: string;
	palette: string[];
	fonts: string;
	imageUrl: string;
}

export const CURATED_SEED_TEMPLATES: NodalTemplateCard[] = [
	{
		id: 'shot-fintech-analytics-cockpit',
		name: 'Neon Pulse — Financial Telemetry',
		category: 'Fintech & Finance',
		owner: 'kampus-studio',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/black-flat-screen-computer-monitor-6801648/',
		palette: ['#0B101B', '#141D2E', '#10B981', '#F8FAFC'],
		fonts: 'Plus Jakarta Sans',
		imageUrl: 'https://images.pexels.com/photos/6801648/pexels-photo-6801648.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-saas-analytics-bento',
		name: 'MetricFlow — SaaS Funnel Dashboard',
		category: 'Dashboards & CRM',
		owner: 'lukas-blazek',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/macbook-pro-displaying-graphs-mcSDtbWXUZU',
		palette: ['#F1F5F9', '#FFFFFF', '#0EA5E9', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-ai-devtools-code-studio',
		name: 'VectorIDE — AI Agent Workbench',
		category: 'AI & Dev Tools',
		owner: 'ferenc-almasi',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/turned-on-imac-beside-macbook-on-table-eYpcLDXHVb0',
		palette: ['#090D16', '#111827', '#22C55E', '#E5E7EB'],
		fonts: 'Space Grotesk',
		imageUrl: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-saas-product-launch-hero',
		name: 'CloudScale — SaaS Launch & Pricing',
		category: 'SaaS & Landing',
		owner: 'carlos-muza',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/laptop-computer-on-glass-top-table-hpjSkU2UYSU',
		palette: ['#0F172A', '#FFFFFF', '#3B82F6', '#1E293B'],
		fonts: 'Plus Jakarta Sans',
		imageUrl: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-ecommerce-editorial-storefront',
		name: 'Atelier — Minimalist D2C Store',
		category: 'E-Commerce',
		owner: 'karolina-grabowska',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/person-shopping-online-5632402/',
		palette: ['#FAF8F5', '#F3EFEA', '#C2410C', '#18181B'],
		fonts: 'Plus Jakarta Sans',
		imageUrl: 'https://images.pexels.com/photos/5632402/pexels-photo-5632402.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-mobile-banking-cards-tall',
		name: 'PocketVault — Mobile Card Wallet',
		category: 'Mobile Apps',
		owner: 'nathana-reboucas',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/person-holding-black-iphone-7-plus-55bVEZSg6tU',
		palette: ['#F8FAFC', '#FFFFFF', '#4F46E5', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.unsplash.com/photo-1563986768609-322da13575f3?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-creative-portfolio-editorial',
		name: 'MonoStudio — Case Study Grid',
		category: 'Portfolio & Studio',
		owner: 'tran-mau-tri-tam',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/silver-imac-displaying-collage-photos-g-pKprPg5yw',
		palette: ['#FAFAFA', '#111111', '#84CC16', '#171717'],
		fonts: 'Syne',
		imageUrl: 'https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-ui-wireframe-design-system',
		name: 'FigmaCraft — Design System Board',
		category: 'Logos & Brand Kits',
		owner: 'hal-gatewood',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/assorted-color-abstract-painting-tZc3vjPCk-Q',
		palette: ['#F9FAFB', '#FFFFFF', '#7C3AED', '#111827'],
		fonts: 'Inter',
		imageUrl: 'https://images.unsplash.com/photo-1581291518633-83b4ebd1d83e?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-healthcare-telemedicine-portal',
		name: 'CareSync — Clinical Patient Portal',
		category: 'Healthcare',
		owner: 'national-cancer-institute',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/person-using-laptop-computer-NFvdKIhxYlU',
		palette: ['#F8FAFC', '#ECFDF5', '#0D9488', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-logistics-fleet-map-console',
		name: 'RouteSphere — Fleet & Map Console',
		category: 'Logistics & Fleet',
		owner: 'tiger-lily',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/warehouse-packages-logistics-4483610/',
		palette: ['#0A101D', '#151F32', '#F59E0B', '#F8FAFC'],
		fonts: 'Inter',
		imageUrl: 'https://images.pexels.com/photos/4483610/pexels-photo-4483610.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-realestate-property-explorer',
		name: 'HavenMap — Property Split UI',
		category: 'Real Estate',
		owner: 'expect-best',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/modern-house-architecture-323780/',
		palette: ['#F5F5F4', '#FFFFFF', '#059669', '#1C1917'],
		fonts: 'Plus Jakarta Sans',
		imageUrl: 'https://images.pexels.com/photos/323780/pexels-photo-323780.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-hospitality-dining-reservation',
		name: 'BistroTable — Dining & Menu UI',
		category: 'Food & Hospitality',
		owner: 'chan-walrus',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/food-plate-restaurant-958545/',
		palette: ['#FFFBEB', '#1C1917', '#D97706', '#292524'],
		fonts: 'Plus Jakarta Sans',
		imageUrl: 'https://images.pexels.com/photos/958545/pexels-photo-958545.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-edtech-interactive-lms',
		name: 'SkillForge — Course & Cohort LMS',
		category: 'Education & LMS',
		owner: 'julia-m-cameron',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/online-learning-laptop-4144923/',
		palette: ['#F8FAFC', '#EEF2FF', '#6366F1', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.pexels.com/photos/4144923/pexels-photo-4144923.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-booking-calendar-scheduler',
		name: 'SlotWise — Studio Booking Flow',
		category: 'Booking & Services',
		owner: 'cottonbro-studio',
		licence: 'Pexels',
		sourceLink: 'https://www.pexels.com/photo/person-using-tablet-calendar-5082579/',
		palette: ['#FFFFFF', '#F1F5F9', '#14B8A6', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.pexels.com/photos/5082579/pexels-photo-5082579.jpeg?auto=compress&cs=tinysrgb&w=1200'
	},
	{
		id: 'shot-social-creator-community-feed',
		name: 'CircleWave — Creator Community',
		category: 'Social & Community',
		owner: 'plann-design',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/person-using-macbook-pro-on-table-xzU9L2p7s3c',
		palette: ['#0D0F18', '#181C2B', '#F43F5E', '#F8FAFC'],
		fonts: 'Space Grotesk',
		imageUrl: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&w=1200&q=80'
	},
	{
		id: 'shot-mobile-ux-prototype-grid',
		name: 'FlowKit — Mobile UX Flows',
		category: 'Mobile Apps',
		owner: 'ux-indonesia',
		licence: 'Unsplash',
		sourceLink: 'https://unsplash.com/photos/white-printer-paper-beside-green-plant-qC2n6RQU4Vw',
		palette: ['#F4F6FB', '#FFFFFF', '#2563EB', '#0F172A'],
		fonts: 'Inter',
		imageUrl: 'https://images.unsplash.com/photo-1586717791821-3f44a563fa4c?auto=format&fit=crop&w=1200&q=80'
	}
];

export async function fetchNodalTemplates(category?: string, query?: string): Promise<NodalTemplateCard[]> {
	let items: NodalTemplateCard[] = [...CURATED_SEED_TEMPLATES];
	try {
		const endpoints = getDacdraftCloudEndpoints();
		const res = await fetch(`${endpoints.siteUrl}/api/templates`);
		if (res.ok) {
			const data = await res.json() as { templates?: NodalTemplateCard[] };
			if (Array.isArray(data.templates) && data.templates.length > 0) {
				const seen = new Set(data.templates.map(t => t.id));
				items = [...data.templates, ...CURATED_SEED_TEMPLATES.filter(t => !seen.has(t.id))];
			}
		}
	} catch {
		// Use curated offline-ready seed catalog
	}
	const cat = (category || '').trim().toLowerCase();
	const q = (query || '').trim().toLowerCase();
	return items.filter(t => {
		if (cat && cat !== 'all' && cat !== 'all designs' && t.category.toLowerCase() !== cat) {
			return false;
		}
		if (q && !`${t.name} ${t.category} ${t.owner} ${t.licence}`.toLowerCase().includes(q)) {
			return false;
		}
		return true;
	});
}

const SHARED_STYLE = `
	body { font-family: var(--vscode-font-family); color: #E6EDE8; background: transparent; padding: 12px; margin: 0; font-size: 12px; }
	.card { background: #121A14; border: 1px solid #1F2A22; border-radius: 8px; padding: 12px; margin-bottom: 12px; }
	.btn-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
	button { display: inline-flex; align-items: center; gap: 6px; background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 7px 11px; font-weight: 600; cursor: pointer; font-size: 12px; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
	p.explain { color: #8FA396; font-size: 11.5px; line-height: 1.45; margin: 4px 0 0 0; }
	.badge { display: inline-block; padding: 2px 6px; border-radius: 4px; background: #1F2A22; color: #22C55E; font-size: 10.5px; font-weight: 600; }
	textarea { width: 100%; min-height: 68px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 12px; resize: vertical; box-sizing: border-box; }
`;

/**
 * Plan-first, permission-gated Nodal Agent sidebar view.
 */
export class NodalAgentViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.agentView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${SHARED_STYLE}</style></head>
<body>
	<div class="card">
		<div class="btn-row">
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><polygon points="12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9 12 2"/></svg>
			<strong>Nodal Agent</strong>
			<span class="badge">Plan First</span>
		</div>
		<textarea id="prompt" placeholder="Describe what you want Nodal to plan and build..."></textarea>
		<div class="btn-row" style="margin-top:8px;">
			<button onclick="submitPrompt()">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
				Draft Plan
			</button>
			<button class="secondary" onclick="send('switchMode')">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
				Switch Mode
			</button>
		</div>
		<p class="explain">Before editing files or running commands, Nodal drafts an implementation plan for your approval, tracks every step on a live checklist, and asks permission before accessing external CLIs or services.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
			<button class="secondary" onclick="send('openSettings')">Settings</button>
		</div>
		<p class="explain">Choose between Nodal Settings (account, AI credits, models, and preference rules) and General Settings (editor themes, fonts, and shortcuts).</p>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(type, value) { vscode.postMessage({ type, value }); }
		function submitPrompt() {
			const el = document.getElementById('prompt');
			if (!el.value.trim()) return;
			send('draftPlan', el.value.trim());
			el.value = '';
		}
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(async message => {
			if (message.type === 'openSettings') {
				await vscode.commands.executeCommand('nodal.openSettings');
			} else if (message.type === 'switchMode') {
				await vscode.commands.executeCommand('nodal.switchMode');
			} else if (message.type === 'draftPlan') {
				void vscode.window.showInformationMessage(`Nodal Agent queued plan request: "${String(message.value ?? '')}"`);
			}
		});
	}
}

/**
 * Icon-first Canvas and Preview controls with explanatory paragraphs underneath each action.
 */
export class NodalCanvasControlsViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.canvasControlsView';

	constructor(private readonly context: vscode.ExtensionContext) { }

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${SHARED_STYLE}</style></head>
<body>
	<div class="card">
		<div class="btn-row">
			<button onclick="send('split')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
				Split Canvas
			</button>
		</div>
		<p class="explain">Opens your code editor alongside the live preview so you can inspect edits in real time without switching to an external browser.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button class="secondary" onclick="send('preview')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="12" cy="12" r="3"/></svg>
				Full Preview
			</button>
		</div>
		<p class="explain">Maximizes the built-in preview screen and gives one-click access to the Canvas Edit toggle for direct on-screen styling and element prompts.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button class="secondary" onclick="send('code')">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
				Code View
			</button>
		</div>
		<p class="explain">Focuses the workspace on your source files while keeping the canvas connection ready whenever you switch back to Split or Preview.</p>
	</div>

	<script>
		const vscode = acquireVsCodeApi();
		function send(mode) { vscode.postMessage({ mode }); }
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(message => {
			if (message.mode === 'code' || message.mode === 'split' || message.mode === 'preview') {
				NodalCanvasPanel.show(this.context, message.mode);
			}
		});
	}
}

/**
 * Image-to-Design Template Store sidebar view (Milestones S2, S3, S5).
 * Features category filters, right-to-left horizontal card slider, owner & licence badges,
 * and 1-click "Use & Customize" handoff to Nodal Agent.
 */
export class NodalTemplateStoreViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.templateStoreView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		const cardsJson = JSON.stringify(CURATED_SEED_TEMPLATES);
		webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>
* { box-sizing: border-box; }
body { font-family: var(--vscode-font-family); color: #E2E8F0; background: transparent; padding: 10px; margin: 0; font-size: 12px; }
.top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.badge { padding: 2px 7px; border-radius: 99px; background: rgba(34,197,94,0.14); color: #4ADE80; font-size: 10px; font-weight: 600; letter-spacing: 0.04em; }
.search { width: 100%; background: #0B1017; border: 1px solid rgba(255,255,255,0.1); color: #F1F5F9; border-radius: 7px; padding: 6px 9px; font-size: 11.5px; outline: none; margin-bottom: 8px; }
.chips { display: flex; gap: 5px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 8px; }
.chip { white-space: nowrap; background: rgba(255,255,255,0.04); color: #94A3B8; border: 1px solid rgba(255,255,255,0.08); border-radius: 99px; padding: 3px 9px; font-size: 10.5px; cursor: pointer; }
.chip.active { background: rgba(34,197,94,0.16); color: #4ADE80; border-color: rgba(34,197,94,0.45); }
.grid { display: flex; flex-direction: column; gap: 10px; }
.shot { background: #0E141C; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; overflow: hidden; transition: border-color 140ms ease; }
.shot:hover { border-color: rgba(255,255,255,0.22); }
.thumb { position: relative; height: 132px; background: #080C12; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.meta { padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.title { font-weight: 600; font-size: 12px; color: #F8FAFC; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.use-btn { border: none; background: #22C55E; color: #051109; border-radius: 6px; padding: 3px 9px; font-size: 11px; font-weight: 600; cursor: pointer; flex-shrink: 0; }
.dots { display: flex; gap: 3px; }
.dot { width: 10px; height: 10px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.22); }
</style></head>
<body>
	<div class="top">
		<strong style="font-size:12.5px;letter-spacing:0.01em;">Nodal UI Store</strong>
		<span class="badge">FREE</span>
	</div>
	<input id="q" class="search" placeholder="Search designs..." oninput="render()" />
	<div class="chips" id="chips"></div>
	<div class="grid" id="grid"></div>
	<script>
		const vscode = acquireVsCodeApi();
		const templates = ${cardsJson};
		const cats = ['All Designs', ...Array.from(new Set(templates.map(t => t.category)))];
		let activeCat = 'All Designs';
		function render() {
			const q = (document.getElementById('q').value || '').trim().toLowerCase();
			document.getElementById('chips').innerHTML = cats.map(c =>
				'<button class="chip ' + (c === activeCat ? 'active' : '') + '" onclick="setCat(\\'' + c.replace(/'/g, "\\\\'") + '\\')">' + c + '</button>'
			).join('');
			const list = templates.filter(t =>
				(activeCat === 'All Designs' || t.category === activeCat) &&
				(!q || (t.name + ' ' + t.category + ' ' + t.owner).toLowerCase().includes(q))
			);
			document.getElementById('grid').innerHTML = list.map(t =>
				'<div class="shot">' +
					'<div class="thumb"><img src="' + t.imageUrl + '" alt="" loading="lazy" /></div>' +
					'<div class="meta">' +
						'<div class="row"><span class="title">' + t.name + '</span><button class="use-btn" onclick="useTpl(\\'' + t.id + '\\')">Use</button></div>' +
						'<div class="row" style="font-size:10.5px;color:#64748B;"><span>' + t.owner + ' · ' + t.licence + '</span><span class="dots">' + t.palette.map(c => '<span class="dot" style="background:' + c + '"></span>').join('') + '</span></div>' +
					'</div>' +
				'</div>'
			).join('');
		}
		function setCat(c) { activeCat = c; render(); }
		function useTpl(id) {
			const t = templates.find(x => x.id === id);
			if (t) vscode.postMessage({ action: 'useTemplate', template: t });
		}
		render();
	</script>
</body>
</html>`;

		webviewView.webview.onDidReceiveMessage(async message => {
			if (message.action === 'useTemplate' && message.template) {
				const t = message.template as NodalTemplateCard;
				const prompt = `Build a responsive Next.js page inspired by template "${t.name}" (id: ${t.id}, owner: ${t.owner}, licence: ${t.licence}, palette: ${t.palette.join(', ')}, fonts: ${t.fonts}). First propose a plan with propose_plan and wait for my approval before creating files.`;
				await vscode.commands.executeCommand('workbench.action.chat.open', { query: `@nodal ${prompt}` });
			}
		});
	}
}
