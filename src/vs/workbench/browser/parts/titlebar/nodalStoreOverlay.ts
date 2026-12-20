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

const DEFAULT_SHOTS: NodalStoreShot[] = [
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
						<button class="ns-btn" id="nsBackToFeed">← Back to Feed</button>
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
						<button class="ns-btn" id="nsCloseStore">← Back to Editor</button>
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
