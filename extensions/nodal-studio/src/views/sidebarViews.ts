/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { getDacdraftCloudEndpoints } from '../cloudConfig';
import { NodalCanvasPanel } from './canvasPanel';

function makeNonce(): string {
	return crypto.randomBytes(16).toString('base64');
}

function safeJsonForScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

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

function escSvg(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildUiMockupPreviewDataUri(name: string, category: string, palette: string[], id: string): string {
	const bg = palette[0] || '#0B101B';
	const surface = palette[1] || '#141D2E';
	const accent = palette[2] || '#22C55E';
	const fg = palette[3] || '#F8FAFC';
	const shortTitle = escSvg(name.split('—')[0].trim().slice(0, 22));
	const catLabel = escSvg(category.slice(0, 24));

	let bodySvg = '';
	if (/mobile/i.test(category) || /mobile/i.test(id)) {
		// Dual mobile app screens mockup
		bodySvg = `
			<rect x="135" y="48" width="160" height="292" rx="22" fill="${surface}" stroke="${fg}" stroke-opacity="0.16" stroke-width="2"/>
			<rect x="188" y="60" width="54" height="6" rx="3" fill="${fg}" fill-opacity="0.22"/>
			<rect x="151" y="82" width="128" height="72" rx="12" fill="${accent}"/>
			<rect x="163" y="96" width="62" height="8" rx="4" fill="#ffffff" fill-opacity="0.85"/>
			<rect x="163" y="112" width="90" height="16" rx="4" fill="#ffffff"/>
			<rect x="151" y="168" width="128" height="36" rx="9" fill="${fg}" fill-opacity="0.08"/>
			<rect x="151" y="214" width="128" height="36" rx="9" fill="${fg}" fill-opacity="0.08"/>
			<rect x="151" y="260" width="128" height="36" rx="9" fill="${fg}" fill-opacity="0.08"/>
			<rect x="335" y="68" width="150" height="260" rx="20" fill="${surface}" stroke="${fg}" stroke-opacity="0.14" stroke-width="1.5"/>
			<circle cx="410" cy="136" r="34" fill="none" stroke="${accent}" stroke-width="8" stroke-dasharray="140 80"/>
			<rect x="355" y="192" width="110" height="12" rx="4" fill="${fg}" fill-opacity="0.75"/>
			<rect x="355" y="214" width="84" height="8" rx="4" fill="${fg}" fill-opacity="0.35"/>
			<rect x="355" y="242" width="110" height="34" rx="10" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-opacity="0.5"/>
		`;
	} else if (/ecommerce|store|dining|hospitality/i.test(category) || /ecommerce|storefront/i.test(id)) {
		// Storefront / product card grid UI
		bodySvg = `
			<rect x="28" y="54" width="584" height="86" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="48" y="72" width="170" height="14" rx="4" fill="${fg}" fill-opacity="0.88"/>
			<rect x="48" y="94" width="230" height="8" rx="4" fill="${fg}" fill-opacity="0.35"/>
			<rect x="48" y="112" width="84" height="18" rx="9" fill="${accent}"/>
			<rect x="460" y="68" width="132" height="58" rx="8" fill="${accent}" fill-opacity="0.22"/>
			<rect x="28" y="156" width="184" height="176" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="40" y="168" width="160" height="96" rx="7" fill="${accent}" fill-opacity="0.18"/>
			<rect x="40" y="276" width="106" height="10" rx="4" fill="${fg}" fill-opacity="0.8"/>
			<rect x="40" y="294" width="60" height="8" rx="4" fill="${accent}"/>
			<rect x="228" y="156" width="184" height="176" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="240" y="168" width="160" height="96" rx="7" fill="${fg}" fill-opacity="0.1"/>
			<rect x="240" y="276" width="118" height="10" rx="4" fill="${fg}" fill-opacity="0.8"/>
			<rect x="240" y="294" width="60" height="8" rx="4" fill="${accent}"/>
			<rect x="428" y="156" width="184" height="176" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="440" y="168" width="160" height="96" rx="7" fill="${accent}" fill-opacity="0.12"/>
			<rect x="440" y="276" width="98" height="10" rx="4" fill="${fg}" fill-opacity="0.8"/>
			<rect x="440" y="294" width="60" height="8" rx="4" fill="${accent}"/>
		`;
	} else if (/map|estate|logistics|fleet/i.test(category) || /map/i.test(id)) {
		// Split list + interactive map UI
		bodySvg = `
			<rect x="28" y="54" width="210" height="278" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="42" y="70" width="182" height="24" rx="6" fill="${fg}" fill-opacity="0.08"/>
			<rect x="42" y="108" width="182" height="58" rx="8" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.5"/>
			<rect x="42" y="178" width="182" height="58" rx="8" fill="${fg}" fill-opacity="0.06"/>
			<rect x="42" y="248" width="182" height="58" rx="8" fill="${fg}" fill-opacity="0.06"/>
			<rect x="252" y="54" width="360" height="278" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<path d="M270 110 Q360 150 430 120 T590 190" fill="none" stroke="${accent}" stroke-width="3" stroke-dasharray="6 5"/>
			<path d="M280 260 Q390 210 510 245 T600 130" fill="none" stroke="${fg}" stroke-opacity="0.2" stroke-width="2"/>
			<circle cx="355" cy="140" r="8" fill="${accent}"/>
			<circle cx="485" cy="162" r="8" fill="${accent}"/>
			<circle cx="420" cy="235" r="7" fill="${fg}" fill-opacity="0.6"/>
		`;
	} else if (/ai|dev|code/i.test(category) || /devtools/i.test(id)) {
		// Code IDE + Agent Workbench UI
		bodySvg = `
			<rect x="28" y="54" width="110" height="278" rx="8" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="40" y="72" width="76" height="8" rx="4" fill="${fg}" fill-opacity="0.45"/>
			<rect x="40" y="92" width="64" height="7" rx="3" fill="${accent}"/>
			<rect x="40" y="110" width="80" height="7" rx="3" fill="${fg}" fill-opacity="0.25"/>
			<rect x="40" y="128" width="68" height="7" rx="3" fill="${fg}" fill-opacity="0.25"/>
			<rect x="150" y="54" width="290" height="278" rx="8" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="166" y="76" width="120" height="8" rx="4" fill="${accent}"/>
			<rect x="180" y="98" width="190" height="7" rx="3" fill="${fg}" fill-opacity="0.5"/>
			<rect x="180" y="116" width="150" height="7" rx="3" fill="${fg}" fill-opacity="0.3"/>
			<rect x="180" y="134" width="210" height="7" rx="3" fill="${fg}" fill-opacity="0.5"/>
			<rect x="166" y="160" width="90" height="8" rx="4" fill="${accent}" fill-opacity="0.7"/>
			<rect x="180" y="182" width="175" height="7" rx="3" fill="${fg}" fill-opacity="0.35"/>
			<rect x="452" y="54" width="160" height="278" rx="8" fill="${surface}" stroke="${accent}" stroke-opacity="0.45"/>
			<rect x="466" y="72" width="132" height="54" rx="8" fill="${accent}" fill-opacity="0.15"/>
			<rect x="466" y="140" width="132" height="86" rx="8" fill="${fg}" fill-opacity="0.06"/>
			<rect x="466" y="286" width="132" height="32" rx="8" fill="${accent}"/>
		`;
	} else {
		// Dashboard / SaaS Analytics Bento UI (default)
		bodySvg = `
			<rect x="28" y="54" width="118" height="278" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="42" y="72" width="80" height="10" rx="4" fill="${accent}"/>
			<rect x="42" y="98" width="88" height="22" rx="6" fill="${accent}" fill-opacity="0.16"/>
			<rect x="42" y="130" width="76" height="8" rx="4" fill="${fg}" fill-opacity="0.28"/>
			<rect x="42" y="150" width="84" height="8" rx="4" fill="${fg}" fill-opacity="0.22"/>
			<rect x="42" y="170" width="68" height="8" rx="4" fill="${fg}" fill-opacity="0.22"/>
			<rect x="160" y="54" width="142" height="74" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="174" y="68" width="54" height="7" rx="3" fill="${fg}" fill-opacity="0.4"/>
			<rect x="174" y="86" width="88" height="18" rx="4" fill="${fg}" fill-opacity="0.9"/>
			<rect x="316" y="54" width="142" height="74" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="330" y="68" width="62" height="7" rx="3" fill="${fg}" fill-opacity="0.4"/>
			<rect x="330" y="86" width="82" height="18" rx="4" fill="${accent}"/>
			<rect x="472" y="54" width="140" height="74" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<rect x="486" y="68" width="58" height="7" rx="3" fill="${fg}" fill-opacity="0.4"/>
			<rect x="486" y="86" width="76" height="18" rx="4" fill="${fg}" fill-opacity="0.85"/>
			<rect x="160" y="142" width="452" height="190" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
			<path d="M184 294 L244 252 L304 268 L364 210 L424 226 L484 178 L544 196 L590 162" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
			<path d="M184 294 L244 252 L304 268 L364 210 L424 226 L484 178 L544 196 L590 162 L590 310 L184 310 Z" fill="${accent}" fill-opacity="0.14"/>
		`;
	}

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
		<rect width="640" height="360" rx="12" fill="${bg}"/>
		<rect x="0" y="0" width="640" height="38" fill="${surface}" fill-opacity="0.9"/>
		<circle cx="22" cy="19" r="5" fill="#EF4444" fill-opacity="0.75"/>
		<circle cx="38" cy="19" r="5" fill="#F59E0B" fill-opacity="0.75"/>
		<circle cx="54" cy="19" r="5" fill="#22C55E" fill-opacity="0.75"/>
		<text x="76" y="23" fill="${fg}" fill-opacity="0.88" font-family="Segoe UI,Inter,sans-serif" font-size="12" font-weight="600">${shortTitle}</text>
		<rect x="478" y="9" width="142" height="20" rx="10" fill="${accent}" fill-opacity="0.18"/>
		<text x="549" y="23" text-anchor="middle" fill="${accent}" font-family="Segoe UI,Inter,sans-serif" font-size="10" font-weight="600">${catLabel}</text>
		${bodySvg}
	</svg>`;

	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const RAW_CURATED_TEMPLATES: Omit<NodalTemplateCard, 'imageUrl'>[] = [
	{ id: 'shot-fintech-analytics-cockpit', name: 'Neon Pulse — Financial Telemetry', category: 'Fintech & Finance', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0B101B', '#141D2E', '#10B981', '#F8FAFC'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-saas-analytics-bento', name: 'MetricFlow — SaaS Funnel Dashboard', category: 'Dashboards & CRM', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#0EA5E9', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-ai-devtools-code-studio', name: 'VectorIDE — AI Agent Workbench', category: 'AI & Dev Tools', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#090D16', '#111827', '#22C55E', '#E5E7EB'], fonts: 'Space Grotesk' },
	{ id: 'shot-saas-product-launch-hero', name: 'CloudScale — SaaS Launch & Pricing', category: 'SaaS & Landing', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#3B82F6', '#F8FAFC'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-ecommerce-editorial-storefront', name: 'Atelier — Minimalist D2C Store', category: 'E-Commerce', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#18181B', '#27272A', '#F97316', '#FAFAFA'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-mobile-banking-cards-tall', name: 'PocketVault — Mobile Card Wallet', category: 'Mobile Apps', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#6366F1', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-creative-portfolio-editorial', name: 'MonoStudio — Case Study Grid', category: 'Portfolio & Studio', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#111111', '#1C1C1C', '#84CC16', '#FAFAFA'], fonts: 'Syne' },
	{ id: 'shot-ui-wireframe-design-system', name: 'FigmaCraft — Design System Board', category: 'Logos & Brand Kits', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#111827', '#1F2937', '#8B5CF6', '#F9FAFB'], fonts: 'Inter' },
	{ id: 'shot-healthcare-telemedicine-portal', name: 'CareSync — Clinical Patient Portal', category: 'Healthcare', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0B1718', '#122628', '#14B8A6', '#F0FDFA'], fonts: 'Inter' },
	{ id: 'shot-logistics-fleet-map-console', name: 'RouteSphere — Fleet & Map Console', category: 'Logistics & Fleet', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0A101D', '#151F32', '#F59E0B', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-realestate-property-explorer', name: 'HavenMap — Property Split UI', category: 'Real Estate', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#141715', '#1F2421', '#10B981', '#F5F5F4'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-hospitality-dining-reservation', name: 'BistroTable — Dining & Menu UI', category: 'Food & Hospitality', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#1C1917', '#292524', '#F59E0B', '#FFFBEB'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-edtech-interactive-lms', name: 'SkillForge — Course & Cohort LMS', category: 'Education & LMS', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E1B4B', '#6366F1', '#EEF2FF'], fonts: 'Inter' },
	{ id: 'shot-booking-calendar-scheduler', name: 'SlotWise — Studio Booking Flow', category: 'Booking & Services', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#14B8A6', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-social-creator-community-feed', name: 'CircleWave — Creator Community', category: 'Social & Community', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0D0F18', '#181C2B', '#F43F5E', '#F8FAFC'], fonts: 'Space Grotesk' },
	{ id: 'shot-mobile-ux-prototype-grid', name: 'FlowKit — Mobile UX Flows', category: 'Mobile Apps', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#3B82F6', '#F8FAFC'], fonts: 'Inter' }
];

export const CURATED_SEED_TEMPLATES: NodalTemplateCard[] = RAW_CURATED_TEMPLATES.map(t => ({
	...t,
	imageUrl: buildUiMockupPreviewDataUri(t.name, t.category, t.palette, t.id)
}));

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
	.btn-row-mt { margin-top: 8px; }
	button { display: inline-flex; align-items: center; gap: 6px; background: #22C55E; color: #0B0F0C; border: none; border-radius: 6px; padding: 7px 11px; font-weight: 600; cursor: pointer; font-size: 12px; }
	button.secondary { background: #1F2A22; color: #E6EDE8; }
	p.explain { color: #8FA396; font-size: 11.5px; line-height: 1.45; margin: 4px 0 0 0; }
	.badge { display: inline-block; padding: 2px 6px; border-radius: 4px; background: #1F2A22; color: #22C55E; font-size: 10.5px; font-weight: 600; }
	textarea { width: 100%; min-height: 68px; background: #0B0F0C; color: #E6EDE8; border: 1px solid #1F2A22; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 12px; resize: vertical; box-sizing: border-box; }
`;

export function renderAgentSidebarHtml(): string {
	const nonce = makeNonce();
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">${SHARED_STYLE}</style>
</head>
<body>
	<div class="card">
		<div class="btn-row">
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><polygon points="12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9 12 2"/></svg>
			<strong>Nodal Agent</strong>
			<span class="badge">Plan First</span>
		</div>
		<textarea id="prompt" placeholder="Describe what you want Nodal to plan and build..."></textarea>
		<div class="btn-row btn-row-mt">
			<button type="button" data-action="submitPrompt">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
				Draft Plan
			</button>
			<button type="button" class="secondary" data-action="switchMode">
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
				Switch Mode
			</button>
		</div>
		<p class="explain">Before editing files or running commands, Nodal drafts an implementation plan for your approval, tracks every step on a live checklist, and asks permission before accessing external CLIs or services.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
			<button type="button" class="secondary" data-action="openSettings">Settings</button>
		</div>
		<p class="explain">Choose between Nodal Settings (account, AI credits, models, and preference rules) and General Settings (editor themes, fonts, and shortcuts).</p>
	</div>

	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		function send(type, value) { vscode.postMessage({ type, value }); }
		function submitPrompt() {
			const el = document.getElementById('prompt');
			if (!el || !el.value.trim()) return;
			send('draftPlan', el.value.trim());
			el.value = '';
		}
		document.addEventListener('click', (event) => {
			const btn = event.target instanceof Element ? event.target.closest('[data-action]') : null;
			if (!btn) return;
			const action = btn.getAttribute('data-action');
			if (action === 'submitPrompt') submitPrompt();
			else if (action === 'switchMode' || action === 'openSettings') send(action);
		});
	</script>
</body>
</html>`;
}

/**
 * Plan-first, permission-gated Nodal Agent sidebar view.
 */
export class NodalAgentViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.agentView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = renderAgentSidebarHtml();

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

export function renderCanvasControlsHtml(): string {
	const nonce = makeNonce();
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">${SHARED_STYLE}</style>
</head>
<body>
	<div class="card">
		<div class="btn-row">
			<button type="button" data-mode="split">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
				Split Canvas
			</button>
		</div>
		<p class="explain">Opens your code editor alongside the live preview so you can inspect edits in real time without switching to an external browser.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button type="button" class="secondary" data-mode="preview">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="12" cy="12" r="3"/></svg>
				Full Preview
			</button>
		</div>
		<p class="explain">Maximizes the built-in preview screen and gives one-click access to the Canvas Edit toggle for direct on-screen styling and element prompts.</p>
	</div>

	<div class="card">
		<div class="btn-row">
			<button type="button" class="secondary" data-mode="code">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
				Code View
			</button>
		</div>
		<p class="explain">Focuses the workspace on your source files while keeping the canvas connection ready whenever you switch back to Split or Preview.</p>
	</div>

	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.addEventListener('click', (event) => {
			const btn = event.target instanceof Element ? event.target.closest('[data-mode]') : null;
			if (!btn) return;
			const mode = btn.getAttribute('data-mode');
			if (mode) vscode.postMessage({ mode });
		});
	</script>
</body>
</html>`;
}

/**
 * Icon-first Canvas and Preview controls with explanatory paragraphs underneath each action.
 */
export class NodalCanvasControlsViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.canvasControlsView';

	constructor(private readonly context: vscode.ExtensionContext) { }

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = renderCanvasControlsHtml();

		webviewView.webview.onDidReceiveMessage(message => {
			if (message.mode === 'code' || message.mode === 'split' || message.mode === 'preview') {
				NodalCanvasPanel.show(this.context, message.mode);
			}
		});
	}
}

