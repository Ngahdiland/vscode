/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { ICommandService } from '../../../../platform/commands/common/commands.js';

export interface NodalAuthOverlayState {
	signedIn: boolean;
	name?: string;
	email?: string;
	provider?: string;
	credits?: number;
}

type RightTabId = 'review' | 'files' | 'web' | 'terminal' | 'plugins' | 'suggestions' | 'tasks';
type SettingsTabId = 'themes' | 'models' | 'permissions' | 'account';

interface FileTreeNode {
	name: string;
	path: string;
	kind: 'directory' | 'file';
	children?: FileTreeNode[];
}

interface OpenVsxExtension {
	id: string;
	name: string;
	publisher: string;
	description: string;
	version: string;
	iconUrl: string;
	downloads: number;
	url: string;
}

interface TerminalHistoryEntry {
	id: string;
	command: string;
	exitCode: number;
	time: string;
}

const OVERLAY_ID = 'nodal-agent-mode-overlay-root';
const STYLE_ID = 'nodal-agent-mode-overlay-styles';
const SIDEBAR_SPLASH_ID = 'nodal-signed-out-sidebar-splash';
const MODE_STORAGE_KEY = 'nodal.workspace.mode';
const LEFT_WIDTH_KEY = 'nodal.agentMode.leftWidth';
const RIGHT_WIDTH_KEY = 'nodal.agentMode.rightWidth';

let authState: NodalAuthOverlayState = { signedIn: false };
let overlayVisible = false;
let leftRailOpen = true;
let overviewPopupOpen = false;
let rightDrawerOpen = false;
let currentRightTab: RightTabId = 'terminal';
let settingsModalOpen = false;
let settingsTab: SettingsTabId = 'themes';
let activeModel = 'claude-sonnet-4-6';
let executionPolicy: 'default' | 'plan_always' | 'auto_safe' = 'default';
let codeColorScheme = 'emerald-cyber';

let leftWidth = loadSavedNumber(LEFT_WIDTH_KEY, 264, 180, 440);
let rightWidth = loadSavedNumber(RIGHT_WIDTH_KEY, 460, 280, 960);

let workspaceInfo = { name: 'Nodal Workspace', path: '' };
let workspaceFileTree: FileTreeNode | null = null;
const expandedDirs = new Set<string>(['']);

let terminalHistory = 'Windows PowerShell — Nodal Integrated Terminal\nType commands below (git status, dir, npm test, etc.) in the active project folder.\n\n';
const terminalCommands: TerminalHistoryEntry[] = [];

let pluginSearchQuery = '';
let openVsxResults: OpenVsxExtension[] = [];
let openVsxLoading = false;
let openVsxLoadedOnce = false;
let commandServiceRef: ICommandService | undefined;

function loadSavedNumber(key: string, fallback: number, min: number, max: number): number {
	try {
		const raw = Number(globalThis.localStorage?.getItem(key));
		if (Number.isFinite(raw) && raw >= min && raw <= max) {
			return raw;
		}
	} catch {
		// Ignore storage errors
	}
	return fallback;
}

function saveNumber(key: string, val: number): void {
	try {
		globalThis.localStorage?.setItem(key, String(Math.round(val)));
	} catch {
		// Ignore
	}
}

interface ProjectItem {
	id: string;
	name: string;
	color: string;
	expanded: boolean;
	chats: Array<{ id: string; title: string; age: string }>;
}

const projects: ProjectItem[] = [
	{
		id: 'proj_active',
		name: 'Nodal Workspace',
		color: '#10B981',
		expanded: true,
		chats: [
			{ id: 'c_1', title: 'Start first conversation', age: 'now' }
		]
	}
];

