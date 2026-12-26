/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { createTrustedTypesPolicy } from '../../../../base/browser/trustedTypes.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';

const nodalStorePolicy = createTrustedTypesPolicy('nodalStore', { createHTML: (s: string) => s });
function setStoreHtml(el: HTMLElement, html: string): void {
	el.innerHTML = (nodalStorePolicy ? nodalStorePolicy.createHTML(html) : html) as unknown as string;
}

export interface NodalStoreShot {
	id: string;
	name: string;
	category: string;
	owner: string;
	licence: string;
	sourceLink: string;
	palette: string[];
	fonts: string;
	imageUrl: string;
	aspect?: 'tall' | 'wide' | 'square';
	width?: number;
	height?: number;
	framework?: string;
	editableParts?: string[];
	bestFor?: string[];
}

const NODAL_TEMPLATES_API = 'https://nodal-web-app.vercel.app/api/templates';

const CATEGORY_MAP: Record<string, string> = {
	'dashboard': 'Dashboards & CRM',
	'analytics': 'Dashboards & CRM',
	'landing-page': 'SaaS & Landing',
	'saas': 'SaaS & Landing',
	'auth-pricing': 'SaaS & Landing',
	'e-commerce': 'E-Commerce',
	'fintech': 'Fintech & Finance',
	'ai-product': 'AI & Dev Tools',
	'mobile-app': 'Mobile Apps',
	'portfolio': 'Portfolio & Studio',
	'agency': 'Portfolio & Studio',
	'components': 'Components & UI Kits',
	'dark-mode': 'Components & UI Kits',
	'booking': 'Booking & Services',
	'blog': 'Docs & Content',
	'social': 'Social & Community',
	'other': 'SaaS & Landing'
};

interface RemoteTemplateRecord {
	_id?: string;
	slug?: string;
	title?: string;
	category?: string;
	framework?: string;
	aspect?: 'desktop' | 'card' | 'mobile';
	width?: number;
	height?: number;
	font?: string;
	previewImages?: string[];
	owner?: string;
	licence?: string;
	sourceLink?: string;
	colours?: { background?: string; surface?: string; text?: string; accent?: string; border?: string };
	editableParts?: string[];
}

function mapRemoteTemplate(r: RemoteTemplateRecord): NodalStoreShot | null {
	const imageUrl = r.previewImages?.[0];
	if (!imageUrl) {
		return null;
	}
	const rawCat = (r.category || 'other').toLowerCase();
	const aspect: 'tall' | 'wide' | 'square' = r.aspect === 'mobile' ? 'tall' : r.aspect === 'card' ? 'square' : 'wide';
	const c = r.colours;
	const palette = [c?.background, c?.surface, c?.accent, c?.text].filter((x): x is string => Boolean(x));
	return {
		id: r.slug || String(r._id || Math.random()),
		name: r.title || 'Untitled UI',
		category: CATEGORY_MAP[rawCat] || 'SaaS & Landing',
		owner: r.owner || 'DACdraft Studio',
		licence: r.licence || 'MIT License',
		sourceLink: r.sourceLink || 'https://nodal-web-app.vercel.app/templates',
		palette: palette.length ? palette : ['#0B101B', '#141D2E', '#22C55E', '#F8FAFC'],
		fonts: r.font || 'Inter',
		imageUrl,
		aspect,
		width: r.width || (aspect === 'tall' ? 1080 : aspect === 'square' ? 1080 : 1920),
		height: r.height || (aspect === 'tall' ? 1920 : aspect === 'square' ? 1350 : 1080),
		framework: r.framework || 'Next.js + Tailwind',
		editableParts: Array.isArray(r.editableParts) ? r.editableParts : []
	};
}