export interface NodalStoreTabState {
	readonly mode: 'all' | 'category' | 'detail';
	readonly category?: string;
	readonly templateId?: string;
}

/**
 * Single reusable "Nodal Store" editor tab in the main editor area.
 * Clicking "All Templates", a system category, or any individual template in the sidebar
 * refreshes this ONE tab in-place instead of spawning duplicate tabs.
 */
export class NodalStoreEditorPanel {
	private static currentPanel: NodalStoreEditorPanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private state: NodalStoreTabState;
	private templates: NodalTemplateCard[] = [...CURATED_SEED_TEMPLATES];
	private remoteLoaded = false;

	private constructor(panel: vscode.WebviewPanel, initialState: NodalStoreTabState) {
		this.panel = panel;
		this.state = initialState;
		this.render();

		this.panel.webview.onDidReceiveMessage(async message => {
			if (!message || typeof message !== 'object') {
				return;
			}
			const msg = message as { action?: string; category?: string; templateId?: string };
			if (msg.action === 'showAll') {
				this.updateState({ mode: 'all' });
			} else if (msg.action === 'showCategory' && msg.category) {
				this.updateState({ mode: 'category', category: msg.category });
			} else if (msg.action === 'showDetail' && msg.templateId) {
				this.updateState({ mode: 'detail', templateId: msg.templateId });
			} else if (msg.action === 'useTemplate' && msg.templateId) {
				const t = this.templates.find(x => x.id === msg.templateId);
				if (t) {
					const prompt = `Build a responsive Next.js page inspired by template "${t.name}" (id: ${t.id}, owner: ${t.owner}, licence: ${t.licence}, palette: ${t.palette.join(', ')}, fonts: ${t.fonts}). First propose a plan with propose_plan and wait for my approval before creating files.`;
					await vscode.commands.executeCommand('nodal.internal.submitFromStore', prompt);
				}
			}
		});

		this.panel.onDidDispose(() => {
			NodalStoreEditorPanel.currentPanel = undefined;
		});

		void this.loadRemoteTemplates();
	}