const MODELS = [
	{ id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', tier: 'Best for UI & Code', desc: 'Daily full-stack coding, Canvas AST edits, and Image-to-Design generation.' },
	{ id: 'claude-opus-4-6', label: 'Claude Opus 4.6', tier: 'Deep Reasoning', desc: 'Deep reasoning and Large Mode multi-step architecture planning.' },
	{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'Long Context', desc: 'Long-context codebases, visual screenshot comparison, and planning.' },
	{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'Fast Multimodal', desc: 'Fast multimodal edits, image inspection, and voice recording to text.' },
	{ id: 'gemini-2.5-flash-live', label: 'Gemini 2.5 Flash Live', tier: 'Live Audio', desc: 'Low-latency native audio for Live Voice Chat.' }
];

const STARTER_CARDS = [
	{
		title: 'Audit & harden codebase',
		desc: 'Audit this codebase for bugs, injection risks, auth bypasses, or unsafe patterns.',
		prompt: 'Audit this codebase for bugs, injection risks, auth bypasses, or unsafe patterns. Fix the highest-impact issues cleanly.',
		icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>'
	},
	{
		title: 'Refactor shared modules',
		desc: 'Search for duplicated handlers, components, or API logic and unify them cleanly.',
		prompt: 'Search for duplicated handlers, components, or API logic across the project and refactor them into clean shared modules.',
		icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>'
	},
	{
		title: 'Review & expand test suite',
		desc: 'Review recent changes, add unit and integration tests, and verify everything passes.',
		prompt: 'Review recent changes, add unit and integration tests for critical flows, and verify everything passes cleanly.',
		icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>'
	}
];

const BUILTIN_PLUGINS = [
	{
		name: 'Firebase',
		desc: 'Firestore rules, Auth, Hosting, and Cloud Functions.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4.5 18.5L7.2 3.8c.1-.6.9-.7 1.2-.2l2.8 5.2 2.2-4.2c.3-.5 1-.4 1.2.1l4.9 13.8-7.5 4.2-7.5-4.2z" fill="#FFA000"/><path d="M12 22.7l7.5-4.2-4.9-13.8-2.6 18z" fill="#F57C00"/></svg>'
	},
	{
		name: 'Figma',
		desc: 'Convert Figma frames into clean React & Tailwind UI.',
		active: false,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M8.5 3h3.5v6H8.5a3 3 0 1 1 0-6z" fill="#F24E1E"/><path d="M12 3h3.5a3 3 0 1 1 0 6H12V3z" fill="#FF7262"/><path d="M12 9h3.5a3 3 0 1 1 0 6H12V9z" fill="#1ABCFE"/><path d="M8.5 9H12v6H8.5a3 3 0 1 1 0-6z" fill="#A259FF"/><path d="M8.5 15H12v3a3 3 0 1 1-3.5-3z" fill="#0ACF83"/></svg>'
	},
	{
		name: 'Vercel',
		desc: 'Deploy previews, build logs, and environment sync.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 4L22 20H2L12 4Z" fill="#E6EDE8"/></svg>'
	},
	{
		name: 'MongoDB',
		desc: 'Inspect shared DACdraft collections and run schema checks.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 2C12 2 7 7.8 7 13.4c0 3.7 2.4 6.2 4.4 7.3l.6 1.3.6-1.3c2-1.1 4.4-3.6 4.4-7.3C17 7.8 12 2 12 2z" fill="#10AA50"/></svg>'
	},
	{
		name: 'Cloudinary',
		desc: 'Manage template store images and media uploads.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M6.5 18h11a4.5 4.5 0 0 0 .9-8.9A5.5 5.5 0 0 0 7.7 7.6 4 4 0 0 0 6.5 18z" fill="#3448C5"/><path d="M12 10v6m-2.5-3.5L12 10l2.5 2.5" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
	},
	{
		name: 'Playwright',
		desc: 'Drive local dev servers and capture UI verification screenshots.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="9" cy="11" r="6" fill="#2EAD33"/><circle cx="15" cy="13" r="6" fill="#E2574C" fill-opacity="0.9"/></svg>'
	}
];

const NODAL_SVG_LOGO = `<svg width="44" height="44" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="64" height="64" rx="16" fill="url(#nodalGrad)"/>
  <circle cx="20" cy="22" r="5" fill="#0B0F0C"/>
  <circle cx="44" cy="20" r="5" fill="#0B0F0C"/>
  <circle cx="32" cy="44" r="6" fill="#0B0F0C"/>
  <path d="M23.5 25L29.5 39.5M40.5 23.5L34.5 39.5M24.5 21.5L39 20.5" stroke="#0B0F0C" stroke-width="3.5" stroke-linecap="round"/>
  <defs>
    <linearGradient id="nodalGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop stop-color="#4ADE80"/>
      <stop offset="0.55" stop-color="#22C55E"/>
      <stop offset="1" stop-color="#15803D"/>
    </linearGradient>
  </defs>
</svg>`;

const ICONS = {
	sidebar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
	rightSidebar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
	overview: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
	back: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>',
	forward: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>',
	search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
	plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
	mic: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
	live: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>',
	send: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
	close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
	review: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15l2 2 4-4"/></svg>',
	folder: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
	file: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
	web: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
	terminal: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
	plugins: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 2l3 6 6 3-6 3-3 6-3-6-6-3 6-3z"/></svg>',
	suggestions: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.3 1 2.3h6c0-1 .3-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>',
	tasks: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6M7 17h4"/></svg>',
	settings: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
	shield: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
	chevron: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="9 18 15 12 9 6"/></svg>',
	ide: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>'
};

function savePersistedMode(mode: 'agent' | 'ide'): void {
	try {
		globalThis.localStorage?.setItem(MODE_STORAGE_KEY, mode);
	} catch {
		// Ignore
	}
}

export function getPersistedWorkspaceMode(): 'agent' | 'ide' {
	try {
		return globalThis.localStorage?.getItem(MODE_STORAGE_KEY) === 'agent' ? 'agent' : 'ide';
	} catch {
		return 'ide';
	}
}

function ensureStyles(): void {
	const doc = globalThis.document;
	if (!doc || doc.getElementById(STYLE_ID)) {
		return;
	}
	const style = doc.createElement('style');
	style.id = STYLE_ID;
	style.textContent = `
@keyframes nodalBgFlow {
	0% { background-position: 0% 50%; }
	50% { background-position: 100% 50%; }
	100% { background-position: 0% 50%; }
}
@keyframes nodalHaloPulse {
	0%, 100% { opacity: 0.45; transform: scale(1); }
	50% { opacity: 0.85; transform: scale(1.09); }
}
@keyframes nodalFadeIn {
	from { opacity: 0; transform: translateY(4px); }
	to { opacity: 1; transform: translateY(0); }
}
@keyframes nodalModalIn {
	from { opacity: 0; transform: scale(0.96); }
	to { opacity: 1; transform: scale(1); }
}
#${OVERLAY_ID} {
	position: fixed;
	inset: 0;
	width: 100vw;
	height: 100vh;
	z-index: 9999;
	background: #090D12;
	color: #E6EDE8;
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
	font-size: 13px;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	animation: nodalFadeIn 180ms cubic-bezier(0.16, 1, 0.3, 1);
}
#${OVERLAY_ID} * { box-sizing: border-box; }
#${OVERLAY_ID} ::-webkit-scrollbar { width: 6px; height: 6px; }
#${OVERLAY_ID} ::-webkit-scrollbar-track { background: transparent; }
#${OVERLAY_ID} ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 99px; }
#${OVERLAY_ID} ::-webkit-scrollbar-thumb:hover { background: rgba(34,197,94,0.45); }

.nodal-so-full {
	position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
	background: linear-gradient(135deg, #070B08 0%, #0E1F14 38%, #0B0F0C 68%, #102B1A 100%);
	background-size: 260% 260%; animation: nodalBgFlow 12s ease infinite; overflow: hidden;
}
.nodal-so-halo {
	position: absolute; width: 340px; height: 340px; border-radius: 50%;
	background: radial-gradient(circle, rgba(34,197,94,0.28) 0%, rgba(22,163,74,0.08) 45%, transparent 72%);
	filter: blur(26px); animation: nodalHaloPulse 6s ease-in-out infinite; pointer-events: none;
}
.nodal-so-center {
	position: relative; z-index: 2; width: 100%; max-width: 320px; padding: 24px; text-align: center;
	border: none; background: transparent;
}
.nodal-so-center h1 { margin: 14px 0 6px; font-size: 22px; font-weight: 600; color: #E6EDE8; }
.nodal-so-center p { margin: 0 0 20px; font-size: 13px; color: #8FA396; line-height: 1.45; }

.nodal-btn-green {
	display: inline-flex; align-items: center; justify-content: center; gap: 8px;
	width: 100%; padding: 10px 14px; border: none; border-radius: 8px;
	background: #22C55E; color: #071009; font-weight: 600; font-size: 13px; cursor: pointer;
	transition: background 150ms ease, transform 120ms ease;
}
.nodal-btn-green:hover { background: #16A34A; }
.nodal-btn-ghost {
	display: inline-flex; align-items: center; justify-content: center; gap: 8px;
	width: 100%; padding: 9px 14px; border: 1px solid rgba(230,237,232,0.14); border-radius: 8px;
	background: rgba(18,26,20,0.65); color: #E6EDE8; font-weight: 500; font-size: 13px; cursor: pointer;
}
.nodal-btn-ghost:hover { border-color: #22C55E; background: rgba(34,197,94,0.08); }

.nodal-am-shell { display: flex; width: 100%; height: 100%; overflow: hidden; position: relative; }
.nodal-am-left {
	background: #0B1016; border-right: 1px solid rgba(255,255,255,0.07);
	display: flex; flex-direction: column; padding: 10px; gap: 6px; flex-shrink: 0;
}
.nodal-am-center {
	flex: 1; min-width: 280px; display: flex; flex-direction: column; background: #090D12; position: relative;
}
.nodal-am-right-drawer {
	border-left: 1px solid rgba(255,255,255,0.08); background: #0B1016;
	display: flex; flex-direction: column; flex-shrink: 0; animation: nodalFadeIn 140ms ease;
}
/* Hidden inline overview by default; replaced by the max-height:270px Overview popup */
.nodal-am-overview-inline { display: none !important; }
.nodal-overview-popup {
	position: absolute; top: 48px; right: 12px; width: 240px; max-height: 270px; overflow-y: auto;
	z-index: 60; border-radius: 11px; border: 1px solid rgba(255,255,255,0.12);
	background: #0D131D; box-shadow: 0 18px 48px rgba(0,0,0,0.65); padding: 8px;
	display: flex; flex-direction: column; gap: 3px; animation: nodalModalIn 130ms ease;
}

/* Interactive Drag Resizer Sash */
.nodal-resizer {
	width: 5px; cursor: col-resize; flex-shrink: 0; background: transparent;
	transition: background 140ms ease; position: relative; z-index: 25;
}
.nodal-resizer:hover, .nodal-resizer.dragging { background: rgba(34,197,94,0.55); }

.nodal-am-header {
	height: 44px; min-height: 44px; padding: 0 12px; border-bottom: 1px solid rgba(255,255,255,0.07);
	display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.nodal-icon-btn {
	display: inline-flex; align-items: center; justify-content: center;
	width: 28px; height: 28px; border-radius: 7px; border: 1px solid transparent;
	background: transparent; color: #94A3B8; cursor: pointer;
	transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.nodal-icon-btn:hover { background: rgba(255,255,255,0.07); color: #F8FAFC; }
.nodal-icon-btn.active { background: rgba(34,197,94,0.14); color: #4ADE80; border-color: rgba(34,197,94,0.3); }

.nodal-pill {
	display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 7px;
	border: 1px solid rgba(255,255,255,0.09); background: rgba(255,255,255,0.03); color: #E2E8F0;
	font-size: 12px; font-weight: 500; cursor: pointer; transition: all 140ms ease;
}
.nodal-pill:hover { border-color: rgba(34,197,94,0.5); background: rgba(255,255,255,0.06); }

.nodal-nav-btn {
	display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px;
	border-radius: 8px; border: 1px solid transparent; background: transparent; color: #CBD5E1;
	font-size: 12.5px; text-align: left; cursor: pointer; transition: background 140ms ease, color 140ms ease;
}
.nodal-nav-btn:hover { background: rgba(255,255,255,0.05); color: #FFFFFF; }
.nodal-nav-btn.primary { background: rgba(255,255,255,0.05); border-color: rgba(255,255,255,0.08); color: #FFFFFF; }

.nodal-composer {
	width: 100%; max-width: 680px; border: 1px solid rgba(255,255,255,0.1); background: #0E141D;
	border-radius: 14px; padding: 12px 14px 10px; display: flex; flex-direction: column; gap: 10px;
	box-shadow: 0 12px 32px rgba(0,0,0,0.35); transition: border-color 150ms ease;
}
.nodal-composer:focus-within { border-color: rgba(34,197,94,0.5); }
.nodal-composer textarea {
	width: 100%; resize: none; border: none; background: transparent; color: #F1F5F9;
	font-family: inherit; font-size: 13.5px; line-height: 1.5; outline: none;
}
.nodal-send-circle {
	width: 30px; height: 30px; border-radius: 50%; border: none; background: #22C55E; color: #071009;
	display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
}
.nodal-send-circle:hover { background: #16A34A; transform: scale(1.05); }

.nodal-starter-grid {
	display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;
	width: 100%; max-width: 680px;
}
.nodal-starter-card {
	text-align: left; padding: 13px 14px; border-radius: 11px;
	border: 1px solid rgba(255,255,255,0.07); background: rgba(255,255,255,0.025);
	color: #E2E8F0; cursor: pointer; display: flex; flex-direction: column; gap: 6px;
	transition: border-color 160ms ease, background 160ms ease, transform 160ms ease;
}
.nodal-starter-card:hover {
	border-color: rgba(34,197,94,0.42); background: rgba(34,197,94,0.05); transform: translateY(-2px);
}

.nodal-modal-bg {
	position: fixed; inset: 0; background: rgba(4,7,10,0.76); backdrop-filter: blur(5px);
	display: flex; align-items: center; justify-content: center; z-index: 10010; padding: 20px;
}
.nodal-modal {
	width: 100%; max-width: 820px; height: 560px; max-height: 88vh; background: #0B1017;
	border: 1px solid rgba(255,255,255,0.11); border-radius: 16px; display: flex; flex-direction: column;
	overflow: hidden; box-shadow: 0 28px 72px rgba(0,0,0,0.72); animation: nodalModalIn 160ms ease;
}

#${SIDEBAR_SPLASH_ID} {
	position: absolute; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center;
	background: radial-gradient(circle at 50% 42%, rgba(34,197,94,0.16) 0%, #0B0F0C 62%);
	color: #E6EDE8; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; padding: 24px;
}
`;
	doc.head.appendChild(style);
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function loadWorkspaceData(): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	try {
		const info = await commandServiceRef.executeCommand<{ name: string; path: string }>('nodal.internal.getWorkspaceInfo');
		if (info?.name) {
			workspaceInfo = info;
			projects[0].name = info.name;
		}
		const tree = await commandServiceRef.executeCommand<FileTreeNode | null>('nodal.internal.listFileTree');
		workspaceFileTree = tree ?? null;
		if (overlayVisible) {
			renderOverlay();
		}
	} catch {
		// Extension host may still be starting
	}
}

async function fetchOpenVsx(query: string): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	openVsxLoading = true;
	openVsxLoadedOnce = true;
	renderOverlay();
	try {
		const results = await commandServiceRef.executeCommand<OpenVsxExtension[]>('nodal.internal.searchOpenVsx', query);
		openVsxResults = Array.isArray(results) ? results : [];
	} catch {
		openVsxResults = [];
	} finally {
		openVsxLoading = false;
		if (overlayVisible) {
			renderOverlay();
		}
	}
}