function escSvgAttr(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildStoreUiPreviewDataUri(name: string, category: string, palette: string[], id: string): string {
	const bg = palette[0] || '#0B101B';
	const surface = palette[1] || '#141D2E';
	const accent = palette[2] || '#22C55E';
	const fg = palette[3] || '#F8FAFC';
	const shortTitle = escSvgAttr(name.split('\u2014')[0].trim().slice(0, 22));
	const catLabel = escSvgAttr(category.slice(0, 24));

	let bodySvg = '';
	if (/mobile/i.test(category) || /mobile/i.test(id)) {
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

const RAW_DEFAULT_SHOTS: Omit<NodalStoreShot, 'imageUrl'>[] = [
	{ id: 'shot-fintech-analytics-cockpit', name: 'Neon Pulse \u2014 Financial Telemetry', category: 'Fintech & Finance', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0B101B', '#141D2E', '#10B981', '#F8FAFC'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-saas-analytics-bento', name: 'MetricFlow \u2014 SaaS Funnel Dashboard', category: 'Dashboards & CRM', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#0EA5E9', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-ai-devtools-code-studio', name: 'VectorIDE \u2014 AI Agent Workbench', category: 'AI & Dev Tools', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#090D16', '#111827', '#22C55E', '#E5E7EB'], fonts: 'Space Grotesk' },
	{ id: 'shot-saas-product-launch-hero', name: 'CloudScale \u2014 SaaS Launch & Pricing', category: 'SaaS & Landing', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#3B82F6', '#F8FAFC'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-ecommerce-editorial-storefront', name: 'Atelier \u2014 Minimalist D2C Store', category: 'E-Commerce', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#18181B', '#27272A', '#F97316', '#FAFAFA'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-mobile-banking-cards-tall', name: 'PocketVault \u2014 Mobile Card Wallet', category: 'Mobile Apps', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#6366F1', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-creative-portfolio-editorial', name: 'MonoStudio \u2014 Case Study Grid', category: 'Portfolio & Studio', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#111111', '#1C1C1C', '#84CC16', '#FAFAFA'], fonts: 'Syne' },
	{ id: 'shot-ui-wireframe-design-system', name: 'FigmaCraft \u2014 Design System Board', category: 'Logos & Brand Kits', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#111827', '#1F2937', '#8B5CF6', '#F9FAFB'], fonts: 'Inter' },
	{ id: 'shot-healthcare-telemedicine-portal', name: 'CareSync \u2014 Clinical Patient Portal', category: 'Healthcare', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0B1718', '#122628', '#14B8A6', '#F0FDFA'], fonts: 'Inter' },
	{ id: 'shot-logistics-fleet-map-console', name: 'RouteSphere \u2014 Fleet & Map Console', category: 'Logistics & Fleet', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0A101D', '#151F32', '#F59E0B', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-realestate-property-explorer', name: 'HavenMap \u2014 Property Split UI', category: 'Real Estate', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#141715', '#1F2421', '#10B981', '#F5F5F4'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-hospitality-dining-reservation', name: 'BistroTable \u2014 Dining & Menu UI', category: 'Food & Hospitality', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#1C1917', '#292524', '#F59E0B', '#FFFBEB'], fonts: 'Plus Jakarta Sans' },
	{ id: 'shot-edtech-interactive-lms', name: 'SkillForge \u2014 Course & Cohort LMS', category: 'Education & LMS', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E1B4B', '#6366F1', '#EEF2FF'], fonts: 'Inter' },
	{ id: 'shot-booking-calendar-scheduler', name: 'SlotWise \u2014 Studio Booking Flow', category: 'Booking & Services', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#14B8A6', '#F8FAFC'], fonts: 'Inter' },
	{ id: 'shot-social-creator-community-feed', name: 'CircleWave \u2014 Creator Community', category: 'Social & Community', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0D0F18', '#181C2B', '#F43F5E', '#F8FAFC'], fonts: 'Space Grotesk' },
	{ id: 'shot-mobile-ux-prototype-grid', name: 'FlowKit \u2014 Mobile UX Flows', category: 'Mobile Apps', owner: 'nodal-studio', licence: 'MIT', sourceLink: 'https://nodal-web-app.vercel.app', palette: ['#0F172A', '#1E293B', '#3B82F6', '#F8FAFC'], fonts: 'Inter' }
];

const DEFAULT_SHOTS: NodalStoreShot[] = RAW_DEFAULT_SHOTS.map(t => ({
	...t,
	imageUrl: buildStoreUiPreviewDataUri(t.name, t.category, t.palette, t.id)
}));

const CATEGORIES = [
	'All Designs',
	'Dashboards & CRM',
	'SaaS & Landing',
	'E-Commerce',
	'Fintech & Finance',
	'AI & Dev Tools',
	'Mobile Apps',
	'Portfolio & Studio',
	'Components & UI Kits',
	'Booking & Services',
	'Docs & Content',
	'Social & Community'
];

const STORE_ROOT_ID = 'nodal-ui-store-overlay-root';
const STORE_STYLE_ID = 'nodal-ui-store-overlay-styles';

let storeVisible = false;
let activeCategory = 'All Designs';
let searchQuery = '';
let selectedShot: NodalStoreShot | null = null;
let customPrimary = '#0B101B';
let customAccent = '#22C55E';
let customFont = 'Inter';
let darkBackdrop = true;
let hdZoomActive = false;
let isLoadingCloud = false;
let cloudSourceCount = 0;
let shots: NodalStoreShot[] = [];
let storeCommandRef: ICommandService | undefined;
let activityBarHooked = false;
let currentColCount = 4;
let resizeHooked = false;

function computeMasonryColumns(): number {
	const w = globalThis.window?.innerWidth ?? 1440;
	const avail = Math.max(0, w - 48 - 224 - 32); // subtract activity bar + store sidebar + padding
	if (avail >= 1020) {
		return 4;
	}
	if (avail >= 720) {
		return 3;
	}
	return 2;
}

async function fetchLiveCloudTemplates(): Promise<void> {
	isLoadingCloud = true;
	renderStore();
	try {
		const res = await fetch(NODAL_TEMPLATES_API, { cache: 'no-store' });
		if (res.ok) {
			const data = await res.json() as { templates?: RemoteTemplateRecord[] };
			const mapped = (data.templates || []).map(mapRemoteTemplate).filter((x): x is NodalStoreShot => Boolean(x));
			if (mapped.length > 0) {
				shots = mapped;
				cloudSourceCount = mapped.length;
				isLoadingCloud = false;
				renderStore();
				return;
			}
		}
	} catch {
		// Fall through to extension host / fallback
	}
	if (shots.length === 0) {
		shots = [...DEFAULT_SHOTS];
	}
	isLoadingCloud = false;
	renderStore();
}

function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function ensureStoreStyles(): void {
	const doc = globalThis.document;
	if (!doc || doc.getElementById(STORE_STYLE_ID)) {
		return;
	}
	const style = doc.createElement('style');
	style.id = STORE_STYLE_ID;
	style.textContent = `
#${STORE_ROOT_ID} {
	position: fixed; top: 35px; left: 48px; right: 0; bottom: 22px; z-index: 950;
	min-width: 660px;
	background: #080C12; color: #E2E8F0;
	display: flex; overflow: hidden;
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
	border-top: 1px solid rgba(255,255,255,0.08);
	border-left: 1px solid rgba(255,255,255,0.08);
}
#${STORE_ROOT_ID} * {
	scrollbar-width: thin;
	scrollbar-color: rgba(255,255,255,0.14) transparent;
}
#${STORE_ROOT_ID} *::-webkit-scrollbar {
	width: 6px;
	height: 6px;
}
#${STORE_ROOT_ID} *::-webkit-scrollbar-track {
	background: transparent;
}
#${STORE_ROOT_ID} *::-webkit-scrollbar-thumb {
	background: rgba(255,255,255,0.14);
	border-radius: 999px;
}
#${STORE_ROOT_ID} *::-webkit-scrollbar-thumb:hover {
	background: rgba(255,255,255,0.28);
}
#${STORE_ROOT_ID} *::-webkit-scrollbar-corner {
	background: transparent;
}
.ns-left {
	width: 224px; background: #0A0F17; border-right: 1px solid rgba(255,255,255,0.07);
	display: flex; flex-direction: column; padding: 12px 8px; gap: 3px; overflow-y: auto; flex-shrink: 0;
}
.ns-cat {
	border: none; background: transparent; color: #94A3B8; padding: 7px 10px;
	border-radius: 7px; font-size: 12px; cursor: pointer;
	display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left;
	transition: background 120ms ease, color 120ms ease;
}
.ns-cat:hover { background: rgba(255,255,255,0.05); color: #F8FAFC; }
.ns-cat.active { background: rgba(34,197,94,0.14); color: #4ADE80; font-weight: 600; }
.ns-main { flex: 1; display: flex; flex-direction: column; min-width: 440px; overflow: hidden; }
.ns-topbar {
	height: 46px; padding: 0 16px; border-bottom: 1px solid rgba(255,255,255,0.07);
	background: #0A0E15; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
}
.ns-grid {
	flex: 1; overflow-y: auto; overflow-x: hidden; padding: 16px;
}
.ns-masonry {
	display: flex; align-items: flex-start; gap: 14px; width: 100%;
}
.ns-col {
	flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 14px;
}
.ns-card {
	width: 100%;
	background: #0D131D; border: 1px solid rgba(255,255,255,0.08); border-radius: 11px;
	overflow: hidden; display: flex; flex-direction: column;
	transition: border-color 140ms ease, transform 140ms ease;
}
.ns-card:hover { border-color: rgba(255,255,255,0.22); transform: translateY(-2px); }
.ns-thumb { position: relative; width: 100%; background: #070B10; overflow: hidden; cursor: pointer; }
.ns-thumb.wide { aspect-ratio: 16 / 9; }
.ns-thumb.square { aspect-ratio: 4 / 5; }
.ns-thumb.tall { aspect-ratio: 9 / 15; }
.ns-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; image-rendering: auto; }
.ns-thumb-overlay {
	position: absolute; inset: 0; background: rgba(6,10,16,0.58); opacity: 0;
	display: flex; align-items: center; justify-content: center; gap: 8px;
	transition: opacity 140ms ease;
}
.ns-thumb:hover .ns-thumb-overlay { opacity: 1; }
.ns-btn {
	border: 1px solid rgba(255,255,255,0.13); background: rgba(255,255,255,0.06); color: #E2E8F0;
	border-radius: 7px; padding: 5px 11px; font-size: 11.5px; cursor: pointer; font-weight: 500;
}
.ns-btn:hover { background: rgba(255,255,255,0.12); color: #fff; }
.ns-btn.green { background: #22C55E; border-color: #22C55E; color: #051109; font-weight: 600; }
.ns-btn.green:hover { background: #16A34A; border-color: #16A34A; }
`;
	doc.head.appendChild(style);
}

function inferAspect(s: NodalStoreShot, idx: number): 'tall' | 'wide' | 'square' {
	if (s.aspect) {
		return s.aspect;
	}
	const cat = s.category.toLowerCase();
	if (cat.includes('mobile') || cat.includes('portfolio') || cat.includes('real estate') || cat.includes('social')) {
		return 'tall';
	}
	if (cat.includes('commerce') || cat.includes('health') || cat.includes('food') || cat.includes('booking')) {
		return 'square';
	}
	return idx % 3 === 1 ? 'tall' : idx % 3 === 2 ? 'square' : 'wide';
}

function useShotInAgent(shot: NodalStoreShot, customized = false): void {
	storeVisible = false;
	selectedShot = null;
	renderStore();
	const paletteStr = customized ? `${customPrimary}, ${customAccent}` : shot.palette.join(', ');
	const fontStr = customized ? customFont : shot.fonts;
	const prompt = `Build a responsive Next.js UI inspired by "${shot.name}" (id: ${shot.id}, owner: ${shot.owner}, licence: ${shot.licence}, palette: ${paletteStr}, font: ${fontStr}). First propose a plan with propose_plan and wait for my approval before creating files.`;
	void storeCommandRef?.executeCommand('nodal.internal.submitFromStore', prompt);
}

function renderStore(): void {
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	const existing = doc.getElementById(STORE_ROOT_ID);
	if (!storeVisible) {
		existing?.remove();
		return;
	}
	ensureStoreStyles();
	let root = existing;
	if (!root) {
		root = doc.createElement('div');
		root.id = STORE_ROOT_ID;
		doc.body.appendChild(root);
	}

	const countFor = (cat: string) => cat === 'All Designs' ? shots.length : shots.filter(s => s.category === cat).length;
	const filtered = shots.filter(s => {
		if (activeCategory !== 'All Designs' && s.category !== activeCategory) {
			return false;
		}
		if (searchQuery.trim()) {
			const q = searchQuery.trim().toLowerCase();
			return `${s.name} ${s.category} ${s.owner} ${s.licence}`.toLowerCase().includes(q);
		}
		return true;
	});

	setStoreHtml(root, `
		<aside class="ns-left">
			<div style="padding:4px 10px 8px;display:flex;align-items:center;justify-content:space-between;">
				<span style="font-size:10.5px;font-weight:700;letter-spacing:0.08em;color:#64748B;">NODAL STORE</span>
				<span style="font-size:10px;padding:1px 6px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;font-weight:600;">FREE</span>
			</div>
			${CATEGORIES.map(c => {
				const cnt = countFor(c);
				return `
					<button class="ns-cat ${activeCategory === c ? 'active' : ''}" data-nscat="${esc(c)}">
						<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c)}</span>
						<span style="font-size:10.5px;opacity:0.7;">${cnt}</span>
					</button>
				`;
			}).join('')}
		</aside>
		<main class="ns-main">
			${selectedShot ? `
				<header class="ns-topbar">
					<div style="display:flex;align-items:center;gap:10px;min-width:0;">
						<button class="ns-btn" id="nsBackToFeed">\u2190 Back to Feed</button>
						<span style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(selectedShot.name)}</span>
						<span style="font-size:10px;padding:2px 7px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;">${esc(selectedShot.licence)}</span>
					</div>
					<div style="display:flex;align-items:center;gap:8px;">
						<button class="ns-btn" id="nsToggleZoom">${hdZoomActive ? 'Fit Screen' : 'Full HD 100%'}</button>
						<button class="ns-btn" id="nsToggleBg">${darkBackdrop ? 'Light Backdrop' : 'Dark Backdrop'}</button>
						<button class="ns-btn green" id="nsUseDetailBtn">Use This Look for AI</button>
					</div>
				</header>
				<div style="flex:1;overflow-y:auto;padding:18px 24px;display:flex;flex-direction:column;gap:16px;">
					<div style="border-radius:12px;overflow:auto;background:${darkBackdrop ? '#05080D' : '#F1F5F9'};border:1px solid rgba(255,255,255,0.1);padding:16px;display:flex;align-items:${hdZoomActive ? 'flex-start' : 'center'};justify-content:center;min-height:420px;max-height:72vh;">
						<img src="${esc(selectedShot.imageUrl)}" alt="${esc(selectedShot.name)}" style="${hdZoomActive ? 'width:auto;max-width:none;height:auto;' : 'max-width:100%;max-height:66vh;object-fit:contain;'}border-radius:8px;box-shadow:0 16px 40px rgba(0,0,0,0.45);cursor:zoom-in;" id="nsDetailImg" />
					</div>
					<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:12px 16px;border-radius:10px;background:#0D131D;border:1px solid rgba(255,255,255,0.08);">
						<div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-size:12px;color:#94A3B8;">
							<span>Creator: <strong style="color:#F8FAFC;">${esc(selectedShot.owner)}</strong></span>
							<span>Category: <strong style="color:#E2E8F0;">${esc(selectedShot.category)}</strong></span>
							${selectedShot.width && selectedShot.height ? `<span style="color:#4ADE80;font-weight:600;">Full HD ${selectedShot.width}×${selectedShot.height}</span>` : ''}
							<a href="${esc(selectedShot.sourceLink)}" target="_blank" rel="noopener" style="color:#38BDF8;text-decoration:none;">View Source Credit</a>
						</div>
						<div style="display:flex;align-items:center;gap:8px;">
							<input id="nsColorPrimary" type="color" value="${esc(customPrimary)}" title="Primary Colour" style="width:28px;height:28px;background:transparent;border:1px solid rgba(255,255,255,0.18);border-radius:6px;cursor:pointer;" />
							<input id="nsColorAccent" type="color" value="${esc(customAccent)}" title="Accent Colour" style="width:28px;height:28px;background:transparent;border:1px solid rgba(255,255,255,0.18);border-radius:6px;cursor:pointer;" />
							<select id="nsFontSelect" style="height:28px;background:#070B10;color:#E2E8F0;border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:0 8px;font-size:11.5px;">
								<option value="Inter" ${customFont === 'Inter' ? 'selected' : ''}>Inter</option>
								<option value="Plus Jakarta Sans" ${customFont === 'Plus Jakarta Sans' ? 'selected' : ''}>Plus Jakarta Sans</option>
								<option value="Space Grotesk" ${customFont === 'Space Grotesk' ? 'selected' : ''}>Space Grotesk</option>
								<option value="Syne" ${customFont === 'Syne' ? 'selected' : ''}>Syne</option>
							</select>
						</div>
					</div>
				</div>
			` : `
				<header class="ns-topbar">
					<div style="display:flex;align-items:center;gap:10px;">
						<span style="font-weight:600;font-size:13.5px;color:#F8FAFC;">UI Shot Feed</span>
						<span style="font-size:11px;color:#64748B;">${esc(activeCategory)} · ${filtered.length}</span>
						${cloudSourceCount > 0 ? '<span style="font-size:10px;padding:2px 7px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;font-weight:600;">Full HD Cloud</span>' : (isLoadingCloud ? '<span style="font-size:10px;color:#38BDF8;">Syncing Cloudinary...</span>' : '')}
					</div>
					<div style="display:flex;align-items:center;gap:8px;">
						<input id="nsSearchInput" type="text" value="${esc(searchQuery)}" placeholder="Search designs..." style="width:240px;padding:5px 10px;border-radius:7px;border:1px solid rgba(255,255,255,0.11);background:#070B10;color:#F1F5F9;font-size:12px;outline:none;" />
						<button class="ns-btn" id="nsRefreshCloud" title="Sync latest Full HD designs from MongoDB + Cloudinary">Refresh</button>
						<button class="ns-btn" id="nsCloseStore">\u2190 Back to Editor</button>
					</div>
				</header>
				<div class="ns-grid">
					${(() => {
						currentColCount = computeMasonryColumns();
						const cols: Array<{ weight: number; cards: string[] }> = Array.from({ length: currentColCount }, () => ({ weight: 0, cards: [] }));
						filtered.forEach((s, idx) => {
							const aspect = inferAspect(s, idx);
							const cardWeight = aspect === 'tall' ? 1.65 : aspect === 'square' ? 1.25 : 0.72;
							let shortest = cols[0];
							for (let c = 1; c < cols.length; c++) {
								if (cols[c].weight < shortest.weight) {
									shortest = cols[c];
								}
							}
							shortest.weight += cardWeight;
							shortest.cards.push(`
								<div class="ns-card">
									<div class="ns-thumb ${aspect}" data-viewshot="${esc(s.id)}">
										<img src="${esc(s.imageUrl)}" alt="${esc(s.name)}" loading="lazy" />
										<span style="position:absolute;top:7px;left:7px;font-size:9.5px;padding:2px 7px;border-radius:99px;background:rgba(7,11,16,0.78);color:#CBD5E1;backdrop-filter:blur(4px);">${aspect === 'tall' ? 'Mobile' : aspect === 'square' ? 'Card UI' : 'Desktop'}</span>
										<div class="ns-thumb-overlay">
											<button class="ns-btn" data-viewshot="${esc(s.id)}">View Shot</button>
											<button class="ns-btn green" data-useshot="${esc(s.id)}">Use Look</button>
										</div>
									</div>
									<div style="padding:9px 11px;display:flex;flex-direction:column;gap:6px;">
										<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
											<span style="font-weight:600;font-size:12px;color:#F8FAFC;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(s.name)}">${esc(s.name)}</span>
											<button class="ns-btn green" style="padding:2px 9px;font-size:11px;flex-shrink:0;" data-useshot="${esc(s.id)}">Use</button>
										</div>
										<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.5px;color:#64748B;">
											<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.owner)} · ${esc(s.licence)}</span>
											<span style="display:inline-flex;gap:3px;flex-shrink:0;">
												${s.palette.slice(0, 4).map(c => `<span style="width:10px;height:10px;border-radius:50%;background:${esc(c)};border:1px solid rgba(255,255,255,0.22);"></span>`).join('')}
											</span>
										</div>
									</div>
								</div>
							`);
						});
						return `<div class="ns-masonry">${cols.map(col => `<div class="ns-col">${col.cards.join('')}</div>`).join('')}</div>`;
					})()}
				</div>
			`}
		</main>
	`);

	root.querySelectorAll<HTMLElement>('[data-nscat]').forEach(el => {
		el.onclick = () => {
			activeCategory = el.getAttribute('data-nscat') || 'All Designs';
			selectedShot = null;
			renderStore();
		};
	});
	root.querySelectorAll<HTMLElement>('[data-viewshot]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-viewshot');
			const found = shots.find(x => x.id === id);
			if (found) {
				selectedShot = found;
				customPrimary = found.palette[0] || '#0B101B';
				customAccent = found.palette[2] || found.palette[1] || '#22C55E';
				customFont = found.fonts || 'Inter';
				renderStore();
			}
		};
	});
	root.querySelectorAll<HTMLElement>('[data-useshot]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-useshot');
			const found = shots.find(x => x.id === id);
			if (found) {
				useShotInAgent(found, false);
			}
		};
	});
	root.querySelector<HTMLButtonElement>('#nsCloseStore')?.addEventListener('click', () => {
		storeVisible = false;
		selectedShot = null;
		renderStore();
	});
	root.querySelector<HTMLButtonElement>('#nsBackToFeed')?.addEventListener('click', () => {
		selectedShot = null;
		renderStore();
	});
	root.querySelector<HTMLButtonElement>('#nsToggleBg')?.addEventListener('click', () => {
		darkBackdrop = !darkBackdrop;
		renderStore();
	});
	root.querySelector<HTMLButtonElement>('#nsToggleZoom')?.addEventListener('click', () => {
		hdZoomActive = !hdZoomActive;
		renderStore();
	});
	root.querySelector<HTMLImageElement>('#nsDetailImg')?.addEventListener('click', () => {
		hdZoomActive = !hdZoomActive;
		renderStore();
	});
	root.querySelector<HTMLButtonElement>('#nsRefreshCloud')?.addEventListener('click', () => {
		void fetchLiveCloudTemplates();
	});
	root.querySelector<HTMLButtonElement>('#nsUseDetailBtn')?.addEventListener('click', () => {
		if (selectedShot) {
			useShotInAgent(selectedShot, true);
		}
	});
	root.querySelector<HTMLInputElement>('#nsSearchInput')?.addEventListener('input', (e) => {
		searchQuery = (e.target as HTMLInputElement).value;
		renderStore();
		const next = root?.querySelector<HTMLInputElement>('#nsSearchInput');
		if (next) {
			next.focus();
			next.selectionStart = next.selectionEnd = next.value.length;
		}
	});
	root.querySelector<HTMLInputElement>('#nsColorPrimary')?.addEventListener('change', (e) => {
		customPrimary = (e.target as HTMLInputElement).value;
	});
	root.querySelector<HTMLInputElement>('#nsColorAccent')?.addEventListener('change', (e) => {
		customAccent = (e.target as HTMLInputElement).value;
	});
	root.querySelector<HTMLSelectElement>('#nsFontSelect')?.addEventListener('change', (e) => {
		customFont = (e.target as HTMLSelectElement).value;
	});
}

export function openNodalStoreOverlay(commandService: ICommandService): void {
	storeCommandRef = commandService;
	storeVisible = !storeVisible;
	selectedShot = null;
	hdZoomActive = false;
	if (!resizeHooked && globalThis.window) {
		resizeHooked = true;
		globalThis.window.addEventListener('resize', () => {
			if (!storeVisible || selectedShot) {
				return;
			}
			const nextCols = computeMasonryColumns();
			if (nextCols !== currentColCount) {
				renderStore();
			}
		});
	}
	renderStore();
	if (storeVisible) {
		void fetchLiveCloudTemplates();
	}
}

export function hookTemplateStoreActivityBarIcon(commandService: ICommandService): void {
	storeCommandRef = commandService;
	if (activityBarHooked || !globalThis.document) {
		return;
	}
	activityBarHooked = true;

	// Ensure a native Template Store button is always present in the left Activity Bar
	const ensureNativeStoreActivityItem = () => {
		const doc = globalThis.document;
		if (!doc || doc.getElementById('nodal-native-store-activity-item')) {
			return;
		}
		const bar = doc.querySelector<HTMLElement>('.part.activitybar .composite-bar ul.actions-container');
		if (!bar) {
			return;
		}
		// If extension already rendered Template Store item, don't duplicate
		const existing = Array.from(bar.querySelectorAll('.action-item .action-label')).some(
			el => (el.getAttribute('aria-label') || el.textContent || '').toLowerCase().includes('template store')
		);
		if (existing) {
			return;
		}
		const li = doc.createElement('li');
		li.id = 'nodal-native-store-activity-item';
		li.className = 'action-item icon';
		li.setAttribute('role', 'tab');
		li.style.cssText = 'display:flex;align-items:center;justify-content:center;width:48px;height:48px;cursor:pointer;position:relative;';
		const a = doc.createElement('a');
		a.className = 'action-label codicon codicon-extensions';
		a.setAttribute('aria-label', 'Template Store (Nodal UI Store)');
		a.title = 'Template Store (Nodal UI Store)';
		a.style.cssText = 'color:#4ADE80;font-size:22px;display:flex;align-items:center;justify-content:center;width:48px;height:48px;';
		li.appendChild(a);
		bar.appendChild(li);
	};
	ensureNativeStoreActivityItem();
	globalThis.setInterval(ensureNativeStoreActivityItem, 1800);

	globalThis.document.addEventListener('click', (e) => {
		const target = e.target as HTMLElement | null;
		if (!target) {
			return;
		}
		const actionItem = target.closest('.part.activitybar .action-item');
		if (!actionItem) {
			return;
		}
		const label = (actionItem.querySelector('.action-label')?.getAttribute('aria-label') || actionItem.textContent || '').toLowerCase();
		if (label.includes('template store')) {
			// Let the native Template Store sidebar open like File Explorer, and also open/refresh the single Nodal Store editor tab
			void commandService.executeCommand('nodal.openTemplateStoreTab', { mode: 'all' });
		} else if (storeVisible) {
			storeVisible = false;
			renderStore();
		}
	}, true);
}