	public static show(nextState: NodalStoreTabState = { mode: 'all' }): void {
		if (NodalStoreEditorPanel.currentPanel) {
			NodalStoreEditorPanel.currentPanel.panel.reveal(vscode.ViewColumn.One, false);
			NodalStoreEditorPanel.currentPanel.updateState(nextState);
			return;
		}
		const panel = vscode.window.createWebviewPanel(
			'nodal.storeEditorTab',
			'Nodal Store',
			vscode.ViewColumn.One,
			{ enableScripts: true, retainContextWhenHidden: true }
		);
		NodalStoreEditorPanel.currentPanel = new NodalStoreEditorPanel(panel, nextState);
	}

	private updateState(nextState: NodalStoreTabState): void {
		this.state = nextState;
		this.render();
	}

	private async loadRemoteTemplates(): Promise<void> {
		if (this.remoteLoaded) {
			return;
		}
		this.remoteLoaded = true;
		try {
			const fetched = await fetchNodalTemplates();
			if (fetched.length > 0) {
				this.templates = fetched;
				this.render();
			}
		} catch {
			// Keep curated seed templates when offline
		}
	}

	private render(): void {
		this.panel.webview.html = renderStoreEditorHtml(this.state, this.templates);
	}
}

export function renderStoreEditorHtml(state: NodalStoreTabState, templates: readonly NodalTemplateCard[]): string {
	const nonce = makeNonce();
	const csp = `default-src 'none'; img-src https: http: data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	const stateJson = safeJsonForScript(state);
	const templatesJson = safeJsonForScript(templates);
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #090D0B;
    color: #E6EFE9;
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 13px;
    padding: 22px 26px;
  }
  .wrap { max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .header-group { display: flex; align-items: center; gap: 10px; }
  .header-actions { display: flex; align-items: center; gap: 8px; }
  .title { font-size: 20px; font-weight: 700; color: #F8FAFC; letter-spacing: -0.02em; }
  .sub { font-size: 12px; color: #8EA396; margin-top: 2px; }
  .badge { padding: 3px 9px; border-radius: 99px; background: rgba(34,197,94,0.14); color: #4ADE80; font-size: 11px; font-weight: 600; }
  .search { width: 260px; background: #101714; border: 1px solid #223029; color: #F1F5F9; border-radius: 99px; padding: 7px 14px; font-size: 12px; outline: none; }
  .search:focus { border-color: rgba(34,197,94,0.55); }
  .btn { background: #141D18; color: #E6EFE9; border: 1px solid #24332B; border-radius: 8px; padding: 6px 12px; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .btn:hover { border-color: #365042; }
  .btn.primary { background: #22C55E; color: #051109; border-color: #22C55E; font-weight: 600; }

  /* True Pinterest-style Masonry Layout: natural image heights, uniform 14px gap */
  .masonry {
    column-count: 4;
    column-gap: 14px;
  }
  @media (max-width: 1180px) { .masonry { column-count: 3; } }
  @media (max-width: 820px) { .masonry { column-count: 2; } }
  @media (max-width: 520px) { .masonry { column-count: 1; } }

  .pin {
    break-inside: avoid;
    margin-bottom: 14px;
    background: #101613;
    border: 1px solid #1E2B24;
    border-radius: 14px;
    overflow: hidden;
    cursor: pointer;
    transition: border-color 160ms ease, transform 160ms ease, box-shadow 160ms ease;
    display: inline-block;
    width: 100%;
  }
  .pin:hover {
    border-color: rgba(34,197,94,0.5);
    transform: translateY(-2px);
    box-shadow: 0 10px 26px rgba(0,0,0,0.42);
  }
  .pin-media {
    position: relative;
    width: 100%;
    background: #0C120F;
    overflow: hidden;
  }
  .pin-media img {
    width: 100%;
    height: auto;
    display: block;
    transition: transform 260ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .pin:hover .pin-media img {
    transform: scale(1.03);
  }
  .pin-overlay {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, rgba(6,10,8,0.82) 0%, rgba(6,10,8,0.12) 45%, transparent 100%);
    opacity: 0;
    transition: opacity 180ms ease;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 10px;
  }
  .pin:hover .pin-overlay { opacity: 1; }
  .pin-top-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .cat-pill { padding: 3px 8px; border-radius: 99px; background: rgba(9,13,11,0.82); color: #E2E8F0; font-size: 10px; backdrop-filter: blur(6px); }
  .use-mini { border: none; background: #22C55E; color: #051109; border-radius: 99px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer; }
  .pin-meta { padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; }
  .pin-name { color: #F8FAFC; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pin-sub { font-size: 11px; color: #7C9486; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .dots { display: flex; gap: 4px; }
  .dots-mt { margin-top: 6px; }
  .dot { width: 11px; height: 11px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.22); }
  .fallback-box {
    min-height: 180px; display: flex; align-items: center; justify-content: center;
    padding: 16px; text-align: center; font-weight: 600; font-size: 13px; color: #E2E8F0;
  }
  .detail-hero { border-radius: 14px; overflow: hidden; border: 1px solid #1E2B24; background: #0B100D; display: flex; justify-content: center; }
  .detail-hero img { width: 100%; max-height: 540px; object-fit: contain; display: block; }
  .info-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; padding: 16px; border-radius: 12px; background: #101613; border: 1px solid #1E2B24; }
  .label { font-size: 11px; color: #7C9486; text-transform: uppercase; letter-spacing: 0.05em; }
  .val { font-size: 13px; color: #F8FAFC; font-weight: 600; margin-top: 4px; }
</style>
</head>
<body>
<div class="wrap" id="app"></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const state = ${stateJson};
  const templates = ${templatesJson};
  let query = '';

  function esc(s) {
    return String(s || '')
      .replace(/&/g,'&amp;')
      .replace(/</g,'&lt;')
      .replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;')
      .replace(/'/g,'&#39;');
  }

  function safeImgUrl(url) {
    const s = String(url || '').trim();
    if (/^(?:https?:|data:image\\/)/i.test(s)) return s;
    return '';
  }

  function safeColor(c, fallback) {
    const s = String(c || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback;
  }

  function attachFallbackAndColors(root) {
    root.querySelectorAll('.dot[data-color]').forEach(el => {
      el.style.background = safeColor(el.getAttribute('data-color'), '#22C55E');
    });
    root.querySelectorAll('.pin-media[data-c1]').forEach(el => {
      const c1 = safeColor(el.getAttribute('data-c1'), '#0B101B');
      const c2 = safeColor(el.getAttribute('data-c2'), '#14241B');
      el.style.background = 'linear-gradient(135deg,' + c1 + ',' + c2 + ')';
    });
    root.querySelectorAll('img[data-fallback-name]').forEach(img => {
      img.addEventListener('error', () => {
        const parent = img.parentElement;
        if (!parent) return;
        const name = img.getAttribute('data-fallback-name') || '';
        const c1 = safeColor(img.getAttribute('data-c1'), '#0B101B');
        const c2 = safeColor(img.getAttribute('data-c2'), '#14241B');
        img.remove();
        const div = document.createElement('div');
        div.className = 'fallback-box';
        div.style.background = 'linear-gradient(135deg,' + c1 + ',' + c2 + ')';
        div.textContent = name;
        parent.prepend(div);
      });
    });
  }

  function render() {
    const app = document.getElementById('app');
    if (state.mode === 'detail') {
      const t = templates.find(x => x.id === state.templateId) || templates[0];
      if (!t) {
        app.innerHTML = '<div>Template not found.</div>';
        return;
      }
      const c1 = safeColor(t.palette && t.palette[0], '#0B101B');
      const c2 = safeColor(t.palette && t.palette[1], '#14241B');
      app.innerHTML =
        '<div class="header">' +
          '<div class="header-group">' +
            '<button type="button" class="btn" data-action="showAll">All Templates</button>' +
            '<button type="button" class="btn" data-action="showCategory" data-category="' + esc(t.category) + '">' + esc(t.category) + '</button>' +
          '</div>' +
          '<button type="button" class="btn primary" data-action="useTemplate" data-template-id="' + esc(t.id) + '">Use &amp; Customize Template</button>' +
        '</div>' +
        '<div>' +
          '<div class="title">' + esc(t.name) + '</div>' +
          '<div class="sub">' + esc(t.category) + ' · ' + esc(t.owner) + ' · ' + esc(t.licence) + '</div>' +
        '</div>' +
        '<div class="detail-hero"><img src="' + esc(safeImgUrl(t.imageUrl)) + '" alt="' + esc(t.name) + '" data-fallback-name="' + esc(t.name) + '" data-c1="' + esc(c1) + '" data-c2="' + esc(c2) + '" /></div>' +
        '<div class="info-grid">' +
          '<div><div class="label">Software Type</div><div class="val">' + esc(t.category) + '</div></div>' +
          '<div><div class="label">Typography</div><div class="val">' + esc(t.fonts) + '</div></div>' +
          '<div><div class="label">Attribution</div><div class="val">' + esc(t.owner) + ' (' + esc(t.licence) + ')</div></div>' +
          '<div><div class="label">Colour Palette</div><div class="dots dots-mt">' +
            (t.palette || []).map(c => '<span class="dot" data-color="' + esc(c) + '" title="' + esc(c) + '"></span>').join('') +
          '</div></div>' +
        '</div>';
      attachFallbackAndColors(app);
      return;
    }

    const activeCat = state.mode === 'category' ? state.category : null;
    const filtered = templates.filter(t => {
      if (activeCat && t.category !== activeCat) return false;
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (t.name + ' ' + t.category + ' ' + t.owner).toLowerCase().includes(q);
    });

    app.innerHTML =
      '<div class="header">' +
        '<div>' +
          '<div class="header-group">' +
            '<span class="title">' + (activeCat ? esc(activeCat) : 'All Templates') + '</span>' +
            '<span class="badge">' + filtered.length + '</span>' +
          '</div>' +
          '<div class="sub">Click any software type in the sidebar to filter, or click a shot to inspect and customize.</div>' +
        '</div>' +
        '<div class="header-actions">' +
          (activeCat ? '<button type="button" class="btn" data-action="showAll">All Templates</button>' : '') +
          '<input id="storeSearch" class="search" placeholder="Search templates..." value="' + esc(query) + '" />' +
        '</div>' +
      '</div>' +
      '<div class="masonry">' +
        filtered.map(t => {
          const c1 = safeColor(t.palette && t.palette[0], '#0B101B');
          const c2 = safeColor(t.palette && t.palette[1], '#14241B');
          return '<div class="pin" data-action="showDetail" data-template-id="' + esc(t.id) + '">' +
            '<div class="pin-media" data-c1="' + esc(c1) + '" data-c2="' + esc(c2) + '">' +
              '<img src="' + esc(safeImgUrl(t.imageUrl)) + '" alt="' + esc(t.name) + '" loading="lazy" data-fallback-name="' + esc(t.name) + '" data-c1="' + esc(c1) + '" data-c2="' + esc(c2) + '" />' +
              '<div class="pin-overlay">' +
                '<div class="pin-top-row">' +
                  '<span class="cat-pill">' + esc(t.category) + '</span>' +
                  '<button type="button" class="use-mini" data-action="useTemplate" data-template-id="' + esc(t.id) + '">Use</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="pin-meta">' +
              '<div class="row"><strong class="pin-name">' + esc(t.name) + '</strong></div>' +
              '<div class="row pin-sub"><span>' + esc(t.owner) + ' · ' + esc(t.licence) + '</span><span class="dots">' +
                (t.palette || []).slice(0,4).map(c => '<span class="dot" data-color="' + esc(c) + '"></span>').join('') +
              '</span></div>' +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
    attachFallbackAndColors(app);
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'showAll') {
      vscode.postMessage({ action: 'showAll' });
    } else if (action === 'showCategory') {
      const category = target.getAttribute('data-category');
      if (category) vscode.postMessage({ action: 'showCategory', category });
    } else if (action === 'useTemplate') {
      event.stopPropagation();
      const templateId = target.getAttribute('data-template-id');
      if (templateId) vscode.postMessage({ action: 'useTemplate', templateId });
    } else if (action === 'showDetail') {
      const templateId = target.getAttribute('data-template-id');
      if (templateId) vscode.postMessage({ action: 'showDetail', templateId });
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === 'storeSearch') {
      const pos = target.selectionStart;
      query = target.value;
      render();
      const next = document.getElementById('storeSearch');
      if (next instanceof HTMLInputElement) {
        next.focus();
        if (pos !== null) next.setSelectionRange(pos, pos);
      }
    }
  });

  render();
</script>
</body>
</html>`;
}