function renderFileTreeNodes(node: FileTreeNode, depth: number): string {
	const pad = depth * 12 + 8;
	if (node.kind === 'directory') {
		const isOpen = expandedDirs.has(node.path);
		const childrenHtml = isOpen && node.children
			? node.children.map(ch => renderFileTreeNodes(ch, depth + 1)).join('')
			: '';
		return `
			<div>
				<button class="nodal-nav-btn" style="padding:4px 8px 4px ${pad}px;font-size:12px;color:${depth === 0 ? '#F8FAFC' : '#CBD5E1'};font-weight:${depth === 0 ? '600' : '400'};" data-toggledir="${escapeHtml(node.path)}">
					<span style="display:inline-flex;transform:${isOpen ? 'rotate(90deg)' : 'rotate(0deg)'};transition:transform 140ms ease;color:#64748B;">${ICONS.chevron}</span>
					<span style="color:${depth === 0 ? '#4ADE80' : '#94A3B8'};display:inline-flex;">${ICONS.folder}</span>
					<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(node.name)}</span>
				</button>
				${childrenHtml}
			</div>
		`;
	}

	return `
		<button class="nodal-nav-btn" style="padding:4px 8px 4px ${pad + 14}px;font-size:11.5px;color:#94A3B8;" data-openfile="${escapeHtml(node.path)}" title="${escapeHtml(node.path)}">
			<span style="color:#38BDF8;display:inline-flex;">${ICONS.file}</span>
			<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(node.name)}</span>
		</button>
	`;
}

function renderRightDrawerBody(): string {
	if (currentRightTab === 'terminal') {
		return `
			<div style="display:flex;height:100%;gap:10px;min-height:0;">
				<div style="width:148px;min-width:120px;border-right:1px solid rgba(255,255,255,0.07);padding-right:8px;display:flex;flex-direction:column;gap:4px;overflow-y:auto;">
					<div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;padding:2px 4px 4px;">History (${terminalCommands.length})</div>
					${terminalCommands.length === 0
						? '<div style="font-size:11px;color:#64748B;padding:4px;">Commands you run appear here.</div>'
						: terminalCommands.map(h => `
							<button class="nodal-nav-btn" style="padding:5px 7px;font-size:11px;font-family:Consolas,monospace;gap:6px;" data-rerun="${escapeHtml(h.command)}" title="Click to re-run: ${escapeHtml(h.command)}">
								<span style="width:6px;height:6px;border-radius:50%;background:${h.exitCode === 0 ? '#22C55E' : '#EF4444'};flex-shrink:0;"></span>
								<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(h.command)}</span>
							</button>
						`).join('')
					}
				</div>
				<div style="flex:1;display:flex;flex-direction:column;gap:8px;min-width:0;">
					<div id="nodalTermLog" style="flex:1;background:#06090D;border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:12px;font-family:Consolas,monospace;font-size:12px;color:#CBD5E1;white-space:pre-wrap;overflow-y:auto;line-height:1.5;">${escapeHtml(terminalHistory)}</div>
					<form id="nodalTermForm" style="display:flex;gap:8px;align-items:center;">
						<span style="font-family:Consolas,monospace;font-size:12px;color:#22C55E;">PS&gt;</span>
						<input id="nodalTermInput" type="text" placeholder="Run command (e.g. git status, dir)..." style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-family:Consolas,monospace;font-size:12px;outline:none;" />
						<button type="submit" class="nodal-send-circle" title="Run Command">${ICONS.send}</button>
					</form>
				</div>
			</div>
		`;
	}

	if (currentRightTab === 'files') {
		if (!workspaceFileTree) {
			return `<div style="color:#94A3B8;font-size:12.5px;">Open a project folder to browse its files. <button class="nodal-pill" data-action="refreshFiles">Refresh</button></div>`;
		}
		return `
			<div style="display:flex;flex-direction:column;gap:4px;">
				<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 6px 6px;border-bottom:1px solid rgba(255,255,255,0.06);">
					<span style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Project Explorer</span>
					<button class="nodal-pill" style="padding:2px 8px;font-size:11px;" data-action="refreshFiles">Refresh</button>
				</div>
				${renderFileTreeNodes(workspaceFileTree, 0)}
			</div>
		`;
	}

	if (currentRightTab === 'plugins') {
		return `
			<div style="display:flex;flex-direction:column;gap:12px;">
				<form id="nodalVsxSearchForm" style="display:flex;gap:6px;">
					<input id="nodalVsxSearchInput" type="text" value="${escapeHtml(pluginSearchQuery)}" placeholder="Search Open VSX extensions (e.g. tailwind, python, prisma)..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-size:12px;outline:none;" />
					<button type="submit" class="nodal-pill" title="Search Open VSX">${ICONS.search}</button>
				</form>

				<div>
					<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
						<span style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Open VSX Registry (open-vsx.org)</span>
						<a href="https://open-vsx.org/" target="_blank" rel="noreferrer" style="font-size:11px;color:#4ADE80;text-decoration:none;">Browse Web</a>
					</div>
					${openVsxLoading
						? '<div style="font-size:12px;color:#94A3B8;padding:8px 0;">Searching Open VSX...</div>'
						: openVsxResults.length === 0
							? '<div style="font-size:12px;color:#94A3B8;padding:6px 0;">No Open VSX results loaded. Press search to query open-vsx.org.</div>'
							: `<div style="display:flex;flex-direction:column;gap:6px;">${openVsxResults.map(ext => `
								<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:9px;border:1px solid rgba(255,255,255,0.07);background:rgba(255,255,255,0.02);">
									<div style="display:flex;align-items:center;gap:10px;min-width:0;">
										${ext.iconUrl
											? `<img src="${escapeHtml(ext.iconUrl)}" alt="" style="width:24px;height:24px;border-radius:5px;object-fit:contain;flex-shrink:0;background:rgba(255,255,255,0.04);" />`
											: `<span style="width:24px;height:24px;border-radius:5px;background:rgba(34,197,94,0.14);color:#4ADE80;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${ICONS.plugins}</span>`
										}
										<div style="min-width:0;">
											<div style="font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ext.name)} <span style="font-weight:400;color:#64748B;font-size:10.5px;">v${escapeHtml(ext.version)}</span></div>
											<div style="font-size:11px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ext.description || ext.publisher)}</div>
										</div>
									</div>
									<button class="nodal-pill" style="padding:3px 9px;font-size:11px;border-color:rgba(34,197,94,0.4);color:#4ADE80;" data-installext="${escapeHtml(ext.id)}">Install</button>
								</div>
							`).join('')}</div>`
					}
				</div>

				<div>
					<div style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px;">Built-in Agent Connectors</div>
					<div style="display:flex;flex-direction:column;gap:6px;">
						${BUILTIN_PLUGINS.map(p => `
							<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:9px;border:1px solid rgba(255,255,255,0.07);background:rgba(255,255,255,0.02);">
								<div style="display:flex;align-items:center;gap:10px;min-width:0;">
									<span style="width:26px;height:26px;border-radius:6px;background:rgba(255,255,255,0.04);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${p.logo}</span>
									<div style="min-width:0;">
										<div style="font-weight:600;font-size:12px;">${escapeHtml(p.name)}</div>
										<div style="font-size:11px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.desc)}</div>
									</div>
								</div>
								<span style="font-size:10.5px;padding:2px 7px;border-radius:99px;${p.active ? 'background:rgba(34,197,94,0.14);color:#4ADE80;' : 'background:rgba(255,255,255,0.06);color:#94A3B8;'}">${p.active ? 'Ready' : 'Connect'}</span>
							</div>
						`).join('')}
					</div>
				</div>
			</div>
		`;
	}

	if (currentRightTab === 'web') {
		return `<iframe src="http://localhost:3000" style="width:100%;height:100%;min-height:420px;border:1px solid rgba(255,255,255,0.08);border-radius:10px;background:#fff;"></iframe>`;
	}
	if (currentRightTab === 'review') {
		return `<div style="color:#94A3B8;font-size:12.5px;">Staged Changes (0)<br/><br/>File diffs and 1-click Undo snapshots appear here after Nodal Agent edits files.</div>`;
	}
	if (currentRightTab === 'tasks') {
		return `<div style="color:#94A3B8;font-size:12.5px;">Active &amp; background tasks across open projects will stream here as soon as you start a prompt.</div>`;
	}
	return `<div style="display:flex;flex-direction:column;gap:8px;">${STARTER_CARDS.map((c, idx) => `
		<button class="nodal-starter-card" data-starter="${idx}">
			<div style="font-weight:600;font-size:12.5px;">${escapeHtml(c.title)}</div>
			<div style="font-size:11.5px;color:#94A3B8;">${escapeHtml(c.desc)}</div>
		</button>
	`).join('')}</div>`;
}

function renderSettingsModal(): string {
	if (!settingsModalOpen) {
		return '';
	}
	return `
		<div class="nodal-modal-bg" data-action="closeSettingsBackdrop">
			<div class="nodal-modal" onclick="event.stopPropagation()">
				<div style="padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;">
					<div style="display:flex;align-items:center;gap:10px;">
						<span style="width:28px;height:28px;border-radius:8px;background:rgba(34,197,94,0.14);color:#4ADE80;display:inline-flex;align-items:center;justify-content:center;">${ICONS.settings}</span>
						<div>
							<div style="font-weight:600;font-size:13px;">Nodal Workspace &amp; Agent Settings</div>
							<div style="font-size:11px;color:#94A3B8;">Synchronized live with Editor IDE theme colors, models, and permissions</div>
						</div>
					</div>
					<button class="nodal-icon-btn" title="Close Settings (Esc)" data-action="closeSettings">${ICONS.close}</button>
				</div>
				<div style="padding:10px 16px;border-bottom:1px solid rgba(255,255,255,0.07);display:grid;grid-template-columns:repeat(3,1fr);gap:10px;background:rgba(255,255,255,0.02);">
					<label style="font-size:10.5px;color:#94A3B8;display:flex;flex-direction:column;gap:4px;">
						<span>CODE COLOR SCHEME</span>
						<select id="nodalSetScheme" style="background:#090D12;color:#E2E8F0;border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:5px 8px;font-size:12px;">
							<option value="emerald-cyber" ${codeColorScheme === 'emerald-cyber' ? 'selected' : ''}>Emerald Cyber (Default)</option>
							<option value="ocean-breeze" ${codeColorScheme === 'ocean-breeze' ? 'selected' : ''}>Ocean Breeze</option>
							<option value="violet-synth" ${codeColorScheme === 'violet-synth' ? 'selected' : ''}>Violet Synth</option>
						</select>
					</label>
					<label style="font-size:10.5px;color:#94A3B8;display:flex;flex-direction:column;gap:4px;">
						<span>AGENT EXECUTION POLICY</span>
						<select id="nodalSetPolicy" style="background:#090D12;color:#E2E8F0;border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:5px 8px;font-size:12px;">
							<option value="default" ${executionPolicy === 'default' ? 'selected' : ''}>Default (Auto-tier)</option>
							<option value="plan_always" ${executionPolicy === 'plan_always' ? 'selected' : ''}>Always Plan First</option>
							<option value="auto_safe" ${executionPolicy === 'auto_safe' ? 'selected' : ''}>Auto-run Small Fixes</option>
						</select>
					</label>
					<div style="display:flex;align-items:flex-end;justify-content:flex-end;">
						<button class="nodal-pill" data-action="openVsSettings">VS Code General Settings</button>
					</div>
				</div>
				<div style="flex:1;display:flex;min-height:0;">
					<div style="width:190px;border-right:1px solid rgba(255,255,255,0.07);padding:12px 10px;display:flex;flex-direction:column;gap:4px;">
						<button class="nodal-nav-btn ${settingsTab === 'themes' ? 'primary' : ''}" data-stab="themes">Themes &amp; Layout</button>
						<button class="nodal-nav-btn ${settingsTab === 'models' ? 'primary' : ''}" data-stab="models">Models (5)</button>
						<button class="nodal-nav-btn ${settingsTab === 'permissions' ? 'primary' : ''}" data-stab="permissions">Permissions</button>
						<button class="nodal-nav-btn ${settingsTab === 'account' ? 'primary' : ''}" data-stab="account">Account &amp; Credits</button>
					</div>
					<div style="flex:1;padding:18px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;">
						${settingsTab === 'models' ? MODELS.map(m => `
							<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-radius:10px;border:1px solid ${activeModel === m.id ? 'rgba(34,197,94,0.5)' : 'rgba(255,255,255,0.08)'};background:rgba(255,255,255,0.02);">
								<div>
									<div style="font-weight:600;font-size:13px;">${escapeHtml(m.label)} <span style="font-size:10.5px;color:#4ADE80;font-weight:500;">· ${escapeHtml(m.tier)}</span></div>
									<div style="font-size:11.5px;color:#94A3B8;margin-top:2px;">${escapeHtml(m.desc)}</div>
								</div>
								<button class="nodal-pill" style="${activeModel === m.id ? 'background:#22C55E;color:#071009;border-color:#22C55E;' : ''}" data-model="${m.id}">${activeModel === m.id ? 'Active' : 'Use'}</button>
							</div>
						`).join('') : settingsTab === 'account' ? `
							<div style="padding:14px;border-radius:10px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.02);display:flex;justify-content:space-between;align-items:center;">
								<div>
									<div style="font-weight:600;font-size:14px;">${escapeHtml(authState.name || 'Nodal User')}</div>
									<div style="font-size:12px;color:#94A3B8;">${escapeHtml(authState.email || 'Signed in')}</div>
								</div>
								<div style="text-align:right;">
									<div style="font-size:11px;color:#94A3B8;">AI Credits</div>
									<div style="font-size:20px;font-weight:700;color:#4ADE80;">${authState.credits ?? 100}</div>
								</div>
							</div>
							<div><button class="nodal-pill" style="border-color:rgba(239,68,68,0.5);color:#FCA5A5;" data-action="signOut">Sign Out</button></div>
						` : `
							<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
								<div style="padding:14px;border-radius:10px;border:1px solid #22C55E;background:rgba(34,197,94,0.06);">
									<div style="font-weight:600;margin-bottom:4px;">Agents Window (Active)</div>
									<div style="font-size:12px;color:#94A3B8;">Persists automatically across reloads and IDE restarts until you switch back.</div>
								</div>
								<button data-action="close" style="text-align:left;padding:14px;border-radius:10px;border:1px solid rgba(255,255,255,0.09);background:rgba(255,255,255,0.02);color:#E2E8F0;cursor:pointer;">
									<div style="font-weight:600;margin-bottom:4px;">Editor Window (IDE Mode)</div>
									<div style="font-size:12px;color:#94A3B8;">Switch back to the full VS Code editor and file explorer.</div>
								</button>
							</div>
						`}
					</div>
				</div>
			</div>
		</div>
	`;
}

function renderOverlay(): void {
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	const existing = doc.getElementById(OVERLAY_ID);
	if (!overlayVisible) {
		existing?.remove();
		return;
	}
	ensureStyles();

	let root = existing;
	if (!root) {
		root = doc.createElement('div');
		root.id = OVERLAY_ID;
		doc.body.appendChild(root);
	}

	if (!authState.signedIn) {
		root.innerHTML = `
			<div class="nodal-so-full">
				<div class="nodal-so-halo"></div>
				<div class="nodal-so-center">
					<div style="display:inline-flex;">${NODAL_SVG_LOGO}</div>
					<h1>Nodal</h1>
					<p>Sign in to continue building with Nodal Agent, Visual Canvas, and Template Store.</p>
					<div style="display:flex;flex-direction:column;gap:10px;">
						<button class="nodal-btn-green" data-action="signIn">Sign in to Nodal</button>
						<button class="nodal-btn-ghost" data-action="previewSignedIn">Preview Agent Mode</button>
					</div>
					<div style="margin-top:16px;">
						<button data-action="close" style="background:transparent;border:none;color:#8FA396;cursor:pointer;text-decoration:underline;font-size:12px;">Return to IDE Mode</button>
					</div>
				</div>
			</div>
		`;
		bindOverlayEvents(root);
		return;
	}

	const tabs: Array<{ id: RightTabId; icon: string; label: string }> = [
		{ id: 'review', icon: ICONS.review, label: 'Review' },
		{ id: 'files', icon: ICONS.folder, label: 'Files' },
		{ id: 'web', icon: ICONS.web, label: 'Web' },
		{ id: 'terminal', icon: ICONS.terminal, label: 'Terminal' },
		{ id: 'plugins', icon: ICONS.plugins, label: 'Plugins' },
		{ id: 'suggestions', icon: ICONS.suggestions, label: 'Suggestions' },
		{ id: 'tasks', icon: ICONS.tasks, label: 'Tasks' }
	];

	const overviewPopupHtml = overviewPopupOpen ? `
		<div class="nodal-overview-popup">
			<div style="font-size:10.5px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;padding:3px 8px;">Overview</div>
			<button class="nodal-nav-btn" data-rtab="review">${ICONS.review}<span>Review</span></button>
			<button class="nodal-nav-btn" data-rtab="files">${ICONS.folder}<span>Files</span></button>
			<button class="nodal-nav-btn" data-rtab="terminal">${ICONS.terminal}<span>Terminal</span></button>
			<button class="nodal-nav-btn" data-rtab="plugins">${ICONS.plugins}<span>Plugins (Open VSX)</span></button>
			<button class="nodal-nav-btn" data-rtab="web">${ICONS.web}<span>Browser &amp; Canvas</span></button>
			<button class="nodal-nav-btn" data-rtab="suggestions">${ICONS.suggestions}<span>Suggestions</span></button>
			<button class="nodal-nav-btn" data-rtab="tasks">${ICONS.tasks}<span>Background Tasks</span></button>
		</div>
	` : '';

	root.innerHTML = `
		<div class="nodal-am-shell">
			${leftRailOpen ? `
				<aside id="nodalLeftRail" class="nodal-am-left" style="width:${leftWidth}px;">
					<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px 6px;">
						<div style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:13.5px;">
							<span style="width:20px;height:20px;display:inline-flex;">${NODAL_SVG_LOGO.replace(/width="44" height="44"/, 'width="20" height="20"')}</span>
							Nodal
						</div>
						<div style="display:flex;align-items:center;gap:2px;">
							<button class="nodal-icon-btn" title="Back">${ICONS.back}</button>
							<button class="nodal-icon-btn" title="Forward">${ICONS.forward}</button>
							<button class="nodal-icon-btn" title="Search">${ICONS.search}</button>
							<button class="nodal-icon-btn" title="Collapse Sidebar" data-action="toggleLeft">${ICONS.sidebar}</button>
						</div>
					</div>

					<button class="nodal-nav-btn primary" data-action="newChat">${ICONS.plus}<span>New Conversation</span></button>
					<button class="nodal-nav-btn" data-rtab="plugins">${ICONS.plugins}<span>Plugins &amp; Open VSX</span></button>
					<button class="nodal-nav-btn" data-rtab="suggestions">${ICONS.suggestions}<span>Suggestions</span></button>

					<div style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;padding:10px 8px 2px;">Projects</div>
					<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:4px;">
						${projects.map(p => `
							<div>
								<button class="nodal-nav-btn" style="padding:6px 8px;" data-toggleproj="${p.id}">
									<span style="display:inline-flex;transform:${p.expanded ? 'rotate(90deg)' : 'rotate(0deg)'};transition:transform 160ms ease;">${ICONS.chevron}</span>
									<span style="width:7px;height:7px;border-radius:50%;background:${p.color};flex-shrink:0;"></span>
									<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;">${escapeHtml(p.name)}</span>
								</button>
								${p.expanded ? `
									<div style="margin-left:18px;padding-left:10px;border-left:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:2px;margin-top:2px;">
										${p.chats.map(c => `
											<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;color:#94A3B8;" data-action="newChat">
												<span style="width:6px;height:6px;border-radius:50%;background:#10B981;"></span>
												<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.title)}</span>
												<span style="font-size:10px;color:#64748B;">${c.age}</span>
											</button>
										`).join('')}
									</div>
								` : ''}
							</div>
						`).join('')}
					</div>

					<div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:8px;display:flex;flex-direction:column;gap:4px;">
						<button class="nodal-nav-btn" style="justify-content:space-between;" data-rtab="plugins">
							<span style="display:inline-flex;align-items:center;gap:8px;">${ICONS.plugins}<span>Plugins (Open VSX)</span></span>
							<span style="font-size:10.5px;color:#38BDF8;">${BUILTIN_PLUGINS.filter(p => p.active).length}</span>
						</button>
						<button class="nodal-nav-btn" style="justify-content:space-between;" data-action="openSettings">
							<span style="display:inline-flex;align-items:center;gap:8px;">${ICONS.settings}<span>Settings</span></span>
							<span style="font-size:10.5px;color:#4ADE80;">${authState.credits ?? 100} cr</span>
						</button>
					</div>
				</aside>
				<div id="nodalLeftResizer" class="nodal-resizer" title="Drag to resize left sidebar"></div>
			` : ''}

			<section class="nodal-am-center">
				<header class="nodal-am-header">
					<div style="display:flex;align-items:center;gap:8px;min-width:0;">
						${!leftRailOpen ? `<button class="nodal-icon-btn" title="Show Sidebar" data-action="toggleLeft">${ICONS.sidebar}</button>` : ''}
						<span style="color:#64748B;font-size:12px;">${escapeHtml(workspaceInfo.name)}</span>
						<span style="color:#475569;">/</span>
						<span style="font-weight:600;font-size:12.5px;">Agent Workspace</span>
					</div>
					<div style="display:flex;align-items:center;gap:6px;">
						<button class="nodal-pill" data-action="close" title="Switch back to Editor IDE Mode">${ICONS.ide}<span>Open IDE</span></button>
						<button class="nodal-icon-btn ${overviewPopupOpen ? 'active' : ''}" title="Overview Menu" data-action="toggleOverviewPopup">${ICONS.overview}</button>
						<button class="nodal-icon-btn ${rightDrawerOpen ? 'active' : ''}" title="Toggle Tools Panel" data-action="toggleRightDrawer">${ICONS.rightSidebar}</button>
					</div>
				</header>

				<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:28px 24px;gap:22px;">
					<div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
						<h1 style="margin:0;font-size:28px;font-weight:600;letter-spacing:-0.02em;color:#F8FAFC;">What would you like to build?</h1>
						<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;">
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#94A3B8;">This Computer</span>
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#E2E8F0;">${escapeHtml(workspaceInfo.name)}</span>
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#4ADE80;">nodal-v2</span>
						</div>
					</div>

					<div class="nodal-composer">
						<textarea id="nodalAmInput" rows="3" placeholder="Ask anything, @ to mention, / for actions"></textarea>
						<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
							<div style="display:flex;align-items:center;gap:6px;">
								<button class="nodal-icon-btn" title="Attach file or context">${ICONS.plus}</button>
								<select id="nodalAmModel" style="background:rgba(255,255,255,0.04);color:#E2E8F0;border:1px solid rgba(255,255,255,0.09);border-radius:8px;padding:4px 9px;font-size:12px;outline:none;cursor:pointer;">
									${MODELS.map(m => `<option value="${m.id}" style="background:#0B1016;" ${activeModel === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
								</select>
							</div>
							<div style="display:flex;align-items:center;gap:5px;">
								<button class="nodal-icon-btn" title="Execution Permissions" data-action="openSettings">${ICONS.shield}</button>
								<button class="nodal-icon-btn" title="Voice Record to Text" data-action="voiceDictate">${ICONS.mic}</button>
								<button class="nodal-icon-btn" title="Live Voice Chat" data-action="liveVoice">${ICONS.live}</button>
								<button class="nodal-send-circle" title="Send" data-action="sendPrompt">${ICONS.send}</button>
							</div>
						</div>
					</div>

					<div class="nodal-starter-grid">
						${STARTER_CARDS.map((c, idx) => `
							<button class="nodal-starter-card" data-starter="${idx}">
								<span style="color:#4ADE80;">${c.icon}</span>
								<div style="font-weight:600;font-size:12.5px;">${escapeHtml(c.title)}</div>
								<div style="font-size:11.5px;color:#94A3B8;line-height:1.4;">${escapeHtml(c.desc)}</div>
							</button>
						`).join('')}
					</div>
				</div>
				${overviewPopupHtml}
			</section>

			<aside class="nodal-am-overview-inline"></aside>

			${rightDrawerOpen ? `
				<div id="nodalRightResizer" class="nodal-resizer" title="Drag to resize right panel"></div>
				<aside id="nodalRightDrawer" class="nodal-am-right-drawer" style="width:${rightWidth}px;">
					<div class="nodal-am-header" style="padding:0 8px;gap:2px;">
						<div style="display:flex;align-items:center;gap:2px;overflow-x:auto;">
							${tabs.map(t => `
								<button class="nodal-pill" style="padding:4px 7px;font-size:11.5px;border-color:${currentRightTab === t.id ? 'rgba(34,197,94,0.45)' : 'transparent'};background:${currentRightTab === t.id ? 'rgba(34,197,94,0.1)' : 'transparent'};color:${currentRightTab === t.id ? '#4ADE80' : '#94A3B8'};" data-rtab="${t.id}" title="${t.label}">${t.icon}</button>
							`).join('')}
						</div>
						<button class="nodal-icon-btn" title="Close Panel" data-action="toggleRightDrawer">${ICONS.close}</button>
					</div>
					<div style="flex:1;padding:12px;overflow-y:auto;min-height:0;">${renderRightDrawerBody()}</div>
				</aside>
			` : ''}
		</div>
		${renderSettingsModal()}
	`;

	bindOverlayEvents(root);
	bindResizers(root);
}

function bindResizers(root: HTMLElement): void {
	const leftResizer = root.querySelector<HTMLElement>('#nodalLeftResizer');
	const leftPanel = root.querySelector<HTMLElement>('#nodalLeftRail');
	if (leftResizer && leftPanel) {
		leftResizer.onmousedown = (e) => {
			e.preventDefault();
			leftResizer.classList.add('dragging');
			const startX = e.clientX;
			const startW = leftWidth;
			const onMove = (ev: MouseEvent) => {
				const next = Math.min(440, Math.max(180, startW + (ev.clientX - startX)));
				leftWidth = next;
				leftPanel.style.width = `${next}px`;
			};
			const onUp = () => {
				leftResizer.classList.remove('dragging');
				saveNumber(LEFT_WIDTH_KEY, leftWidth);
				globalThis.removeEventListener('mousemove', onMove);
				globalThis.removeEventListener('mouseup', onUp);
			};
			globalThis.addEventListener('mousemove', onMove);
			globalThis.addEventListener('mouseup', onUp);
		};
	}

	const rightResizer = root.querySelector<HTMLElement>('#nodalRightResizer');
	const rightPanel = root.querySelector<HTMLElement>('#nodalRightDrawer');
	if (rightResizer && rightPanel) {
		rightResizer.onmousedown = (e) => {
			e.preventDefault();
			rightResizer.classList.add('dragging');
			const startX = e.clientX;
			const startW = rightWidth;
			const maxW = Math.floor((globalThis.innerWidth || 1280) * 0.72);
			const onMove = (ev: MouseEvent) => {
				const next = Math.min(maxW, Math.max(280, startW - (ev.clientX - startX)));
				rightWidth = next;
				rightPanel.style.width = `${next}px`;
			};
			const onUp = () => {
				rightResizer.classList.remove('dragging');
				saveNumber(RIGHT_WIDTH_KEY, rightWidth);
				globalThis.removeEventListener('mousemove', onMove);
				globalThis.removeEventListener('mouseup', onUp);
			};
			globalThis.addEventListener('mousemove', onMove);
			globalThis.addEventListener('mouseup', onUp);
		};
	}
}

async function executeTerminalCommand(cmd: string, root: HTMLElement): Promise<void> {
	if (!cmd || !commandServiceRef) {
		return;
	}
	terminalHistory += `PS> ${cmd}\n`;
	renderOverlay();
	const res = await commandServiceRef.executeCommand<{ output: string; exitCode: number }>('nodal.internal.runTerminal', cmd);
	const exitCode = res?.exitCode ?? 0;
	terminalHistory += `${res?.output ?? '(done)'}\n\n`;
	terminalCommands.unshift({
		id: `tc_${Date.now().toString(36)}`,
		command: cmd,
		exitCode,
		time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
	});
	if (terminalCommands.length > 50) {
		terminalCommands.length = 50;
	}
	renderOverlay();
	const logEl = root.querySelector<HTMLElement>('#nodalTermLog');
	if (logEl) {
		logEl.scrollTop = logEl.scrollHeight;
	}
}

function bindOverlayEvents(root: HTMLElement): void {
	root.querySelectorAll<HTMLElement>('[data-action]').forEach(el => {
		el.onclick = () => {
			const act = el.getAttribute('data-action');
			if (act === 'close') {
				overlayVisible = false;
				overviewPopupOpen = false;
				savePersistedMode('ide');
				renderOverlay();
			} else if (act === 'signIn') {
				void commandServiceRef?.executeCommand('nodal.signIn');
			} else if (act === 'signOut') {
				authState = { signedIn: false };
				settingsModalOpen = false;
				void commandServiceRef?.executeCommand('nodal.signOut');
				renderOverlay();
				syncSidebarSignedOutSplash();
			} else if (act === 'previewSignedIn') {
				authState = { signedIn: true, name: 'Preview Mode', email: 'Sign in via Settings to connect credits', credits: 100 };
				renderOverlay();
				void loadWorkspaceData();
			} else if (act === 'toggleLeft') {
				leftRailOpen = !leftRailOpen;
				renderOverlay();
			} else if (act === 'toggleOverviewPopup') {
				overviewPopupOpen = !overviewPopupOpen;
				renderOverlay();
			} else if (act === 'toggleRightDrawer') {
				rightDrawerOpen = !rightDrawerOpen;
				overviewPopupOpen = false;
				if (rightDrawerOpen && currentRightTab === 'files') {
					void loadWorkspaceData();
				}
				if (rightDrawerOpen && currentRightTab === 'plugins' && !openVsxLoadedOnce) {
					void fetchOpenVsx(pluginSearchQuery);
				}
				renderOverlay();
			} else if (act === 'openSettings') {
				settingsModalOpen = true;
				overviewPopupOpen = false;
				renderOverlay();
			} else if (act === 'closeSettings' || act === 'closeSettingsBackdrop') {
				settingsModalOpen = false;
				renderOverlay();
			} else if (act === 'openVsSettings') {
				overlayVisible = false;
				savePersistedMode('ide');
				renderOverlay();
				void commandServiceRef?.executeCommand('workbench.action.openSettings');
			} else if (act === 'refreshFiles') {
				void loadWorkspaceData();
			} else if (act === 'voiceDictate') {
				void commandServiceRef?.executeCommand('nodal.voiceDictate');
			} else if (act === 'liveVoice') {
				void commandServiceRef?.executeCommand('nodal.liveVoiceChat');
			} else if (act === 'sendPrompt') {
				const input = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
				const text = input?.value.trim() || '';
				if (text) {
					overlayVisible = false;
					savePersistedMode('ide');
					renderOverlay();
					void commandServiceRef?.executeCommand('workbench.action.chat.open', { query: `@nodal ${text}` });
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-rtab]').forEach(el => {
		el.onclick = () => {
			currentRightTab = (el.getAttribute('data-rtab') as RightTabId) || 'terminal';
			rightDrawerOpen = true;
			overviewPopupOpen = false;
			if (currentRightTab === 'files') {
				void loadWorkspaceData();
			}
			if (currentRightTab === 'plugins' && !openVsxLoadedOnce) {
				void fetchOpenVsx(pluginSearchQuery);
			}
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-toggleproj]').forEach(el => {
		el.onclick = () => {
			const id = el.getAttribute('data-toggleproj');
			const p = projects.find(x => x.id === id);
			if (p) {
				p.expanded = !p.expanded;
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-toggledir]').forEach(el => {
		el.onclick = () => {
			const dirPath = el.getAttribute('data-toggledir') ?? '';
			if (expandedDirs.has(dirPath)) {
				expandedDirs.delete(dirPath);
			} else {
				expandedDirs.add(dirPath);
			}
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-starter]').forEach(el => {
		el.onclick = () => {
			const idx = Number(el.getAttribute('data-starter') ?? '0');
			const card = STARTER_CARDS[idx];
			if (card) {
				const input = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
				if (input) {
					input.value = card.prompt;
					input.focus();
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-openfile]').forEach(el => {
		el.onclick = () => {
			const relPath = el.getAttribute('data-openfile');
			if (relPath) {
				overlayVisible = false;
				savePersistedMode('ide');
				renderOverlay();
				void commandServiceRef?.executeCommand('nodal.internal.openFile', relPath);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-rerun]').forEach(el => {
		el.onclick = () => {
			const cmd = el.getAttribute('data-rerun') || '';
			void executeTerminalCommand(cmd, root);
		};
	});

	root.querySelectorAll<HTMLElement>('[data-installext]').forEach(el => {
		el.onclick = () => {
			const extId = el.getAttribute('data-installext') || '';
			if (extId) {
				el.textContent = 'Installing...';
				void commandServiceRef?.executeCommand('nodal.internal.installExtension', extId).then(() => {
					el.textContent = 'Installed';
				});
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-stab]').forEach(el => {
		el.onclick = () => {
			settingsTab = (el.getAttribute('data-stab') as SettingsTabId) || 'themes';
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-model]').forEach(el => {
		el.onclick = () => {
			activeModel = el.getAttribute('data-model') || activeModel;
			renderOverlay();
		};
	});

	const modelSelect = root.querySelector<HTMLSelectElement>('#nodalAmModel');
	if (modelSelect) {
		modelSelect.onchange = () => {
			activeModel = modelSelect.value;
		};
	}

	const schemeSelect = root.querySelector<HTMLSelectElement>('#nodalSetScheme');
	if (schemeSelect) {
		schemeSelect.onchange = () => {
			codeColorScheme = schemeSelect.value;
		};
	}

	const policySelect = root.querySelector<HTMLSelectElement>('#nodalSetPolicy');
	if (policySelect) {
		policySelect.onchange = () => {
			executionPolicy = policySelect.value as typeof executionPolicy;
		};
	}

	const termForm = root.querySelector<HTMLFormElement>('#nodalTermForm');
	if (termForm) {
		termForm.onsubmit = (e) => {
			e.preventDefault();
			const input = root.querySelector<HTMLInputElement>('#nodalTermInput');
			const cmd = input?.value.trim() || '';
			if (input) {
				input.value = '';
			}
			void executeTerminalCommand(cmd, root);
		};
	}

	const vsxForm = root.querySelector<HTMLFormElement>('#nodalVsxSearchForm');
	if (vsxForm) {
		vsxForm.onsubmit = (e) => {
			e.preventDefault();
			const input = root.querySelector<HTMLInputElement>('#nodalVsxSearchInput');
			pluginSearchQuery = input?.value.trim() || '';
			void fetchOpenVsx(pluginSearchQuery);
		};
	}
}

export function syncSidebarSignedOutSplash(commandService?: ICommandService): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	ensureStyles();

	const existing = doc.getElementById(SIDEBAR_SPLASH_ID);
	if (authState.signedIn) {
		existing?.remove();
		return;
	}

	const auxBar = doc.querySelector<HTMLElement>('.part.auxiliarybar');
	if (!auxBar) {
		return;
	}
	if (existing && existing.parentElement === auxBar) {
		return;
	}

	auxBar.style.position = 'relative';
	const splash = doc.createElement('div');
	splash.id = SIDEBAR_SPLASH_ID;
	splash.innerHTML = `
		<div class="nodal-so-halo" style="width:240px;height:240px;"></div>
		<div class="nodal-so-center" style="max-width:260px;">
			<div style="display:inline-flex;">${NODAL_SVG_LOGO}</div>
			<h1 style="font-size:20px;margin-top:14px;">Nodal</h1>
			<p style="margin-bottom:18px;">Sign in to connect Nodal Agent models and AI credits</p>
			<button class="nodal-btn-green" id="nodalSidebarSignInBtn">Sign in to Nodal</button>
		</div>
	`;
	auxBar.appendChild(splash);
	const btn = splash.querySelector<HTMLButtonElement>('#nodalSidebarSignInBtn');
	if (btn) {
		btn.onclick = () => {
			void commandServiceRef?.executeCommand('nodal.signIn');
		};
	}
}

export function openNodalAgentModeOverlay(commandService: ICommandService): void {
	commandServiceRef = commandService;
	overlayVisible = true;
	savePersistedMode('agent');
	renderOverlay();
	void loadWorkspaceData();
}

export function setNodalAuthOverlayState(state: NodalAuthOverlayState, commandService?: ICommandService): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	authState = { ...state };
	if (!overlayVisible && getPersistedWorkspaceMode() === 'agent') {
		overlayVisible = true;
		void loadWorkspaceData();
	}
	renderOverlay();
	syncSidebarSignedOutSplash();
}