export function renderTemplateStoreSidebarHtml(templates: readonly NodalTemplateCard[] = CURATED_SEED_TEMPLATES): string {
	const nonce = makeNonce();
	const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	const cardsJson = safeJsonForScript(templates);
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
* { box-sizing: border-box; }
body { font-family: var(--vscode-font-family); color: #CBD5E1; background: transparent; padding: 8px 6px; margin: 0; font-size: 12px; user-select: none; }
.top-bar { display: flex; align-items: center; justify-content: space-between; padding: 2px 6px 8px; gap: 6px; }
.top-title { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.06em; color: #7C9486; font-weight: 600; }
.collapse-btn { background: transparent; border: none; color: #7C9486; font-size: 10.5px; cursor: pointer; padding: 2px 6px; border-radius: 4px; }
.collapse-btn:hover { color: #F8FAFC; background: rgba(255,255,255,0.06); }
.filter-box { width: 100%; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); color: #F1F5F9; border-radius: 6px; padding: 5px 8px; font-size: 11.5px; outline: none; margin-bottom: 8px; }
.filter-box:focus { border-color: rgba(34,197,94,0.45); }
.row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 8px; border-radius: 6px; cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.row:hover { background: rgba(255,255,255,0.05); color: #F8FAFC; }
.row.active { background: rgba(34,197,94,0.14); color: #4ADE80; font-weight: 600; }
.row-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
.label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.count { font-size: 10px; padding: 1px 6px; border-radius: 99px; background: rgba(255,255,255,0.06); color: #94A3B8; flex-shrink: 0; }
.chev-btn { background: transparent; border: none; padding: 2px; margin: 0; color: #64748B; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; border-radius: 4px; flex-shrink: 0; }
.chev-btn:hover { color: #F8FAFC; background: rgba(255,255,255,0.08); }
.chev { display: inline-flex; transition: transform 140ms ease; }
.chev.open { transform: rotate(90deg); }
.children { margin-left: 14px; padding-left: 8px; border-left: 1px solid rgba(255,255,255,0.08); display: flex; flex-direction: column; gap: 1px; margin-top: 2px; margin-bottom: 6px; max-height: 240px; overflow-y: auto; }
.tpl-row { padding: 4px 8px; border-radius: 5px; cursor: pointer; font-size: 11.5px; color: #94A3B8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tpl-row:hover { background: rgba(255,255,255,0.05); color: #F8FAFC; }
.tpl-row.active { background: rgba(34,197,94,0.14); color: #4ADE80; font-weight: 500; }
</style>
</head>
<body>
	<div class="top-bar">
		<span class="top-title">Software Types</span>
		<button type="button" class="collapse-btn" data-action="collapseAll" title="Collapse all expanded categories">Collapse All</button>
	</div>
	<input id="filterInput" class="filter-box" placeholder="Filter software types or templates..." />
	<div id="list"></div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const templates = ${cardsJson};
		const categories = Array.from(new Set(templates.map(t => t.category)));
		const expanded = new Set();
		let selectedKey = 'all';
		let filterText = '';

		const chevSvg = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="9 18 15 12 9 6"/></svg>';
		function esc(s) {
			return String(s || '')
				.replace(/&/g,'&amp;')
				.replace(/</g,'&lt;')
				.replace(/>/g,'&gt;')
				.replace(/"/g,'&quot;')
				.replace(/'/g,'&#39;');
		}

		function render() {
			const q = filterText.trim().toLowerCase();
			let html =
				'<div class="row ' + (selectedKey === 'all' ? 'active' : '') + '" data-action="openAll">' +
					'<span class="row-left"><span class="label">All Templates</span></span>' +
					'<span class="count">' + templates.length + '</span>' +
				'</div>';

			for (const cat of categories) {
				const allItems = templates.filter(t => t.category === cat);
				const matchingItems = q
					? allItems.filter(t => t.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q))
					: allItems;
				if (q && matchingItems.length === 0) continue;

				const isOpen = q ? true : expanded.has(cat);
				html +=
					'<div class="row ' + (selectedKey === 'cat:' + cat ? 'active' : '') + '" data-action="openCat" data-category="' + esc(cat) + '">' +
						'<span class="row-left">' +
							'<button type="button" class="chev-btn" title="' + (isOpen ? 'Collapse' : 'Expand') + '" data-action="toggleExpand" data-category="' + esc(cat) + '">' +
								'<span class="chev ' + (isOpen ? 'open' : '') + '">' + chevSvg + '</span>' +
							'</button>' +
							'<span class="label">' + esc(cat) + '</span>' +
						'</span>' +
						'<span class="count">' + matchingItems.length + '</span>' +
					'</div>';
				if (isOpen) {
					html += '<div class="children">' +
						matchingItems.map(t =>
							'<div class="tpl-row ' + (selectedKey === 'tpl:' + t.id ? 'active' : '') + '" title="' + esc(t.name) + '" data-action="openTpl" data-template-id="' + esc(t.id) + '">' + esc(t.name) + '</div>'
						).join('') +
					'</div>';
				}
			}
			document.getElementById('list').innerHTML = html;
		}

		document.addEventListener('click', (event) => {
			const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
			if (!target) return;
			const action = target.getAttribute('data-action');
			if (action === 'collapseAll') {
				expanded.clear();
				render();
			} else if (action === 'toggleExpand') {
				event.stopPropagation();
				const cat = target.getAttribute('data-category');
				if (cat) {
					if (expanded.has(cat)) expanded.delete(cat);
					else expanded.add(cat);
					render();
				}
			} else if (action === 'openAll') {
				selectedKey = 'all';
				render();
				vscode.postMessage({ mode: 'all' });
			} else if (action === 'openCat') {
				const cat = target.getAttribute('data-category');
				if (cat) {
					selectedKey = 'cat:' + cat;
					render();
					vscode.postMessage({ mode: 'category', category: cat });
				}
			} else if (action === 'openTpl') {
				const id = target.getAttribute('data-template-id');
				if (id) {
					selectedKey = 'tpl:' + id;
					render();
					vscode.postMessage({ mode: 'detail', templateId: id });
				}
			}
		});

		const filterInput = document.getElementById('filterInput');
		if (filterInput instanceof HTMLInputElement) {
			filterInput.addEventListener('input', () => {
				filterText = filterInput.value;
				render();
			});
		}
		render();
	</script>
</body>
</html>`;
}

/**
 * Clean, names-only Nodal Store sidebar view.
 * Lists "All Templates" and collapsible software-type names (no file/folder icons),
 * with a search filter and Collapse All control for large 50+ template categories.
 */
export class NodalTemplateStoreViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewId = 'nodal.templateStoreView';

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = renderTemplateStoreSidebarHtml(CURATED_SEED_TEMPLATES);

		webviewView.webview.onDidReceiveMessage(message => {
			if (!message || typeof message !== 'object') {
				return;
			}
			const state = message as NodalStoreTabState;
			if (state.mode === 'all' || state.mode === 'category' || state.mode === 'detail') {
				NodalStoreEditorPanel.show(state);
			}
		});
	}
}
