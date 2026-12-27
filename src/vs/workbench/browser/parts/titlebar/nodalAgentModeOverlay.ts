/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { createTrustedTypesPolicy } from '../../../../base/browser/trustedTypes.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { NODAL_LOGO_DATA_URI } from './nodalLogoDataUri.js';

const nodalOverlayPolicy = createTrustedTypesPolicy('nodalOverlay', { createHTML: (s: string) => s });
export function setSafeHtml(el: HTMLElement, html: string): void {
	el.innerHTML = (nodalOverlayPolicy ? nodalOverlayPolicy.createHTML(html) : html) as unknown as string;
}

export interface NodalModelUsageRow {
	modelId: string;
	creditsUsed: number;
	requests: number;
}

export interface NodalAuthOverlayState {
	signedIn: boolean;
	token?: string;
	name?: string;
	email?: string;
	provider?: string;
	credits?: number;
	plan?: string;
	modelUsage?: NodalModelUsageRow[];
}

type RightTabId = 'launcher' | 'review' | 'files' | 'web' | 'terminal' | 'plugins' | 'templates' | 'suggestions' | 'tasks';
type MainScreenView = 'chat' | 'plugins';

interface GitChangeEntry {
	status: string;
	path: string;
}

interface GitCommitEntry {
	hash: string;
	shortHash: string;
	subject: string;
	author: string;
	relativeDate: string;
}

interface GitStatusState {
	loading: boolean;
	isGitRepo: boolean;
	branch: string;
	changes: GitChangeEntry[];
	commits: GitCommitEntry[];
	error?: string;
}
type SettingsTabId = 'general' | 'themes' | 'notifications' | 'models' | 'usage' | 'permissions' | 'memory' | 'rulebook' | 'account';
type TopMenuId = 'workspace' | 'view' | 'window' | null;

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

export interface NodalAgentPlanStep {
	title: string;
	status: 'pending' | 'in_progress' | 'done' | 'failed';
}

export interface OverlayPermissionRequest {
	id: string;
	kind: 'command' | 'delete' | 'external_access';
	title: string;
	detail: string;
	commandOrPath: string;
	riskLevel: 'medium' | 'high';
}

export interface NodalAgentOverlayEvent {
	type: 'delta' | 'narration' | 'button' | 'status' | 'file_edited' | 'plan_steps' | 'memory_saved' | 'permission_request' | 'done' | 'error';
	chatId: string;
	messageId: string;
	status?: 'thinking' | 'running_cmd' | 'awaiting_approval';
	steps?: NodalAgentPlanStep[];
	items?: Array<{ id: string; text: string; scope: 'global' | 'project' }>;
	permission?: OverlayPermissionRequest;
	path?: string;
	text?: string;
	title?: string;
	command?: string;
	args?: unknown[];
	runId?: string;
	modifiedFiles?: string[];
	linesAdded?: number;
	linesRemoved?: number;
	durationMs?: number;
	creditsSpent?: number;
	creditsRemaining?: number;
	interrupted?: boolean;
	message?: string;
}

interface ChatRunState {
	status: 'idle' | 'thinking' | 'running_cmd' | 'awaiting_approval';
	messageId?: string;
	statusText?: string;
	editedFiles: string[];
}

interface ChatMessageAction {
	title: string;
	command: string;
	args?: unknown[];
}

interface ChatMessage {
	id: string;
	role: 'user' | 'assistant';
	text: string;
	narration?: string[];
	planSteps?: NodalAgentPlanStep[];
	planCollapsed?: boolean;
	workCollapsed?: boolean;
	actions?: ChatMessageAction[];
	modifiedFiles?: string[];
	linesAdded?: number;
	linesRemoved?: number;
	startedAt?: number;
	durationMs?: number;
	reviewStatus?: 'pending' | 'accepted' | 'rejected';
	previewOpen?: boolean;
	previewDiffs?: ReviewDiffItem[];
	queued?: boolean;
	runId?: string;
	streaming?: boolean;
	error?: boolean;
	time: string;
}

interface ReviewDiffItem {
	path: string;
	existedBefore: boolean;
	diff: string;
}

interface ChatItem {
	id: string;
	title: string;
	age: string;
	deleted?: boolean;
	messages?: ChatMessage[];
}

interface ProjectItem {
	id: string;
	name: string;
	path: string;
	color: string;
	pinned: boolean;
	expanded: boolean;
	chats: ChatItem[];
}

const OVERLAY_ID = 'nodal-agent-mode-overlay-root';
const STYLE_ID = 'nodal-agent-mode-overlay-styles';
const SIDEBAR_SPLASH_ID = 'nodal-signed-out-sidebar-splash';
const IDE_AGENT_PANEL_ID = 'nodal-ide-agent-panel';
const MODE_STORAGE_KEY = 'nodal.workspace.mode';
const LEFT_WIDTH_KEY = 'nodal.agentMode.leftWidth';
const RIGHT_WIDTH_KEY = 'nodal.agentMode.rightWidth';
const PROJECTS_STORAGE_KEY = 'nodal.agentMode.projects.v1';
const UI_LAYOUT_STORAGE_KEY = 'nodal.agentMode.uiLayout.v1';

interface PersistedUiLayout {
	leftRailOpen?: boolean;
	rightDrawerOpen?: boolean;
	currentRightTab?: RightTabId;
	mainScreenView?: MainScreenView;
	activeProjectId?: string;
	activeChatId?: string;
	ideSessionsManualToggle?: boolean | null;
}

function loadPersistedUiLayout(): PersistedUiLayout {
	try {
		const raw = globalThis.localStorage?.getItem(UI_LAYOUT_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === 'object') {
				return parsed as PersistedUiLayout;
			}
		}
	} catch {
		// Ignore storage read errors
	}
	return {};
}

function savePersistedUiLayout(): void {
	try {
		const payload: PersistedUiLayout = {
			leftRailOpen,
			rightDrawerOpen,
			currentRightTab,
			mainScreenView,
			activeProjectId,
			activeChatId,
			ideSessionsManualToggle
		};
		globalThis.localStorage?.setItem(UI_LAYOUT_STORAGE_KEY, JSON.stringify(payload));
	} catch {
		// Ignore storage write errors
	}
}

const initialUiLayout = loadPersistedUiLayout();
// Temporary UI animation preview mode (10s 5-step live communication -> "Hello, thanks for reaching out.").
// Set to false to route directly to the live Nodal AI providers (Gemini, Groq, Mistral, OpenRouter / DACdraft Gateway).
const DEV_DEMO_AGENT_MODE = false;
const demoTimersByChat: Record<string, Array<ReturnType<typeof setTimeout>>> = {};

let authState: NodalAuthOverlayState = {
	signedIn: false,
	credits: 0,
	plan: 'Free',
	modelUsage: []
};
let overlayVisible = false;
let leftRailOpen = initialUiLayout.leftRailOpen ?? true;
let overviewPopupOpen = false;
let rightDrawerOpen = initialUiLayout.rightDrawerOpen ?? false;
let currentRightTab: RightTabId = initialUiLayout.currentRightTab ?? 'launcher';
let mainScreenView: MainScreenView = initialUiLayout.mainScreenView ?? 'chat';
let pluginTabMode: 'marketplace' | 'installed' = 'marketplace';
let gitCommitMessageDraft = '';
let gitCommitBusy = false;
let gitCommitFeedback = '';
let gitState: GitStatusState = {
	loading: false,
	isGitRepo: false,
	branch: '',
	changes: [],
	commits: []
};
let resizeListenerBound = false;
let openTopMenu: TopMenuId = null;
let openProjectMenuId: string | null = null;
let settingsModalOpen = false;
let newProjectModalOpen = false;
let newProjectSource: 'choose' | 'cloud' | 'local' = 'choose';
let newProjectParentPath = '';
let newProjectNameDraft = '';
let newProjectGithubUrl = '';
let newProjectCloning = false;
let newProjectError = '';
let settingsTab: SettingsTabId = 'general';
let agentQueueMode: 'queue' | 'immediate' = (globalThis.localStorage?.getItem('nodal.agent.queueMode') as 'queue' | 'immediate') || 'queue';
let agentSendKey: 'enter' | 'ctrl+enter' = (globalThis.localStorage?.getItem('nodal.agent.sendKey') as 'enter' | 'ctrl+enter') || 'enter';
let agentNotifyComplete = globalThis.localStorage?.getItem('nodal.agent.notifyComplete') !== 'false';
let agentNotifyApproval = globalThis.localStorage?.getItem('nodal.agent.notifyApproval') !== 'false';
let agentApprovalPolicy: 'risky' | 'always' = (globalThis.localStorage?.getItem('nodal.agent.approvalPolicy') as 'risky' | 'always') || 'risky';
let activeModel = 'nodal';
let modelMenuOpen = false;
let ideModelMenuOpen = false;
let ideShowUsagePreview = false;
let showUsagePreview = false;
let executionPolicy: 'default' | 'plan_always' | 'auto_safe' = 'default';
let codeColorScheme = 'emerald-cyber';
let syncedIdeThemeName = 'Nodal Dark';
let syncedAccentColor = '#22C55E';

const SCHEME_ACCENTS: Record<string, { label: string; accent: string; ideTheme: string }> = {
	'emerald-cyber': { label: 'Emerald Cyber', accent: '#22C55E', ideTheme: 'Nodal Dark' },
	'ocean-breeze': { label: 'Ocean Breeze', accent: '#38BDF8', ideTheme: 'Default Dark Modern' },
	'violet-synth': { label: 'Violet Synth', accent: '#A855F7', ideTheme: 'Default Dark+' },
	'daylight-clean': { label: 'Daylight Clean', accent: '#16A34A', ideTheme: 'Default Light Modern' }
};

function applyAccentToDom(accent: string): void {
	const doc = globalThis.document;
	if (!doc?.documentElement || !accent) {
		return;
	}
	doc.documentElement.style.setProperty('--nodal-accent', accent);
}

export function syncNodalThemeFromIde(info: { colorTheme?: string; kind?: 'dark' | 'light'; accent?: string }): void {
	if (info.colorTheme) {
		syncedIdeThemeName = info.colorTheme;
	}
	if (info.accent) {
		syncedAccentColor = info.accent;
		const matched = Object.entries(SCHEME_ACCENTS).find(([, v]) => v.accent.toLowerCase() === info.accent!.toLowerCase());
		if (matched) {
			codeColorScheme = matched[0];
		}
	} else if (info.kind === 'light') {
		codeColorScheme = 'daylight-clean';
		syncedAccentColor = SCHEME_ACCENTS['daylight-clean'].accent;
	}
	applyAccentToDom(syncedAccentColor);
	if (overlayVisible) {
		renderOverlay();
	}
	renderStandaloneSettingsModal();
	renderIdeAgentPanel();
}

function applySchemeBothWays(schemeKey: string): void {
	const spec = SCHEME_ACCENTS[schemeKey] ?? SCHEME_ACCENTS['emerald-cyber'];
	codeColorScheme = schemeKey;
	syncedAccentColor = spec.accent;
	syncedIdeThemeName = spec.ideTheme;
	applyAccentToDom(spec.accent);
	void commandServiceRef?.executeCommand('nodal.internal.applyThemeSync', {
		colorTheme: spec.ideTheme,
		accent: spec.accent
	});
	if (overlayVisible) {
		renderOverlay();
	}
	renderStandaloneSettingsModal();
	renderIdeAgentPanel();
}

const STANDALONE_SETTINGS_ID = 'nodal-standalone-settings-host';

function renderStandaloneSettingsModal(): void {
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	const existing = doc.getElementById(STANDALONE_SETTINGS_ID);
	if (overlayVisible || !settingsModalOpen) {
		existing?.remove();
		return;
	}
	ensureStyles();
	let host = existing;
	if (!host) {
		host = doc.createElement('div');
		host.id = STANDALONE_SETTINGS_ID;
		const mountParent = doc.querySelector<HTMLElement>('.monaco-workbench') ?? doc.body;
		mountParent.appendChild(host);
	}
	setSafeHtml(host, renderSettingsModal());
	bindOverlayEvents(host);
}

export function openNodalSettingsModal(commandService?: ICommandService, tab: SettingsTabId = 'account'): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	settingsTab = tab;
	settingsModalOpen = true;
	void loadOverlayMemory();
	if (overlayVisible) {
		renderOverlay();
	} else {
		renderStandaloneSettingsModal();
	}
}

let leftWidth = loadSavedNumber(LEFT_WIDTH_KEY, 264, 180, 440);
let rightWidth = loadSavedNumber(RIGHT_WIDTH_KEY, 520, 300, Math.floor((globalThis.innerWidth || 1280) * 0.60));
let animateLeftOpen = false;
let animateRightOpen = false;
let animateLeftClose = false;
let animateRightClose = false;

let workspaceInfo = { name: 'Nodal Workspace', path: '' };
let activeProjectId = initialUiLayout.activeProjectId || 'proj_active';
let activeChatId = initialUiLayout.activeChatId || 'c_1';
let workspaceFileTree: FileTreeNode | null = null;
let selectedPreviewFile: { path: string; content: string } | null = null;
const expandedDirs = new Set<string>(['']);

let terminalHistory = 'Windows PowerShell \u2014 Nodal Integrated Terminal\nType commands below (git status, dir, npm test, etc.) in the active project folder.\n\n';
const terminalCommands: TerminalHistoryEntry[] = [];
let machineHistoryLoaded = false;

let pluginSearchQuery = '';
let openVsxResults: OpenVsxExtension[] = [];
let openVsxLoading = false;
let openVsxLoadedOnce = false;
let lastDeletedChat: { projectId: string; chat: ChatItem } | null = null;
const chatRunStates: Record<string, ChatRunState> = {};
let reviewRunId: string | null = null;
let reviewDiffs: ReviewDiffItem[] = [];
type VoicePhase = 'idle' | 'recording' | 'listening' | 'transcribing' | 'thinking' | 'speaking';
let voiceMode: 'off' | 'dictate' | 'live' = 'off';
let voicePhase: VoicePhase = 'idle';
let voiceInterim = '';
let voiceError = '';
let voiceRecordSeconds = 0;
let voiceLevel = 0;
let voiceSessionToken = 0;
let activeSpeechRec: { stop: () => void } | null = null;
let activeSpeechFallbackText = '';
let activeVoiceStream: MediaStream | null = null;
let activeMediaRecorder: MediaRecorder | null = null;
let activeVoiceChunks: Blob[] = [];
let activeVoiceAudioCtx: AudioContext | null = null;
let activeVoiceMonitorTimer: number | null = null;
let activeVoiceElapsedTimer: number | null = null;
let activeTtsUtterance: SpeechSynthesisUtterance | null = null;
let voiceCancelNextRecording = false;
let liveSpeechActive = false;
let liveSpeechStartedAt = 0;
let liveSilenceStartedAt = 0;
let liveBargeInStartedAt = 0;
interface TemplateStoreCard {
	id: string;
	name: string;
	category: string;
	owner: string;
	licence: string;
	sourceLink: string;
	palette: string[];
	fonts: string;
	imageUrl?: string;
}

let previewUrl = 'http://localhost:3000';
let canvasInspectMode = false;
let highlightedUiElement: { tagName: string; label?: string; className?: string; textContent?: string; sourceFile?: string; startLine?: number } | null = null;
let templateCategory = 'All';
let templateSearchQuery = '';
let templateCards: TemplateStoreCard[] = [];
let templatesLoadedOnce = false;
let previewTemplate: TemplateStoreCard | null = null;
let customTplPrimary = '#0B0F14';
let customTplAccent = '#22C55E';
let customTplFont = 'Inter';
let sidebarSearchOpen = false;
let sidebarSearchQuery = '';
let attachMenuOpen = false;
let attachedFiles: string[] = [];
const chatNavHistory: Array<{ projectId: string; chatId: string }> = [];
let chatNavIndex = -1;
let rulebookContent = '';
let rulebookStatus = '';
let rulebookLoadedFor = '';
let copiedMsgId: string | null = null;
let activePromptDotIdx = 0;
let amInputDraft = '';
let ideInputDraft = '';
let dictateBaseDraft = '';
let pendingScrollToLatestUserPrompt = false;
let promptRailManualLockUntil = 0;
let savedMemoryToast: { id: string; text: string; scope: 'global' | 'project' } | null = null;
const pendingPermissionByChat: Record<string, OverlayPermissionRequest> = {};
interface OverlayMemoryItem {
	id: string;
	text: string;
	scope: 'global' | 'project';
	status: 'tentative' | 'confirmed';
	seenCount: number;
}
let overlayMemoryState: { global: OverlayMemoryItem[]; project: OverlayMemoryItem[] } = { global: [], project: [] };
let editingMemoryId: string | null = null;
let editingMemoryDraft = '';
interface LiveCallTurn {
	role: 'user' | 'assistant';
	text: string;
	time: string;
}
let liveCallTranscript: LiveCallTurn[] = [];
let liveCallStartedAt = 0;
let liveCallMicMuted = false;
let liveCallSpeakerMuted = false;
let liveCallCollapsed = false;
let ideSessionsManualToggle: boolean | null = initialUiLayout.ideSessionsManualToggle !== undefined ? initialUiLayout.ideSessionsManualToggle : null;
let lastIdeWide50: boolean | null = null;
let idePanelResizeBound = false;
let chatContextMenu: { x: number; y: number; projectId: string; chatId: string; selectedText?: string } | null = null;
let projectContextMenu: { x: number; y: number; projectId: string } | null = null;
let fileContextMenu: { x: number; y: number; path: string; name: string; kind: 'file' | 'directory' } | null = null;
let pendingRewind: { chatId: string; msgIndex: number; promptText: string; runIds: string[]; isPushed?: boolean; anchorRect?: { left: number; bottom: number; top: number; right: number } } | null = null;
let pendingUndoRunId: string | null = null;
let selectedPluginIdx: number | null = null;
let newProjectShowNameStep = false;
let commandServiceRef: ICommandService | undefined;
let handoffListenerBound = false;

function consumeLocalAuthHandoff(): void {
	try {
		const raw = globalThis.localStorage?.getItem('nodal.auth.handoff');
		if (!raw) {
			return;
		}
		const parsed = JSON.parse(raw) as { token?: string; provider?: string; email?: string; name?: string };
		if (!parsed?.token) {
			return;
		}
		globalThis.localStorage?.removeItem('nodal.auth.handoff');
		// Optimistically update UI immediately while extension persists into SecretStorage and fetches live credits
		authState = {
			signedIn: true,
			name: parsed.name || parsed.email || 'Nodal User',
			email: parsed.email || '',
			provider: parsed.provider || 'github',
			credits: authState.credits ?? 100,
			plan: authState.plan ?? 'Free',
			modelUsage: authState.modelUsage ?? []
		};
		renderOverlay();
		syncSidebarSignedOutSplash();
		void commandServiceRef?.executeCommand('nodal.internal.completeWebAuth', parsed);
	} catch {
		// Ignore malformed handoff
	}
}

function ensureAuthHandoffListener(): void {
	if (handoffListenerBound) {
		return;
	}
	handoffListenerBound = true;
	globalThis.addEventListener?.('storage', (ev: StorageEvent) => {
		if (ev.key === 'nodal.auth.handoff' && ev.newValue) {
			consumeLocalAuthHandoff();
		}
	});
	globalThis.addEventListener?.('keydown', (ev: KeyboardEvent) => {
		if (!overlayVisible) {
			return;
		}
		if (ev.key === 'Escape') {
			if (modelMenuOpen || overviewPopupOpen || openTopMenu || openProjectMenuId || settingsModalOpen || newProjectModalOpen || chatContextMenu || projectContextMenu || fileContextMenu) {
				modelMenuOpen = false;
				showUsagePreview = false;
				overviewPopupOpen = false;
				openTopMenu = null;
				openProjectMenuId = null;
				settingsModalOpen = false;
				newProjectModalOpen = false;
				chatContextMenu = null;
				projectContextMenu = null;
				fileContextMenu = null;
				renderOverlay();
			}
			return;
		}

		const mod = ev.ctrlKey || ev.metaKey;
		if (!mod) {
			return;
		}
		const key = ev.key.toLowerCase();
		const target = ev.target as HTMLElement | null;
		const isEditable = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable));

		// Always allow native copy, paste, cut, select-all, undo/redo inside inputs or with text selection
		if ((key === 'c' || key === 'v' || key === 'x' || key === 'a' || key === 'z') && !ev.shiftKey && !ev.altKey) {
			return;
		}

		// Ctrl+B: Toggle Left Sidebar (matches IDE / Antigravity)
		if (key === 'b' && !ev.altKey && !ev.shiftKey) {
			ev.preventDefault();
			ev.stopPropagation();
			leftRailOpen = !leftRailOpen;
			savePersistedUiLayout();
			renderOverlay();
			return;
		}

		// Ctrl+Alt+B: Toggle Right Utility Sidebar
		if (key === 'b' && ev.altKey && !ev.shiftKey) {
			ev.preventDefault();
			ev.stopPropagation();
			rightDrawerOpen = !rightDrawerOpen;
			savePersistedUiLayout();
			renderOverlay();
			return;
		}

		// Ctrl+` or Ctrl+J: Toggle / Focus Integrated Terminal
		if ((ev.key === '`' || key === 'j') && !ev.altKey && !ev.shiftKey) {
			ev.preventDefault();
			ev.stopPropagation();
			if (rightDrawerOpen && currentRightTab === 'terminal') {
				rightDrawerOpen = false;
			} else {
				rightDrawerOpen = true;
				currentRightTab = 'terminal';
			}
			savePersistedUiLayout();
			renderOverlay();
			if (rightDrawerOpen) {
				setTimeout(() => globalThis.document?.getElementById('nodalTermInput')?.focus(), 40);
			}
			return;
		}

		// Ctrl+,: Open / Toggle Nodal Settings
		if (ev.key === ',' && !ev.altKey && !ev.shiftKey) {
			ev.preventDefault();
			ev.stopPropagation();
			settingsModalOpen = !settingsModalOpen;
			renderOverlay();
			return;
		}

		// Ctrl+Shift+E: Open Files Explorer in right pane
		if (key === 'e' && ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			ev.stopPropagation();
			rightDrawerOpen = true;
			currentRightTab = 'files';
			savePersistedUiLayout();
			renderOverlay();
			return;
		}

		// Ctrl+Shift+G: Open Review & Git in right pane
		if (key === 'g' && ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			ev.stopPropagation();
			rightDrawerOpen = true;
			currentRightTab = 'review';
			savePersistedUiLayout();
			renderOverlay();
			return;
		}

		// Ctrl+Shift+X: Open Plugins & Open VSX
		if (key === 'x' && ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			ev.stopPropagation();
			mainScreenView = mainScreenView === 'plugins' ? 'chat' : 'plugins';
			selectedPluginIdx = null;
			renderOverlay();
			return;
		}

		// Ctrl+N: New Conversation (when not typing in a text input)
		if (key === 'n' && !ev.shiftKey && !ev.altKey && !isEditable) {
			ev.preventDefault();
			ev.stopPropagation();
			const proj = getActiveProject();
			if (proj) {
				const cid = `c_${Date.now().toString(36)}`;
				proj.chats.unshift({ id: cid, title: `Conversation ${proj.chats.length + 1}`, age: 'now' });
				activeChatId = cid;
				mainScreenView = 'chat';
				saveProjects();
				renderOverlay();
				setTimeout(() => globalThis.document?.getElementById('nodalAmInput')?.focus(), 40);
			}
			return;
		}

		// Ctrl+L: Focus Chat Composer
		if (key === 'l' && !ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			ev.stopPropagation();
			mainScreenView = 'chat';
			renderOverlay();
			setTimeout(() => globalThis.document?.getElementById('nodalAmInput')?.focus(), 40);
		}
	});
}

function normalizeFsPath(p: string): string {
	return (p || '').trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function loadSavedProjects(): ProjectItem[] {
	try {
		const raw = globalThis.localStorage?.getItem(PROJECTS_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as ProjectItem[];
			if (Array.isArray(parsed) && parsed.length > 0) {
				return parsed;
			}
		}
	} catch {
		// Ignore storage errors
	}
	return [
		{
			id: 'proj_active',
			name: 'Nodal Workspace',
			path: '',
			color: '#10B981',
			pinned: true,
			expanded: true,
			chats: [
				{ id: 'c_1', title: 'Start first conversation', age: 'now' }
			]
		}
	];
}

function saveProjects(): void {
	try {
		globalThis.localStorage?.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
	} catch {
		// Ignore storage errors
	}
}

let projects: ProjectItem[] = loadSavedProjects();

function getActiveProject(): ProjectItem {
	return projects.find(p => p.id === activeProjectId) ?? projects[0];
}

function getActiveChat(): ChatItem | undefined {
	const proj = getActiveProject();
	if (!proj) {
		return undefined;
	}
	return proj.chats.find(c => c.id === activeChatId) ?? proj.chats[0];
}

function syncWorkspaceProject(name: string, folderPath: string): ProjectItem {
	const norm = normalizeFsPath(folderPath);
	const cleanName = (name || folderPath.split(/[\\/]/).filter(Boolean).pop() || 'Project').trim();

	// 1. Match existing project by normalized folder path
	let match = norm ? projects.find(p => normalizeFsPath(p.path) === norm) : undefined;
	// 2. If only the placeholder empty project exists, hydrate it instead of duplicating
	if (!match && projects.length === 1 && !projects[0].path) {
		projects[0].name = cleanName;
		projects[0].path = folderPath;
		match = projects[0];
	}
	// 3. Otherwise add new project to the list while keeping all existing projects visible
	if (!match) {
		const palette = ['#10B981', '#38BDF8', '#A78BFA', '#F59E0B', '#EC4899'];
		match = {
			id: `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
			name: cleanName,
			path: folderPath,
			color: palette[projects.length % palette.length],
			pinned: false,
			expanded: true,
			chats: [
				{ id: `c_${Date.now().toString(36)}`, title: 'Start first conversation', age: 'now' }
			]
		};
		projects.unshift(match);
	}

	match.expanded = true;
	if (!match.chats.length) {
		match.chats.push({ id: `c_${Date.now().toString(36)}`, title: 'Start first conversation', age: 'now' });
	}
	activeProjectId = match.id;
	activeChatId = match.chats[0].id;
	saveProjects();
	return match;
}

const SMALL_VIEWPORT_BREAKPOINT = 1000;
const MIN_CENTER_SAFE_WIDTH = 420;

function isSmallViewport(): boolean {
	return (globalThis.innerWidth || 1280) <= SMALL_VIEWPORT_BREAKPOINT;
}

function getMaxRightWidth(): number {
	const vw = globalThis.innerWidth || 1280;
	const safeCap = Math.max(240, vw - MIN_CENTER_SAFE_WIDTH);
	if (vw <= SMALL_VIEWPORT_BREAKPOINT) {
		return Math.min(safeCap, Math.floor(vw * 0.55));
	}
	const leftReserve = leftRailOpen ? 180 : 0;
	return Math.max(260, Math.min(Math.floor(vw * 0.60), vw - MIN_CENTER_SAFE_WIDTH - leftReserve));
}

function getClampedRightWidth(): number {
	const maxW = getMaxRightWidth();
	return Math.min(maxW, Math.max(240, rightWidth));
}

function getMaxLeftWidth(): number {
	const vw = globalThis.innerWidth || 1280;
	const safeCap = Math.max(180, vw - MIN_CENTER_SAFE_WIDTH);
	if (vw <= SMALL_VIEWPORT_BREAKPOINT) {
		return Math.min(safeCap, Math.floor(vw * 0.38), 290);
	}
	const max30 = Math.max(180, Math.floor(vw * 0.30));
	if (rightDrawerOpen) {
		const rightW = getClampedRightWidth();
		const max60 = getMaxRightWidth();
		const safeRemaining = Math.max(180, vw - rightW - MIN_CENTER_SAFE_WIDTH);
		// When right panel is at/near its 60% limit, cap left panel at 20%
		if (rightW >= Math.floor(max60 * 0.96)) {
			return Math.max(180, Math.min(Math.floor(vw * 0.20), safeRemaining));
		}
		const remaining80 = Math.floor(vw * 0.80) - rightW;
		return Math.max(180, Math.min(max30, remaining80, safeRemaining));
	}
	return Math.min(max30, safeCap);
}

function getClampedLeftWidth(): number {
	return Math.min(getMaxLeftWidth(), Math.max(180, leftWidth));
}

let lastViewportWidth = globalThis.innerWidth || 1280;

function ensureResponsiveResizeListener(): void {
	if (resizeListenerBound) {
		return;
	}
	resizeListenerBound = true;
	if (isSmallViewport()) {
		leftRailOpen = false;
		rightDrawerOpen = false;
	}
	globalThis.window?.addEventListener?.('resize', () => {
		const vw = globalThis.innerWidth || 1280;
		const crossedIntoSmall = vw <= SMALL_VIEWPORT_BREAKPOINT && lastViewportWidth > SMALL_VIEWPORT_BREAKPOINT;
		lastViewportWidth = vw;
		if (!overlayVisible) {
			return;
		}
		// When reducing screen or snapping to split-screen (<= 1000px), collapse both sidebars cleanly
		if (crossedIntoSmall) {
			leftRailOpen = false;
			rightDrawerOpen = false;
		} else if (vw <= SMALL_VIEWPORT_BREAKPOINT && leftRailOpen && rightDrawerOpen) {
			rightDrawerOpen = false;
		}
		leftWidth = getClampedLeftWidth();
		rightWidth = getClampedRightWidth();
		renderOverlay();
	});
}

async function refreshGitState(): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	const activePath = getActiveProject()?.path || workspaceInfo.path || '';
	gitState = { ...gitState, loading: true, error: undefined };
	renderOverlay();
	try {
		const res = await commandServiceRef.executeCommand<{
			isGitRepo: boolean;
			branch: string;
			changes: GitChangeEntry[];
			commits: GitCommitEntry[];
			error?: string;
		}>('nodal.internal.gitStatusAndLog', activePath);
		if (res) {
			gitState = {
				loading: false,
				isGitRepo: Boolean(res.isGitRepo),
				branch: res.branch || '',
				changes: Array.isArray(res.changes) ? res.changes : [],
				commits: Array.isArray(res.commits) ? res.commits : [],
				error: res.error
			};
		} else {
			gitState = { loading: false, isGitRepo: false, branch: '', changes: [], commits: [] };
		}
	} catch (err) {
		gitState = {
			loading: false,
			isGitRepo: false,
			branch: '',
			changes: [],
			commits: [],
			error: err instanceof Error ? err.message : String(err)
		};
	}
	renderOverlay();
}

function renderMainPluginsView(): string {
	const q = pluginSearchQuery.trim().toLowerCase();
	const visibleTopPlugins = TOP_AGENT_PLUGINS
		.map((p, idx) => ({ p, idx }))
		.filter(({ p }) => {
			if (pluginTabMode === 'installed' && !p.active) {
				return false;
			}
			if (!q) {
				return true;
			}
			return p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q);
		});

	if (selectedPluginIdx !== null && TOP_AGENT_PLUGINS[selectedPluginIdx]) {
		const p = TOP_AGENT_PLUGINS[selectedPluginIdx];
		return `
			<div style="flex:1;overflow-y:auto;padding:28px 36px;display:flex;justify-content:center;min-height:0;">
				<div style="width:100%;max-width:780px;display:flex;flex-direction:column;gap:20px;">
					<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
						<button class="nodal-pill" style="padding:5px 12px;font-size:12px;" data-openplugin="-1">${ICONS.back}<span>Back to Plugins</span></button>
						<button class="nodal-pill" style="padding:5px 12px;font-size:12px;" data-action="closePluginsMain">Back to Chat</button>
					</div>
					<div style="display:flex;align-items:center;justify-content:space-between;gap:20px;padding:22px 24px;border-radius:14px;background:var(--vscode-editorWidget-background, #0D131D);border:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));">
						<div style="display:flex;align-items:center;gap:16px;flex:1;min-width:0;">
							<span style="width:56px;height:56px;border-radius:14px;background:var(--vscode-input-background, rgba(255,255,255,0.06));border:1px solid var(--vscode-panel-border, rgba(255,255,255,0.1));display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${p.logo}</span>
							<div style="flex:1;min-width:0;">
								<div style="font-size:20px;font-weight:700;color:var(--vscode-foreground, #F8FAFC);line-height:1.25;">${escapeHtml(p.name)}</div>
								<div style="font-size:13px;color:var(--vscode-descriptionForeground, #94A3B8);margin-top:5px;line-height:1.5;word-break:normal;overflow-wrap:break-word;">${escapeHtml(p.desc)}</div>
							</div>
						</div>
						<button class="nodal-btn-green" style="width:auto;min-width:104px;padding:8px 18px;font-size:12.5px;flex-shrink:0;white-space:nowrap;${p.active ? 'background:rgba(34,197,94,0.14);color:#16A34A;border:1px solid rgba(34,197,94,0.4);' : ''}" data-toggleplugin="${selectedPluginIdx}">${p.active ? 'Installed' : '+ Add'}</button>
					</div>
					<div style="padding:18px 20px;border-radius:12px;background:var(--vscode-sideBar-background, #0B1018);border:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));font-size:13px;color:var(--vscode-foreground, #CBD5E1);line-height:1.6;">
						<div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:var(--vscode-descriptionForeground, #64748B);margin-bottom:8px;font-weight:600;">Overview</div>
						${p.active
							? 'Connected and active in Nodal Agent. Tools, skills, and context providers from this plugin are enabled for your workspace.'
							: 'Click + Add to connect this plugin and enable its tools, skills, and MCP servers inside Nodal Agent.'}
					</div>
					<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:16px 20px;border-radius:12px;background:var(--vscode-sideBar-background, #0B1018);border:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));font-size:12px;">
						<div><div style="color:var(--vscode-descriptionForeground, #64748B);font-size:10.5px;">Developer</div><div style="color:var(--vscode-foreground, #E2E8F0);font-weight:600;margin-top:3px;">${escapeHtml(p.name)} / DACdraft</div></div>
						<div><div style="color:var(--vscode-descriptionForeground, #64748B);font-size:10.5px;">Version</div><div style="color:var(--vscode-foreground, #E2E8F0);font-weight:600;margin-top:3px;">2.0.0</div></div>
						<div><div style="color:var(--vscode-descriptionForeground, #64748B);font-size:10.5px;">Status</div><div style="color:${p.active ? '#16A34A' : 'var(--vscode-descriptionForeground, #94A3B8)'};font-weight:600;margin-top:3px;">${p.active ? 'Active' : 'Available'}</div></div>
					</div>
				</div>
			</div>
		`;
	}

	return `
		<div style="flex:1;overflow-y:auto;padding:28px 36px;display:flex;justify-content:center;min-height:0;">
			<div style="width:100%;max-width:860px;display:flex;flex-direction:column;gap:20px;">
				<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
					<div>
						<div style="font-size:20px;font-weight:700;color:#F8FAFC;">Plugins &amp; Customizations</div>
						<div style="font-size:12px;color:#94A3B8;margin-top:2px;">Connect tools, cloud platforms, and Open VSX extensions to Nodal Agent.</div>
					</div>
					<div style="display:flex;align-items:center;gap:8px;">
						<div style="display:inline-flex;padding:3px;border-radius:9px;background:#0E141D;border:1px solid rgba(255,255,255,0.08);">
							<button class="nodal-pill" style="padding:4px 12px;font-size:11.5px;border:none;background:${pluginTabMode === 'marketplace' ? 'rgba(34,197,94,0.16)' : 'transparent'};color:${pluginTabMode === 'marketplace' ? '#4ADE80' : '#94A3B8'};" data-plugintab="marketplace">Marketplace</button>
							<button class="nodal-pill" style="padding:4px 12px;font-size:11.5px;border:none;background:${pluginTabMode === 'installed' ? 'rgba(34,197,94,0.16)' : 'transparent'};color:${pluginTabMode === 'installed' ? '#4ADE80' : '#94A3B8'};" data-plugintab="installed">Installed (${TOP_AGENT_PLUGINS.filter(p => p.active).length})</button>
						</div>
						<button class="nodal-pill" style="padding:5px 12px;font-size:11.5px;" data-action="closePluginsMain">Back to Chat</button>
					</div>
				</div>

				<form id="nodalVsxSearchForm" style="display:flex;gap:8px;">
					<input id="nodalVsxSearchInput" type="text" value="${escapeHtml(pluginSearchQuery)}" placeholder="Search plugins or Open VSX extensions (e.g. vercel, tailwind, prisma)..." style="flex:1;padding:10px 14px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-size:13px;outline:none;" />
					<button type="submit" class="nodal-pill" style="padding:0 14px;" title="Search">${ICONS.search}<span>Search</span></button>
				</form>

				<div>
					<div style="font-size:13px;font-weight:600;color:#F8FAFC;margin-bottom:4px;">Agent Plugins</div>
					<div style="font-size:12px;color:#64748B;margin-bottom:12px;">Click any plugin to inspect details, capabilities, and status.</div>
					${visibleTopPlugins.length === 0
						? '<div style="font-size:12.5px;color:#94A3B8;padding:14px 0;">No matching plugins found.</div>'
						: `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;">
							${visibleTopPlugins.map(({ p, idx }) => `
								<div class="nodal-plugin-card" style="cursor:pointer;padding:12px 14px;" data-openplugin="${idx}">
									<div style="display:flex;align-items:center;gap:12px;min-width:0;">
										<span style="width:34px;height:34px;border-radius:9px;background:rgba(255,255,255,0.05);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${p.logo}</span>
										<div style="min-width:0;">
											<div style="font-weight:600;font-size:13px;color:#F8FAFC;">${escapeHtml(p.name)}</div>
											<div style="font-size:11.5px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.desc)}</div>
										</div>
									</div>
									<button class="nodal-pill" style="padding:4px 10px;font-size:11px;flex-shrink:0;${p.active ? 'border-color:rgba(34,197,94,0.45);background:rgba(34,197,94,0.14);color:#4ADE80;' : ''}" data-toggleplugin="${idx}">${p.active ? 'Installed' : '+ Add'}</button>
								</div>
							`).join('')}
						</div>`
					}
				</div>

				${pluginTabMode === 'marketplace' ? `
				<div>
					<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
						<span style="font-size:13px;font-weight:600;color:#F8FAFC;">Open VSX Extensions</span>
						<a href="https://open-vsx.org/" target="_blank" rel="noreferrer" style="font-size:11.5px;color:#4ADE80;text-decoration:none;">Browse open-vsx.org</a>
					</div>
					${openVsxLoading
						? '<div style="font-size:12.5px;color:#94A3B8;padding:10px 0;">Searching Open VSX...</div>'
						: openVsxResults.length === 0
							? '<div style="font-size:12.5px;color:#94A3B8;padding:6px 0;">Search above to browse Open VSX extensions.</div>'
							: `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;">${openVsxResults.map(ext => `
								<div class="nodal-plugin-card" style="padding:12px 14px;">
									<div style="display:flex;align-items:center;gap:10px;min-width:0;">
										${ext.iconUrl
											? `<img src="${escapeHtml(ext.iconUrl)}" alt="" style="width:28px;height:28px;border-radius:6px;object-fit:contain;flex-shrink:0;background:rgba(255,255,255,0.04);" />`
											: `<span style="width:28px;height:28px;border-radius:6px;background:rgba(34,197,94,0.14);color:#4ADE80;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${ICONS.plugins}</span>`
										}
										<div style="min-width:0;">
											<div style="font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ext.name)} <span style="font-weight:400;color:#64748B;font-size:10.5px;">v${escapeHtml(ext.version)}</span></div>
											<div style="font-size:11.5px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ext.description || ext.publisher)}</div>
										</div>
									</div>
									<button class="nodal-pill" style="padding:4px 10px;font-size:11px;border-color:rgba(34,197,94,0.4);color:#4ADE80;flex-shrink:0;" data-installext="${escapeHtml(ext.id)}">Install</button>
								</div>
							`).join('')}</div>`
					}
				</div>
				` : ''}
			</div>
		</div>
	`;
}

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

const NODAL_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4" fill="#22C55E"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8" stroke="#4ADE80" stroke-width="2.1" stroke-linecap="round"/></svg>';
const CLAUDE_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9L4.9 19.1" stroke="#D97757" stroke-width="2.4" stroke-linecap="round"/></svg>';
const GEMINI_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M12 2C12 7.5 16.5 12 22 12C16.5 12 12 16.5 12 22C12 16.5 7.5 12 2 12C7.5 12 12 7.5 12 2Z" fill="#60A5FA"/></svg>';
const MISTRAL_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="4" height="4" fill="#F97316"/><rect x="17" y="4" width="4" height="4" fill="#F97316"/><rect x="3" y="10" width="8" height="4" fill="#FB923C"/><rect x="13" y="10" width="8" height="4" fill="#FB923C"/><rect x="3" y="16" width="4" height="4" fill="#FDBA74"/><rect x="10" y="16" width="4" height="4" fill="#FDBA74"/><rect x="17" y="16" width="4" height="4" fill="#FDBA74"/></svg>';
const GROQ_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="#F43F5E" stroke-width="2.4"/><path d="M12 12h8" stroke="#F43F5E" stroke-width="2.4" stroke-linecap="round"/></svg>';
const OPENROUTER_LOGO_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M4 12h16M14 6l6 6-6 6" stroke="#A78BFA" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const MODELS = [
	{ id: 'nodal', provider: 'nodal', label: 'Nodal', tier: 'Auto', desc: 'Automatically routes and switches across available providers (Gemini, Groq, Mistral, OpenRouter) on every prompt.' }
];

function getModelLogo(provider: string): string {
	switch (provider) {
		case 'nodal': return NODAL_LOGO_SVG;
		case 'claude': return CLAUDE_LOGO_SVG;
		case 'mistral': return MISTRAL_LOGO_SVG;
		case 'groq': return GROQ_LOGO_SVG;
		case 'openrouter': return OPENROUTER_LOGO_SVG;
		default: return GEMINI_LOGO_SVG;
	}
}

function formatInlineMarkdown(escaped: string): string {
	// 1. Markdown links [label](https://...)
	let out = escaped.replace(
		/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
		(_m, label, url) => `<a href="#" class="nodal-md-link" data-exturl="${url}" title="Open ${url}">${label} \u2197</a>`
	);
	// 2. Inline code (protect from bold/italic/bare-URL transforms)
	const codeTokens: string[] = [];
	out = out.replace(/`([^`]+)`/g, (_m, code) => {
		const idx = codeTokens.length;
		codeTokens.push(`<code class="nodal-md-code">${code}</code>`);
		return `@@INLINECODE_${idx}@@`;
	});
	// 3. Bare URLs not already inside an anchor tag
	out = out.replace(
		/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
		(_m, prefix, url) => `${prefix}<a href="#" class="nodal-md-link" data-exturl="${url}" title="Open ${url}">${url} \u2197</a>`
	);
	// 4. Bold and italic
	out = out
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
	// 5. Restore inline code tokens
	out = out.replace(/@@INLINECODE_(\d+)@@/g, (_m, idx) => codeTokens[Number(idx)] || '');
	return out;
}

function renderChartBlock(rawBody: string): string {
	const items: Array<{ label: string; value: number }> = [];
	const trimmed = rawBody.trim();
	if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
		try {
			const parsed = JSON.parse(trimmed);
			const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.data) ? parsed.data : []);
			for (const row of arr) {
				if (row && typeof row === 'object') {
					const label = String((row as Record<string, unknown>).label ?? (row as Record<string, unknown>).name ?? '');
					const val = Number((row as Record<string, unknown>).value ?? (row as Record<string, unknown>).count ?? 0);
					if (label && Number.isFinite(val)) {
						items.push({ label, value: val });
					}
				}
			}
		} catch {
			// Fall back to line parser
		}
	}
	if (items.length === 0) {
		for (const line of trimmed.split('\n')) {
			const m = line.trim().match(/^([^:|=]+)[:|=]\s*(-?\d+(?:\.\d+)?)/);
			if (m) {
				items.push({ label: m[1].trim(), value: Number(m[2]) });
			}
		}
	}
	if (items.length === 0) {
		return `<pre class="nodal-md-pre"><code>${escapeHtml(rawBody)}</code></pre>`;
	}
	const maxVal = Math.max(1, ...items.map(i => Math.abs(i.value)));
	return `<div class="nodal-md-chart">${items.map(item => {
		const pct = Math.max(4, Math.round((Math.abs(item.value) / maxVal) * 100));
		return `<div class="nodal-md-chart-row">
			<span class="nodal-md-chart-label">${escapeHtml(item.label)}</span>
			<div class="nodal-md-chart-track"><div class="nodal-md-chart-bar" style="width:${pct}%;"></div></div>
			<span class="nodal-md-chart-val">${escapeHtml(String(item.value))}</span>
		</div>`;
	}).join('')}</div>`;
}

/**
 * Renders assistant Markdown cleanly and safely (XSS-escaped) with compact
 * file-change chips, tables, charts, clickable links, headings, lists, and code blocks.
 */
function renderAssistantMarkdown(raw: string): string {
	const text = (raw || '').replace(/\r\n/g, '\n');
	if (!text.trim()) {
		return '';
	}

	// Extract fenced code & chart blocks first so their contents stay verbatim
	const codeBlocks: string[] = [];
	const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
		const idx = codeBlocks.length;
		const cleanCode = code.replace(/\n$/, '');
		if (/^(chart|bar|barchart)$/i.test(lang || '')) {
			codeBlocks.push(renderChartBlock(cleanCode));
		} else {
			codeBlocks.push(`<pre class="nodal-md-pre"><code>${escapeHtml(cleanCode)}</code></pre>`);
		}
		return `\n@@CODEBLOCK_${idx}@@\n`;
	});

	const updatedFiles: string[] = [];
	const lines = withPlaceholders.split('\n');
	const bodyLines: string[] = [];

	for (const line of lines) {
		const fileMatch = line.trim().match(/^>\s*(?:Updated|Created|Deleted)\s+`([^`]+)`\s*$/i);
		if (fileMatch) {
			const fp = fileMatch[1].trim();
			if (fp && !updatedFiles.includes(fp)) {
				updatedFiles.push(fp);
			}
			continue;
		}
		bodyLines.push(line);
	}

	const htmlParts: string[] = [];
	if (updatedFiles.length > 0) {
		const chips = updatedFiles.map(fp =>
			`<span class="nodal-md-file-chip"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg><span>${escapeHtml(fp)}</span></span>`
		).join('');
		htmlParts.push(`<div class="nodal-md-files">${chips}</div>`);
	}

	let listType: 'ul' | 'ol' | null = null;
	const closeList = () => {
		if (listType) {
			htmlParts.push(`</${listType}>`);
			listType = null;
		}
	};

	const parseTableCells = (line: string): string[] => {
		const stripped = line.trim().replace(/^\|/, '').replace(/\|$/, '');
		return stripped.split('|').map(c => c.trim());
	};

	for (let i = 0; i < bodyLines.length; i++) {
		const trimmed = bodyLines[i].trim();
		if (!trimmed) {
			closeList();
			continue;
		}

		// Markdown Table detection: header line with | followed by separator | --- | --- |
		if (
			trimmed.includes('|') &&
			i + 1 < bodyLines.length &&
			/^\|?[\s:-]+\|[\s|:-]*$/.test(bodyLines[i + 1].trim()) &&
			bodyLines[i + 1].includes('-')
		) {
			closeList();
			const headers = parseTableCells(trimmed);
			i += 1; // skip separator row
			const rows: string[][] = [];
			while (i + 1 < bodyLines.length && bodyLines[i + 1].trim().includes('|')) {
				i += 1;
				rows.push(parseTableCells(bodyLines[i]));
			}
			const thead = `<thead><tr>${headers.map(h => `<th>${formatInlineMarkdown(escapeHtml(h))}</th>`).join('')}</tr></thead>`;
			const tbody = `<tbody>${rows.map(r => `<tr>${headers.map((_h, ci) => `<td>${formatInlineMarkdown(escapeHtml(r[ci] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>`;
			htmlParts.push(`<div class="nodal-md-table-wrap"><table class="nodal-md-table">${thead}${tbody}</table></div>`);
			continue;
		}

		const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
		if (cbMatch) {
			closeList();
			htmlParts.push(codeBlocks[Number(cbMatch[1])] || '');
			continue;
		}

		if (/^---+$/.test(trimmed)) {
			closeList();
			htmlParts.push('<hr class="nodal-md-hr" />');
			continue;
		}

		const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
		if (headingMatch) {
			closeList();
			const level = headingMatch[1].length <= 2 ? 'h3' : 'h4';
			htmlParts.push(`<${level} class="nodal-md-h">${formatInlineMarkdown(escapeHtml(headingMatch[2]))}</${level}>`);
			continue;
		}

		const ulMatch = trimmed.match(/^[-*\u2022]\s+(.+)$/);
		if (ulMatch) {
			if (listType !== 'ul') {
				closeList();
				htmlParts.push('<ul class="nodal-md-list">');
				listType = 'ul';
			}
			htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
			continue;
		}

		const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
		if (olMatch) {
			if (listType !== 'ol') {
				closeList();
				htmlParts.push('<ol class="nodal-md-list">');
				listType = 'ol';
			}
			htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
			continue;
		}

		if (trimmed.startsWith('> ')) {
			closeList();
			htmlParts.push(`<div class="nodal-md-quote">${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</div>`);
			continue;
		}

		if (/^Modified \d+ files?\.?$/i.test(trimmed)) {
			closeList();
			htmlParts.push(`<div class="nodal-md-footer">${escapeHtml(trimmed)}</div>`);
			continue;
		}

		closeList();
		htmlParts.push(`<p class="nodal-md-p">${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
	}
	closeList();

	return `<div class="nodal-md">${htmlParts.join('')}</div>`;
}

function renderDiffLinesHtml(diffText: string): string {
	return (diffText || '').split(/\r?\n/).slice(0, 60).map(line => {
		const escaped = escapeHtml(line);
		if (line.startsWith('+') && !line.startsWith('+++')) {
			return `<div style="color:#86EFAC;background:rgba(34,197,94,0.12);padding:0 4px;">${escaped}</div>`;
		}
		if (line.startsWith('-') && !line.startsWith('---')) {
			return `<div style="color:#FCA5A5;background:rgba(239,68,68,0.12);padding:0 4px;">${escaped}</div>`;
		}
		return `<div style="color:#94A3B8;padding:0 4px;">${escaped}</div>`;
	}).join('');
}

function renderChangesReviewCard(_m: ChatMessage): string {
	// Pending changes are now shown in the compact Cursor/Windsurf-style bar right above the composer
	return '';
}

function renderPermissionRequestCard(chatId: string | undefined): string {
	if (!chatId) {
		return '';
	}
	const perm = pendingPermissionByChat[chatId];
	if (!perm) {
		return '';
	}
	return `
		<div style="width:100%;max-width:720px;background:var(--vscode-editorWidget-background, var(--vscode-menu-background, #181C24));color:var(--vscode-editorWidget-foreground, var(--vscode-foreground, #E2E8F0));border:1px solid var(--vscode-editorWidget-border, rgba(148,163,184,0.32));padding:10px 12px;display:flex;flex-direction:column;gap:8px;font-size:12px;">
			<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
				<span style="font-weight:600;">${escapeHtml(perm.title)}</span>
				<span style="font-size:10.5px;text-transform:uppercase;color:${perm.riskLevel === 'high' ? '#F87171' : '#FBBF24'};font-weight:600;">${escapeHtml(perm.riskLevel)} risk</span>
			</div>
			<div style="font-size:11.5px;color:var(--vscode-descriptionForeground, #94A3B8);">${escapeHtml(perm.detail)}</div>
			<div style="font-family:Consolas,'Courier New',monospace;font-size:12px;padding:6px 8px;background:rgba(0,0,0,0.28);border:1px solid rgba(148,163,184,0.18);word-break:break-all;">${escapeHtml(perm.commandOrPath)}</div>
			<div style="display:flex;flex-wrap:wrap;gap:6px;">
				<button style="border:none;border-radius:0;padding:5px 10px;font-size:11.5px;font-weight:600;cursor:pointer;background:var(--vscode-button-background, #22C55E);color:var(--vscode-button-foreground, #06130A);" data-permdecision="${escapeHtml(chatId)}:${escapeHtml(perm.id)}:once">Run Once</button>
				<button style="border:1px solid var(--vscode-editorWidget-border, rgba(148,163,184,0.35));border-radius:0;padding:5px 10px;font-size:11.5px;cursor:pointer;background:var(--vscode-button-secondaryBackground, transparent);color:var(--vscode-button-secondaryForeground, var(--vscode-foreground, #E2E8F0));" data-permdecision="${escapeHtml(chatId)}:${escapeHtml(perm.id)}:project">Always in Project</button>
				<button style="border:1px solid var(--vscode-editorWidget-border, rgba(148,163,184,0.35));border-radius:0;padding:5px 10px;font-size:11.5px;cursor:pointer;background:var(--vscode-button-secondaryBackground, transparent);color:var(--vscode-button-secondaryForeground, var(--vscode-foreground, #E2E8F0));" data-permdecision="${escapeHtml(chatId)}:${escapeHtml(perm.id)}:app">Always in App</button>
				<button style="border:1px solid rgba(239,68,68,0.45);border-radius:0;padding:5px 10px;font-size:11.5px;cursor:pointer;background:rgba(239,68,68,0.1);color:#FCA5A5;" data-permdecision="${escapeHtml(chatId)}:${escapeHtml(perm.id)}:deny">No, Don't Run</button>
			</div>
		</div>
	`;
}

function handlePermissionDecision(chatId: string, permId: string, decision: 'once' | 'project' | 'app' | 'deny'): void {
	delete pendingPermissionByChat[chatId];
	void commandServiceRef?.executeCommand('nodal.internal.resolvePermission', permId, decision);
	if (overlayVisible) { renderOverlay(); }
	renderIdeAgentPanel();
}

function renderSavedMemoryToast(actionAttr: 'data-action' | 'data-ideact'): string {
	if (!savedMemoryToast) {
		return '';
	}
	return `
		<div style="width:100%;max-width:720px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border:1px solid rgba(34,197,94,0.28);background:rgba(15,23,42,0.92);font-size:12px;color:#CBD5E1;">
			<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Saved: <strong style="color:#F8FAFC;font-weight:500;">${escapeHtml(savedMemoryToast.text)}</strong></span>
			<span style="display:inline-flex;align-items:center;gap:8px;flex-shrink:0;">
				<button style="display:inline-flex;align-items:center;gap:4px;border:1px solid rgba(74,222,128,0.35);background:rgba(34,197,94,0.1);color:#4ADE80;font-size:11.5px;cursor:pointer;padding:2px 8px;" ${actionAttr}="undoSavedMemory" title="Undo saved preference"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg><span>Undo</span></button>
				<button style="border:none;background:transparent;color:#94A3B8;font-size:14px;cursor:pointer;padding:0 2px;" ${actionAttr}="dismissSavedMemory" title="Dismiss">&times;</button>
			</span>
		</div>
	`;
}

async function loadOverlayMemory(): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	try {
		const activePath = getActiveProject()?.path || workspaceInfo.path || '';
		const res = await commandServiceRef.executeCommand<{ global: OverlayMemoryItem[]; project: OverlayMemoryItem[] }>('nodal.internal.getMemory', activePath);
		if (res) {
			overlayMemoryState = {
				global: Array.isArray(res.global) ? res.global : [],
				project: Array.isArray(res.project) ? res.project : []
			};
			if (overlayVisible) {
				renderOverlay();
			}
		}
	} catch {
		// Ignore
	}
}

function renderPendingChangesDock(chat: ChatItem | undefined): string {
	const pendingMsgs = (chat?.messages ?? []).filter(
		m => m.role === 'assistant' && !m.streaming && m.reviewStatus === 'pending' && m.modifiedFiles && m.modifiedFiles.length > 0
	);
	if (pendingMsgs.length === 0) {
		return '';
	}
	const files: string[] = [];
	for (const m of pendingMsgs) {
		for (const f of m.modifiedFiles ?? []) {
			if (!files.includes(f)) {
				files.push(f);
			}
		}
	}
	const fileLinks = files.map(fp =>
		`<button class="nodal-pending-file" data-reviewopen="${escapeHtml(fp)}" title="Open ${escapeHtml(fp)}">${escapeHtml(fp)}</button>`
	).join('');

	const totalAdded = pendingMsgs.reduce((acc, m) => acc + (m.linesAdded ?? 0), 0);
	const totalRemoved = pendingMsgs.reduce((acc, m) => acc + (m.linesRemoved ?? 0), 0);
	const diffTotalsHtml = (totalAdded > 0 || totalRemoved > 0)
		? `<span style="color:#4ADE80;font-family:Consolas,monospace;font-size:11px;flex-shrink:0;">+${totalAdded}</span><span style="color:#F87171;font-family:Consolas,monospace;font-size:11px;flex-shrink:0;">-${totalRemoved}</span>`
		: '';

	return `
		<div class="nodal-pending-bar">
			<div class="nodal-pending-files-wrap">
				<span class="nodal-pending-count">${files.length} file${files.length === 1 ? '' : 's'} changed</span>
				${diffTotalsHtml}
				<div class="nodal-pending-files">${fileLinks}</div>
			</div>
			<div class="nodal-pending-actions">
				<button class="nodal-pending-btn undo" data-pendingact="undo">Undo</button>
				<button class="nodal-pending-btn accept" data-pendingact="accept">Accept</button>
			</div>
		</div>
	`;
}

async function handlePendingChangesAction(action: 'accept' | 'undo'): Promise<void> {
	const chat = getActiveChat();
	if (!chat?.messages) {
		return;
	}
	const pendingMsgs = chat.messages.filter(
		m => m.role === 'assistant' && !m.streaming && m.reviewStatus === 'pending' && m.modifiedFiles && m.modifiedFiles.length > 0
	);
	if (pendingMsgs.length === 0) {
		return;
	}

	if (action === 'undo') {
		const runIds = pendingMsgs.map(m => m.runId).filter((id): id is string => Boolean(id));
		const activePath = getActiveProject()?.path || workspaceInfo.path || '';
		if (commandServiceRef) {
			if (runIds.length > 0) {
				try {
					await commandServiceRef.executeCommand('nodal.internal.rewindRuns', runIds, activePath);
				} catch {
					await commandServiceRef.executeCommand('nodal.undoLastRun');
				}
			} else {
				await commandServiceRef.executeCommand('nodal.undoLastRun');
			}
		}
		for (const m of pendingMsgs) {
			m.reviewStatus = 'rejected';
			m.previewOpen = false;
		}
		void loadWorkspaceData(false);
	} else {
		for (const m of pendingMsgs) {
			m.reviewStatus = 'accepted';
			m.previewOpen = false;
		}
	}

	saveProjects();
	if (overlayVisible) { renderOverlay(); }
	renderIdeAgentPanel();
}

async function handleReviewCardAction(action: string, msgId: string): Promise<void> {
	const chat = getActiveChat();
	const msg = chat?.messages?.find(x => x.id === msgId);
	if (!msg) {
		return;
	}
	if (action === 'accept') {
		msg.reviewStatus = 'accepted';
		msg.previewOpen = false;
		saveProjects();
		if (overlayVisible) { renderOverlay(); }
		renderIdeAgentPanel();
		return;
	}
	if (action === 'reject') {
		const activePath = getActiveProject()?.path || workspaceInfo.path || '';
		if (commandServiceRef && msg.runId) {
			try {
				await commandServiceRef.executeCommand('nodal.internal.rewindRuns', [msg.runId], activePath);
			} catch {
				await commandServiceRef.executeCommand('nodal.undoLastRun', msg.runId);
			}
		} else if (commandServiceRef) {
			await commandServiceRef.executeCommand('nodal.undoLastRun');
		}
		msg.reviewStatus = 'rejected';
		msg.previewOpen = false;
		saveProjects();
		void loadWorkspaceData(false);
		if (overlayVisible) { renderOverlay(); }
		renderIdeAgentPanel();
		return;
	}
	if (action === 'preview') {
		msg.previewOpen = !msg.previewOpen;
		if (msg.previewOpen && commandServiceRef && (!msg.previewDiffs || msg.previewDiffs.length === 0)) {
			try {
				const res = await commandServiceRef.executeCommand<{ runId: string | null; files: ReviewDiffItem[] }>('nodal.internal.getRunDiffs', msg.runId);
				if (res?.files) {
					msg.previewDiffs = res.files;
				}
			} catch {
				// Ignore
			}
		}
		if (overlayVisible) { renderOverlay(); }
		renderIdeAgentPanel();
		return;
	}
	if (action === 'canvas' && commandServiceRef) {
		void commandServiceRef.executeCommand('nodal.openCanvas');
	}
}

function attachPromptRailScrollSync(
	container: HTMLElement,
	threadEl: HTMLElement | null,
	anchorAttr: string,
	dotAttr: string,
	scrollBtnId?: string
): void {
	if (!threadEl) {
		return;
	}
	const scrollBtn = scrollBtnId ? container.querySelector<HTMLElement>(`#${scrollBtnId}`) : null;
	if (scrollBtn) {
		scrollBtn.onclick = (e) => {
			e.stopPropagation();
			const spacer = threadEl.querySelector<HTMLElement>('.nodal-thread-spacer');
			const spacerH = spacer ? spacer.offsetHeight : 0;
			const targetTop = Math.max(0, threadEl.scrollHeight - spacerH - threadEl.clientHeight);
			threadEl.scrollTo({ top: targetTop, behavior: 'smooth' });
		};
	}

	let rafPending = false;
	const syncUi = () => {
		rafPending = false;

		// 1. Toggle round scroll-to-bottom button when scrolled up away from bottom
		if (scrollBtn) {
			const spacer = threadEl.querySelector<HTMLElement>('.nodal-thread-spacer');
			const spacerH = spacer ? spacer.offsetHeight : 0;
			const contentBottom = Math.max(0, threadEl.scrollHeight - spacerH);
			const distanceFromContentBottom = contentBottom - (threadEl.scrollTop + threadEl.clientHeight);
			if (distanceFromContentBottom > 80) {
				scrollBtn.classList.add('visible');
			} else {
				scrollBtn.classList.remove('visible');
			}
		}

		// 2. Auto-update active prompt note/dot while scrolling (unless locked briefly by a manual click)
		if (Date.now() < promptRailManualLockUntil) {
			return;
		}
		const anchors = Array.from(threadEl.querySelectorAll<HTMLElement>(`[${anchorAttr}]`));
		if (anchors.length === 0) {
			return;
		}
		const threadRect = threadEl.getBoundingClientRect();
		const threshold = threadRect.top + Math.min(120, threadRect.height * 0.28);
		let activeIdx = 0;
		for (let i = 0; i < anchors.length; i++) {
			const rect = anchors[i].getBoundingClientRect();
			if (rect.top <= threshold) {
				activeIdx = i;
			} else {
				break;
			}
		}
		if (activeIdx !== activePromptDotIdx) {
			activePromptDotIdx = activeIdx;
		}
		const dots = container.querySelectorAll<HTMLElement>(`[${dotAttr}]`);
		dots.forEach((dot, idx) => {
			if (idx === activeIdx) {
				dot.classList.add('active');
			} else {
				dot.classList.remove('active');
			}
		});
	};

	threadEl.onscroll = () => {
		if (!rafPending) {
			rafPending = true;
			globalThis.requestAnimationFrame(syncUi);
		}
	};
	// Initial sync right after render
	globalThis.requestAnimationFrame(syncUi);
}

function getPlanUpgradeInfo(rawPlan?: string): { currentName: string; nextName: string | null; nextSlug: string | null; subtitle: string } {
	const p = (rawPlan || 'Free').trim().toLowerCase();
	if (p.includes('super')) {
		return { currentName: 'Nodal Super Ultra', nextName: null, nextSlug: null, subtitle: 'Highest limits active' };
	}
	if (p.includes('ultra')) {
		return { currentName: 'Nodal Ultra', nextName: 'Super Ultra', nextSlug: 'super-ultra', subtitle: 'Higher limits on Super Ultra' };
	}
	if (p.includes('pro')) {
		return { currentName: 'Nodal Pro', nextName: 'Ultra', nextSlug: 'ultra', subtitle: 'Higher limits on Nodal Ultra' };
	}
	return { currentName: 'Nodal Free', nextName: 'Pro', nextSlug: 'pro', subtitle: 'Higher limits on Nodal Pro' };
}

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
	},
	{
		title: 'Discover a project idea (A9)',
		desc: 'No project in mind yet? Explore real problems in finance, health, security, or engineering.',
		prompt: 'I do not have a project idea yet. Guide me through Project Discovery: ask which field interests me, research real problems people face, show who has each problem, what exists today, and what is missing, then wait for my approval before planning.',
		icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>'
	}
];

/**
 * Most effective Agent Mode plugins ordered at the top:
 * Vercel, MongoDB, Cloudinary, Gmail, Google Docs, Firebase, Playwright, Figma.
 */
const TOP_AGENT_PLUGINS = [
	{
		name: 'Vercel',
		desc: 'Deploy previews, inspect build logs, and sync production env vars.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 4L22 20H2L12 4Z" fill="#E6EDE8"/></svg>'
	},
	{
		name: 'MongoDB',
		desc: 'Inspect shared DACdraft collections, indexes, and schemas.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 2C12 2 7 7.8 7 13.4c0 3.7 2.4 6.2 4.4 7.3l.6 1.3.6-1.3c2-1.1 4.4-3.6 4.4-7.3C17 7.8 12 2 12 2z" fill="#10AA50"/></svg>'
	},
	{
		name: 'Cloudinary',
		desc: 'Manage template store images, transforms, and media uploads.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M6.5 18h11a4.5 4.5 0 0 0 .9-8.9A5.5 5.5 0 0 0 7.7 7.6 4 4 0 0 0 6.5 18z" fill="#3448C5"/><path d="M12 10v6m-2.5-3.5L12 10l2.5 2.5" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
	},
	{
		name: 'Gmail',
		desc: 'Search, read, draft, and send project updates with Google Mail.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="2" y="5" width="20" height="14" rx="2.5" fill="#fff"/><path d="M2 7.5L12 13.5L22 7.5" stroke="#EA4335" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
	},
	{
		name: 'Google Docs',
		desc: 'Read specs, draft documentation, and sync project notes.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M6 2h8l5 5v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="#4285F4"/><path d="M8 12h8M8 15.5h8M8 19h5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>'
	},
	{
		name: 'Firebase',
		desc: 'Firestore security rules, Auth, Hosting, and Cloud Functions.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4.5 18.5L7.2 3.8c.1-.6.9-.7 1.2-.2l2.8 5.2 2.2-4.2c.3-.5 1-.4 1.2.1l4.9 13.8-7.5 4.2-7.5-4.2z" fill="#FFA000"/><path d="M12 22.7l7.5-4.2-4.9-13.8-2.6 18z" fill="#F57C00"/></svg>'
	},
	{
		name: 'Playwright',
		desc: 'Drive local dev servers and capture UI verification screenshots.',
		active: true,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="9" cy="11" r="6" fill="#2EAD33"/><circle cx="15" cy="13" r="6" fill="#E2574C" fill-opacity="0.9"/></svg>'
	},
	{
		name: 'Figma',
		desc: 'Convert Figma designs into clean React & Tailwind components.',
		active: false,
		logo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M8.5 3h3.5v6H8.5a3 3 0 1 1 0-6z" fill="#F24E1E"/><path d="M12 3h3.5a3 3 0 1 1 0 6H12V3z" fill="#FF7262"/><path d="M12 9h3.5a3 3 0 1 1 0 6H12V9z" fill="#1ABCFE"/><path d="M8.5 9H12v6H8.5a3 3 0 1 1 0-6z" fill="#A259FF"/><path d="M8.5 15H12v3a3 3 0 1 1-3.5-3z" fill="#0ACF83"/></svg>'
	}
];

function getNodalIconUrl(): string {
	return NODAL_LOGO_DATA_URI;
}

function renderNodalLogo(size: number): string {
	const src = getNodalIconUrl();
	return `<img src="${src}" alt="Nodal" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:contain;border-radius:${Math.max(4, Math.round(size * 0.2))}px;display:block;" />`;
}

const ICONS = {
	sidebar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
	rightSidebar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
	overview: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
	back: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>',
	forward: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>',
	search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
	plus: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
	dots: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
	trash: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
	download: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
	mic: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>',
	live: '<span class="nodal-eq-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>',
	send: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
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
	const appIconUrl = getNodalIconUrl();
	style.textContent = `
/* Replace top-left IDE corner app icon with the official Nodal icon */
.monaco-workbench .part.titlebar .window-appicon {
	background-image: url("${appIconUrl}") !important;
	background-size: 18px 18px !important;
	background-repeat: no-repeat !important;
	background-position: center !important;
}
.monaco-workbench .part.titlebar .window-appicon::before {
	display: none !important;
}
@keyframes nodalBgFlow {
	0% { background-position: 0% 50%; }
	50% { background-position: 100% 50%; }
	100% { background-position: 0% 50%; }
}
@keyframes nodalSpin {
	from { transform: rotate(0deg); }
	to { transform: rotate(360deg); }
}
@keyframes nodalPulseGlow {
	0%, 100% { opacity: 1; transform: scale(1); }
	50% { opacity: 0.45; transform: scale(0.9); }
}
@keyframes nodalShimmer {
	0% { background-position: -200% 0; }
	100% { background-position: 200% 0; }
}
@keyframes nodalDotWave {
	0%, 80%, 100% { transform: scale(0.55); opacity: 0.35; }
	40% { transform: scale(1.1); opacity: 1; }
}
@keyframes nodalEqBar {
	0%, 100% { transform: scaleY(0.32); }
	50% { transform: scaleY(1); }
}
.nodal-eq-bars {
	display: inline-flex; align-items: center; justify-content: center; gap: 2.2px; height: 17px;
}
.nodal-eq-bars i {
	display: block; width: 2.3px; border-radius: 99px; background: currentColor;
	transform-origin: center;
}
.nodal-eq-bars i:nth-child(1) { height: 7px; }
.nodal-eq-bars i:nth-child(2) { height: 14px; }
.nodal-eq-bars i:nth-child(3) { height: 17px; }
.nodal-eq-bars i:nth-child(4) { height: 12px; }
.nodal-eq-bars i:nth-child(5) { height: 8px; }
.nodal-icon-btn.active .nodal-eq-bars i,
.nodal-icon-btn:hover .nodal-eq-bars i {
	animation: nodalEqBar 0.72s ease-in-out infinite;
}
.nodal-icon-btn.active .nodal-eq-bars i:nth-child(1) { animation-delay: 0s; background: #22C55E; }
.nodal-icon-btn.active .nodal-eq-bars i:nth-child(2) { animation-delay: 0.14s; background: #38BDF8; }
.nodal-icon-btn.active .nodal-eq-bars i:nth-child(3) { animation-delay: 0.28s; background: #4ADE80; }
.nodal-icon-btn.active .nodal-eq-bars i:nth-child(4) { animation-delay: 0.42s; background: #38BDF8; }
.nodal-icon-btn.active .nodal-eq-bars i:nth-child(5) { animation-delay: 0.56s; background: #22C55E; }
.nodal-spinner {
	width: 14px; height: 14px; border-radius: 50%;
	border: 2px solid rgba(34,197,94,0.22); border-top-color: #22C55E; border-right-color: #38BDF8;
	animation: nodalSpin 0.72s linear infinite; flex-shrink: 0; display: inline-block;
}
.nodal-loader-dots {
	display: inline-flex; align-items: center; gap: 5px; padding: 6px 2px;
}
.nodal-loader-dots span {
	width: 7px; height: 7px; border-radius: 50%; background: #22C55E;
	animation: nodalDotWave 1.15s ease-in-out infinite;
}
.nodal-loader-dots span:nth-child(2) { animation-delay: 0.16s; background: #38BDF8; }
.nodal-loader-dots span:nth-child(3) { animation-delay: 0.32s; background: #4ADE80; }
.nodal-prompt-rail {
	position: absolute; left: 8px; top: 50%; transform: translateY(-50%); z-index: 40;
	display: flex; flex-direction: column; align-items: center; gap: 6px;
	padding: 8px 4px; border-radius: 99px;
	background: rgba(11,16,24,0.72); border: 1px solid rgba(255,255,255,0.07);
	backdrop-filter: blur(6px);
}
.nodal-pdot-wrap { position: relative; display: flex; align-items: center; justify-content: center; }
.nodal-pdot {
	width: 5px; height: 5px; border-radius: 99px; border: none; padding: 0;
	background: rgba(255,255,255,0.28); cursor: pointer;
	transition: height 180ms ease, background 160ms ease, transform 160ms ease;
}
.nodal-pdot:hover { background: #4ADE80; transform: scale(1.25); }
.nodal-pdot.active { height: 16px; background: #22C55E; }
.nodal-pdot-tip {
	position: absolute; left: 16px; top: 50%; transform: translateY(-50%);
	pointer-events: none; opacity: 0; transition: opacity 120ms ease;
	background: #0D131D; border: 1px solid rgba(255,255,255,0.14); border-radius: 7px;
	padding: 5px 9px; font-size: 11px; color: #F1F5F9; white-space: nowrap;
	max-width: 240px; overflow: hidden; text-overflow: ellipsis;
	box-shadow: 0 10px 28px rgba(0,0,0,0.65);
}
.nodal-pdot-wrap:hover .nodal-pdot-tip { opacity: 1; }
.nodal-msg-group .nodal-msg-meta { opacity: 0; transition: opacity 150ms ease; }
.nodal-msg-group:hover .nodal-msg-meta { opacity: 1; }
#${IDE_AGENT_PANEL_ID} {
	position: absolute; inset: 0; z-index: 75;
	background: var(--vscode-sideBar-background, #0B100D);
	color: var(--vscode-sideBar-foreground, var(--vscode-foreground, #E2E8F0));
	display: flex; overflow: hidden;
	font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif);
}
.part.auxiliarybar > .content > .composite,
.part.auxiliarybar .pane-body .interactive-session {
	visibility: hidden !important;
	pointer-events: none !important;
}
#${OVERLAY_ID} *, #${IDE_AGENT_PANEL_ID} * {
	scrollbar-width: thin;
	scrollbar-color: rgba(255,255,255,0.14) transparent;
}
#${OVERLAY_ID} *::-webkit-scrollbar, #${IDE_AGENT_PANEL_ID} *::-webkit-scrollbar {
	width: 6px;
	height: 6px;
}
#${OVERLAY_ID} *::-webkit-scrollbar-track, #${IDE_AGENT_PANEL_ID} *::-webkit-scrollbar-track {
	background: transparent;
}
#${OVERLAY_ID} *::-webkit-scrollbar-thumb, #${IDE_AGENT_PANEL_ID} *::-webkit-scrollbar-thumb {
	background: rgba(255,255,255,0.14);
	border-radius: 999px;
}
#${OVERLAY_ID} *::-webkit-scrollbar-thumb:hover, #${IDE_AGENT_PANEL_ID} *::-webkit-scrollbar-thumb:hover {
	background: rgba(255,255,255,0.28);
}
.nodal-ide-sessions {
	width: 196px;
	background: var(--vscode-editor-background, var(--vscode-sideBar-background, #0A0E0C));
	border-left: 1px solid var(--vscode-sideBar-border, var(--vscode-panel-border, rgba(255,255,255,0.08)));
	display: flex; flex-direction: column; padding: 10px 8px; gap: 6px;
	overflow-y: auto; flex-shrink: 0;
	transition: width 220ms cubic-bezier(0.22,1,0.36,1), opacity 180ms ease;
}
.nodal-ide-sessions.collapsed { width: 0; padding: 0; border: none; opacity: 0; overflow: hidden; }
.nodal-term-running {
	display: inline-flex; align-items: center; justify-content: center;
	color: #38BDF8; animation: nodalPulseGlow 1.1s ease-in-out infinite; flex-shrink: 0;
}
.nodal-term-approval {
	display: inline-flex; align-items: center; justify-content: center;
	color: #F59E0B; animation: nodalPulseGlow 1.2s ease-in-out infinite; flex-shrink: 0;
}
.nodal-work-banner {
	display: flex; align-items: center; justify-content: space-between; gap: 10px;
	padding: 8px 12px; border-radius: 10px;
	background: linear-gradient(90deg, rgba(34,197,94,0.08), rgba(56,189,248,0.09), rgba(34,197,94,0.08));
	background-size: 200% 100%; animation: nodalShimmer 2.8s linear infinite;
	border: 1px solid rgba(34,197,94,0.28); font-size: 11.5px; color: #E2E8F0;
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
	position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 9999;
	background: var(--vscode-editor-background, #090D12);
	color: var(--vscode-foreground, #E6EDE8);
	font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif);
	font-size: 13px; display: flex; flex-direction: column; overflow: hidden;
	animation: nodalFadeIn 180ms cubic-bezier(0.16, 1, 0.3, 1);
}
.vscode-light #${OVERLAY_ID}, .vscode-light #${IDE_AGENT_PANEL_ID} {
	color: var(--vscode-foreground, #1E293B);
}
.vscode-light .nodal-modal-bg {
	background: rgba(15, 23, 42, 0.32);
}
.vscode-light .nodal-set-nav-item:hover {
	background: rgba(15, 23, 42, 0.06);
}
.vscode-light .nodal-set-seg button.active {
	background: var(--vscode-editor-background, #FFFFFF);
	color: var(--vscode-foreground, #0F172A);
	box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.vscode-light #${OVERLAY_ID} *::-webkit-scrollbar-thumb,
.vscode-light #${IDE_AGENT_PANEL_ID} *::-webkit-scrollbar-thumb {
	background: rgba(15, 23, 42, 0.22);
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

/* Top-level Workspace/View/Window Menu Strip */
.nodal-top-menubar {
	height: 30px; min-height: 30px; padding: 0 10px;
	background: var(--vscode-titleBar-activeBackground, #070B0E);
	border-bottom: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.06));
	color: var(--vscode-titleBar-activeForeground, var(--vscode-foreground, #E6EFE9));
	display: flex; align-items: center; gap: 4px; position: relative; z-index: 70;
}
.nodal-menu-trigger {
	padding: 3px 9px; border-radius: 5px; border: none; background: transparent;
	color: var(--vscode-descriptionForeground, #94A3B8); font-size: 12px; cursor: pointer; transition: background 120ms ease, color 120ms ease;
}
.nodal-menu-trigger:hover, .nodal-menu-trigger.open {
	background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.07));
	color: var(--vscode-foreground, #F8FAFC);
}
.nodal-menu-dropdown {
	position: absolute; top: 30px; min-width: 210px; padding: 5px;
	border-radius: 9px; border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.12)));
	background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #0D131D));
	color: var(--vscode-menu-foreground, var(--vscode-foreground, #E6EFE9));
	box-shadow: 0 16px 40px rgba(0,0,0,0.45); display: flex; flex-direction: column; gap: 2px;
	animation: nodalModalIn 120ms ease; z-index: 80;
}

.nodal-am-shell {
	display: flex; flex: 1; min-height: 0; width: 100%; overflow: hidden; position: relative;
	color: var(--vscode-foreground, #E6EFE9);
	font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}

/* Smooth Sliding Left & Right Sidebars */
.nodal-am-left {
	background: var(--vscode-sideBar-background, #0B1016);
	color: var(--vscode-sideBar-foreground, var(--vscode-foreground, #E6EFE9));
	border-right: 1px solid var(--vscode-sideBar-border, var(--vscode-panel-border, rgba(255,255,255,0.07)));
	display: flex; flex-direction: column; padding: 10px; gap: 6px; flex-shrink: 0; overflow: hidden;
	transform: translateX(0);
	transition: width 260ms cubic-bezier(0.16, 1, 0.3, 1), transform 260ms cubic-bezier(0.16, 1, 0.3, 1), padding 220ms ease, opacity 200ms ease, border-color 180ms ease;
}
.nodal-am-left.collapsed {
	width: 0 !important; padding-left: 0 !important; padding-right: 0 !important;
	opacity: 0; transform: translateX(-16px); border-right-color: transparent; pointer-events: none;
}
.nodal-am-right-drawer {
	border-left: 1px solid var(--vscode-sideBar-border, var(--vscode-panel-border, rgba(255,255,255,0.08)));
	background: var(--vscode-sideBar-background, #0B1016);
	color: var(--vscode-sideBar-foreground, var(--vscode-foreground, #E6EFE9));
	display: flex; flex-direction: column; flex-shrink: 0; overflow: hidden;
	max-width: 60vw;
	transform: translateX(0);
	transition: width 260ms cubic-bezier(0.16, 1, 0.3, 1), transform 260ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease, border-color 180ms ease;
}
.nodal-am-right-drawer.collapsed {
	width: 0 !important; opacity: 0; transform: translateX(24px); border-left-color: transparent; pointer-events: none;
}
.nodal-am-center {
	flex: 1; min-width: 380px; display: flex; flex-direction: column;
	background: var(--vscode-editor-background, #090D12);
	color: var(--vscode-editor-foreground, var(--vscode-foreground, #E6EFE9));
	position: relative; overflow: hidden;
}
.nodal-launcher-item {
	display: flex; align-items: center; gap: 12px; width: 100%;
	padding: 9px 14px; border: none; background: transparent; border-radius: 8px;
	color: var(--vscode-foreground, #CBD5E1); font-size: 13px; font-weight: 500; cursor: pointer; text-align: left;
	transition: background 150ms ease, color 150ms ease, transform 150ms ease;
}
.nodal-launcher-item:hover {
	background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.06));
	color: var(--vscode-list-hoverForeground, var(--vscode-foreground, #F8FAFC));
	transform: translateX(3px);
}
.nodal-launcher-item .nodal-li-icon {
	display: inline-flex; align-items: center; justify-content: center;
	color: var(--vscode-descriptionForeground, #64748B);
	transition: color 150ms ease;
}
.nodal-launcher-item:hover .nodal-li-icon { color: #4ADE80; }
@keyframes nodalSplashSpin { to { transform: rotate(360deg); } }
@keyframes nodalSplashPulse { 0%, 100% { transform: scale(0.96); opacity: 0.72; } 50% { transform: scale(1.04); opacity: 1; } }
#nodal-transition-loader {
	position: fixed; inset: 0; z-index: 2147483647;
	background: var(--vscode-editor-background, #090D12); display: flex; flex-direction: column;
	align-items: center; justify-content: center; gap: 18px;
	opacity: 1; transition: opacity 220ms ease;
	font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
#nodal-transition-loader.hiding { opacity: 0; pointer-events: none; }
.nodal-splash-ring-wrap {
	position: relative; width: 88px; height: 88px;
	display: flex; align-items: center; justify-content: center;
}
.nodal-splash-ring {
	position: absolute; inset: 0; border-radius: 50%;
	border: 2px solid rgba(34, 197, 94, 0.14);
	border-top-color: #22C55E;
	animation: nodalSplashSpin 0.9s linear infinite;
}
.nodal-splash-logo {
	position: relative; z-index: 1;
	animation: nodalSplashPulse 1.8s ease-in-out infinite;
	filter: drop-shadow(0 0 18px rgba(34, 197, 94, 0.28));
}
.nodal-splash-label {
	font-size: 12.5px; color: #94A3B8; letter-spacing: 0.02em; font-weight: 500;
}
@media (prefers-reduced-motion: reduce) {
	.nodal-splash-ring, .nodal-splash-logo { animation: none; }
}

/* Overview popup capped at max-height: 270px */
.nodal-overview-popup {
	position: absolute; top: 48px; right: 12px; width: 240px; max-height: 270px; overflow-y: auto;
	z-index: 60; border-radius: 11px; border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.12)));
	background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #0D131D));
	color: var(--vscode-menu-foreground, var(--vscode-foreground, #E6EFE9));
	box-shadow: 0 18px 48px rgba(0,0,0,0.45); padding: 8px;
	display: flex; flex-direction: column; gap: 3px; animation: nodalModalIn 130ms ease;
}

.nodal-resizer {
	width: 5px; cursor: col-resize; flex-shrink: 0; background: transparent;
	transition: background 140ms ease; position: relative; z-index: 25;
}
.nodal-resizer.hidden { display: none; }
.nodal-resizer:hover, .nodal-resizer.dragging { background: rgba(34,197,94,0.55); }

.nodal-am-header {
	height: 44px; min-height: 44px; padding: 0 12px; border-bottom: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.07));
	display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.nodal-icon-btn {
	display: inline-flex; align-items: center; justify-content: center;
	width: 28px; height: 28px; border-radius: 7px; border: 1px solid transparent;
	background: transparent; color: var(--vscode-descriptionForeground, #94A3B8); cursor: pointer;
	transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.nodal-icon-btn:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.07)); color: var(--vscode-foreground, #F8FAFC); }
.nodal-icon-btn.active { background: rgba(34,197,94,0.14); color: #4ADE80; border-color: rgba(34,197,94,0.3); }

.nodal-pill {
	display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 7px;
	border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.09));
	background: var(--vscode-editorWidget-background, rgba(255,255,255,0.03));
	color: var(--vscode-foreground, #E2E8F0);
	font-size: 12px; font-weight: 500; cursor: pointer; transition: all 140ms ease;
}
.nodal-pill:hover { border-color: rgba(34,197,94,0.5); background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.06)); }

.nodal-nav-btn {
	display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px;
	border-radius: 8px; border: 1px solid transparent; background: transparent;
	color: var(--vscode-sideBar-foreground, var(--vscode-foreground, #CBD5E1));
	font-size: 12.5px; text-align: left; cursor: pointer; transition: background 140ms ease, color 140ms ease;
}
.nodal-nav-btn:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.05)); color: var(--vscode-foreground, #FFFFFF); }
.nodal-nav-btn.primary { background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.05)); border-color: var(--vscode-panel-border, rgba(255,255,255,0.08)); color: var(--vscode-foreground, #FFFFFF); }

.nodal-proj-row {
	position: relative; display: flex; align-items: center; justify-content: space-between;
	border-radius: 8px; transition: background 140ms ease;
}
.nodal-proj-row:hover { background: rgba(255,255,255,0.04); }
.nodal-proj-actions {
	display: flex; align-items: center; gap: 2px; opacity: 0; transition: opacity 140ms ease; padding-right: 4px;
}
.nodal-proj-row:hover .nodal-proj-actions { opacity: 1; }
.nodal-proj-menu {
	position: absolute; right: 4px; top: 32px; width: 188px; z-index: 75;
	background: #0D131D; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px;
	padding: 5px; box-shadow: 0 14px 36px rgba(0,0,0,0.65); animation: nodalModalIn 120ms ease;
}

.nodal-chat-row {
	display: flex; align-items: center; justify-content: space-between; border-radius: 7px;
	padding: 4px 6px; transition: background 140ms ease;
}
.nodal-chat-row:hover { background: rgba(255,255,255,0.05); }
.nodal-chat-actions { display: none; align-items: center; gap: 2px; }
.nodal-chat-row:hover .nodal-chat-actions { display: inline-flex; }
.nodal-chat-row:hover .nodal-chat-age { display: none; }

.nodal-plugin-card {
	display: flex; align-items: center; justify-content: space-between; gap: 10px;
	padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.07);
	background: rgba(255,255,255,0.02);
	transition: border-color 160ms ease, background 160ms ease, transform 160ms ease;
	animation: nodalFadeIn 180ms ease;
}
.nodal-plugin-card:hover {
	border-color: rgba(34,197,94,0.4); background: rgba(34,197,94,0.05); transform: translateY(-1px);
}

/* Composer: 1 row default, auto-expands up to 4 rows (84px) */
.nodal-composer {
	position: relative;
	width: 100%; max-width: 680px;
	border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, rgba(255,255,255,0.1)));
	background: var(--vscode-input-background, var(--vscode-editorWidget-background, #0E141D));
	border-radius: 14px; padding: 10px 14px; display: flex; flex-direction: column; gap: 8px;
	box-shadow: 0 12px 32px rgba(0,0,0,0.28); transition: border-color 150ms ease;
}
.nodal-model-menu {
	position: absolute; left: 8px; bottom: 44px; width: 248px; z-index: 90;
	border-radius: 10px; border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.11)));
	background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #0D1219));
	color: var(--vscode-menu-foreground, var(--vscode-foreground, #E6EFE9));
	box-shadow: 0 18px 48px rgba(0,0,0,0.55); padding: 5px; display: flex; flex-direction: column; gap: 2px;
	animation: nodalModalIn 110ms ease;
}
.nodal-usage-side-flyout {
	position: absolute; left: calc(100% + 6px); bottom: 0; width: 224px; z-index: 95;
	padding: 10px 11px; border-radius: 10px;
	border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.11)));
	background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #0D1219));
	color: var(--vscode-menu-foreground, var(--vscode-foreground, #E6EFE9));
	box-shadow: 0 18px 48px rgba(0,0,0,0.55);
	display: flex; flex-direction: column; gap: 8px; font-size: 11px;
	animation: nodalFadeIn 110ms ease;
}
.nodal-upgrade-link {
	background: transparent; border: none; padding: 0; color: #4ADE80;
	font-size: 11px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap;
}
.nodal-upgrade-link:hover { text-decoration: underline; color: #86EFAC; }
.nodal-composer:focus-within { border-color: rgba(34,197,94,0.5); }
.nodal-composer textarea,
.nodal-composer textarea:focus,
.nodal-composer textarea:focus-visible {
	width: 100%; resize: none; border: none !important; background: transparent;
	color: var(--vscode-input-foreground, var(--vscode-foreground, #F1F5F9));
	font-family: inherit; font-size: 13.5px; line-height: 20px; min-height: 22px; max-height: 84px;
	overflow-y: auto; outline: none !important; box-shadow: none !important; transition: height 110ms ease;
}
.nodal-send-circle {
	width: 30px; height: 30px; border-radius: 50%; border: none; background: #22C55E; color: #071009;
	display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
}
.nodal-send-circle:hover { background: #16A34A; transform: scale(1.05); }

/* IDE Right-Side Agent Chatbot Styling */
.nodal-ide-composer {
	position: relative;
	background: var(--vscode-input-background, #0E141D);
	border: 1px solid var(--vscode-input-border, rgba(255,255,255,0.1));
	border-radius: 13px;
	padding: 10px 11px 8px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	box-shadow: 0 6px 20px rgba(0,0,0,0.22);
	transition: border-color 160ms ease, box-shadow 160ms ease;
}
.nodal-ide-composer:focus-within {
	border-color: rgba(34,197,94,0.55);
	box-shadow: 0 0 0 2px rgba(34,197,94,0.12), 0 8px 24px rgba(0,0,0,0.28);
}
.nodal-ide-textarea,
.nodal-ide-textarea:focus,
.nodal-ide-textarea:focus-visible {
	width: 100%;
	background: transparent;
	border: none !important;
	outline: none !important;
	box-shadow: none !important;
	color: var(--vscode-input-foreground, var(--vscode-foreground, #F8FAFC));
	font-size: 14.5px;
	line-height: 23px;
	min-height: 23px;
	max-height: 138px;
	padding: 0;
	margin: 0;
	resize: none;
	font-family: inherit;
	overflow-y: hidden;
	transition: height 100ms ease;
}
.nodal-voice-banner {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 6px 9px;
	border-radius: 8px;
	background: rgba(34, 197, 94, 0.09);
	border: 1px solid rgba(34, 197, 94, 0.3);
	font-size: 11px;
	color: #4ADE80;
}
.nodal-voice-banner.recording {
	background: rgba(239, 68, 68, 0.09);
	border-color: rgba(239, 68, 68, 0.35);
	color: #FCA5A5;
}
.nodal-voice-banner.speaking {
	background: rgba(56, 189, 248, 0.1);
	border-color: rgba(56, 189, 248, 0.35);
	color: #7DD3FC;
}
.nodal-voice-banner.error {
	background: rgba(245, 158, 11, 0.1);
	border-color: rgba(245, 158, 11, 0.35);
	color: #FCD34D;
}
.nodal-voice-dot {
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: currentColor;
	flex-shrink: 0;
	animation: nodalPulseGlow 1.1s ease-in-out infinite;
}
.nodal-voice-meter {
	width: 34px;
	height: 4px;
	border-radius: 99px;
	background: rgba(255, 255, 255, 0.1);
	overflow: hidden;
	flex-shrink: 0;
}
.nodal-voice-meter-fill {
	height: 100%;
	width: 10%;
	border-radius: 99px;
	background: currentColor;
	transition: width 70ms linear;
}
.nodal-ide-textarea::placeholder {
	color: var(--vscode-input-placeholderForeground, #64748B);
}
.nodal-ide-user-bubble {
	background: var(--vscode-input-background, #131D19);
	border: 1px solid rgba(34,197,94,0.22);
	border-radius: 13px 13px 4px 13px;
	padding: 10px 14px;
	font-size: 14.5px;
	line-height: 1.58;
	color: var(--vscode-input-foreground, var(--vscode-foreground, #F8FAFC));
	white-space: pre-wrap;
	word-break: break-word;
	box-shadow: 0 2px 8px rgba(0,0,0,0.16);
}
.nodal-ide-ai-body {
	font-size: 14.5px;
	line-height: 1.68;
	color: var(--vscode-foreground, #E2E8F0);
	word-break: break-word;
	padding: 2px 2px 2px 10px;
	border-left: 2px solid rgba(34,197,94,0.32);
}
.nodal-md {
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.nodal-md-files {
	display: flex;
	flex-wrap: wrap;
	gap: 5px;
	margin-bottom: 4px;
}
.nodal-md-file-chip {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 2px 8px;
	border-radius: 999px;
	background: rgba(34,197,94,0.1);
	border: 1px solid rgba(34,197,94,0.28);
	color: #86EFAC;
	font-size: 11px;
	font-family: Consolas, "Courier New", monospace;
	line-height: 1.4;
}
.nodal-md-h {
	margin: 9px 0 2px 0;
	font-size: 15.5px;
	font-weight: 600;
	color: #F8FAFC;
	letter-spacing: 0.01em;
}
.nodal-md-p {
	margin: 0;
	line-height: 1.68;
}
.nodal-md-list {
	margin: 3px 0 5px 0;
	padding-left: 20px;
	display: flex;
	flex-direction: column;
	gap: 5px;
}
.nodal-md-list li {
	line-height: 1.62;
}
.nodal-md-code {
	font-family: Consolas, "Courier New", monospace;
	font-size: 13.5px;
	padding: 1px 6px;
	border-radius: 5px;
	background: rgba(148,163,184,0.14);
	color: #A7F3D0;
}
.nodal-md-pre {
	margin: 5px 0;
	padding: 11px 13px;
	border-radius: 8px;
	background: rgba(6,10,16,0.85);
	border: 1px solid rgba(255,255,255,0.08);
	overflow-x: auto;
	font-family: Consolas, "Courier New", monospace;
	font-size: 13.5px;
	line-height: 1.58;
	color: #E2E8F0;
}
.nodal-md-quote {
	padding: 7px 12px;
	border-left: 2px solid rgba(148,163,184,0.35);
	background: rgba(255,255,255,0.03);
	border-radius: 0 6px 6px 0;
	font-size: 14px;
	color: #CBD5E1;
}
.nodal-md-hr {
	border: none;
	border-top: 1px solid rgba(255,255,255,0.08);
	margin: 4px 0;
}
.nodal-md-footer {
	font-size: 11px;
	color: #94A3B8;
	margin-top: 2px;
}
.nodal-review-card {
	margin-top: 6px;
	border-radius: 10px;
	border: 1px solid rgba(148,163,184,0.18);
	background: rgba(15,23,42,0.55);
	padding: 10px 12px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.nodal-review-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	font-size: 11.5px;
	font-weight: 600;
	color: #F8FAFC;
}
.nodal-review-files {
	display: flex;
	flex-wrap: wrap;
	gap: 5px;
}
.nodal-review-file-btn {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 2px 8px;
	border-radius: 6px;
	border: 1px solid rgba(148,163,184,0.2);
	background: rgba(255,255,255,0.03);
	color: #CBD5E1;
	font-family: Consolas, "Courier New", monospace;
	font-size: 11px;
	cursor: pointer;
}
.nodal-review-file-btn:hover {
	border-color: rgba(34,197,94,0.45);
	color: #86EFAC;
}
.nodal-review-actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
}
.nodal-btn-accept {
	border: none;
	border-radius: 7px;
	padding: 4px 11px;
	font-size: 11px;
	font-weight: 600;
	cursor: pointer;
	background: #22C55E;
	color: #06130A;
}
.nodal-btn-accept:hover { background: #16A34A; }
.nodal-btn-reject {
	border: 1px solid rgba(239,68,68,0.45);
	border-radius: 7px;
	padding: 4px 11px;
	font-size: 11px;
	font-weight: 600;
	cursor: pointer;
	background: rgba(239,68,68,0.1);
	color: #FCA5A5;
}
.nodal-btn-reject:hover { background: rgba(239,68,68,0.2); }
.nodal-btn-preview {
	border: 1px solid rgba(148,163,184,0.28);
	border-radius: 7px;
	padding: 4px 10px;
	font-size: 11px;
	font-weight: 500;
	cursor: pointer;
	background: rgba(255,255,255,0.04);
	color: #E2E8F0;
}
.nodal-btn-preview:hover { border-color: rgba(148,163,184,0.5); background: rgba(255,255,255,0.08); }
.nodal-review-diff-box {
	border-radius: 8px;
	border: 1px solid rgba(255,255,255,0.08);
	background: rgba(6,10,16,0.85);
	max-height: 220px;
	overflow: auto;
	padding: 8px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	font-family: Consolas, "Courier New", monospace;
	font-size: 11px;
}
@keyframes nodalRedPulse {
	0% { box-shadow: 0 0 0 0 rgba(239,68,68,0.65); }
	70% { box-shadow: 0 0 0 8px rgba(239,68,68,0); }
	100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
}
.nodal-icon-btn.voice-recording-red {
	background: rgba(239,68,68,0.22) !important;
	border: 1px solid rgba(239,68,68,0.75) !important;
	color: #F87171 !important;
	animation: nodalRedPulse 1.35s infinite;
}
.nodal-call-popup {
	position: fixed;
	right: 26px;
	bottom: 26px;
	width: 290px;
	z-index: 9999;
	border-radius: 16px;
	border: 1px solid rgba(239,68,68,0.38);
	background: rgba(11,16,24,0.96);
	backdrop-filter: blur(16px);
	box-shadow: 0 20px 50px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.05);
	padding: 18px 16px 16px;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	color: #F8FAFC;
}
.nodal-call-orb-wrap {
	width: 72px;
	height: 72px;
	border-radius: 50%;
	display: flex;
	align-items: center;
	justify-content: center;
	background: radial-gradient(circle, rgba(239,68,68,0.28) 0%, rgba(239,68,68,0.06) 65%, transparent 100%);
	position: relative;
}
.nodal-call-orb {
	width: 44px;
	height: 44px;
	border-radius: 50%;
	background: radial-gradient(circle at 35% 35%, #FCA5A5, #EF4444 55%, #991B1B);
	box-shadow: 0 0 24px rgba(239,68,68,0.55);
	transition: transform 90ms ease-out;
}
.nodal-call-orb.speaking {
	background: radial-gradient(circle at 35% 35%, #86EFAC, #22C55E 55%, #166534);
	box-shadow: 0 0 24px rgba(34,197,94,0.55);
}
.nodal-md-link {
	color: #60A5FA;
	text-decoration: none;
	border-bottom: 1px solid rgba(96,165,250,0.35);
	cursor: pointer;
}
.nodal-md-link:hover {
	color: #93C5FD;
	border-bottom-color: #93C5FD;
}
.nodal-md-table-wrap {
	width: 100%;
	overflow-x: auto;
	margin: 6px 0;
	border-radius: 8px;
	border: 1px solid rgba(255,255,255,0.1);
	background: rgba(8,12,18,0.65);
}
.nodal-md-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 14px;
	text-align: left;
}
.nodal-md-table th {
	padding: 7px 10px;
	font-weight: 600;
	color: #F8FAFC;
	background: rgba(255,255,255,0.05);
	border-bottom: 1px solid rgba(255,255,255,0.1);
	white-space: nowrap;
}
.nodal-md-table td {
	padding: 6px 10px;
	color: #CBD5E1;
	border-bottom: 1px solid rgba(255,255,255,0.05);
	vertical-align: top;
}
.nodal-md-table tr:last-child td {
	border-bottom: none;
}
.nodal-md-chart {
	display: flex;
	flex-direction: column;
	gap: 7px;
	padding: 10px 12px;
	border-radius: 8px;
	border: 1px solid rgba(255,255,255,0.09);
	background: rgba(8,12,18,0.7);
	margin: 4px 0;
}
.nodal-md-chart-row {
	display: grid;
	grid-template-columns: minmax(70px, 110px) 1fr auto;
	align-items: center;
	gap: 10px;
	font-size: 11.5px;
}
.nodal-md-chart-label {
	color: #CBD5E1;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.nodal-md-chart-track {
	height: 8px;
	border-radius: 999px;
	background: rgba(255,255,255,0.07);
	overflow: hidden;
}
.nodal-md-chart-bar {
	height: 100%;
	border-radius: 999px;
	background: linear-gradient(90deg, #22C55E, #38BDF8);
}
.nodal-md-chart-val {
	color: #F8FAFC;
	font-family: Consolas, monospace;
	font-size: 11px;
}
.nodal-call-dock {
	width: 100%;
	border-radius: 14px;
	border: 1px solid rgba(255,255,255,0.11);
	background: #111318;
	box-shadow: 0 12px 36px rgba(0,0,0,0.45);
	overflow: hidden;
	margin-bottom: 8px;
}
.nodal-call-dock-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 10px 14px;
	border-bottom: 1px solid rgba(255,255,255,0.07);
}
.nodal-call-dock-body {
	min-height: 116px;
	max-height: 220px;
	overflow-y: auto;
	padding: 14px 16px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	font-size: 12.5px;
	color: #94A3B8;
}
.nodal-call-end-btn {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 5px 13px;
	border-radius: 999px;
	border: none;
	background: #DC3545;
	color: #fff;
	font-size: 12px;
	font-weight: 600;
	cursor: pointer;
}
.nodal-call-end-btn:hover { background: #EF4444; }
.nodal-call-ctrl-btn {
	width: 30px;
	height: 30px;
	border-radius: 50%;
	border: 1px solid rgba(255,255,255,0.1);
	background: rgba(255,255,255,0.06);
	color: #E2E8F0;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	cursor: pointer;
}
.nodal-call-ctrl-btn.muted {
	background: rgba(239,68,68,0.2);
	border-color: rgba(239,68,68,0.5);
	color: #FCA5A5;
}
.nodal-scroll-bottom-btn {
	position: absolute;
	right: 16px;
	bottom: 14px;
	width: 32px;
	height: 32px;
	border-radius: 50%;
	border: 1px solid rgba(255,255,255,0.16);
	background: rgba(15,23,42,0.92);
	color: #E2E8F0;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	cursor: pointer;
	z-index: 45;
	box-shadow: 0 6px 18px rgba(0,0,0,0.45);
	opacity: 0;
	pointer-events: none;
	transform: translateY(6px) scale(0.92);
	transition: opacity 160ms ease, transform 160ms ease, border-color 140ms ease, background 140ms ease;
}
.nodal-scroll-bottom-btn.visible {
	opacity: 1;
	pointer-events: auto;
	transform: translateY(0) scale(1);
}
.nodal-scroll-bottom-btn:hover {
	border-color: rgba(34,197,94,0.6);
	background: rgba(20,30,48,0.98);
	color: #4ADE80;
}
.nodal-pending-bar {
	width: 100%;
	max-width: 720px;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding: 6px 10px;
	border: 1px solid rgba(255,255,255,0.1);
	background: rgba(15,20,28,0.92);
	font-size: 11.5px;
}
.nodal-pending-files-wrap {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
	flex: 1;
	overflow: hidden;
}
.nodal-pending-count {
	color: #94A3B8;
	font-size: 11px;
	white-space: nowrap;
	flex-shrink: 0;
}
.nodal-pending-files {
	display: flex;
	align-items: center;
	gap: 6px;
	overflow-x: auto;
	scrollbar-width: none;
}
.nodal-pending-file {
	border: none;
	border-radius: 0;
	background: transparent;
	color: #CBD5E1;
	font-family: Consolas, "Courier New", monospace;
	font-size: 11px;
	padding: 1px 4px;
	cursor: pointer;
	white-space: nowrap;
}
.nodal-pending-file:hover {
	color: #4ADE80;
	text-decoration: underline;
}
.nodal-pending-actions {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-shrink: 0;
}
.nodal-pending-btn {
	border-radius: 0;
	padding: 4px 12px;
	font-size: 11px;
	font-weight: 600;
	letter-spacing: 0.01em;
	cursor: pointer;
	transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.nodal-pending-btn.undo {
	background: transparent;
	border: 1px solid rgba(255,255,255,0.18);
	color: #CBD5E1;
}
.nodal-pending-btn.undo:hover {
	background: rgba(255,255,255,0.08);
	color: #F8FAFC;
}
.nodal-pending-btn.accept {
	background: #22C55E;
	border: 1px solid #22C55E;
	color: #06130A;
}
.nodal-pending-btn.accept:hover {
	background: #16A34A;
	border-color: #16A34A;
}

.nodal-starter-grid {
	display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; width: 100%; max-width: 680px;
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
	position: fixed; inset: 0; background: rgba(4,7,10,0.68); backdrop-filter: blur(6px);
	display: flex; align-items: center; justify-content: center; z-index: 10010; padding: 20px;
}
.nodal-modal {
	width: 100%; max-width: 1080px; height: 680px; max-height: 90vh;
	background: var(--vscode-editor-background, #181818);
	color: var(--vscode-foreground, #E2E8F0);
	font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
	border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.1));
	border-radius: 11px; display: flex; flex-direction: column;
	overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,0.65);
}
.nodal-set-card {
	background: var(--vscode-editorWidget-background, #1E1E1E);
	border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));
	border-radius: 10px; overflow: hidden;
}
.nodal-set-row {
	display: flex; align-items: center; justify-content: space-between; gap: 20px;
	padding: 16px 20px; border-bottom: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.07));
}
.nodal-set-row:last-child { border-bottom: none; }
.nodal-set-seg {
	display: inline-flex; padding: 3px; border-radius: 7px;
	background: var(--vscode-input-background, #121212);
	border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.1));
	flex-shrink: 0;
}
.nodal-set-seg button {
	border: none; background: transparent; color: var(--vscode-descriptionForeground, #94A3B8);
	padding: 6px 14px; font-size: 13px; font-weight: 500; border-radius: 5px; cursor: pointer;
}
.nodal-set-seg button.active {
	background: var(--vscode-list-activeSelectionBackground, rgba(255,255,255,0.1));
	color: var(--vscode-foreground, #F8FAFC); font-weight: 600;
}
.nodal-set-nav-item {
	display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 12px;
	border: none; border-radius: 7px; background: transparent;
	color: var(--vscode-descriptionForeground, #94A3B8);
	font-size: 13.5px; font-weight: 500; text-align: left; cursor: pointer;
	transition: background 110ms ease, color 110ms ease;
}
.nodal-set-nav-item:hover { background: rgba(255,255,255,0.05); color: var(--vscode-foreground, #F8FAFC); }
.nodal-set-nav-item.active { background: var(--vscode-list-activeSelectionBackground, rgba(255,255,255,0.09)); color: var(--vscode-foreground, #F8FAFC); font-weight: 600; }
#nodalSettingsPane [data-spanel] > div:first-child > div:first-child { font-size: 22px !important; }
#nodalSettingsPane [data-spanel] > div:first-child > div:nth-child(2) { font-size: 13.5px !important; line-height: 1.5; }
#nodalSettingsPane .nodal-set-row > div:first-child > div:first-child { font-size: 14px !important; }
#nodalSettingsPane .nodal-set-row > div:first-child > div:nth-child(2) { font-size: 13px !important; }
#nodalSettingsPane .nodal-pill, #nodalSettingsPane .nodal-btn-green, #nodalSettingsPane .nodal-upgrade-link { font-size: 13px !important; padding: 7px 14px !important; }
#nodalSettingsPane select { font-size: 13px !important; padding: 7px 12px !important; }

/* Completely Opaque Black + Animated Nodal Gradient Signed-Out Splash (zero bleed-through) */
#${SIDEBAR_SPLASH_ID} {
	position: absolute; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center;
	background-color: #070B08;
	background-image: linear-gradient(135deg, #070B08 0%, #0D1E13 38%, #090D0A 68%, #102B1A 100%);
	background-size: 240% 240%;
	animation: nodalBgFlow 12s ease infinite;
	color: #E6EDE8; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
	padding: 24px; overflow: hidden;
}
`;
	doc.head.appendChild(style);
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function loadWorkspaceData(syncFromIde = true): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	try {
		if (syncFromIde) {
			const info = await commandServiceRef.executeCommand<{ name: string; path: string }>('nodal.internal.getWorkspaceInfo');
			if (info?.name) {
				workspaceInfo = info;
				if (info.path) {
					syncWorkspaceProject(info.name, info.path);
				} else if (projects[0] && !projects[0].path) {
					projects[0].name = info.name;
					activeProjectId = projects[0].id;
					activeChatId = projects[0].chats[0]?.id || activeChatId;
				}
			}
		}
		if (!machineHistoryLoaded) {
			machineHistoryLoaded = true;
			const hist = await commandServiceRef.executeCommand<string[]>('nodal.internal.getMachineCommandHistory');
			if (Array.isArray(hist)) {
				const existingSet = new Set(terminalCommands.map(c => c.command));
				for (const cmd of hist) {
					if (!existingSet.has(cmd)) {
						existingSet.add(cmd);
						terminalCommands.push({
							id: `mh_${terminalCommands.length}`,
							command: cmd,
							exitCode: 0,
							time: ''
						});
					}
				}
			}
		}
		const activePath = getActiveProject()?.path || workspaceInfo.path || '';
		const tree = await commandServiceRef.executeCommand<FileTreeNode | null>('nodal.internal.listFileTree', activePath);
		workspaceFileTree = tree ?? null;
		if (overlayVisible) {
			renderOverlay();
		}
		renderIdeAgentPanel();
	} catch {
		// Extension host may still be starting
	}
}

async function fetchTemplateCards(cat?: string, query?: string): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	templatesLoadedOnce = true;
	try {
		const res = await commandServiceRef.executeCommand<TemplateStoreCard[]>(
			'nodal.internal.listTemplates',
			cat ?? templateCategory,
			query ?? templateSearchQuery
		);
		if (Array.isArray(res)) {
			templateCards = res;
			if (overlayVisible) {
				renderOverlay();
			}
		}
	} catch {
		// Ignore
	}
}

async function loadAgentsRulebook(): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	const activePath = getActiveProject()?.path || workspaceInfo.path || '';
	try {
		const res = await commandServiceRef.executeCommand<{ exists: boolean; path: string; content: string }>('nodal.internal.readAgentsRulebook', activePath);
		if (res) {
			rulebookContent = res.content;
			rulebookLoadedFor = activePath;
			rulebookStatus = res.exists ? `Loaded ${res.path}` : 'Using default Nodal Rulebook (not saved to project yet)';
			if (overlayVisible) {
				renderOverlay();
			}
		}
	} catch {
		// Ignore
	}
}

function collectFlatFiles(node: FileTreeNode | null, out: string[] = [], limit = 40): string[] {
	if (!node || out.length >= limit) {
		return out;
	}
	if (node.kind === 'file' && node.path) {
		out.push(node.path);
	}
	for (const ch of node.children ?? []) {
		if (out.length >= limit) {
			break;
		}
		collectFlatFiles(ch, out, limit);
	}
	return out;
}

function pushChatNav(projectId: string, chatId: string): void {
	const cur = chatNavHistory[chatNavIndex];
	if (cur && cur.projectId === projectId && cur.chatId === chatId) {
		return;
	}
	chatNavHistory.splice(chatNavIndex + 1);
	chatNavHistory.push({ projectId, chatId });
	if (chatNavHistory.length > 30) {
		chatNavHistory.shift();
	}
	chatNavIndex = chatNavHistory.length - 1;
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
		renderIdeAgentPanel();
	}
}

function renderFileTreeNodes(node: FileTreeNode, depth: number): string {
	const pad = depth * 11 + 6;
	if (node.kind === 'directory') {
		const isOpen = expandedDirs.has(node.path);
		const childrenHtml = isOpen && node.children
			? node.children.map(ch => renderFileTreeNodes(ch, depth + 1)).join('')
			: '';
		return `
			<div>
				<button class="nodal-nav-btn" style="padding:4px 6px 4px ${pad}px;font-size:11.5px;color:${depth === 0 ? '#F8FAFC' : '#CBD5E1'};font-weight:${depth === 0 ? '600' : '400'};" data-toggledir="${escapeHtml(node.path)}" data-ctxfile="${escapeHtml(node.path)}" data-ctxkind="directory" data-ctxname="${escapeHtml(node.name)}">
					<span style="display:inline-flex;transform:${isOpen ? 'rotate(90deg)' : 'rotate(0deg)'};transition:transform 140ms ease;color:#64748B;">${ICONS.chevron}</span>
					<span style="color:${depth === 0 ? '#4ADE80' : '#94A3B8'};display:inline-flex;">${ICONS.folder}</span>
					<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(node.name)}</span>
				</button>
				${childrenHtml}
			</div>
		`;
	}

	const isSel = selectedPreviewFile?.path === node.path;
	return `
		<button class="nodal-nav-btn" style="padding:4px 6px 4px ${pad + 12}px;font-size:11px;color:${isSel ? '#4ADE80' : '#94A3B8'};background:${isSel ? 'rgba(34,197,94,0.08)' : 'transparent'};" data-previewfile="${escapeHtml(node.path)}" data-ctxfile="${escapeHtml(node.path)}" data-ctxkind="file" data-ctxname="${escapeHtml(node.name)}" title="${escapeHtml(node.path)}">
			<span style="color:#38BDF8;display:inline-flex;">${ICONS.file}</span>
			<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(node.name)}</span>
		</button>
	`;
}

function renderRightDrawerBody(): string {
	if (currentRightTab === 'launcher') {
		const launcherItems: Array<{ id: RightTabId; icon: string; title: string }> = [
			{ id: 'terminal', icon: ICONS.terminal, title: 'Terminal' },
			{ id: 'review', icon: ICONS.review, title: 'Review & Git' },
			{ id: 'files', icon: ICONS.folder, title: 'Files' },
			{ id: 'web', icon: ICONS.web, title: 'Browser & Canvas' },
			{ id: 'templates', icon: ICONS.suggestions, title: 'UI Templates' },
			{ id: 'tasks', icon: ICONS.tasks, title: 'Background Tasks' },
			{ id: 'suggestions', icon: ICONS.suggestions, title: 'Suggestions' }
		];
		return `
			<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px 12px;">
				<div style="width:100%;max-width:240px;display:flex;flex-direction:column;gap:2px;">
					${launcherItems.map(item => `
						<div class="nodal-launcher-item" role="button" tabindex="0" data-rtab="${item.id}">
							<span class="nodal-li-icon">${item.icon}</span>
							<span>${item.title}</span>
						</div>
					`).join('')}
					<div class="nodal-launcher-item" role="button" tabindex="0" data-action="openPluginsMain">
						<span class="nodal-li-icon">${ICONS.plugins}</span>
						<span>Plugins</span>
					</div>
				</div>
			</div>
		`;
	}
	if (currentRightTab === 'terminal') {
		const activeProj = getActiveProject();
		const activePath = activeProj?.path || workspaceInfo.path || workspaceInfo.name;
		// Terminal output & prompt on LEFT, Machine + Session Command History on RIGHT end!
		return `
			<div style="display:flex;height:100%;gap:10px;min-height:0;">
				<div style="flex:1;display:flex;flex-direction:column;gap:8px;min-width:0;">
					<div style="font-family:Consolas,monospace;font-size:11px;color:#4ADE80;padding:4px 8px;border-radius:6px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.22);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(activePath)}">PS ${escapeHtml(activePath)}&gt;</div>
					<div id="nodalTermLog" style="flex:1;background:#06090D;border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:12px;font-family:Consolas,monospace;font-size:12px;color:#CBD5E1;white-space:pre-wrap;overflow-y:auto;line-height:1.5;">${escapeHtml(terminalHistory)}</div>
					<form id="nodalTermForm" style="display:flex;gap:8px;align-items:center;">
						<span style="font-family:Consolas,monospace;font-size:12px;color:#22C55E;">PS&gt;</span>
						<input id="nodalTermInput" type="text" placeholder="Run command in ${escapeHtml(activeProj?.name || 'project')}..." style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-family:Consolas,monospace;font-size:12px;outline:none;" />
						<button type="submit" class="nodal-send-circle" title="Run Command">${ICONS.send}</button>
					</form>
				</div>
				<div style="width:165px;min-width:125px;border-left:1px solid rgba(255,255,255,0.07);padding-left:8px;display:flex;flex-direction:column;gap:4px;overflow-y:auto;">
					<div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;padding:2px 4px 4px;">History (${terminalCommands.length})</div>
					${terminalCommands.length === 0
						? '<div style="font-size:11px;color:#64748B;padding:4px;">Commands run on this computer appear here.</div>'
						: terminalCommands.map(h => `
							<button class="nodal-nav-btn" style="padding:5px 7px;font-size:11px;font-family:Consolas,monospace;gap:6px;" data-rerun="${escapeHtml(h.command)}" title="Re-run: ${escapeHtml(h.command)}">
								<span style="width:6px;height:6px;border-radius:50%;background:${h.exitCode === 0 ? '#22C55E' : '#EF4444'};flex-shrink:0;"></span>
								<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(h.command)}</span>
							</button>
						`).join('')
					}
				</div>
			</div>
		`;
	}

	if (currentRightTab === 'files') {
		// File preview on LEFT, Project Folder & File Tree on RIGHT end!
		return `
			<div style="display:flex;height:100%;gap:10px;min-height:0;">
				<div style="flex:1;display:flex;flex-direction:column;gap:8px;min-width:0;">
					${selectedPreviewFile ? `
						<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
							<span style="font-family:Consolas,monospace;font-size:11.5px;color:#CBD5E1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(selectedPreviewFile.path)}</span>
							<button class="nodal-pill" style="padding:3px 8px;font-size:11px;" data-openfile="${escapeHtml(selectedPreviewFile.path)}">Open in IDE</button>
						</div>
						<pre style="flex:1;margin:0;background:#06090D;border:1px solid rgba(255,255,255,0.07);border-radius:9px;padding:10px;font-family:Consolas,monospace;font-size:11.5px;color:#CBD5E1;overflow:auto;white-space:pre;">${escapeHtml(selectedPreviewFile.content)}</pre>
					` : `
						<div style="margin:auto;text-align:center;color:#64748B;font-size:12px;">Select a file from the project tree on the right to preview or open it.</div>
					`}
				</div>
				<div style="width:205px;min-width:150px;border-left:1px solid rgba(255,255,255,0.07);padding-left:6px;display:flex;flex-direction:column;gap:4px;overflow-y:auto;">
					<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px 6px;border-bottom:1px solid rgba(255,255,255,0.06);">
						<span style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Project Tree</span>
						<button class="nodal-icon-btn" style="width:22px;height:22px;" title="Refresh Files" data-action="refreshFiles">${ICONS.search}</button>
					</div>
					${workspaceFileTree ? renderFileTreeNodes(workspaceFileTree, 0) : '<div style="font-size:11px;color:#64748B;padding:4px;">No folder opened.</div>'}
				</div>
			</div>
		`;
	}

	if (currentRightTab === 'plugins') {
		// Top Agent Mode plugins (Vercel, MongoDB, Cloudinary, Gmail, Google Docs, etc.) FIRST, then Open VSX below!
		return `
			<div style="display:flex;flex-direction:column;gap:14px;">
				<form id="nodalVsxSearchForm" style="display:flex;gap:6px;">
					<input id="nodalVsxSearchInput" type="text" value="${escapeHtml(pluginSearchQuery)}" placeholder="Search Open VSX extensions (e.g. tailwind, python, prisma)..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-size:12px;outline:none;" />
					<button type="submit" class="nodal-pill" title="Search Open VSX">${ICONS.search}</button>
				</form>

				<div>
					${selectedPluginIdx !== null && TOP_AGENT_PLUGINS[selectedPluginIdx] ? (() => {
						const p = TOP_AGENT_PLUGINS[selectedPluginIdx];
						return `
							<div style="display:flex;flex-direction:column;gap:14px;padding:6px 2px;">
								<button class="nodal-pill" style="width:fit-content;padding:3px 10px;font-size:11px;" data-openplugin="-1">\u2190 Back to Plugins</button>
								<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
									<div style="display:flex;align-items:center;gap:12px;min-width:0;">
										<span style="width:44px;height:44px;border-radius:11px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${p.logo}</span>
										<div style="min-width:0;">
											<div style="font-size:16px;font-weight:700;color:#F8FAFC;">${escapeHtml(p.name)}</div>
											<div style="font-size:11.5px;color:#94A3B8;margin-top:2px;">${escapeHtml(p.desc)}</div>
										</div>
									</div>
									<button class="nodal-btn-green" style="width:auto;min-width:84px;padding:6px 14px;font-size:11.5px;flex-shrink:0;white-space:nowrap;${p.active ? 'background:rgba(34,197,94,0.14);color:#4ADE80;border:1px solid rgba(34,197,94,0.4);' : ''}" data-toggleplugin="${selectedPluginIdx}">${p.active ? 'Installed' : 'Add'}</button>
								</div>
								<div style="padding:12px;border-radius:10px;background:#0D131D;border:1px solid rgba(255,255,255,0.08);font-size:11.5px;color:#94A3B8;line-height:1.5;">
									${p.active ? 'Connected and active in Nodal Agent. Tools, skills, and context are ready to run in your workspace.' : 'Click Add to connect this plugin and unlock its tools, skills, and MCP servers inside Nodal Agent.'}
								</div>
								<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.08);font-size:11.5px;">
									<div><div style="color:#64748B;font-size:10px;">Developer</div><div style="color:#E2E8F0;font-weight:600;margin-top:2px;">${escapeHtml(p.name)} / DACdraft</div></div>
									<div><div style="color:#64748B;font-size:10px;">Version</div><div style="color:#E2E8F0;font-weight:600;margin-top:2px;">2.0.0</div></div>
								</div>
							</div>
						`;
					})() : `
					<div style="font-size:10.5px;color:#4ADE80;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px;font-weight:600;">Top Agent Mode Plugins</div>
					<div style="display:flex;flex-direction:column;gap:6px;">
						${TOP_AGENT_PLUGINS.map((p, pIdx) => `
							<div class="nodal-plugin-card" style="cursor:pointer;" data-openplugin="${pIdx}">
								<div style="display:flex;align-items:center;gap:10px;min-width:0;">
									<span style="width:28px;height:28px;border-radius:7px;background:rgba(255,255,255,0.05);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${p.logo}</span>
									<div style="min-width:0;">
										<div style="font-weight:600;font-size:12px;">${escapeHtml(p.name)}</div>
										<div style="font-size:11px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.desc)}</div>
									</div>
								</div>
								<span style="font-size:10.5px;padding:2px 8px;border-radius:99px;${p.active ? 'background:rgba(34,197,94,0.14);color:#4ADE80;' : 'background:rgba(255,255,255,0.06);color:#94A3B8;'}">${p.active ? 'Installed' : '+ Add'}</span>
							</div>
						`).join('')}
					</div>
					`}
				</div>

				<div>
					<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
						<span style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Open VSX Extensions (open-vsx.org)</span>
						<a href="https://open-vsx.org/" target="_blank" rel="noreferrer" style="font-size:11px;color:#4ADE80;text-decoration:none;">Browse Web</a>
					</div>
					${openVsxLoading
						? '<div style="font-size:12px;color:#94A3B8;padding:8px 0;">Searching Open VSX...</div>'
						: openVsxResults.length === 0
							? '<div style="font-size:12px;color:#94A3B8;padding:6px 0;">Search above to browse Open VSX extensions.</div>'
							: `<div style="display:flex;flex-direction:column;gap:6px;">${openVsxResults.map(ext => `
								<div class="nodal-plugin-card">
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
			</div>
		`;
	}

	if (currentRightTab === 'templates') {
		const allCats = [
			'All',
			'Dashboards & CRM',
			'SaaS & Landing',
			'E-Commerce',
			'Fintech & Finance',
			'AI & Dev Tools',
			'Mobile Apps',
			'Portfolio & Studio',
			'Healthcare',
			'Real Estate',
			'Logistics & Fleet',
			'Booking & Services',
			'Food & Hospitality',
			'Education & LMS',
			'Social & Community',
			'Logos & Brand Kits'
		];
		return `
			<div style="display:flex;flex-direction:column;gap:10px;height:100%;">
				<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
					<div style="display:flex;align-items:center;gap:7px;">
						<span style="font-size:12.5px;font-weight:600;color:#F8FAFC;letter-spacing:-0.01em;">UI Shot Feed</span>
						<span style="font-size:9.5px;padding:2px 6px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;font-weight:600;">FREE</span>
					</div>
					<form id="nodalTplSearchForm" style="display:flex;gap:5px;flex:1;max-width:240px;">
						<input id="nodalTplSearchInput" type="text" value="${escapeHtml(templateSearchQuery)}" placeholder="Search UI shots..." style="flex:1;padding:4px 9px;border-radius:7px;border:1px solid rgba(255,255,255,0.1);background:#0A0F16;color:#F1F5F9;font-size:11.5px;outline:none;" />
					</form>
				</div>
				<div style="display:flex;gap:5px;overflow-x:auto;padding-bottom:4px;flex-shrink:0;">
					${allCats.map(c => `
						<button class="nodal-pill" style="white-space:nowrap;padding:3px 9px;font-size:10.5px;${templateCategory === c ? 'border-color:rgba(34,197,94,0.55);background:rgba(34,197,94,0.14);color:#4ADE80;' : 'color:#94A3B8;'}" data-tplcat="${escapeHtml(c)}">${escapeHtml(c === 'All' ? 'All Designs' : c)}</button>
					`).join('')}
				</div>
				<div style="flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:10px;align-content:start;padding-right:2px;">
					${templateCards.length === 0
						? '<div style="grid-column:1/-1;color:#64748B;font-size:12px;padding:18px 0;text-align:center;">No designs found.</div>'
						: templateCards.map(t => `
							<div style="background:#0B1018;border:1px solid rgba(255,255,255,0.08);border-radius:10px;overflow:hidden;display:flex;flex-direction:column;">
								<div style="position:relative;height:126px;background:linear-gradient(135deg,${escapeHtml(t.palette[0] || '#0B0F14')},${escapeHtml(t.palette[1] || '#1E293B')});overflow:hidden;cursor:pointer;" data-previewtpl="${escapeHtml(t.id)}">
									${t.imageUrl ? `<img src="${escapeHtml(t.imageUrl)}" alt="${escapeHtml(t.name)}" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;" />` : ''}
									<span style="position:absolute;top:7px;left:7px;font-size:9.5px;padding:2px 7px;border-radius:99px;background:rgba(8,12,18,0.78);color:#E2E8F0;backdrop-filter:blur(4px);">${escapeHtml(t.category)}</span>
								</div>
								<div style="padding:8px 9px;display:flex;flex-direction:column;gap:6px;">
									<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
										<span style="font-weight:600;font-size:12px;color:#F8FAFC;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</span>
										<button class="nodal-btn-green" style="padding:3px 9px;font-size:10.5px;border-radius:6px;flex-shrink:0;" data-usetpl="${escapeHtml(t.id)}">Use</button>
									</div>
									<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10px;color:#64748B;">
										<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(t.owner)} · ${escapeHtml(t.licence)}</span>
										<span style="display:inline-flex;gap:3px;flex-shrink:0;">
											${(t.palette || []).slice(0, 4).map(c => `<span style="width:10px;height:10px;border-radius:50%;background:${escapeHtml(c)};border:1px solid rgba(255,255,255,0.22);"></span>`).join('')}
										</span>
									</div>
								</div>
							</div>
						`).join('')
					}
				</div>
			</div>
		`;
	}
	if (currentRightTab === 'web') {
		return `
			<div style="display:flex;flex-direction:column;gap:8px;height:100%;">
				<form id="nodalPreviewUrlForm" style="display:flex;gap:6px;align-items:center;">
					<input id="nodalPreviewUrlInput" type="text" value="${escapeHtml(previewUrl)}" placeholder="http://localhost:3000" style="flex:1;padding:6px 9px;border-radius:7px;border:1px solid rgba(255,255,255,0.1);background:#0E141D;color:#F1F5F9;font-size:11.5px;font-family:Consolas,monospace;outline:none;" />
					<button type="submit" class="nodal-pill" style="padding:4px 9px;font-size:11px;">Go</button>
					<button type="button" class="nodal-pill" style="padding:4px 9px;font-size:11px;${canvasInspectMode ? 'border-color:#22C55E;background:rgba(34,197,94,0.15);color:#4ADE80;' : ''}" data-action="toggleCanvasInspect" title="Highlight a UI element to target with Nodal Agent">${canvasInspectMode ? 'Inspect: On' : 'Highlight Element'}</button>
				</form>
				${canvasInspectMode ? `
					<form id="nodalElementTargetForm" style="display:flex;gap:6px;align-items:center;padding:7px 9px;border-radius:8px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.28);">
						<input id="nodalElText" type="text" placeholder="Element text, class, or tag (e.g. Sign Up, hero-cta, nav)..." style="flex:1;padding:5px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.1);background:#090D12;color:#F1F5F9;font-size:11.5px;outline:none;" />
						<button type="submit" class="nodal-pill" style="padding:4px 9px;font-size:11px;border-color:#22C55E;color:#4ADE80;">Pin Element</button>
					</form>
				` : ''}
				<iframe id="nodalCanvasIframe" src="${escapeHtml(previewUrl)}" style="width:100%;flex:1;min-height:360px;border:1px solid rgba(255,255,255,0.08);border-radius:10px;background:#fff;"></iframe>
			</div>
		`;
	}
	if (currentRightTab === 'review') {
		// Review Changes on LEFT (main pane), Git Commit & History in mini RIGHT sidebar (matching Files layout)
		return `
			<div style="display:flex;height:100%;gap:10px;min-height:0;">
				<div style="flex:1;display:flex;flex-direction:column;gap:10px;min-width:0;overflow-y:auto;padding-right:2px;">
					<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
						<span style="font-size:12px;font-weight:600;color:#F8FAFC;">Review Changes (${reviewDiffs.length})</span>
						<div style="display:flex;gap:6px;">
							<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-action="refreshReview">Refresh</button>
							${reviewRunId ? `<button class="nodal-btn-reject" style="padding:3px 9px;font-size:11px;" data-action="undoLastRun">Reject Changes</button>` : ''}
						</div>
					</div>
					${reviewDiffs.length === 0
						? '<div style="margin:auto;text-align:center;color:#64748B;font-size:12px;max-width:300px;line-height:1.5;">No review diffs recorded in this session yet. File changes made by Nodal will appear here to accept, reject, or preview.</div>'
						: `<div style="display:flex;flex-direction:column;gap:10px;">
							${reviewDiffs.map(item => `
								<div style="border:1px solid rgba(255,255,255,0.08);border-radius:9px;overflow:hidden;background:#070B10;">
									<div style="padding:6px 10px;background:rgba(255,255,255,0.03);border-bottom:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:space-between;font-family:Consolas,monospace;font-size:11.5px;">
										<span style="color:#E2E8F0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.path)}</span>
										<span style="font-size:10px;flex-shrink:0;color:${item.existedBefore ? '#38BDF8' : '#4ADE80'};">${item.existedBefore ? 'Modified' : 'Created'}</span>
									</div>
									<pre style="margin:0;padding:8px 10px;font-family:Consolas,monospace;font-size:11px;overflow-x:auto;line-height:1.45;">${item.diff.split('\n').map(line => {
										const color = line.startsWith('+') && !line.startsWith('+++') ? '#4ADE80'
											: line.startsWith('-') && !line.startsWith('---') ? '#F87171'
											: line.startsWith('@@') ? '#38BDF8' : '#94A3B8';
										return `<span style="color:${color};">${escapeHtml(line)}</span>`;
									}).join('\n')}</pre>
								</div>
							`).join('')}
						</div>`
					}
				</div>

				<div style="width:225px;min-width:175px;border-left:1px solid rgba(255,255,255,0.07);padding-left:8px;display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
					<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 2px 6px;border-bottom:1px solid rgba(255,255,255,0.06);gap:4px;">
						<div style="display:flex;align-items:center;gap:5px;min-width:0;">
							<span style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Git</span>
							${gitState.isGitRepo && gitState.branch ? `<span style="font-size:9.5px;padding:1px 6px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;font-family:Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(gitState.branch)}</span>` : ''}
						</div>
						<button class="nodal-icon-btn" style="width:22px;height:22px;" title="Refresh Git" data-action="refreshGit">${ICONS.search}</button>
					</div>
					${gitState.error ? `<div style="font-size:10.5px;color:#FCA5A5;">${escapeHtml(gitState.error)}</div>` : ''}
					${!gitState.isGitRepo && !gitState.loading
						? '<div style="font-size:11px;color:#64748B;padding:2px;">Not a Git repository.</div>'
						: `
						<form id="nodalGitCommitForm" style="display:flex;flex-direction:column;gap:6px;">
							<input id="nodalGitCommitMsg" type="text" value="${escapeHtml(gitCommitMessageDraft)}" placeholder="Commit message..." style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.1);background:#070B10;color:#F1F5F9;font-size:11px;outline:none;" />
							<button type="submit" class="nodal-btn-green" style="width:100%;padding:5px 8px;font-size:11px;" ${gitCommitBusy ? 'disabled' : ''}>${gitCommitBusy ? 'Committing...' : 'Commit Changes'}</button>
							${gitCommitFeedback ? `<div style="font-size:10.5px;color:#4ADE80;">${escapeHtml(gitCommitFeedback)}</div>` : ''}
						</form>

						<div style="display:flex;flex-direction:column;gap:3px;padding-top:4px;border-top:1px solid rgba(255,255,255,0.06);">
							<div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Changes (${gitState.changes.length})</div>
							${gitState.changes.length === 0
								? '<div style="font-size:10.5px;color:#64748B;">Working tree clean.</div>'
								: `<div style="display:flex;flex-direction:column;gap:2px;max-height:130px;overflow-y:auto;">
									${gitState.changes.map(ch => `
										<div style="display:flex;align-items:center;gap:6px;font-family:Consolas,monospace;font-size:10.5px;" title="${escapeHtml(ch.path)}">
											<span style="min-width:16px;color:${ch.status.includes('?') || ch.status.includes('A') ? '#4ADE80' : ch.status.includes('D') ? '#F87171' : '#38BDF8'};font-weight:600;">${escapeHtml(ch.status)}</span>
											<span style="color:#CBD5E1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ch.path)}</span>
										</div>
									`).join('')}
								</div>`
							}
						</div>

						<div style="display:flex;flex-direction:column;gap:4px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.06);flex:1;min-height:0;">
							<div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;">Commits (${gitState.commits.length})</div>
							${gitState.commits.length === 0
								? '<div style="font-size:10.5px;color:#64748B;">No commits yet.</div>'
								: `<div style="display:flex;flex-direction:column;gap:5px;overflow-y:auto;">
									${gitState.commits.map(c => `
										<div style="padding:5px 6px;border-radius:6px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.05);display:flex;flex-direction:column;gap:2px;">
											<div style="font-size:11px;color:#E2E8F0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(c.subject)}">${escapeHtml(c.subject)}</div>
											<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:9.5px;color:#64748B;">
												<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.relativeDate)}</span>
												<span style="font-family:Consolas,monospace;color:#4ADE80;flex-shrink:0;">${escapeHtml(c.shortHash)}</span>
											</div>
										</div>
									`).join('')}
								</div>`
							}
						</div>
						`
					}
				</div>
			</div>
		`;
	}
	if (currentRightTab === 'tasks') {
		const activeChat = getActiveChat();
		const recentRuns = (activeChat?.messages ?? []).filter(m => m.role === 'assistant').slice(-8).reverse();
		return `
			<div style="display:flex;flex-direction:column;gap:10px;height:100%;">
				<div style="display:flex;align-items:center;justify-content:space-between;">
					<span style="font-size:12px;font-weight:600;color:#F8FAFC;">Background Tasks &amp; Runs</span>
					${isChatRunning(activeChatId) ? '<button class="nodal-pill" style="padding:3px 9px;font-size:11px;border-color:rgba(239,68,68,0.45);color:#FCA5A5;" data-action="cancelTurn">Stop Active Run</button>' : ''}
				</div>
				${recentRuns.length === 0 && terminalCommands.length === 0
					? '<div style="color:#94A3B8;font-size:12px;">No agent runs or terminal tasks recorded yet.</div>'
					: `<div style="display:flex;flex-direction:column;gap:6px;overflow-y:auto;">
						${recentRuns.map(r => `
							<div style="padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.08);background:#0D131B;display:flex;align-items:center;justify-content:space-between;gap:8px;">
								<div style="min-width:0;">
									<div style="font-size:12px;font-weight:600;color:#E2E8F0;display:flex;align-items:center;gap:6px;">
										<span style="width:7px;height:7px;border-radius:50%;background:${r.streaming ? '#F59E0B' : r.error ? '#EF4444' : '#22C55E'};"></span>
										<span>${r.streaming ? 'Agent Running...' : r.error ? 'Agent Error' : 'Agent Run Completed'}</span>
									</div>
									<div style="font-size:11px;color:#94A3B8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml((r.narration?.[r.narration.length - 1]) || r.text.slice(0, 60) || 'Turn recorded')}</div>
								</div>
								<span style="font-size:10px;color:#64748B;">${escapeHtml(r.time)}</span>
							</div>
						`).join('')}
						${terminalCommands.slice(0, 6).map(t => `
							<div style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.06);background:#090E14;display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:Consolas,monospace;font-size:11px;">
								<span style="color:#CBD5E1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">$ ${escapeHtml(t.command)}</span>
								<button class="nodal-pill" style="padding:2px 7px;font-size:10px;" data-rerun="${escapeHtml(t.command)}">Re-run</button>
							</div>
						`).join('')}
					</div>`
				}
			</div>
		`;
	}
	return `<div style="display:flex;flex-direction:column;gap:8px;">${STARTER_CARDS.map((c, idx) => `
		<button class="nodal-starter-card" data-starter="${idx}">
			<div style="font-weight:600;font-size:12.5px;">${escapeHtml(c.title)}</div>
			<div style="font-size:11.5px;color:#94A3B8;">${escapeHtml(c.desc)}</div>
		</button>
	`).join('')}</div>`;
}

function formatWorkedDuration(ms: number | undefined): string {
	const totalSec = Math.max(1, Math.round((ms ?? 1000) / 1000));
	if (totalSec < 60) {
		return `${totalSec}s`;
	}
	const mins = Math.floor(totalSec / 60);
	const secs = totalSec % 60;
	return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatStepLabelHtml(title: string): string {
	const m = title.match(/^(Created|Edited|Deleted)\s+(.+?)(?:\s+\(\+(\d+)\s+-(\d+)\))?$/);
	if (m) {
		const [, verb, filePath, added, removed] = m;
		const diffHtml = (added || removed)
			? ` <span style="color:#4ADE80;font-family:Consolas,monospace;font-size:11px;">+${added}</span> <span style="color:#F87171;font-family:Consolas,monospace;font-size:11px;">-${removed}</span>`
			: '';
		return `<span style="color:#94A3B8;">${escapeHtml(verb)}</span> <code class="nodal-md-code" style="font-size:11.5px;">${escapeHtml(filePath)}</code>${diffHtml}`;
	}
	return escapeHtml(title);
}

function renderWorkingDetailsInner(m: ChatMessage, isIde: boolean): string {
	const planSteps = m.planSteps ?? [];
	const actions = m.narration ?? [];
	if (planSteps.length === 0 && actions.length === 0) {
		return '';
	}

	const fontSize = isIde ? '12px' : '12.5px';
	const borderColor = isIde ? 'var(--vscode-panel-border, rgba(255,255,255,0.1))' : 'rgba(255,255,255,0.09)';
	const fgActive = isIde ? 'var(--vscode-foreground, #F8FAFC)' : '#F8FAFC';
	const togglePlanAttr = isIde ? 'data-idetoggleplan' : 'data-toggleplan';
	const toggleWorkAttr = isIde ? 'data-idetogglework' : 'data-togglework';
	const elapsedMs = m.durationMs ?? (m.startedAt ? Date.now() - m.startedAt : 1000);

	// 1. Live Checklist Plan Card (Antigravity-style: ticks on done, spinner on in_progress)
	let checklistHtml = '';
	if (planSteps.length > 0) {
		const doneCount = planSteps.filter(s => s.status === 'done').length;
		const hasActive = Boolean(m.streaming && planSteps.some(s => s.status === 'in_progress'));
		const allDone = doneCount === planSteps.length && !m.streaming;
		const planCollapsed = m.planCollapsed !== undefined ? m.planCollapsed : false;
		const progressLabel = allDone ? `${doneCount}/${planSteps.length} done` : `${doneCount}/${planSteps.length}`;

		checklistHtml = `
			<div style="border:1px solid ${borderColor};background:rgba(255,255,255,0.02);border-radius:8px;padding:7px 10px;display:flex;flex-direction:column;gap:6px;">
				<button ${togglePlanAttr}="${escapeHtml(m.id)}" title="${planCollapsed ? 'Show checklist' : 'Hide checklist'}" style="border:none;background:transparent;padding:0;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;font-size:${fontSize};color:${fgActive};width:100%;text-align:left;">
					<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;">
						${hasActive
							? '<span class="nodal-spinner" style="width:12px;height:12px;flex-shrink:0;"></span>'
							: allDone
								? '<span style="color:#4ADE80;font-size:12px;font-weight:700;flex-shrink:0;">\u2713</span>'
								: '<span style="width:7px;height:7px;border-radius:50%;background:#60A5FA;flex-shrink:0;"></span>'
						}
						<span style="font-weight:600;letter-spacing:0.01em;">Plan</span>
						<span style="color:#94A3B8;font-size:11px;padding:1px 6px;border-radius:999px;background:rgba(255,255,255,0.05);">${escapeHtml(progressLabel)}</span>
					</span>
					<span style="display:inline-flex;color:#64748B;transform:${planCollapsed ? 'rotate(0deg)' : 'rotate(90deg)'};transition:transform 150ms ease;flex-shrink:0;">${ICONS.chevron}</span>
				</button>
				${!planCollapsed ? `
					<div style="display:flex;flex-direction:column;gap:5px;padding-top:2px;">
						${planSteps.map(step => {
							const isDone = step.status === 'done';
							const isActive = step.status === 'in_progress';
							const isFailed = step.status === 'failed';
							const icon = isDone
								? '<span style="color:#4ADE80;font-size:11.5px;font-weight:700;width:14px;text-align:center;flex-shrink:0;">\u2713</span>'
								: isActive
									? '<span class="nodal-spinner" style="width:12px;height:12px;margin:0 1px;flex-shrink:0;"></span>'
									: isFailed
										? '<span style="color:#F87171;font-size:11.5px;font-weight:700;width:14px;text-align:center;flex-shrink:0;">\u2715</span>'
										: '<span style="width:11px;height:11px;margin:0 1.5px;border-radius:50%;border:1.5px solid rgba(148,163,184,0.38);display:inline-block;flex-shrink:0;"></span>';
							const textColor = isActive ? fgActive : isFailed ? '#FCA5A5' : isDone ? '#94A3B8' : '#64748B';
							return `
								<div style="display:flex;align-items:center;gap:8px;font-size:${fontSize};line-height:1.4;color:${textColor};">
									${icon}
									<span style="font-weight:${isActive ? '500' : '400'};">${escapeHtml(step.title)}</span>
								</div>
							`;
						}).join('')}
					</div>
				` : ''}
			</div>
		`;
	}

	// 2. Collapsible Working Details Dropdown (files, commands, tool actions)
	let workHtml = '';
	if (actions.length > 0) {
		const isDone = !m.streaming;
		const workCollapsed = m.workCollapsed !== undefined ? m.workCollapsed : true;
		const latestAction = actions[actions.length - 1];
		const headerText = isDone
			? `Worked for ${formatWorkedDuration(elapsedMs)}`
			: (workCollapsed ? latestAction : 'Working');
		const countMeta = `${actions.length} action${actions.length === 1 ? '' : 's'}`;
		const diffMeta = (isDone && ((m.linesAdded ?? 0) > 0 || (m.linesRemoved ?? 0) > 0))
			? ` <span style="color:#4ADE80;font-family:Consolas,monospace;font-size:11px;">+${m.linesAdded ?? 0}</span> <span style="color:#F87171;font-family:Consolas,monospace;font-size:11px;">-${m.linesRemoved ?? 0}</span>`
			: '';

		workHtml = `
			<div style="display:flex;flex-direction:column;gap:4px;">
				<button ${toggleWorkAttr}="${escapeHtml(m.id)}" title="${workCollapsed ? 'Show working details' : 'Hide working details'}" style="border:none;background:transparent;padding:2px 0;display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:${fontSize};color:${isDone ? '#94A3B8' : '#E2E8F0'};width:fit-content;max-width:100%;">
					${isDone
						? ''
						: '<span class="nodal-spinner" style="width:12px;height:12px;flex-shrink:0;"></span>'
					}
					<span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(headerText)}</span>
					<span style="color:#64748B;font-size:11.5px;flex-shrink:0;">· ${escapeHtml(countMeta)}</span>${diffMeta}
					<span style="display:inline-flex;color:#64748B;transform:${workCollapsed ? 'rotate(0deg)' : 'rotate(90deg)'};transition:transform 150ms ease;flex-shrink:0;">${ICONS.chevron}</span>
				</button>
				${!workCollapsed ? `
					<div style="margin-left:5px;padding-left:12px;border-left:1.5px solid ${borderColor};display:flex;flex-direction:column;gap:5px;padding-top:2px;padding-bottom:4px;">
						${actions.map((act, idx) => {
							const activeRow = Boolean(m.streaming && idx === actions.length - 1);
							return `
								<div style="display:flex;align-items:center;gap:7px;font-size:${fontSize};line-height:1.4;color:${activeRow ? fgActive : '#94A3B8'};">
									${activeRow
										? '<span class="nodal-spinner" style="width:12px;height:12px;flex-shrink:0;"></span>'
										: '<span style="color:#4ADE80;font-size:11px;font-weight:700;width:13px;text-align:center;flex-shrink:0;">\u2713</span>'
									}
									<span style="font-weight:${activeRow ? '500' : '400'};">${formatStepLabelHtml(act)}</span>
								</div>
							`;
						}).join('')}
					</div>
				` : ''}
			</div>
		`;
	}

	return `${checklistHtml}${workHtml}`;
}

function renderWorkingDetails(m: ChatMessage, isIde: boolean): string {
	const inner = renderWorkingDetailsInner(m, isIde);
	const domId = `${isIde ? 'nodal-ide-work' : 'nodal-am-work'}-${escapeHtml(m.id)}`;
	if (!inner) {
		return `<div id="${domId}" style="display:none;"></div>`;
	}
	return `<div id="${domId}" style="display:flex;flex-direction:column;gap:6px;margin-bottom:4px;">${inner}</div>`;
}

function bindWorkingDetailsToggles(container: HTMLElement, isIde: boolean): void {
	const planAttr = isIde ? 'data-idetoggleplan' : 'data-toggleplan';
	const workAttr = isIde ? 'data-idetogglework' : 'data-togglework';
	container.querySelectorAll<HTMLElement>(`[${planAttr}]`).forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const mid = el.getAttribute(planAttr);
			const msg = getActiveChat()?.messages?.find(m => m.id === mid);
			if (msg) {
				const cur = msg.planCollapsed !== undefined ? msg.planCollapsed : false;
				msg.planCollapsed = !cur;
				patchWorkingDetailsInPlace(msg);
			}
		};
	});
	container.querySelectorAll<HTMLElement>(`[${workAttr}]`).forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const mid = el.getAttribute(workAttr);
			const msg = getActiveChat()?.messages?.find(m => m.id === mid);
			if (msg) {
				const cur = msg.workCollapsed !== undefined ? msg.workCollapsed : true;
				msg.workCollapsed = !cur;
				patchWorkingDetailsInPlace(msg);
			}
		};
	});
}

function patchWorkingDetailsInPlace(msg: ChatMessage): boolean {
	const doc = globalThis.document;
	if (!doc) {
		return false;
	}
	let patchedAny = false;
	for (const isIde of [false, true]) {
		const el = doc.getElementById(`${isIde ? 'nodal-ide-work' : 'nodal-am-work'}-${msg.id}`);
		if (!el) {
			continue;
		}
		const inner = renderWorkingDetailsInner(msg, isIde);
		if (!inner) {
			el.style.display = 'none';
			setSafeHtml(el, '');
		} else {
			el.style.display = 'flex';
			el.style.flexDirection = 'column';
			el.style.gap = '6px';
			el.style.marginBottom = '4px';
			setSafeHtml(el, inner);
			bindWorkingDetailsToggles(el, isIde);
		}
		patchedAny = true;
	}
	return patchedAny;
}

function renderTopMenubar(): string {
	const dropdownHtml = openTopMenu === 'workspace' ? `
		<div class="nodal-menu-dropdown" style="left:10px;">
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="createProject">New Project...</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="openFolder">Open Project Folder...</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="newChat">New Conversation</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="commandPalette">Command Palette...</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="openSettings">Nodal Settings</button>
			<div style="height:1px;background:rgba(255,255,255,0.08);margin:4px 0;"></div>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="openProjectState">Open state.json</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="openProjectHandoff">Open handoff.md</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="resumeProjectMemory">Where We Left Off</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;color:#FCA5A5;" data-action="resetProjectMemory">Start Fresh (Reset State)</button>
		</div>
	` : openTopMenu === 'view' ? `
		<div class="nodal-menu-dropdown" style="left:92px;">
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="toggleLeft">${leftRailOpen ? 'Hide Left Sidebar' : 'Show Left Sidebar'}</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="toggleRightDrawer">${rightDrawerOpen ? 'Hide Right Panel' : 'Show Right Panel'}</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-rtab="terminal">Terminal</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-rtab="files">Files Explorer</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-rtab="plugins">Plugins (Open VSX)</button>
		</div>
	` : openTopMenu === 'window' ? `
		<div class="nodal-menu-dropdown" style="left:142px;">
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="close">Switch to IDE Mode</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="resetSizes">Reset Panel Sizes</button>
			<button class="nodal-nav-btn" style="padding:6px 9px;font-size:12px;" data-action="reloadWindow">Reload Window</button>
		</div>
	` : '';

	return `
		<div class="nodal-top-menubar">
			<span style="width:18px;height:18px;display:inline-flex;margin-right:5px;">${renderNodalLogo(18)}</span>
			<button class="nodal-menu-trigger ${openTopMenu === 'workspace' ? 'open' : ''}" data-topmenu="workspace">Workspace</button>
			<button class="nodal-menu-trigger ${openTopMenu === 'view' ? 'open' : ''}" data-topmenu="view">View</button>
			<button class="nodal-menu-trigger ${openTopMenu === 'window' ? 'open' : ''}" data-topmenu="window">Window</button>
			${dropdownHtml}
		</div>
	`;
}

function renderTemplatePreviewModal(): string {
	if (!previewTemplate) {
		return '';
	}
	const t = previewTemplate;
	return `
		<div class="nodal-modal-bg" data-action="closeTemplatePreview">
			<div class="nodal-modal" style="max-width:760px;height:auto;max-height:88vh;" data-stopprop="1">
				<div style="padding:11px 16px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;gap:12px;">
					<div style="display:flex;align-items:center;gap:10px;min-width:0;">
						<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-action="closeTemplatePreview">Back</button>
						<span style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(t.name)}</span>
						<span style="font-size:10px;padding:2px 7px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;flex-shrink:0;">${escapeHtml(t.licence)}</span>
					</div>
					<button class="nodal-btn-green" style="padding:6px 14px;font-size:12px;flex-shrink:0;" data-action="buildCustomTemplate">Use This Look</button>
				</div>
				<div style="padding:16px;display:flex;flex-direction:column;gap:14px;overflow-y:auto;">
					<div style="border-radius:10px;overflow:hidden;background:#06090E;border:1px solid rgba(255,255,255,0.1);display:flex;align-items:center;justify-content:center;max-height:380px;">
						${t.imageUrl
							? `<img src="${escapeHtml(t.imageUrl)}" alt="${escapeHtml(t.name)}" style="width:100%;max-height:380px;object-fit:contain;display:block;" />`
							: `<div style="width:100%;height:260px;background:linear-gradient(135deg,${escapeHtml(customTplPrimary)},${escapeHtml(customTplAccent)});"></div>`
						}
					</div>
					<div style="display:grid;grid-template-columns:1.2fr 1fr;gap:12px;align-items:center;">
						<div style="display:flex;align-items:center;gap:14px;font-size:11.5px;color:#94A3B8;">
							<span><strong style="color:#E2E8F0;">${escapeHtml(t.owner)}</strong></span>
							<span>${escapeHtml(t.category)}</span>
							<a href="${escapeHtml(t.sourceLink)}" target="_blank" rel="noopener" style="color:#38BDF8;text-decoration:none;">Source</a>
						</div>
						<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">
							<input id="nodalTplPrimary" type="color" value="${escapeHtml(customTplPrimary)}" title="Primary Colour" style="width:28px;height:28px;background:transparent;border:1px solid rgba(255,255,255,0.16);border-radius:6px;cursor:pointer;" />
							<input id="nodalTplAccent" type="color" value="${escapeHtml(customTplAccent)}" title="Accent Colour" style="width:28px;height:28px;background:transparent;border:1px solid rgba(255,255,255,0.16);border-radius:6px;cursor:pointer;" />
							<select id="nodalTplFont" title="Font Family" style="height:28px;background:#090D12;color:#E2E8F0;border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:0 8px;font-size:11.5px;">
								<option value="Inter" ${customTplFont === 'Inter' ? 'selected' : ''}>Inter</option>
								<option value="Plus Jakarta Sans" ${customTplFont === 'Plus Jakarta Sans' ? 'selected' : ''}>Plus Jakarta Sans</option>
								<option value="Space Grotesk" ${customTplFont === 'Space Grotesk' ? 'selected' : ''}>Space Grotesk</option>
								<option value="Syne" ${customTplFont === 'Syne' ? 'selected' : ''}>Syne</option>
							</select>
						</div>
					</div>
				</div>
			</div>
		</div>
	`;
}

function getChatRunState(chatId?: string): ChatRunState {
	if (!chatId) {
		return { status: 'idle', editedFiles: [] };
	}
	return chatRunStates[chatId] ?? { status: 'idle', editedFiles: [] };
}

function isChatRunning(chatId?: string): boolean {
	return getChatRunState(chatId).status !== 'idle';
}

function renderChatStatusBadge(chatId: string): string {
	const st = getChatRunState(chatId);
	if (st.status === 'thinking') {
		return '<span class="nodal-spinner" title="Agent is thinking and working..."></span>';
	}
	if (st.status === 'running_cmd') {
		return '<span class="nodal-term-running" title="Running terminal command..."><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></span>';
	}
	if (st.status === 'awaiting_approval') {
		return '<span class="nodal-term-approval" title="Waiting for your approval to run command or plan"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="4" width="18" height="16" rx="2"/><polyline points="7 14 10 11 7 8"/><line x1="13" y1="14" x2="17" y2="14"/><circle cx="19" cy="5" r="3" fill="#F59E0B" stroke="none"/></svg></span>';
	}
	return '';
}

function formatChatTranscript(proj: ProjectItem, chat: ChatItem, format: 'md' | 'txt'): string {
	const msgs = chat.messages ?? [];
	if (format === 'txt') {
		const lines = [`${proj.name} \u2014 ${chat.title}`, '='.repeat(48), ''];
		for (const m of msgs) {
			lines.push(`[${m.role === 'user' ? 'USER' : 'NODAL AGENT'}${m.time ? ` · ${m.time}` : ''}]`);
			lines.push(m.text || '');
			lines.push('');
		}
		return lines.join('\n');
	}
	const lines = [`# ${proj.name} \u2014 ${chat.title}`, '', `_Exported from Nodal IDE_`, ''];
	for (const m of msgs) {
		lines.push(`### ${m.role === 'user' ? 'User' : 'Nodal Agent'}${m.time ? ` (${m.time})` : ''}`);
		lines.push('');
		lines.push(m.text || '');
		lines.push('');
	}
	return lines.join('\n');
}

function exportChatDocument(projectId: string, chatId: string, format: 'md' | 'txt' | 'pdf' | 'copy'): void {
	const proj = projects.find(p => p.id === projectId) ?? getActiveProject();
	const chat = proj?.chats.find(c => c.id === chatId) ?? getActiveChat();
	if (!proj || !chat) {
		return;
	}
	const slug = (chat.title || 'conversation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'conversation';
	if (format === 'copy') {
		void globalThis.navigator?.clipboard?.writeText(formatChatTranscript(proj, chat, 'md'));
		return;
	}
	if (format === 'pdf') {
		const win = globalThis.open?.('', '_blank', 'width=860,height=720');
		if (win) {
			const msgs = chat.messages ?? [];
			win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(chat.title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#0F172A;line-height:1.6}h1{font-size:20px;margin-bottom:4px}.meta{color:#64748B;font-size:12px;margin-bottom:24px}.msg{margin-bottom:18px;padding:12px 14px;border-radius:10px;border:1px solid #E2E8F0}.msg.user{background:#F8FAFC}.role{font-size:11px;font-weight:700;text-transform:uppercase;color:#10B981;margin-bottom:6px}.body{white-space:pre-wrap;font-size:13px}</style></head><body><h1>${escapeHtml(proj.name)} \u2014 ${escapeHtml(chat.title)}</h1><div class="meta">Exported from Nodal IDE</div>${msgs.map(m => `<div class="msg ${m.role}"><div class="role">${m.role === 'user' ? 'User' : 'Nodal Agent'}${m.time ? ` · ${escapeHtml(m.time)}` : ''}</div><div class="body">${escapeHtml(m.text || '')}</div></div>`).join('')}</body></html>`);
			win.document.close();
			win.focus();
			win.print();
		}
		return;
	}
	const content = formatChatTranscript(proj, chat, format);
	const mime = format === 'md' ? 'text/markdown' : 'text/plain';
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = globalThis.document.createElement('a');
	a.href = url;
	a.download = `${slug}.${format}`;
	a.click();
	URL.revokeObjectURL(url);
}

function renderChatContextMenu(): string {
	if (projectContextMenu) {
		const p = projects.find(x => x.id === projectContextMenu!.projectId);
		if (!p) {
			return '';
		}
		const left = Math.min(projectContextMenu.x, (globalThis.innerWidth || 1280) - 220);
		const top = Math.min(projectContextMenu.y, (globalThis.innerHeight || 720) - 260);
		return `
			<div class="nodal-chat-ctx-menu" style="position:fixed;left:${left}px;top:${top}px;z-index:2147483647;min-width:208px;background:var(--vscode-menu-background, var(--vscode-editorWidget-background, #0C1118));color:var(--vscode-menu-foreground, var(--vscode-foreground, #E2E8F0));border:1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.14)));border-radius:9px;padding:5px;box-shadow:0 16px 40px rgba(0,0,0,0.42);display:flex;flex-direction:column;gap:2px;" data-stopprop="1">
				<div style="font-size:10px;color:#64748B;padding:3px 8px;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.name)}</div>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="pin:${p.id}">${p.pinned ? 'Unpin Project' : 'Pin Project'}</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="newchat:${p.id}">New Conversation</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="rename:${p.id}">Rename Project</button>
				<div style="border-top:1px solid rgba(255,255,255,0.07);margin:2px 0;"></div>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="copyname:${p.id}">Copy Project Name</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="copypath:${p.id}">Copy Project Path</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxprojact="reveal:${p.id}">Open in File Explorer</button>
				<div style="border-top:1px solid rgba(255,255,255,0.07);margin:2px 0;"></div>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;color:#FCA5A5;" data-ctxprojact="delete:${p.id}">Delete Project</button>
			</div>
		`;
	}
	if (fileContextMenu) {
		const f = fileContextMenu;
		const left = Math.min(f.x, (globalThis.innerWidth || 1280) - 220);
		const top = Math.min(f.y, (globalThis.innerHeight || 720) - 220);
		return `
			<div class="nodal-chat-ctx-menu" style="position:fixed;left:${left}px;top:${top}px;z-index:2147483647;min-width:208px;background:var(--vscode-menu-background, var(--vscode-editorWidget-background, #0C1118));color:var(--vscode-menu-foreground, var(--vscode-foreground, #E2E8F0));border:1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.14)));border-radius:9px;padding:5px;box-shadow:0 16px 40px rgba(0,0,0,0.42);display:flex;flex-direction:column;gap:2px;" data-stopprop="1">
				<div style="font-size:10px;color:#64748B;padding:3px 8px;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(f.name)}</div>
				${f.kind === 'file' ? `<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="open">Open in IDE</button>` : ''}
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="copyrel">Copy Relative Path</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="copyabs">Copy Full Path</button>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="copyname">Copy ${f.kind === 'directory' ? 'Folder' : 'File'} Name</button>
				${f.kind === 'file' ? `<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="copycontent">Copy File Contents</button>` : ''}
				<div style="border-top:1px solid rgba(255,255,255,0.07);margin:2px 0;"></div>
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxfileact="reveal">Open in File Explorer</button>
			</div>
		`;
	}
	if (!chatContextMenu) {
		return '';
	}
	const left = Math.min(chatContextMenu.x, (globalThis.innerWidth || 1280) - 210);
	const top = Math.min(chatContextMenu.y, (globalThis.innerHeight || 720) - 210);
	return `
		<div class="nodal-chat-ctx-menu" style="position:fixed;left:${left}px;top:${top}px;z-index:2147483647;min-width:196px;background:var(--vscode-menu-background, var(--vscode-editorWidget-background, #0C1118));color:var(--vscode-menu-foreground, var(--vscode-foreground, #E2E8F0));border:1px solid var(--vscode-menu-border, var(--vscode-panel-border, rgba(255,255,255,0.14)));border-radius:9px;padding:5px;box-shadow:0 16px 40px rgba(0,0,0,0.42);display:flex;flex-direction:column;gap:2px;" data-stopprop="1">
			${chatContextMenu.selectedText ? `
				<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;color:#4ADE80;" data-ctxexp="copysel">Copy Selected Text</button>
				<div style="border-top:1px solid rgba(255,255,255,0.07);margin:2px 0;"></div>
			` : ''}
			<div style="font-size:10px;color:#64748B;padding:3px 8px;text-transform:uppercase;letter-spacing:0.05em;">Conversation</div>
			<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxexp="copy">Copy Full Transcript</button>
			<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxexp="md">Export as Markdown (.md)</button>
			<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxexp="pdf">Export as PDF (.pdf)</button>
			<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;" data-ctxexp="txt">Export as Text (.txt)</button>
			<div style="border-top:1px solid rgba(255,255,255,0.07);margin:2px 0;"></div>
			<button class="nodal-nav-btn" style="padding:6px 8px;font-size:12px;color:#FCA5A5;" data-ctxexp="delete">Delete Conversation</button>
		</div>
	`;
}

function renderRewindConfirmModal(): string {
	if (!pendingRewind && !pendingUndoRunId) {
		return '';
	}
	if (pendingUndoRunId) {
		return `
			<div class="nodal-modal-bg" style="background:transparent;backdrop-filter:none;" data-action="cancelRewindModal">
				<div class="nodal-modal" style="max-width:420px;height:auto;background:#0C1118;border:1px solid rgba(245,158,11,0.45);box-shadow:0 24px 70px rgba(0,0,0,0.85);" data-stopprop="1">
					<div style="padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;">
						<span style="font-weight:600;font-size:13px;color:#FCA5A5;">Confirm Reject Changes</span>
						<button class="nodal-icon-btn" title="Close" data-action="cancelRewindModal">${ICONS.close}</button>
					</div>
					<div style="padding:16px;display:flex;flex-direction:column;gap:14px;">
						<div style="font-size:12.5px;color:#CBD5E1;line-height:1.5;">Are you sure you want to reject and revert the file changes from this agent run in your local workspace?</div>
						<div style="display:flex;justify-content:flex-end;gap:8px;">
							<button class="nodal-pill" data-action="cancelRewindModal">Cancel</button>
							<button class="nodal-btn-reject" style="padding:6px 14px;font-size:12px;" data-action="confirmUndoRun">Yes, Reject &amp; Revert</button>
						</div>
					</div>
				</div>
			</div>
		`;
	}
	const isPushed = Boolean(pendingRewind?.isPushed);
	const popW = 248;
	const winW = globalThis.innerWidth || 1280;
	const winH = globalThis.innerHeight || 720;
	const rect = pendingRewind?.anchorRect;
	const leftPx = rect
		? Math.max(10, Math.min(rect.right - popW, winW - popW - 10))
		: Math.max(10, Math.round((winW - popW) / 2));
	const topPx = rect
		? Math.max(10, Math.min(rect.bottom + 6, winH - 135))
		: Math.max(10, Math.round((winH - 135) / 2));

	return `
		<div style="position:fixed;inset:0;z-index:2147483646;background:transparent;" data-action="cancelRewindModal">
			<div style="position:fixed;left:${leftPx}px;top:${topPx}px;width:${popW}px;z-index:2147483647;background:var(--vscode-editorWidget-background, var(--vscode-menu-background, #1E1E1E));color:var(--vscode-editorWidget-foreground, var(--vscode-foreground, #CCCCCC));border:1px solid var(--vscode-editorWidget-border, var(--vscode-menu-border, rgba(128,128,128,0.35)));border-radius:6px;padding:10px 12px;box-shadow:0 8px 24px rgba(0,0,0,0.32);display:flex;flex-direction:column;gap:9px;" data-stopprop="1">
				<div style="font-size:12px;line-height:1.45;color:var(--vscode-editorWidget-foreground, var(--vscode-foreground, #CCCCCC));">
					${isPushed
						? 'Already pushed to GitHub. Undo locally and restore prompt?'
						: 'Undo changes from this prompt and restore text to input?'
					}
				</div>
				<div style="display:flex;justify-content:flex-end;gap:6px;">
					<button style="border:1px solid var(--vscode-editorWidget-border, rgba(128,128,128,0.35));border-radius:0;padding:4px 10px;font-size:11px;cursor:pointer;background:var(--vscode-button-secondaryBackground, transparent);color:var(--vscode-button-secondaryForeground, var(--vscode-foreground, #CCCCCC));" data-action="cancelRewindModal">Cancel</button>
					<button style="border:none;border-radius:0;padding:4px 10px;font-size:11px;font-weight:600;cursor:pointer;background:var(--vscode-button-background, #22C55E);color:var(--vscode-button-foreground, #FFFFFF);" data-action="confirmRewindLocal">Undo</button>
				</div>
			</div>
		</div>
	`;
}

function renderNewProjectModal(): string {
	if (!newProjectModalOpen) {
		return '';
	}
	const parentPath = newProjectParentPath || getActiveProject()?.path || workspaceInfo.path || 'C:\\404\\real Projects';
	return `
		<div class="nodal-modal-bg" style="background:transparent;backdrop-filter:none;" data-action="closeNewProjectModal">
			<div class="nodal-modal" style="max-width:500px;height:auto;background:#0C1118;border:1px solid rgba(255,255,255,0.16);box-shadow:0 28px 80px rgba(0,0,0,0.85);" data-stopprop="1">
				<div style="padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;">
					<div style="display:flex;align-items:center;gap:8px;">
						${newProjectSource !== 'choose' ? `<button class="nodal-pill" style="padding:2px 8px;font-size:11px;" data-action="projSourceChoose">Back</button>` : ''}
						<span style="font-weight:600;font-size:13px;">${newProjectSource === 'cloud' ? 'Load from Cloud (GitHub)' : newProjectSource === 'local' ? 'Work with Local Folder' : 'Open or Create Project'}</span>
					</div>
					<button class="nodal-icon-btn" title="Close" data-action="closeNewProjectModal">${ICONS.close}</button>
				</div>
				${newProjectSource === 'choose' ? `
					<div style="padding:18px;display:grid;grid-template-columns:1fr 1fr;gap:12px;">
						<button class="nodal-starter-card" style="padding:16px;gap:8px;" data-action="projSourceCloud">
							<span style="width:32px;height:32px;border-radius:8px;background:rgba(56,189,248,0.12);color:#38BDF8;display:inline-flex;align-items:center;justify-content:center;">
								<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>
							</span>
							<div style="font-weight:600;font-size:13px;color:#F8FAFC;">Load from Cloud</div>
							<div style="font-size:11.5px;color:#94A3B8;line-height:1.4;">Clone or fork a repository directly from GitHub into your workspace.</div>
						</button>
						<button class="nodal-starter-card" style="padding:16px;gap:8px;" data-action="projSourceLocal">
							<span style="width:32px;height:32px;border-radius:8px;background:rgba(34,197,94,0.12);color:#4ADE80;display:inline-flex;align-items:center;justify-content:center;">
								${ICONS.folder}
							</span>
							<div style="font-weight:600;font-size:13px;color:#F8FAFC;">Local Folder</div>
							<div style="font-size:11.5px;color:#94A3B8;line-height:1.4;">Open an existing folder on this PC or create a fresh local project.</div>
						</button>
					</div>
				` : newProjectSource === 'cloud' ? `
					<form id="nodalCloneGithubForm" style="padding:16px;display:flex;flex-direction:column;gap:12px;">
						<label style="display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:#94A3B8;">
							<span>GitHub Repository URL</span>
							<input id="nodalGithubUrlInput" type="text" value="${escapeHtml(newProjectGithubUrl)}" placeholder="https://github.com/username/repo" required style="background:#070B10;color:#F1F5F9;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:8px 10px;font-size:12px;font-family:Consolas,monospace;outline:none;" />
						</label>
						<label style="display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:#94A3B8;">
							<span>Clone Destination Folder</span>
							<div style="display:flex;gap:6px;">
								<input id="nodalCloneParentInput" type="text" value="${escapeHtml(parentPath)}" style="flex:1;background:#070B10;color:#CBD5E1;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:8px 10px;font-size:11.5px;font-family:Consolas,monospace;outline:none;" />
								<button type="button" class="nodal-pill" data-action="browseNewProjectParent">Browse</button>
							</div>
						</label>
						${newProjectError ? `<div style="font-size:11.5px;color:#FCA5A5;">${escapeHtml(newProjectError)}</div>` : ''}
						<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
							<button type="button" class="nodal-pill" data-action="closeNewProjectModal">Cancel</button>
							<button type="submit" class="nodal-btn-green" style="padding:7px 14px;font-size:12px;display:inline-flex;align-items:center;gap:6px;" ${newProjectCloning ? 'disabled' : ''}>
								${newProjectCloning ? '<span class="nodal-spinner" style="border-top-color:#051109;"></span><span>Cloning...</span>' : 'Clone &amp; Open'}
							</button>
						</div>
					</form>
				` : !newProjectShowNameStep ? `
					<div style="padding:18px;display:flex;flex-direction:column;gap:14px;">
						<div style="font-size:12px;color:#94A3B8;">Select an existing folder on your computer \u2014 Nodal automatically uses the folder name as your project name.</div>
						<button type="button" class="nodal-btn-green" style="width:100%;padding:11px 14px;font-size:12.5px;display:inline-flex;align-items:center;justify-content:center;gap:8px;" data-action="openExistingLocalFolder">
							${ICONS.plus}
							<span>Add Folder</span>
						</button>
						<div style="display:flex;align-items:center;justify-content:space-between;padding-top:4px;border-top:1px solid rgba(255,255,255,0.07);">
							<span style="font-size:11.5px;color:#64748B;">Don't have a folder yet?</span>
							<button type="button" class="nodal-pill" style="padding:4px 12px;font-size:11.5px;" data-action="projSkipToCreate">Skip \u2192 Create New Folder</button>
						</div>
					</div>
				` : `
					<form id="nodalNewProjectForm" style="padding:16px;display:flex;flex-direction:column;gap:12px;">
						<label style="display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:#94A3B8;">
							<span>Set Project Name</span>
							<input id="nodalNewProjName" type="text" value="${escapeHtml(newProjectNameDraft)}" placeholder="Enter project name..." required style="background:#070B10;color:#F1F5F9;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:8px 10px;font-size:12.5px;outline:none;" />
						</label>
						<div style="display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:#94A3B8;">
							<span>Parent Location</span>
							<div style="display:flex;gap:6px;align-items:center;">
								<input id="nodalNewProjParent" type="text" value="${escapeHtml(parentPath)}" style="flex:1;background:#070B10;color:#CBD5E1;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:8px 10px;font-size:11.5px;font-family:Consolas,monospace;outline:none;" />
								<button type="button" class="nodal-pill" data-action="browseNewProjectParent">Browse</button>
							</div>
						</div>
						<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
							<button type="button" class="nodal-pill" data-action="projBackToAddFolder">Back</button>
							<button type="submit" class="nodal-btn-green" style="padding:7px 14px;font-size:12px;">Create</button>
						</div>
					</form>
				`}
			</div>
		</div>
	`;
}

function renderSettingsModal(): string {
	if (!settingsModalOpen) {
		return '';
	}
	const planInfo = getPlanUpgradeInfo(authState.plan);
	const displayName = authState.name || authState.email?.split('@')[0] || 'Nodal User';
	const displayEmail = authState.email || 'Not signed in';
	const initials = displayName.slice(0, 1).toUpperCase();
	const totalUsedCredits = (authState.modelUsage ?? []).reduce((acc, u) => acc + (u.creditsUsed || 0), 0);
	const bellIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';

	const renderMemList = (items: OverlayMemoryItem[], scope: 'global' | 'project') => items.length === 0
		? '<div style="font-size:11.5px;color:#64748B;padding:12px 14px;">No items saved yet.</div>'
		: items.map(item => {
			const isEditing = editingMemoryId === item.id;
			return `<div class="nodal-set-row">
				<div style="flex:1;min-width:0;">
					${isEditing
						? `<input id="nodalMemEditInput" type="text" value="${escapeHtml(editingMemoryDraft)}" style="width:100%;background:var(--vscode-input-background,#111);border:1px solid rgba(34,197,94,0.45);color:#F8FAFC;font-size:12px;padding:4px 7px;outline:none;border-radius:5px;" />`
						: `<div style="font-size:12.5px;color:var(--vscode-foreground,#E2E8F0);word-break:break-word;">${escapeHtml(item.text)}</div>`
					}
					<div style="font-size:10.5px;color:var(--vscode-descriptionForeground,#64748B);margin-top:2px;">${escapeHtml(item.status)} · seen ${item.seenCount}x</div>
				</div>
				<div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
					${isEditing
						? `<button class="nodal-pill" style="padding:3px 9px;font-size:11px;border-color:#22C55E;color:#4ADE80;" data-memact="save:${scope}:${escapeHtml(item.id)}">Save</button><button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-memact="cancel:${scope}:${escapeHtml(item.id)}">Cancel</button>`
						: `<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-memact="edit:${scope}:${escapeHtml(item.id)}">Edit</button><button class="nodal-pill" style="padding:3px 9px;font-size:11px;border-color:rgba(239,68,68,0.4);color:#FCA5A5;" data-memact="del:${scope}:${escapeHtml(item.id)}">Delete</button>`
					}
				</div>
			</div>`;
		}).join('');

	const navBtn = (id: SettingsTabId, label: string, icon: string) =>
		`<button class="nodal-set-nav-item ${settingsTab === id ? 'active' : ''}" data-stab="${id}"><span style="display:inline-flex;opacity:0.85;">${icon}</span><span>${label}</span></button>`;

	const panelStyle = (id: SettingsTabId) =>
		`display:${settingsTab === id ? 'flex' : 'none'};flex-direction:column;gap:14px;`;

	return `
		<div class="nodal-modal-bg" data-action="closeSettingsBackdrop">
			<div class="nodal-modal" data-stopprop="1">
				<div style="height:40px;padding:0 14px;border-bottom:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));background:var(--vscode-sideBar-background, #141414);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
					<div style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">
						<span style="display:inline-flex;color:#4ADE80;">${ICONS.settings}</span>
						<span>Nodal Settings</span>
					</div>
					<div style="display:flex;align-items:center;gap:8px;">
						<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-action="openVsSettings">VS Code Settings</button>
						<button class="nodal-icon-btn" title="Close Settings (Esc)" data-action="closeSettings">${ICONS.close}</button>
					</div>
				</div>

				<div style="flex:1;display:flex;min-height:0;">
					<aside style="width:248px;min-width:248px;border-right:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));background:var(--vscode-sideBar-background, #141414);padding:16px 12px 12px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
						<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:12px;">
							<div>
								<div style="font-size:10px;font-weight:600;letter-spacing:0.06em;color:var(--vscode-descriptionForeground,#64748B);text-transform:uppercase;padding:2px 9px 4px;">Preferences</div>
								<div style="display:flex;flex-direction:column;gap:2px;">
									${navBtn('general', 'General', ICONS.settings)}
									${navBtn('themes', 'Appearance', ICONS.suggestions)}
									${navBtn('notifications', 'Notifications', bellIcon)}
								</div>
							</div>
							<div>
								<div style="font-size:10px;font-weight:600;letter-spacing:0.06em;color:var(--vscode-descriptionForeground,#64748B);text-transform:uppercase;padding:2px 9px 4px;">Agent</div>
								<div style="display:flex;flex-direction:column;gap:2px;">
									${navBtn('models', `Models (${MODELS.length})`, ICONS.plugins)}
									${navBtn('usage', 'Usage & Credits', ICONS.review)}
									${navBtn('permissions', 'Permissions', ICONS.shield)}
								</div>
							</div>
							<div>
								<div style="font-size:10px;font-weight:600;letter-spacing:0.06em;color:var(--vscode-descriptionForeground,#64748B);text-transform:uppercase;padding:2px 9px 4px;">Workspace</div>
								<div style="display:flex;flex-direction:column;gap:2px;">
									${navBtn('memory', 'Memory', ICONS.file)}
									${navBtn('rulebook', 'Rulebook (AGENTS.md)', ICONS.folder)}
								</div>
							</div>
						</div>

						<div style="border-top:1px solid var(--vscode-panel-border, rgba(255,255,255,0.08));padding-top:8px;">
							<button class="nodal-set-nav-item ${settingsTab === 'account' ? 'active' : ''}" data-stab="account" style="padding:6px 7px;">
								<span style="width:28px;height:28px;border-radius:50%;background:rgba(34,197,94,0.18);border:1px solid rgba(34,197,94,0.4);color:#4ADE80;font-weight:700;font-size:12px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">${escapeHtml(initials)}</span>
								<span style="min-width:0;flex:1;display:flex;flex-direction:column;">
									<span style="font-size:12px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(displayName)}</span>
									<span style="font-size:10.5px;color:var(--vscode-descriptionForeground,#94A3B8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(displayEmail)}</span>
								</span>
							</button>
						</div>
					</aside>

					<div id="nodalSettingsPane" style="flex:1;padding:30px 36px;overflow-y:auto;font-size:14px;">
						<div data-spanel="general" style="${panelStyle('general')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">General</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Configure your interface layout, chat input, application behavior, and workspace defaults.</div>
							</div>
							<div style="font-size:12.5px;font-weight:600;color:var(--vscode-foreground,#E2E8F0);margin-top:4px;">Input Box</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Queued messages</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Configure when follow-up messages are sent while a turn is running.</div>
									</div>
									<div class="nodal-set-seg">
										<button class="${agentQueueMode === 'queue' ? 'active' : ''}" data-setpref="queueMode:queue">Queue</button>
										<button class="${agentQueueMode === 'immediate' ? 'active' : ''}" data-setpref="queueMode:immediate">Send Immediately</button>
									</div>
								</div>
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Send message</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Choose which key sends a message in the chat composer.</div>
									</div>
									<div class="nodal-set-seg">
										<button class="${agentSendKey === 'enter' ? 'active' : ''}" data-setpref="sendKey:enter">Enter</button>
										<button class="${agentSendKey === 'ctrl+enter' ? 'active' : ''}" data-setpref="sendKey:ctrl+enter">Ctrl+Enter</button>
									</div>
								</div>
							</div>
							<div style="font-size:12.5px;font-weight:600;color:var(--vscode-foreground,#E2E8F0);margin-top:4px;">Window Mode</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Active Workspace Mode</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Switch seamlessly between full-screen Agent Mode and Editor IDE Mode.</div>
									</div>
									<button class="nodal-pill" style="padding:5px 11px;font-size:11.5px;" data-action="close">Switch to Editor IDE</button>
								</div>
							</div>
						</div>

						<div data-spanel="themes" style="${panelStyle('themes')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Appearance</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Synchronized live with Editor IDE color themes and accent styling.</div>
							</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Theme &amp; Accent Color</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Active IDE theme: ${escapeHtml(syncedIdeThemeName)}</div>
									</div>
									<select id="nodalSetScheme" style="background:var(--vscode-input-background,#111);color:var(--vscode-input-foreground,#E2E8F0);border:1px solid var(--vscode-panel-border,rgba(255,255,255,0.12));border-radius:6px;padding:6px 10px;font-size:12px;">
										<option value="emerald-cyber" ${codeColorScheme === 'emerald-cyber' ? 'selected' : ''}>Emerald Cyber (Nodal Dark)</option>
										<option value="ocean-breeze" ${codeColorScheme === 'ocean-breeze' ? 'selected' : ''}>Ocean Breeze (Dark Modern)</option>
										<option value="violet-synth" ${codeColorScheme === 'violet-synth' ? 'selected' : ''}>Violet Synth (Dark+)</option>
										<option value="daylight-clean" ${codeColorScheme === 'daylight-clean' ? 'selected' : ''}>Daylight Clean (Light Modern)</option>
									</select>
								</div>
							</div>
						</div>

						<div data-spanel="notifications" style="${panelStyle('notifications')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Notifications</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Choose when Nodal alerts you during long-running tasks.</div>
							</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Task completion notifications</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Show completion status when an agent run finishes.</div>
									</div>
									<div class="nodal-set-seg">
										<button class="${agentNotifyComplete ? 'active' : ''}" data-setpref="notifyComplete:true">On</button>
										<button class="${!agentNotifyComplete ? 'active' : ''}" data-setpref="notifyComplete:false">Off</button>
									</div>
								</div>
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Approval request alerts</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Highlight immediately when the agent waits for command approval.</div>
									</div>
									<div class="nodal-set-seg">
										<button class="${agentNotifyApproval ? 'active' : ''}" data-setpref="notifyApproval:true">On</button>
										<button class="${!agentNotifyApproval ? 'active' : ''}" data-setpref="notifyApproval:false">Off</button>
									</div>
								</div>
							</div>
						</div>

						<div data-spanel="models" style="${panelStyle('models')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Models</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">All models route through the Nodal Cloud Gateway using your signed-in session. No local API keys required.</div>
							</div>
							<div class="nodal-set-card">
								${MODELS.map(m => {
									const used = authState.modelUsage?.find(u => u.modelId === m.id);
									return `
										<div class="nodal-set-row">
											<div style="display:flex;align-items:center;gap:10px;min-width:0;">
												<span style="display:inline-flex;flex-shrink:0;">${getModelLogo(m.provider)}</span>
												<div style="min-width:0;">
													<div style="font-weight:600;font-size:12.5px;">${escapeHtml(m.label)} <span style="font-size:10.5px;color:var(--vscode-descriptionForeground,#94A3B8);font-weight:400;">${escapeHtml(m.tier)}</span></div>
													<div style="font-size:11px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:1px;">${escapeHtml(m.desc)}</div>
													<div style="font-size:10px;color:#64748B;margin-top:2px;">Usage: ${used ? `${used.creditsUsed} cr (${used.requests} req)` : '0 cr used'}</div>
												</div>
											</div>
											<button class="nodal-pill" style="padding:4px 11px;font-size:11px;flex-shrink:0;${activeModel === m.id ? 'background:#22C55E;color:#071009;border-color:#22C55E;font-weight:600;' : ''}" data-model="${m.id}">${activeModel === m.id ? 'Active' : 'Use'}</button>
										</div>
									`;
								}).join('')}
							</div>
						</div>

						<div data-spanel="usage" style="${panelStyle('usage')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Usage &amp; Credits</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Real-time balance and model consumption synced with Nodal Cloud.</div>
							</div>
							<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
								<div class="nodal-set-card" style="padding:14px 16px;">
									<div style="font-size:11px;color:var(--vscode-descriptionForeground,#94A3B8);text-transform:uppercase;">Credits Left</div>
									<div style="font-size:22px;font-weight:700;color:#4ADE80;margin-top:4px;">${authState.credits ?? 100} cr</div>
								</div>
								<div class="nodal-set-card" style="padding:14px 16px;">
									<div style="font-size:11px;color:var(--vscode-descriptionForeground,#94A3B8);text-transform:uppercase;">Credits Used</div>
									<div style="font-size:22px;font-weight:700;color:#FBBF24;margin-top:4px;">${totalUsedCredits} cr</div>
								</div>
							</div>
							<div class="nodal-set-card">
								${MODELS.map(m => {
									const used = authState.modelUsage?.find(u => u.modelId === m.id);
									return `<div class="nodal-set-row" style="padding:10px 14px;"><span style="display:inline-flex;align-items:center;gap:8px;font-size:12px;">${getModelLogo(m.provider)}<span>${escapeHtml(m.label)}</span></span><span style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);">${used ? `${used.creditsUsed} cr · ${used.requests} req` : '0 cr'}</span></div>`;
								}).join('')}
							</div>
						</div>

						<div data-spanel="permissions" style="${panelStyle('permissions')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Permissions</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Control execution policy and terminal/file approval rules.</div>
							</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Agent Execution Policy</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Decide when Nodal drafts a full plan before editing files.</div>
									</div>
									<select id="nodalSetPolicy" style="background:var(--vscode-input-background,#111);color:var(--vscode-input-foreground,#E2E8F0);border:1px solid var(--vscode-panel-border,rgba(255,255,255,0.12));border-radius:6px;padding:6px 10px;font-size:12px;">
										<option value="default" ${executionPolicy === 'default' ? 'selected' : ''}>Default (Auto-tier)</option>
										<option value="plan_always" ${executionPolicy === 'plan_always' ? 'selected' : ''}>Always Plan First</option>
										<option value="auto_safe" ${executionPolicy === 'auto_safe' ? 'selected' : ''}>Auto-run Small Fixes</option>
									</select>
								</div>
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Command Approval Policy</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Destructive actions (deleting files, git reset) always require confirmation.</div>
									</div>
									<div class="nodal-set-seg">
										<button class="${agentApprovalPolicy === 'risky' ? 'active' : ''}" data-setpref="approvalPolicy:risky">Risky Only</button>
										<button class="${agentApprovalPolicy === 'always' ? 'active' : ''}" data-setpref="approvalPolicy:always">Always Ask</button>
									</div>
								</div>
							</div>
						</div>

						<div data-spanel="memory" style="${panelStyle('memory')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Memory</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Stored locally only (preferences.json &amp; .nodal/memory.json).</div>
							</div>
							<div style="display:flex;align-items:center;justify-content:space-between;">
								<span style="font-size:12px;font-weight:600;">Global Preferences (${overlayMemoryState.global.length})</span>
								<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-memact="clear:global:">Clear Global</button>
							</div>
							<div class="nodal-set-card">${renderMemList(overlayMemoryState.global, 'global')}</div>
							<div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;">
								<span style="font-size:12px;font-weight:600;">Project Memory (${overlayMemoryState.project.length})</span>
								<button class="nodal-pill" style="padding:3px 9px;font-size:11px;" data-memact="clear:project:">Clear Project</button>
							</div>
							<div class="nodal-set-card">${renderMemList(overlayMemoryState.project, 'project')}</div>
						</div>

						<div data-spanel="rulebook" style="${panelStyle('rulebook')}">
							<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
								<div>
									<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Rulebook (AGENTS.md)</div>
									<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">${escapeHtml(rulebookStatus || 'Loaded automatically on every Nodal Agent run.')}</div>
								</div>
								<div style="display:flex;gap:6px;">
									<button class="nodal-pill" style="padding:5px 10px;font-size:11px;" data-action="reloadRulebook">Load / Default</button>
									<button class="nodal-btn-green" style="width:auto;padding:5px 12px;font-size:11.5px;" data-action="saveRulebook">Save AGENTS.md</button>
								</div>
							</div>
							<textarea id="nodalRulebookEditor" style="min-height:300px;background:var(--vscode-input-background,#101418);color:var(--vscode-foreground,#E2E8F0);border:1px solid var(--vscode-panel-border,rgba(255,255,255,0.1));border-radius:8px;padding:12px;font-family:Consolas,monospace;font-size:12px;line-height:1.5;resize:vertical;outline:none;">${escapeHtml(rulebookContent)}</textarea>
						</div>

						<div data-spanel="account" style="${panelStyle('account')}">
							<div>
								<div style="font-size:18px;font-weight:600;color:var(--vscode-foreground,#F8FAFC);">Account</div>
								<div style="font-size:12px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:3px;">Signed-in DACdraft profile, plan tier, and app release status.</div>
							</div>
							<div class="nodal-set-card">
								<div class="nodal-set-row">
									<div style="display:flex;align-items:center;gap:12px;">
										<span style="width:36px;height:36px;border-radius:50%;background:rgba(34,197,94,0.18);border:1px solid rgba(34,197,94,0.4);color:#4ADE80;font-weight:700;font-size:14px;display:inline-flex;align-items:center;justify-content:center;">${escapeHtml(initials)}</span>
										<div>
											<div style="font-weight:600;font-size:13.5px;">${escapeHtml(displayName)} <span style="font-size:10.5px;padding:2px 7px;border-radius:99px;background:rgba(34,197,94,0.14);color:#4ADE80;margin-left:6px;">${escapeHtml(planInfo.currentName)}</span></div>
											<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">${escapeHtml(displayEmail)} (${escapeHtml(authState.provider || 'github')})</div>
										</div>
									</div>
									<button class="nodal-pill" style="border-color:rgba(239,68,68,0.5);color:#FCA5A5;padding:5px 12px;font-size:11.5px;" data-action="signOut">Sign Out</button>
								</div>
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Subscription Plan</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">${escapeHtml(planInfo.subtitle)}</div>
									</div>
									${planInfo.nextSlug ? `<button class="nodal-upgrade-link" data-upgrade="${planInfo.nextSlug}">Upgrade to ${escapeHtml(planInfo.nextName || '')}</button>` : '<span style="font-size:11.5px;color:#4ADE80;font-weight:600;">Active</span>'}
								</div>
								<div class="nodal-set-row">
									<div>
										<div style="font-size:12.5px;font-weight:500;">Nodal IDE Release</div>
										<div style="font-size:11.5px;color:var(--vscode-descriptionForeground,#94A3B8);margin-top:2px;">Version 2.0.0 · Theme: ${escapeHtml(syncedIdeThemeName)}</div>
									</div>
									<button class="nodal-pill" style="padding:5px 11px;font-size:11.5px;" data-action="checkUpdates">Check for Updates</button>
								</div>
							</div>
						</div>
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
		const mountParent = doc.querySelector<HTMLElement>('.monaco-workbench') ?? doc.body;
		mountParent.appendChild(root);
	}

	// Preserve composer draft, cursor, focus, and scroll position across live streaming updates
	const prevAmInput = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
	if (prevAmInput) {
		amInputDraft = prevAmInput.value;
	}
	const amHadFocus = Boolean(prevAmInput && doc.activeElement === prevAmInput);
	const amSelStart = prevAmInput?.selectionStart ?? amInputDraft.length;
	const amSelEnd = prevAmInput?.selectionEnd ?? amInputDraft.length;
	const prevAmThread = root.querySelector<HTMLElement>('#nodalChatThread');
	const prevAmScrollTop = prevAmThread ? prevAmThread.scrollTop : null;
	const amWasNearBottom = prevAmThread
		? (prevAmThread.scrollHeight - prevAmThread.scrollTop - prevAmThread.clientHeight < 56)
		: true;

	if (!authState.signedIn) {
		setSafeHtml(root, `
			<div class="nodal-so-full">
				<div class="nodal-so-halo"></div>
				<div class="nodal-so-center">
					<div style="display:inline-flex;">${renderNodalLogo(54)}</div>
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
		`);
		bindOverlayEvents(root);
		return;
	}

	const tabs: Array<{ id: RightTabId; icon: string; label: string }> = [
		{ id: 'review', icon: ICONS.review, label: 'Review & Git' },
		{ id: 'files', icon: ICONS.folder, label: 'Files' },
		{ id: 'web', icon: ICONS.web, label: 'Web' },
		{ id: 'terminal', icon: ICONS.terminal, label: 'Terminal' },
		{ id: 'templates', icon: ICONS.suggestions, label: 'Templates' },
		{ id: 'suggestions', icon: ICONS.suggestions, label: 'Suggestions' },
		{ id: 'tasks', icon: ICONS.tasks, label: 'Tasks' }
	];

	const overviewPopupHtml = overviewPopupOpen ? `
		<div class="nodal-overview-popup">
			<div style="font-size:10.5px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;padding:3px 8px;">Overview</div>
			<button class="nodal-nav-btn" data-rtab="review">${ICONS.review}<span>Review &amp; Git</span></button>
			<button class="nodal-nav-btn" data-rtab="files">${ICONS.folder}<span>Files</span></button>
			<button class="nodal-nav-btn" data-rtab="terminal">${ICONS.terminal}<span>Terminal</span></button>
			<button class="nodal-nav-btn" data-action="openPluginsMain">${ICONS.plugins}<span>Plugins (Open VSX)</span></button>
			<button class="nodal-nav-btn" data-rtab="templates">${ICONS.suggestions}<span>Template Store</span></button>
			<button class="nodal-nav-btn" data-rtab="web">${ICONS.web}<span>Browser &amp; Canvas</span></button>
			<button class="nodal-nav-btn" data-rtab="suggestions">${ICONS.suggestions}<span>Suggestions</span></button>
			<button class="nodal-nav-btn" data-rtab="tasks">${ICONS.tasks}<span>Background Tasks</span></button>
		</div>
	` : '';

	const filteredProjects = [...projects]
		.sort((a, b) => Number(b.pinned) - Number(a.pinned))
		.filter(p => {
			if (!sidebarSearchQuery.trim()) {
				return true;
			}
			const q = sidebarSearchQuery.toLowerCase();
			return p.name.toLowerCase().includes(q) || p.chats.some(c => c.title.toLowerCase().includes(q));
		});
	const sortedProjects = filteredProjects;

	ensureResponsiveResizeListener();
	const clampedLeft = getClampedLeftWidth();
	const clampedRight = getClampedRightWidth();
	const leftStartCollapsed = (!leftRailOpen && !animateLeftClose) || animateLeftOpen;
	const rightStartCollapsed = (!rightDrawerOpen && !animateRightClose) || animateRightOpen;

	setSafeHtml(root, `
		${renderTopMenubar()}
		<div class="nodal-am-shell">
			<aside id="nodalLeftRail" class="nodal-am-left ${leftStartCollapsed ? 'collapsed' : ''}" style="width:${clampedLeft}px;">
				<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px 6px;">
					<span style="font-weight:600;font-size:13px;">Nodal</span>
					<div style="display:flex;align-items:center;gap:2px;">
						<button class="nodal-icon-btn" title="Back" data-action="navBack" ${chatNavIndex <= 0 ? 'style="opacity:0.35;"' : ''}>${ICONS.back}</button>
						<button class="nodal-icon-btn" title="Forward" data-action="navForward" ${chatNavIndex >= chatNavHistory.length - 1 ? 'style="opacity:0.35;"' : ''}>${ICONS.forward}</button>
						<button class="nodal-icon-btn ${sidebarSearchOpen ? 'active' : ''}" title="Search Projects & Conversations" data-action="toggleSidebarSearch">${ICONS.search}</button>
						<button class="nodal-icon-btn" title="Collapse Sidebar" data-action="toggleLeft">${ICONS.sidebar}</button>
					</div>
				</div>
				${sidebarSearchOpen ? `
					<input id="nodalSidebarSearchInput" type="text" value="${escapeHtml(sidebarSearchQuery)}" placeholder="Filter projects or chats..." style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid rgba(34,197,94,0.35);background:#090D12;color:#F1F5F9;font-size:11.5px;outline:none;margin-bottom:2px;" />
				` : ''}

				<button class="nodal-nav-btn primary" data-action="newChat">${ICONS.plus}<span>New Conversation</span></button>
				<button class="nodal-nav-btn ${mainScreenView === 'plugins' ? 'active' : ''}" style="${mainScreenView === 'plugins' ? 'background:rgba(34,197,94,0.12);color:#F8FAFC;' : ''}" data-action="openPluginsMain">${ICONS.plugins}<span>Plugins &amp; Open VSX</span></button>
				<button class="nodal-nav-btn" data-rtab="suggestions">${ICONS.suggestions}<span>Suggestions</span></button>

				<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 8px 2px;">
					<span style="font-size:10.5px;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;">Projects</span>
					<button class="nodal-icon-btn" style="width:20px;height:20px;" title="Create Project" data-action="createProject">${ICONS.plus}</button>
				</div>

				${lastDeletedChat ? `
					<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 8px;border-radius:7px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);font-size:11px;">
						<span>Conversation deleted</span>
						<button data-action="undoDeleteChat" style="background:transparent;border:none;color:#4ADE80;font-weight:600;cursor:pointer;">Undo</button>
					</div>
				` : ''}

				<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:4px;">
					${sortedProjects.map(p => `
						<div>
							<div class="nodal-proj-row" data-ctxproj="${p.id}" style="${p.id === activeProjectId ? 'background:rgba(34,197,94,0.08);border-radius:7px;' : ''}">
								<button class="nodal-nav-btn" style="padding:6px 6px;flex:1;min-width:0;${p.id === activeProjectId ? 'color:#F8FAFC;' : ''}" data-toggleproj="${p.id}" title="${escapeHtml(p.path || p.name)}">
									<span style="display:inline-flex;transform:${p.expanded ? 'rotate(90deg)' : 'rotate(0deg)'};transition:transform 160ms ease;opacity:0.7;">${ICONS.chevron}</span>
									<span style="display:inline-flex;flex-shrink:0;color:${p.id === activeProjectId ? '#4ADE80' : '#94A3B8'};">${ICONS.folder}</span>
									<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${p.id === activeProjectId ? '600' : '500'};">${escapeHtml(p.name)}</span>
								</button>
								<div class="nodal-proj-actions">
									<button class="nodal-icon-btn" style="width:22px;height:22px;" title="New Conversation in ${escapeHtml(p.name)}" data-newchatproj="${p.id}">${ICONS.plus}</button>
									<button class="nodal-icon-btn" style="width:22px;height:22px;" title="Project Options" data-projmenu="${p.id}">${ICONS.dots}</button>
								</div>
								${openProjectMenuId === p.id ? `
									<div class="nodal-proj-menu">
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;" data-newchatproj="${p.id}">New Conversation</button>
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;" data-projact="pin:${p.id}">${p.pinned ? 'Unpin Project' : 'Pin Project'}</button>
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;" data-projact="copy:${p.id}">Copy Project Name</button>
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;" data-projact="settings:${p.id}">Project Settings</button>
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;" data-projact="reveal:${p.id}">Show in File Explorer</button>
										<button class="nodal-nav-btn" style="padding:5px 8px;font-size:11.5px;color:#FCA5A5;" data-projact="delete:${p.id}">Delete Project</button>
									</div>
								` : ''}
							</div>
							${p.expanded ? `
								<div style="margin-left:16px;padding-left:8px;border-left:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:2px;margin-top:2px;">
									${p.chats.map(c => {
										const isActiveChat = p.id === activeProjectId && c.id === activeChatId;
										const statusBadge = renderChatStatusBadge(c.id);
										return `
										<div class="nodal-chat-row" data-ctxchat="${p.id}:${c.id}" style="${isActiveChat ? 'background:rgba(34,197,94,0.12);' : ''}">
											<button style="display:flex;align-items:center;gap:6px;flex:1;min-width:0;border:none;background:transparent;color:${isActiveChat ? '#F8FAFC' : '#94A3B8'};font-weight:${isActiveChat ? '500' : '400'};font-size:11.5px;cursor:pointer;text-align:left;padding:3px 2px;" data-selectchat="${p.id}:${c.id}">
												${statusBadge}
												<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.title)}</span>
											</button>
											<span class="nodal-chat-age" style="font-size:10px;color:#64748B;">${c.age}</span>
											<div class="nodal-chat-actions" style="gap:4px;">
												<button class="nodal-icon-btn" style="width:26px;height:26px;color:#CBD5E1;background:rgba(255,255,255,0.06);" title="Export Conversation" data-exportchat="${p.id}:${c.id}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
												<button class="nodal-icon-btn" style="width:26px;height:26px;color:#FCA5A5;background:rgba(239,68,68,0.1);" title="Archive / Delete Conversation" data-delchat="${p.id}:${c.id}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></button>
											</div>
										</div>
									`;
									}).join('')}
								</div>
							` : ''}
						</div>
					`).join('')}
				</div>

				<div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:8px;display:flex;flex-direction:column;gap:4px;">
					<button class="nodal-nav-btn" style="justify-content:space-between;${mainScreenView === 'plugins' ? 'background:rgba(34,197,94,0.12);color:#F8FAFC;' : ''}" data-action="openPluginsMain">
						<span style="display:inline-flex;align-items:center;gap:8px;">${ICONS.plugins}<span>Plugins (Open VSX)</span></span>
						<span style="font-size:10.5px;color:#38BDF8;">${TOP_AGENT_PLUGINS.filter(p => p.active).length}</span>
					</button>
					<button class="nodal-nav-btn" style="justify-content:space-between;" data-action="openSettings">
						<span style="display:inline-flex;align-items:center;gap:8px;">${ICONS.settings}<span>Settings</span></span>
						<span style="font-size:10.5px;color:#4ADE80;">${authState.credits ?? 100} cr</span>
					</button>
				</div>
			</aside>
			<div id="nodalLeftResizer" class="nodal-resizer ${leftRailOpen ? '' : 'hidden'}" title="Drag to resize left sidebar"></div>

			<section class="nodal-am-center">
				<header class="nodal-am-header">
					<div style="display:flex;align-items:center;gap:8px;min-width:0;">
						${!leftRailOpen ? `<button class="nodal-icon-btn" title="Show Sidebar" data-action="toggleLeft">${ICONS.sidebar}</button>` : ''}
						<span style="color:#64748B;font-size:12px;">${escapeHtml(getActiveProject()?.name || workspaceInfo.name)}</span>
						<span style="color:#475569;">/</span>
						<span style="font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(getActiveChat()?.title || 'Agent Workspace')}</span>
					</div>
					<div style="display:flex;align-items:center;gap:6px;">
						<button class="nodal-pill" data-action="close" title="Switch back to Editor IDE Mode">${ICONS.ide}<span>Open IDE</span></button>
						<button class="nodal-icon-btn ${overviewPopupOpen ? 'active' : ''}" title="Overview Menu" data-action="toggleOverviewPopup">${ICONS.overview}</button>
						<button class="nodal-icon-btn ${rightDrawerOpen ? 'active' : ''}" title="Toggle Tools Panel" data-action="toggleRightDrawer">${ICONS.rightSidebar}</button>
					</div>
				</header>

				${mainScreenView === 'plugins' ? renderMainPluginsView() : (() => {
					const activeChat = getActiveChat();
					const msgs = activeChat?.messages ?? [];
					const hasMsgs = msgs.length > 0;
					const userPrompts = msgs
						.map((m, idx) => ({ msg: m, idx }))
						.filter(x => x.msg.role === 'user');
					const clampedDot = Math.min(activePromptDotIdx, Math.max(0, userPrompts.length - 1));
					return `
				<div style="flex:1;position:relative;overflow-y:auto;display:flex;flex-direction:column;align-items:center;justify-content:${hasMsgs ? 'flex-end' : 'center'};padding:${hasMsgs ? '16px 24px 20px 34px' : '28px 24px'};gap:${hasMsgs ? '14px' : '22px'};min-height:0;">
					${userPrompts.length > 0 ? `
						<div class="nodal-prompt-rail" title="${userPrompts.length} prompt${userPrompts.length === 1 ? '' : 's'}">
							<span style="font-size:9px;color:#64748B;font-weight:600;margin-bottom:2px;">${userPrompts.length}</span>
							${userPrompts.map((up, pIdx) => `
								<div class="nodal-pdot-wrap">
									<button class="nodal-pdot ${pIdx === clampedDot ? 'active' : ''}" data-jumpprompt="${up.idx}:${pIdx}" aria-label="Jump to prompt ${pIdx + 1}"></button>
									<div class="nodal-pdot-tip">#${pIdx + 1} · ${escapeHtml(up.msg.text.replace(/\s+/g, ' ').slice(0, 56))}</div>
								</div>
							`).join('')}
						</div>
					` : ''}
					${hasMsgs ? `
						<button id="nodalAmScrollBottom" class="nodal-scroll-bottom-btn" style="right:22px;bottom:112px;" title="Scroll to bottom" aria-label="Scroll to bottom">
							<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>
						</button>
						<div id="nodalChatThread" style="width:100%;max-width:720px;flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding-right:4px;">
							${msgs.map((m, idx) => m.role === 'user' ? `
								<div class="nodal-msg-group" data-promptanchor="${idx}" style="align-self:flex-end;max-width:86%;display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
									<div style="background:#131B26;border:1px solid rgba(255,255,255,0.09);border-radius:12px;padding:11px 15px;font-size:15px;line-height:1.58;color:#F8FAFC;white-space:pre-wrap;">${escapeHtml(m.text)}</div>
									<div class="nodal-msg-meta" style="display:flex;align-items:center;gap:6px;">
										<span style="font-size:10px;color:#64748B;">${escapeHtml(m.time || '')}</span>
										<button class="nodal-icon-btn" style="width:24px;height:24px;color:${copiedMsgId === m.id ? '#4ADE80' : '#94A3B8'};border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);" data-copymsg="${escapeHtml(m.id)}" title="${copiedMsgId === m.id ? 'Copied!' : 'Copy'}">
											${copiedMsgId === m.id
												? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>'
												: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
											}
										</button>
										<button class="nodal-icon-btn" style="width:24px;height:24px;color:#FCD34D;border:1px solid rgba(245,158,11,0.28);background:rgba(245,158,11,0.08);" data-rewindmsg="${idx}" title="Undo to this prompt (reverts changes &amp; restores text)">
											<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
										</button>
									</div>
								</div>
							` : `
								<div class="nodal-msg-group" style="align-self:flex-start;width:100%;display:flex;flex-direction:column;gap:8px;">
									${renderWorkingDetails(m, false)}
									<div id="nodal-am-body-${escapeHtml(m.id)}" style="font-size:15px;line-height:1.68;color:${m.error ? '#FCA5A5' : '#E2E8F0'};background:${m.error ? 'rgba(239,68,68,0.08)' : 'transparent'};border:${m.error ? '1px solid rgba(239,68,68,0.28)' : 'none'};border-radius:10px;padding:${m.error ? '10px 12px' : '2px 0'};">${m.text
										? `${m.error ? `<div style="white-space:pre-wrap;">${escapeHtml(m.text)}</div>` : renderAssistantMarkdown(m.text)}${m.streaming ? '<span class="nodal-spinner" style="width:11px;height:11px;margin-left:6px;vertical-align:middle;"></span>' : ''}`
										: (m.streaming ? '<div style="display:inline-flex;align-items:center;gap:10px;"><span class="nodal-spinner" style="width:16px;height:16px;"></span><span class="nodal-loader-dots"><span></span><span></span><span></span></span></div>' : '')
									}</div>
									${!m.streaming && m.text ? `
										<div class="nodal-msg-meta" style="display:flex;align-items:center;gap:6px;">
											<button class="nodal-icon-btn" style="width:24px;height:24px;color:${copiedMsgId === m.id ? '#4ADE80' : '#94A3B8'};border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);" data-copymsg="${escapeHtml(m.id)}" title="${copiedMsgId === m.id ? 'Copied!' : 'Copy AI reply'}">
												${copiedMsgId === m.id
													? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>'
													: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
												}
											</button>
											<span style="font-size:10px;color:#64748B;">${escapeHtml(m.time || '')}</span>
										</div>
									` : ''}
									${(() => {
										const visibleActions = (m.actions ?? []).filter(a => a.command !== 'nodal.undoLastRun');
										return visibleActions.length > 0 ? `
										<div style="display:flex;flex-wrap:wrap;gap:6px;">
											${visibleActions.map((a, idx) => `
												<button class="nodal-pill" style="padding:4px 10px;font-size:11.5px;border-color:rgba(34,197,94,0.45);color:#4ADE80;" data-msgaction="${escapeHtml(m.id)}:${idx}">${escapeHtml(a.title)}</button>
											`).join('')}
										</div>
										` : '';
									})()}
									${renderChangesReviewCard(m)}
								</div>
							`).join('')}
							<div class="nodal-thread-spacer" style="min-height:62vh;flex-shrink:0;pointer-events:none;"></div>
						</div>
					` : `
					<div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
						<h1 style="margin:0;font-size:28px;font-weight:600;letter-spacing:-0.02em;color:#F8FAFC;">What would you like to build?</h1>
						<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;">
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#94A3B8;">This Computer</span>
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#E2E8F0;">${escapeHtml(getActiveProject()?.name || workspaceInfo.name)}</span>
							<span class="nodal-pill" style="font-size:11px;padding:3px 9px;color:#4ADE80;">nodal-v2</span>
						</div>
					</div>
					`}

					${renderPermissionRequestCard(activeChat?.id)}
					${renderSavedMemoryToast('data-action')}
					${renderPendingChangesDock(activeChat)}
					<div class="nodal-composer">
						${modelMenuOpen ? (() => {
							const planInfo = getPlanUpgradeInfo(authState.plan);
							const creditsLeft = authState.credits ?? 100;
							const claudeUsed = (authState.modelUsage ?? []).filter(u => u.modelId.startsWith('claude')).reduce((a, b) => a + b.creditsUsed, 0);
							const geminiUsed = (authState.modelUsage ?? []).filter(u => u.modelId.startsWith('gemini')).reduce((a, b) => a + b.creditsUsed, 0);
							const claudePct = Math.max(0, Math.min(100, Math.round(100 - claudeUsed)));
							const geminiPct = Math.max(0, Math.min(100, Math.round(100 - geminiUsed)));
							return `
							<div class="nodal-model-menu">
								<div style="font-size:10px;color:#64748B;padding:3px 7px 2px;">Agent</div>
								<button class="nodal-nav-btn" style="padding:5px 7px;font-size:11.5px;justify-content:space-between;background:rgba(255,255,255,0.06);" data-pickmodel="nodal">
									<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;">
										<span style="display:inline-flex;flex-shrink:0;">${NODAL_LOGO_SVG}</span>
										<span style="color:#F8FAFC;font-weight:600;white-space:nowrap;">Nodal</span>
										<span style="font-size:10px;color:#4ADE80;">Auto</span>
									</span>
									<span style="font-size:11px;color:#4ADE80;">\u2713</span>
								</button>
								<div style="font-size:10px;color:#64748B;padding:2px 7px 4px;line-height:1.35;">Automatically switches across available providers (Gemini, Groq, Mistral, OpenRouter).</div>
								<div style="border-top:1px solid rgba(255,255,255,0.07);margin:3px 0;"></div>
								<button id="nodalViewUsageBtn" class="nodal-nav-btn" style="padding:5px 7px;font-size:11.5px;justify-content:space-between;color:#CBD5E1;background:${showUsagePreview ? 'rgba(255,255,255,0.06)' : 'transparent'};" data-action="toggleUsagePreview">
									<span style="display:inline-flex;align-items:center;gap:7px;">
										<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
										<span>View Usage</span>
									</span>
									<span style="display:inline-flex;color:#64748B;">${ICONS.chevron}</span>
								</button>
								<div style="border-top:1px solid rgba(255,255,255,0.07);margin:3px 0;"></div>
								<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 7px 3px;">
									<div style="min-width:0;">
										<div style="font-size:11.5px;font-weight:600;color:#F8FAFC;">${escapeHtml(planInfo.currentName)}</div>
										<div style="font-size:10px;color:#64748B;">${escapeHtml(planInfo.subtitle)}</div>
									</div>
									${planInfo.nextSlug
										? `<button class="nodal-upgrade-link" data-upgrade="${planInfo.nextSlug}">Upgrade to ${escapeHtml(planInfo.nextName || '')}</button>`
										: `<span style="font-size:10.5px;color:#4ADE80;">Max</span>`
									}
								</div>
								${showUsagePreview ? `
									<div class="nodal-usage-side-flyout">
										<div style="font-size:10.5px;color:#64748B;">Usage</div>
										<div>
											<div style="font-weight:600;color:#F8FAFC;margin-bottom:4px;">Gemini Models</div>
											<div style="display:flex;justify-content:space-between;color:#94A3B8;font-size:10.5px;">
												<span>Credits quota</span>
												<span style="color:#4ADE80;">${geminiPct}% left</span>
											</div>
										</div>
										<div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:6px;">
											<div style="font-weight:600;color:#F8FAFC;margin-bottom:4px;">Claude Models</div>
											<div style="display:flex;justify-content:space-between;color:#94A3B8;font-size:10.5px;">
												<span>Credits quota</span>
												<span style="color:#4ADE80;">${claudePct}% left</span>
											</div>
										</div>
										<div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:6px;display:flex;justify-content:space-between;color:#94A3B8;font-size:10.5px;">
											<span>Total remaining</span>
											<strong style="color:#E2E8F0;">${creditsLeft} cr</strong>
										</div>
									</div>
								` : ''}
							</div>
						`;
						})() : ''}
						${attachedFiles.length > 0 ? `
							<div style="display:flex;flex-wrap:wrap;gap:5px;">
								${attachedFiles.map(fp => `
									<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:99px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);font-size:11px;color:#4ADE80;font-family:Consolas,monospace;">
										<span>@${escapeHtml(fp)}</span>
										<button style="border:none;background:transparent;color:#94A3B8;cursor:pointer;padding:0;font-size:11px;" data-rmattach="${escapeHtml(fp)}">×</button>
									</span>
								`).join('')}
							</div>
						` : ''}
						${attachMenuOpen ? (() => {
							const flat = collectFlatFiles(workspaceFileTree);
							return `
								<div style="max-height:150px;overflow-y:auto;background:#0C1118;border:1px solid rgba(255,255,255,0.12);border-radius:9px;padding:5px;display:flex;flex-direction:column;gap:2px;">
									<div style="font-size:10px;color:#64748B;padding:2px 6px;">Attach project file context</div>
									${flat.length === 0
										? '<div style="font-size:11px;color:#64748B;padding:4px 6px;">Open a project folder to attach files.</div>'
										: flat.map(fp => `<button class="nodal-nav-btn" style="padding:4px 7px;font-size:11px;font-family:Consolas,monospace;" data-attachfile="${escapeHtml(fp)}">${ICONS.file}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(fp)}</span></button>`).join('')
									}
								</div>
							`;
						})() : ''}
						${highlightedUiElement ? `
							<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 8px;border-radius:7px;background:rgba(56,189,248,0.09);border:1px solid rgba(56,189,248,0.28);font-size:11px;color:#7DD3FC;">
								<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Pinned UI: &lt;${escapeHtml(highlightedUiElement.tagName)}&gt; ${escapeHtml(highlightedUiElement.label || highlightedUiElement.textContent || '')}${highlightedUiElement.sourceFile ? ` · ${escapeHtml(highlightedUiElement.sourceFile)}:${highlightedUiElement.startLine ?? 1}` : ''}</span>
								<button class="nodal-pill" style="padding:1px 6px;font-size:10px;" data-action="clearHighlightedEl">Clear</button>
							</div>
						` : ''}
						${renderVoiceBannerHtml('data-action')}
						<textarea id="nodalAmInput" rows="1" placeholder="Ask anything, @ to mention, / for actions" style="font-size:15px;line-height:1.58;"></textarea>
						<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;width:100%;">
							<div style="display:flex;align-items:center;gap:5px;min-width:0;flex:1;">
								<button class="nodal-icon-btn ${attachMenuOpen ? 'active' : ''}" style="flex-shrink:0;" title="Attach project file context" data-action="toggleAttachMenu">${ICONS.plus}</button>
								<button class="nodal-pill" style="padding:4px 9px;font-size:11.5px;gap:6px;min-width:0;max-width:100%;white-space:nowrap;" data-action="toggleModelMenu">
									<span style="display:inline-flex;flex-shrink:0;">${NODAL_LOGO_SVG}</span>
									<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;">Nodal</span>
									<span style="display:inline-flex;flex-shrink:0;transform:rotate(90deg);opacity:0.65;">${ICONS.chevron}</span>
								</button>
							</div>
							<div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
								<button class="nodal-icon-btn" style="width:32px;height:32px;flex-shrink:0;" title="Execution Permissions" data-action="openSettings">${ICONS.shield}</button>
								<button class="nodal-icon-btn ${voiceMode === 'dictate' ? 'voice-recording-red' : ''}" style="width:32px;height:32px;flex-shrink:0;" title="${voiceMode === 'dictate' ? 'Stop Voice Dictation' : 'Voice Record to Text'}" data-action="voiceDictate">${ICONS.mic}</button>
								<button class="nodal-icon-btn ${voiceMode === 'live' ? 'voice-recording-red' : ''}" style="width:32px;height:32px;flex-shrink:0;" title="${voiceMode === 'live' ? 'End Live Voice Call' : 'Live Voice Call'}" data-action="liveVoice">${ICONS.live}</button>
								${isChatRunning(activeChat?.id)
									? `<button class="nodal-send-circle" style="width:32px;height:32px;flex-shrink:0;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.45);color:#FCA5A5;" title="Stop Agent Run" data-action="cancelTurn"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg></button><button class="nodal-send-circle" style="width:34px;height:34px;flex-shrink:0;" title="Send follow-up to active run" data-action="sendPrompt">${ICONS.send}</button>`
									: `<button class="nodal-send-circle" style="width:34px;height:34px;flex-shrink:0;" title="Send" data-action="sendPrompt">${ICONS.send}</button>`
								}
							</div>
						</div>
					</div>

					${!hasMsgs ? `
					<div class="nodal-starter-grid">
						${STARTER_CARDS.map((c, idx) => `
							<button class="nodal-starter-card" data-starter="${idx}">
								<span style="color:#4ADE80;">${c.icon}</span>
								<div style="font-weight:600;font-size:12.5px;">${escapeHtml(c.title)}</div>
								<div style="font-size:11.5px;color:#94A3B8;line-height:1.4;">${escapeHtml(c.desc)}</div>
							</button>
						`).join('')}
					</div>
					` : ''}
				</div>
				`;
				})()}
				${overviewPopupHtml}
			</section>

			<div id="nodalRightResizer" class="nodal-resizer ${rightDrawerOpen ? '' : 'hidden'}" title="Drag to resize right panel (max 60%)"></div>
			<aside id="nodalRightDrawer" class="nodal-am-right-drawer ${rightStartCollapsed ? 'collapsed' : ''}" style="width:${clampedRight}px;">
				<div class="nodal-am-header" style="padding:0 8px;gap:2px;">
					<div style="display:flex;align-items:center;gap:2px;overflow-x:auto;">
						${tabs.map(t => `
							<button class="nodal-pill" style="padding:4px 7px;font-size:11.5px;border-color:${currentRightTab === t.id ? 'rgba(34,197,94,0.45)' : 'transparent'};background:${currentRightTab === t.id ? 'rgba(34,197,94,0.1)' : 'transparent'};color:${currentRightTab === t.id ? '#4ADE80' : '#94A3B8'};" data-rtab="${t.id}" title="${t.label}">${t.icon}</button>
						`).join('')}
					</div>
					<button class="nodal-icon-btn" title="Close Panel" data-action="toggleRightDrawer">${ICONS.close}</button>
				</div>
				<div style="flex:1;padding:12px;overflow-y:auto;min-height:0;">${rightDrawerOpen ? renderRightDrawerBody() : ''}</div>
			</aside>
		</div>
		${renderSettingsModal()}
		${renderNewProjectModal()}
		${renderTemplatePreviewModal()}
		${renderRewindConfirmModal()}
		${renderChatContextMenu()}
	`);

	if (animateLeftOpen) {
		animateLeftOpen = false;
		const leftEl = root.querySelector<HTMLElement>('#nodalLeftRail');
		if (leftEl) {
			globalThis.requestAnimationFrame(() => {
				globalThis.requestAnimationFrame(() => leftEl.classList.remove('collapsed'));
			});
		}
	}
	if (animateRightOpen) {
		animateRightOpen = false;
		const rightEl = root.querySelector<HTMLElement>('#nodalRightDrawer');
		if (rightEl) {
			globalThis.requestAnimationFrame(() => {
				globalThis.requestAnimationFrame(() => rightEl.classList.remove('collapsed'));
			});
		}
	}
	if (animateLeftClose) {
		animateLeftClose = false;
		const leftEl = root.querySelector<HTMLElement>('#nodalLeftRail');
		if (leftEl) {
			globalThis.requestAnimationFrame(() => {
				globalThis.requestAnimationFrame(() => leftEl.classList.add('collapsed'));
			});
		}
	}
	if (animateRightClose) {
		animateRightClose = false;
		const rightEl = root.querySelector<HTMLElement>('#nodalRightDrawer');
		if (rightEl) {
			globalThis.requestAnimationFrame(() => {
				globalThis.requestAnimationFrame(() => rightEl.classList.add('collapsed'));
			});
		}
	}

	bindOverlayEvents(root);
	bindResizers(root);
	savePersistedUiLayout();

	// Restore composer draft, focus, and caret so live streaming never interrupts typing
	const nextAmInput = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
	if (nextAmInput) {
		if (amInputDraft) {
			nextAmInput.value = amInputDraft;
			nextAmInput.style.height = 'auto';
			nextAmInput.style.height = `${Math.min(nextAmInput.scrollHeight, 84)}px`;
		}
		if (amHadFocus) {
			nextAmInput.focus();
			try {
				nextAmInput.setSelectionRange(amSelStart, amSelEnd);
			} catch {
				// Ignore selection range errors
			}
		}
	}
	const nextAmThread = root.querySelector<HTMLElement>('#nodalChatThread');
	if (nextAmThread) {
		if (pendingScrollToLatestUserPrompt) {
			const anchors = nextAmThread.querySelectorAll<HTMLElement>('[data-promptanchor]');
			const lastAnchor = anchors[anchors.length - 1];
			if (lastAnchor) {
				const threadRect = nextAmThread.getBoundingClientRect();
				const anchorRect = lastAnchor.getBoundingClientRect();
				const desiredTopOffset = Math.min(200, Math.round(nextAmThread.clientHeight * 0.22));
				const targetTop = nextAmThread.scrollTop + (anchorRect.top - threadRect.top) - desiredTopOffset;
				nextAmThread.scrollTop = Math.max(0, targetTop);
			} else {
				nextAmThread.scrollTop = nextAmThread.scrollHeight;
			}
			pendingScrollToLatestUserPrompt = false;
		} else if (prevAmScrollTop !== null) {
			// Keep the reader's current scroll position anchored so streaming text grows downward
			nextAmThread.scrollTop = prevAmScrollTop;
		} else if (amWasNearBottom) {
			nextAmThread.scrollTop = nextAmThread.scrollHeight;
		}
		attachPromptRailScrollSync(root, nextAmThread, 'data-promptanchor', 'data-jumpprompt', 'nodalAmScrollBottom');
	}
}

function bindResizers(root: HTMLElement): void {
	const leftResizer = root.querySelector<HTMLElement>('#nodalLeftResizer');
	const leftPanel = root.querySelector<HTMLElement>('#nodalLeftRail');
	if (leftResizer && leftPanel) {
		leftResizer.onmousedown = (e) => {
			e.preventDefault();
			leftResizer.classList.add('dragging');
			leftPanel.style.transition = 'none';
			const startX = e.clientX;
			const startW = getClampedLeftWidth();
			const onMove = (ev: MouseEvent) => {
				const maxLeft = getMaxLeftWidth();
				const next = Math.min(maxLeft, Math.max(180, startW + (ev.clientX - startX)));
				leftWidth = next;
				leftPanel.style.width = `${next}px`;
			};
			const onUp = () => {
				leftResizer.classList.remove('dragging');
				leftPanel.style.transition = '';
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
			rightPanel.style.transition = 'none';
			const startX = e.clientX;
			const startW = getClampedRightWidth();
			const maxW = getMaxRightWidth();
			const onMove = (ev: MouseEvent) => {
				const next = Math.min(maxW, Math.max(300, startW - (ev.clientX - startX)));
				rightWidth = next;
				rightPanel.style.width = `${next}px`;
				if (leftRailOpen && leftPanel && !isSmallViewport()) {
					const clampedL = getClampedLeftWidth();
					if (leftWidth > clampedL) {
						leftWidth = clampedL;
					}
					leftPanel.style.width = `${clampedL}px`;
				}
			};
			const onUp = () => {
				rightResizer.classList.remove('dragging');
				rightPanel.style.transition = '';
				saveNumber(RIGHT_WIDTH_KEY, rightWidth);
				saveNumber(LEFT_WIDTH_KEY, leftWidth);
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
	const activeProj = getActiveProject();
	const activePath = activeProj?.path || workspaceInfo.path || '';
	terminalHistory += `PS ${activePath || workspaceInfo.name}> ${cmd}\n`;
	renderOverlay();
	const res = await commandServiceRef.executeCommand<{ output: string; exitCode: number }>('nodal.internal.runTerminal', cmd, activePath);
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

function formatVoiceDuration(totalSeconds: number): string {
	const mins = Math.floor(totalSeconds / 60);
	const secs = totalSeconds % 60;
	return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function cleanTextForSpeech(markdown: string): string {
	if (!markdown) {
		return '';
	}
	let text = markdown;
	text = text.replace(/```[\s\S]*?```/g, ' I have included a code snippet in the chat. ');
	text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
	text = text.replace(/https?:\/\/\S+/g, '');
	text = text.replace(/`([^`]+)`/g, '$1');
	text = text.replace(/^#{1,6}\s+/gm, '');
	text = text.replace(/^\s*[-*+]\s+/gm, '');
	text = text.replace(/^\s*\d+\.\s+/gm, '');
	text = text.replace(/^\s*>\s*/gm, '');
	text = text.replace(/[*_~]{1,3}/g, '');
	text = text.replace(/\s+/g, ' ').trim();
	if (text.length > 1400) {
		const cut = text.slice(0, 1400);
		const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
		text = lastStop > 200 ? cut.slice(0, lastStop + 1) : `${cut}...`;
	}
	return text;
}

function getActiveComposerInput(): HTMLTextAreaElement | null {
	const doc = globalThis.document;
	if (!doc) {
		return null;
	}
	if (overlayVisible) {
		return doc.getElementById('nodalAmInput') as HTMLTextAreaElement | null;
	}
	return (doc.getElementById('nodalIdeInput') || doc.getElementById('nodalAmInput')) as HTMLTextAreaElement | null;
}

function resizeComposerInput(input: HTMLTextAreaElement): void {
	const isIde = input.id === 'nodalIdeInput';
	const maxPx = isIde ? 120 : 84;
	const minPx = isIde ? 20 : 22;
	input.style.height = 'auto';
	const natural = input.scrollHeight;
	const clamped = Math.max(minPx, Math.min(natural, maxPx));
	input.style.height = `${clamped}px`;
	if (natural > maxPx) {
		input.style.overflowY = 'auto';
		input.scrollTop = input.scrollHeight;
	} else {
		input.style.overflowY = 'hidden';
	}
}

function renderVoiceUiPreservingDraft(): void {
	const doc = globalThis.document;
	const amVal = (doc?.getElementById('nodalAmInput') as HTMLTextAreaElement | null)?.value ?? '';
	const ideVal = (doc?.getElementById('nodalIdeInput') as HTMLTextAreaElement | null)?.value ?? '';
	const activeId = doc?.activeElement?.id || '';

	if (overlayVisible) {
		renderOverlay();
	}
	renderIdeAgentPanel();

	if (amVal) {
		const amEl = doc?.getElementById('nodalAmInput') as HTMLTextAreaElement | null;
		if (amEl) {
			amEl.value = amVal;
			resizeComposerInput(amEl);
			if (activeId === 'nodalAmInput') {
				amEl.focus();
			}
		}
	}
	if (ideVal) {
		const ideEl = doc?.getElementById('nodalIdeInput') as HTMLTextAreaElement | null;
		if (ideEl) {
			ideEl.value = ideVal;
			resizeComposerInput(ideEl);
			if (activeId === 'nodalIdeInput') {
				ideEl.focus();
			}
		}
	}
}

function updateVoiceStatusDom(): void {
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	const labelText = voiceError || voiceInterim || (
		voiceMode === 'dictate'
			? (voicePhase === 'transcribing'
				? 'Transcribing speech...'
				: `Recording ${formatVoiceDuration(voiceRecordSeconds)} \u2014 click Stop to transcribe into text box`)
			: (voicePhase === 'speaking'
				? 'Speaking reply \u2014 speak or click Interrupt anytime'
				: voicePhase === 'thinking'
					? 'Agent replying \u2014 speak or click Interrupt anytime'
					: voicePhase === 'transcribing'
						? 'Transcribing your voice...'
						: voicePhase === 'recording'
							? `Hearing you (${formatVoiceDuration(voiceRecordSeconds)}) \u2014 pause to send`
							: 'Live Voice ready \u2014 speak anytime')
	);
	const scale = 1 + Math.min(0.32, (voiceLevel / 100) * 0.32);
	const orb = doc.getElementById('nodalCallOrb');
	if (orb) {
		orb.style.transform = `scale(${scale.toFixed(2)})`;
	}
	const callCap = doc.getElementById('nodalCallCaption');
	if (callCap) {
		callCap.textContent = labelText;
	}
	for (const id of ['nodalVoiceInterim', 'nodalIdeVoiceInterim']) {
		const el = doc.getElementById(id);
		if (el) {
			el.textContent = labelText;
		}
	}
	const meterPct = `${Math.max(8, Math.min(100, Math.round(voiceLevel)))}%`;
	for (const id of ['nodalVoiceMeterFill', 'nodalIdeVoiceMeterFill']) {
		const el = doc.getElementById(id);
		if (el) {
			el.style.width = meterPct;
		}
	}
}

function renderVoiceBannerHtml(actionAttr: 'data-action' | 'data-ideact'): string {
	if (voiceMode === 'off' && !voiceError) {
		return '';
	}
	const isOverlay = actionAttr === 'data-action';
	const textId = isOverlay ? 'nodalVoiceInterim' : 'nodalIdeVoiceInterim';

	if (voiceMode === 'off' && voiceError) {
		return `
			<div class="nodal-voice-banner error">
				<span style="display:inline-flex;align-items:center;gap:6px;min-width:0;flex:1;">
					<span id="${textId}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(voiceError)}</span>
				</span>
				<button class="nodal-pill" style="padding:2px 7px;font-size:10.5px;" ${actionAttr}="dismissVoiceError">Dismiss</button>
			</div>
		`;
	}

	// Dictation streams directly into the composer input with a pulsing red mic icon (no banner clutter)
	if (voiceMode === 'dictate') {
		return '';
	}

	// Docked Live Voice Call Panel (matches sleek call UI docked above the composer)
	const canInterrupt = voicePhase === 'speaking' || voicePhase === 'thinking' || isChatRunning(activeChatId);
	const statusLine = voicePhase === 'speaking'
		? 'Nodal is speaking...'
		: voicePhase === 'thinking'
			? 'Nodal is thinking...'
			: voicePhase === 'transcribing'
				? 'Processing your voice...'
				: voicePhase === 'recording'
					? (voiceInterim || `Listening (${formatVoiceDuration(voiceRecordSeconds)})...`)
					: (liveCallMicMuted ? 'Microphone muted' : 'Listening \u2014 speak anytime...');

	const transcriptHtml = liveCallTranscript.length > 0
		? liveCallTranscript.slice(-6).map(t => `
			<div style="display:flex;flex-direction:column;gap:2px;">
				<span style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:${t.role === 'user' ? '#60A5FA' : '#4ADE80'};">${t.role === 'user' ? 'You' : 'Nodal'}</span>
				<div style="color:${t.role === 'user' ? '#E2E8F0' : '#CBD5E1'};line-height:1.45;">${escapeHtml(t.text.slice(0, 320))}${t.text.length > 320 ? '...' : ''}</div>
			</div>
		`).join('')
		: '';

	return `
		<div class="nodal-call-dock">
			<div class="nodal-call-dock-head">
				<div style="display:flex;align-items:center;gap:9px;min-width:0;">
					<span style="display:inline-flex;align-items:center;gap:2px;height:14px;">
						<span style="width:2.5px;height:${voicePhase === 'recording' || voicePhase === 'speaking' ? '12px' : '6px'};border-radius:2px;background:#60A5FA;transition:height 120ms;"></span>
						<span style="width:2.5px;height:${voicePhase === 'recording' || voicePhase === 'speaking' ? '14px' : '10px'};border-radius:2px;background:#3B82F6;transition:height 120ms;"></span>
						<span style="width:2.5px;height:${voicePhase === 'recording' || voicePhase === 'speaking' ? '9px' : '5px'};border-radius:2px;background:#60A5FA;transition:height 120ms;"></span>
					</span>
					<span style="font-weight:600;font-size:13px;color:#F8FAFC;">Nodal</span>
					${voicePhase === 'thinking' || voicePhase === 'transcribing' ? '<span class="nodal-spinner" style="width:12px;height:12px;"></span>' : '<span style="width:6px;height:6px;border-radius:50%;background:#EF4444;box-shadow:0 0 6px #EF4444;"></span>'}
				</div>
				<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
					<button class="nodal-call-ctrl-btn ${liveCallMicMuted ? 'muted' : ''}" title="${liveCallMicMuted ? 'Unmute Mic' : 'Mute Mic'}" ${actionAttr}="toggleCallMicMute">${ICONS.mic}</button>
					<button class="nodal-call-ctrl-btn ${liveCallSpeakerMuted ? 'muted' : ''}" title="${liveCallSpeakerMuted ? 'Unmute Voice' : 'Mute Voice'}" ${actionAttr}="toggleCallSpeakerMute">${ICONS.live}</button>
					${canInterrupt ? `<button class="nodal-pill" style="padding:3px 9px;font-size:11px;border-color:rgba(245,158,11,0.5);color:#FCD34D;" ${actionAttr}="interruptVoice">Interrupt</button>` : ''}
					<button class="nodal-icon-btn" style="width:26px;height:26px;transform:${liveCallCollapsed ? 'rotate(180deg)' : 'rotate(0deg)'};" title="${liveCallCollapsed ? 'Expand Call' : 'Minimize Call'}" ${actionAttr}="toggleCallCollapse">${ICONS.chevron}</button>
					<span style="width:1px;height:18px;background:rgba(255,255,255,0.12);margin:0 2px;"></span>
					<button class="nodal-call-end-btn" ${actionAttr}="endLiveCall"><span>&times;</span><span>End</span></button>
				</div>
			</div>
			${!liveCallCollapsed ? `
				<div id="nodalCallTranscriptBody" class="nodal-call-dock-body">
					${transcriptHtml}
					<div id="nodalCallCaption" style="color:#94A3B8;font-style:${liveCallTranscript.length > 0 ? 'italic' : 'normal'};">${escapeHtml(statusLine)}</div>
				</div>
			` : ''}
		</div>
	`;
}

function endLiveCallAndSummarize(): void {
	const transcript = [...liveCallTranscript];
	const durationSec = liveCallStartedAt > 0 ? Math.max(1, Math.round((Date.now() - liveCallStartedAt) / 1000)) : 0;
	liveCallTranscript = [];
	liveCallStartedAt = 0;
	liveCallMicMuted = false;
	liveCallSpeakerMuted = false;
	liveCallCollapsed = false;
	stopVoiceSession();

	if (transcript.length > 0) {
		const lines = transcript.map(t => `${t.role === 'user' ? 'User' : 'Nodal'}: ${t.text}`).join('\n');
		const summaryPrompt = [
			`Our Live Voice Call just ended (${formatVoiceDuration(durationSec)}, ${transcript.length} turn${transcript.length === 1 ? '' : 's'}).`,
			'Please analyze the call transcript below:',
			'1. Present a concise **Live Call Summary** with the main goal, key decisions, and conclusions.',
			'2. Immediately execute any requested coding, research, or file work discussed during the call.',
			'',
			'Call Transcript:',
			lines
		].join('\n');
		submitAgentPrompt(summaryPrompt);
	}
}

function cancelSpeechSynthesis(): void {
	try {
		globalThis.speechSynthesis?.cancel();
	} catch {
		// Ignore synthesis cancel error
	}
	activeTtsUtterance = null;
}

function speakAgentReply(rawMarkdown: string): void {
	const synth = globalThis.speechSynthesis;
	if (!synth || voiceMode !== 'live' || liveCallSpeakerMuted) {
		if (voiceMode === 'live') {
			voicePhase = 'listening';
			voiceInterim = 'Listening \u2014 speak anytime...';
			renderVoiceUiPreservingDraft();
		}
		return;
	}
	const spoken = cleanTextForSpeech(rawMarkdown);
	if (!spoken) {
		voicePhase = 'listening';
		voiceInterim = 'Live Voice ready \u2014 speak anytime';
		renderVoiceUiPreservingDraft();
		return;
	}

	cancelSpeechSynthesis();
	const token = voiceSessionToken;
	const utt = new SpeechSynthesisUtterance(spoken);
	utt.lang = 'en-US';
	utt.rate = 1.04;
	utt.pitch = 1.0;

	try {
		const voices = synth.getVoices();
		const preferred = voices.find(v => /en/i.test(v.lang) && /(natural|neural|google|aria|guy|jenny|zira)/i.test(v.name))
			|| voices.find(v => /en-US/i.test(v.lang))
			|| voices[0];
		if (preferred) {
			utt.voice = preferred;
		}
	} catch {
		// Use default system voice
	}

	activeTtsUtterance = utt;
	voicePhase = 'speaking';
	voiceInterim = 'Speaking reply \u2014 speak or click Interrupt anytime';
	liveBargeInStartedAt = 0;
	renderVoiceUiPreservingDraft();

	const finishSpeaking = () => {
		if (activeTtsUtterance === utt) {
			activeTtsUtterance = null;
		}
		if (token === voiceSessionToken && voiceMode === 'live' && voicePhase === 'speaking') {
			voicePhase = 'listening';
			voiceInterim = 'Live Voice ready \u2014 speak anytime';
			renderVoiceUiPreservingDraft();
		}
	};
	utt.onend = finishSpeaking;
	utt.onerror = finishSpeaking;

	try {
		synth.speak(utt);
	} catch {
		finishSpeaking();
	}
}

function interruptAgentAndVoice(startListeningImmediately: boolean): void {
	// 1. Immediately halt any spoken TTS audio
	cancelSpeechSynthesis();

	// 2. Cancel any in-flight agent run in the active chat
	const curChat = getActiveChat();
	if (curChat && isChatRunning(curChat.id)) {
		clearDemoTimers(curChat.id);
		void commandServiceRef?.executeCommand('nodal.internal.cancelAgentTurn', curChat.id);
		const runState = chatRunStates[curChat.id];
		if (runState && curChat.messages) {
			const msg = curChat.messages.find(m => m.id === runState.messageId);
			if (msg && msg.streaming) {
				msg.streaming = false;
				msg.text = msg.text ? `${msg.text.trimEnd()}\n\n[Interrupted]` : '[Interrupted]';
			}
		}
		delete chatRunStates[curChat.id];
		saveProjects();
	}

	// 3. In live voice mode, resume listening (or start recording the barge-in utterance immediately)
	if (voiceMode === 'live') {
		liveBargeInStartedAt = 0;
		if (startListeningImmediately && activeVoiceStream) {
			startLiveTurnRecorder(voiceSessionToken);
		} else {
			voicePhase = 'listening';
			voiceInterim = 'Interrupted \u2014 listening for your next instruction...';
			renderVoiceUiPreservingDraft();
		}
	} else {
		renderVoiceUiPreservingDraft();
	}
}

function blobToBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onloadend = () => {
			const res = typeof reader.result === 'string' ? reader.result : '';
			const commaIdx = res.indexOf(',');
			resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
		};
		reader.onerror = () => reject(reader.error || new Error('Failed to read audio buffer'));
		reader.readAsDataURL(blob);
	});
}

function pickSupportedRecorderMime(): string {
	const MR = globalThis.MediaRecorder;
	if (!MR || typeof MR.isTypeSupported !== 'function') {
		return '';
	}
	const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
	for (const mime of candidates) {
		if (MR.isTypeSupported(mime)) {
			return mime;
		}
	}
	return '';
}

function cleanupVoiceResources(): void {
	if (activeVoiceMonitorTimer !== null) {
		globalThis.clearInterval(activeVoiceMonitorTimer);
		activeVoiceMonitorTimer = null;
	}
	if (activeVoiceElapsedTimer !== null) {
		globalThis.clearInterval(activeVoiceElapsedTimer);
		activeVoiceElapsedTimer = null;
	}
	try {
		activeSpeechRec?.stop();
	} catch {
		// Ignore
	}
	activeSpeechRec = null;

	if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
		try {
			activeMediaRecorder.stop();
		} catch {
			// Ignore
		}
	}
	activeMediaRecorder = null;
	activeVoiceChunks = [];

	if (activeVoiceStream) {
		for (const track of activeVoiceStream.getTracks()) {
			try {
				track.stop();
			} catch {
				// Ignore
			}
		}
		activeVoiceStream = null;
	}
	if (activeVoiceAudioCtx) {
		try {
			void activeVoiceAudioCtx.close();
		} catch {
			// Ignore
		}
		activeVoiceAudioCtx = null;
	}
	liveSpeechActive = false;
	liveSpeechStartedAt = 0;
	liveSilenceStartedAt = 0;
	liveBargeInStartedAt = 0;
	voiceLevel = 0;
	voiceRecordSeconds = 0;
}

function stopVoiceSession(preserveError = false): void {
	voiceSessionToken += 1;
	voiceCancelNextRecording = true;
	cancelSpeechSynthesis();
	cleanupVoiceResources();
	voiceMode = 'off';
	voicePhase = 'idle';
	voiceInterim = '';
	activeSpeechFallbackText = '';
	if (!preserveError) {
		voiceError = '';
	}
	renderVoiceUiPreservingDraft();
}

const MAX_VOICE_RECORD_SECONDS = 90;
const MAX_VOICE_AUDIO_BYTES = 2_800_000; // ~2.8 MB raw -> safely under Vercel's ~4.5 MB JSON body limit

async function transcribeRecordedBlob(blob: Blob): Promise<{ ok: boolean; text: string; error?: string }> {
	if (!commandServiceRef) {
		return { ok: false, text: '', error: 'Command service unavailable.' };
	}
	if (blob.size > MAX_VOICE_AUDIO_BYTES) {
		return {
			ok: false,
			text: '',
			error: `Recording is too large to upload (max ~2.8 MB / ${MAX_VOICE_RECORD_SECONDS}s). Please record a shorter clip.`
		};
	}
	try {
		const audioBase64 = await blobToBase64(blob);
		const res = await commandServiceRef.executeCommand<{ ok: boolean; text: string; provider?: string; error?: string }>(
			'nodal.internal.transcribeAudio',
			{
				audioBase64,
				mimeType: blob.type || 'audio/webm',
				language: 'en'
			}
		);
		if (res && res.ok) {
			return { ok: true, text: (res.text || '').trim() };
		}
		return { ok: false, text: '', error: res?.error || 'Could not transcribe audio.' };
	} catch (err) {
		return { ok: false, text: '', error: err instanceof Error ? err.message : String(err) };
	}
}

function insertTranscribedTextIntoComposer(text: string): void {
	const cleaned = text.trim();
	if (!cleaned) {
		return;
	}
	const existingInput = getActiveComposerInput();
	const targetId = existingInput?.id || (overlayVisible ? 'nodalAmInput' : 'nodalIdeInput');
	const base = dictateBaseDraft.trim();
	const combined = base ? `${base} ${cleaned}` : cleaned;
	dictateBaseDraft = '';
	if (targetId === 'nodalAmInput') {
		amInputDraft = combined;
	} else {
		ideInputDraft = combined;
	}

	// Reset voice state cleanly first, then restore combined editable text & focus
	voiceMode = 'off';
	voicePhase = 'idle';
	voiceInterim = '';
	voiceError = '';
	if (overlayVisible) {
		renderOverlay();
	}
	renderIdeAgentPanel();

	const input = globalThis.document?.getElementById(targetId) as HTMLTextAreaElement | null;
	if (input) {
		input.value = combined;
		resizeComposerInput(input);
		input.focus();
		try {
			input.setSelectionRange(combined.length, combined.length);
		} catch {
			// Ignore selection error
		}
	}
}

function startOptionalBrowserSpeechPreview(): void {
	const w = globalThis as unknown as {
		SpeechRecognition?: new () => {
			continuous: boolean;
			interimResults: boolean;
			lang: string;
			onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
			onerror: (() => void) | null;
			onend: (() => void) | null;
			start: () => void;
			stop: () => void;
		};
		webkitSpeechRecognition?: new () => {
			continuous: boolean;
			interimResults: boolean;
			lang: string;
			onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
			onerror: (() => void) | null;
			onend: (() => void) | null;
			start: () => void;
			stop: () => void;
		};
	};
	const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
	if (!Ctor) {
		return;
	}
	try {
		const rec = new Ctor();
		rec.continuous = true;
		rec.interimResults = true;
		rec.lang = 'en-US';
		activeSpeechFallbackText = '';
		const activeEl = getActiveComposerInput();
		dictateBaseDraft = activeEl ? activeEl.value : (overlayVisible ? amInputDraft : ideInputDraft);
		rec.onresult = (ev) => {
			let full = '';
			for (let i = 0; i < ev.results.length; i++) {
				full += ev.results[i][0]?.transcript || '';
			}
			const trimmed = full.trim();
			if (trimmed) {
				activeSpeechFallbackText = trimmed;
				if (voiceMode === 'dictate' && voicePhase === 'recording') {
					voiceInterim = trimmed;
					const base = dictateBaseDraft.trim();
					const liveText = base ? `${base} ${trimmed}` : trimmed;
					const input = getActiveComposerInput();
					if (input) {
						input.value = liveText;
						if (input.id === 'nodalAmInput') {
							amInputDraft = liveText;
						} else {
							ideInputDraft = liveText;
						}
						resizeComposerInput(input);
					}
				} else if (voiceMode === 'live') {
					voiceInterim = trimmed;
					updateVoiceStatusDom();
				}
			}
		};
		rec.onerror = () => {
			// Silently ignore Chromium network/speech errors - MediaRecorder + AI models are primary
			activeSpeechRec = null;
		};
		rec.onend = () => {
			activeSpeechRec = null;
		};
		activeSpeechRec = rec;
		rec.start();
	} catch {
		activeSpeechRec = null;
	}
}

function finishDictationRecording(): void {
	if (voiceMode !== 'dictate' || voicePhase !== 'recording') {
		return;
	}
	voiceCancelNextRecording = false;
	if (activeVoiceElapsedTimer !== null) {
		globalThis.clearInterval(activeVoiceElapsedTimer);
		activeVoiceElapsedTimer = null;
	}
	if (activeVoiceMonitorTimer !== null) {
		globalThis.clearInterval(activeVoiceMonitorTimer);
		activeVoiceMonitorTimer = null;
	}
	try {
		activeSpeechRec?.stop();
	} catch {
		// Ignore
	}
	activeSpeechRec = null;

	voicePhase = 'transcribing';
	voiceInterim = 'Transcribing speech...';
	renderVoiceUiPreservingDraft();

	if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
		try {
			activeMediaRecorder.stop();
		} catch {
			stopVoiceSession();
		}
	} else {
		stopVoiceSession();
	}
}

function startLiveTurnRecorder(token: number): void {
	if (!activeVoiceStream || voiceMode !== 'live' || token !== voiceSessionToken) {
		return;
	}
	if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
		return;
	}
	const mime = pickSupportedRecorderMime();
	const chunks: Blob[] = [];
	activeVoiceChunks = chunks;
	voiceCancelNextRecording = false;

	let recorder: MediaRecorder;
	try {
		recorder = mime ? new MediaRecorder(activeVoiceStream, { mimeType: mime }) : new MediaRecorder(activeVoiceStream);
	} catch {
		return;
	}

	activeMediaRecorder = recorder;
	voicePhase = 'recording';
	voiceRecordSeconds = 0;
	liveSpeechActive = true;
	liveSpeechStartedAt = Date.now();
	liveSilenceStartedAt = 0;
	voiceInterim = 'Hearing you \u2014 pause to send';
	renderVoiceUiPreservingDraft();

	let liveTurnBytes = 0;
	recorder.ondataavailable = (ev) => {
		if (ev.data && ev.data.size > 0) {
			chunks.push(ev.data);
			liveTurnBytes += ev.data.size;
			const elapsedMs = Date.now() - liveSpeechStartedAt;
			if (
				(liveTurnBytes >= MAX_VOICE_AUDIO_BYTES || elapsedMs >= MAX_VOICE_RECORD_SECONDS * 1000) &&
				recorder.state !== 'inactive'
			) {
				voiceInterim = 'Reached 90s / 2.8 MB limit \u2014 transcribing...';
				updateVoiceStatusDom();
				try { recorder.stop(); } catch { /* ignore */ }
			}
		}
	};

	recorder.onstop = async () => {
		if (activeMediaRecorder === recorder) {
			activeMediaRecorder = null;
		}
		liveSpeechActive = false;
		if (voiceCancelNextRecording || token !== voiceSessionToken || voiceMode !== 'live') {
			return;
		}
		const blob = new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' });
		if (blob.size < 400) {
			voicePhase = 'listening';
			voiceInterim = 'Live Voice ready \u2014 speak anytime';
			renderVoiceUiPreservingDraft();
			return;
		}

		voicePhase = 'transcribing';
		voiceInterim = 'Transcribing your voice...';
		renderVoiceUiPreservingDraft();

		const res = await transcribeRecordedBlob(blob);
		if (token !== voiceSessionToken || voiceMode !== 'live') {
			return;
		}
		if (!res.ok) {
			voiceError = res.error || 'Voice transcription failed.';
			voicePhase = 'listening';
			voiceInterim = voiceError;
			renderVoiceUiPreservingDraft();
			return;
		}

		const spoken = res.text.trim();
		if (!spoken || /^(\.|,+|thank you\.?|thanks\.?)$/i.test(spoken) && blob.size < 3500) {
			voicePhase = 'listening';
			voiceInterim = 'Live Voice ready \u2014 speak anytime';
			renderVoiceUiPreservingDraft();
			return;
		}

		// Pure stop/interrupt phrase - stay interrupted and keep listening
		if (/^(stop|cancel|wait|hold on|abort|pause|be quiet|never mind)[.!?]*$/i.test(spoken)) {
			interruptAgentAndVoice(false);
			return;
		}

		voiceError = '';
		voicePhase = 'thinking';
		voiceInterim = `You said: "${spoken.slice(0, 60)}${spoken.length > 60 ? '...' : ''}"`;
		renderVoiceUiPreservingDraft();
		submitAgentPrompt(spoken);
	};

	try {
		recorder.start(200);
	} catch {
		activeMediaRecorder = null;
		voicePhase = 'listening';
		renderVoiceUiPreservingDraft();
	}
}

function finishLiveTurnRecording(): void {
	if (voiceMode !== 'live' || voicePhase !== 'recording') {
		return;
	}
	if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
		try {
			activeMediaRecorder.stop();
		} catch {
			// Ignore
		}
	}
}

async function toggleVoiceSession(mode: 'dictate' | 'live'): Promise<void> {
	// Clicking Mic while already recording -> Stop & Transcribe into the editable text box
	if (voiceMode === 'dictate' && mode === 'dictate') {
		if (voicePhase === 'recording') {
			finishDictationRecording();
		} else {
			stopVoiceSession();
		}
		return;
	}
	if (voiceMode === 'live' && mode === 'live') {
		stopVoiceSession();
		return;
	}

	stopVoiceSession();
	const token = ++voiceSessionToken;
	voiceMode = mode;
	voiceError = '';
	voiceRecordSeconds = 0;
	voiceLevel = 0;
	voiceCancelNextRecording = false;
	voicePhase = mode === 'dictate' ? 'recording' : 'listening';
	voiceInterim = mode === 'dictate'
		? 'Starting microphone...'
		: 'Starting Live Voice...';
	renderVoiceUiPreservingDraft();

	const mediaDevices = globalThis.navigator?.mediaDevices;
	if (!mediaDevices?.getUserMedia || typeof globalThis.MediaRecorder === 'undefined') {
		voiceError = 'Microphone recording is unavailable in this environment.';
		stopVoiceSession(true);
		return;
	}

	let stream: MediaStream;
	try {
		stream = await mediaDevices.getUserMedia({
			audio: {
				echoCancellation: true,
				noiseSuppression: true,
				autoGainControl: true
			}
		});
	} catch {
		if (token === voiceSessionToken) {
			voiceError = 'Microphone permission denied. Please allow microphone access.';
			stopVoiceSession(true);
		}
		return;
	}

	if (token !== voiceSessionToken || voiceMode !== mode) {
		stream.getTracks().forEach(t => t.stop());
		return;
	}

	activeVoiceStream = stream;

	// Attach AudioContext + AnalyserNode for live mic level meter & Live Voice VAD / Barge-in
	let analyser: AnalyserNode | null = null;
	let timeDomainData: Uint8Array<ArrayBuffer> | null = null;
	try {
		const AudioCtx = globalThis.AudioContext || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (AudioCtx) {
			const ctx = new AudioCtx();
			const src = ctx.createMediaStreamSource(stream);
			analyser = ctx.createAnalyser();
			analyser.fftSize = 1024;
			src.connect(analyser);
			activeVoiceAudioCtx = ctx;
			timeDomainData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
		}
	} catch {
		analyser = null;
	}

	if (mode === 'dictate') {
		const mime = pickSupportedRecorderMime();
		const chunks: Blob[] = [];
		activeVoiceChunks = chunks;

		let recorder: MediaRecorder;
		try {
			recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
		} catch {
			voiceError = 'Could not initialize audio recorder.';
			stopVoiceSession(true);
			return;
		}
		activeMediaRecorder = recorder;
		voiceInterim = 'Recording 0:00 \u2014 click Stop to transcribe into text box';
		renderVoiceUiPreservingDraft();

		let dictateBytes = 0;
		recorder.ondataavailable = (ev) => {
			if (ev.data && ev.data.size > 0) {
				chunks.push(ev.data);
				dictateBytes += ev.data.size;
				if (dictateBytes >= MAX_VOICE_AUDIO_BYTES && voicePhase === 'recording') {
					voiceInterim = 'Reached 2.8 MB upload limit \u2014 transcribing...';
					finishDictationRecording();
				}
			}
		};

		recorder.onstop = async () => {
			// Release microphone immediately as soon as recording stops
			if (activeVoiceStream === stream) {
				stream.getTracks().forEach(t => t.stop());
				activeVoiceStream = null;
			}
			if (activeVoiceAudioCtx) {
				try { void activeVoiceAudioCtx.close(); } catch { /* ignore */ }
				activeVoiceAudioCtx = null;
			}
			activeMediaRecorder = null;

			if (voiceCancelNextRecording || token !== voiceSessionToken) {
				return;
			}

			const blob = new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' });
			const res = await transcribeRecordedBlob(blob);
			if (token !== voiceSessionToken) {
				return;
			}

			const finalTranscript = (res.ok && res.text)
				? res.text
				: activeSpeechFallbackText.trim();

			if (finalTranscript) {
				insertTranscribedTextIntoComposer(finalTranscript);
			} else {
				voiceError = res.error || 'No speech detected. Try speaking closer to your microphone.';
				stopVoiceSession(true);
			}
		};

		recorder.start(250);
		startOptionalBrowserSpeechPreview();

		activeVoiceElapsedTimer = globalThis.setInterval(() => {
			if (token !== voiceSessionToken || voiceMode !== 'dictate' || voicePhase !== 'recording') {
				return;
			}
			voiceRecordSeconds += 1;
			if (voiceRecordSeconds >= MAX_VOICE_RECORD_SECONDS) {
				voiceInterim = `Reached ${MAX_VOICE_RECORD_SECONDS}-second recording limit \u2014 transcribing...`;
				updateVoiceStatusDom();
				finishDictationRecording();
				return;
			}
			if (!activeSpeechFallbackText) {
				voiceInterim = `Recording ${formatVoiceDuration(voiceRecordSeconds)} / 1:30 \u2014 click Stop to transcribe into text box`;
			}
			updateVoiceStatusDom();
		}, 1000) as unknown as number;

		if (analyser && timeDomainData) {
			activeVoiceMonitorTimer = globalThis.setInterval(() => {
				if (token !== voiceSessionToken || voicePhase !== 'recording' || !analyser || !timeDomainData) {
					return;
				}
				analyser.getByteTimeDomainData(timeDomainData);
				let sum = 0;
				for (let i = 0; i < timeDomainData.length; i++) {
					const v = (timeDomainData[i] - 128) / 128;
					sum += v * v;
				}
				const rms = Math.sqrt(sum / timeDomainData.length);
				voiceLevel = Math.min(100, rms * 450);
				updateVoiceStatusDom();
			}, 75) as unknown as number;
		}
		return;
	}

	// LIVE VOICE CHAT MODE (Hands-free VAD + Model STT + Agent + TTS + Barge-in Interrupt)
	liveCallTranscript = [];
	liveCallStartedAt = Date.now();
	liveCallMicMuted = false;
	liveCallCollapsed = false;
	voicePhase = 'listening';
	voiceInterim = 'Listening \u2014 speak anytime...';
	renderVoiceUiPreservingDraft();

	activeVoiceElapsedTimer = globalThis.setInterval(() => {
		if (token !== voiceSessionToken || voiceMode !== 'live') {
			return;
		}
		if (voicePhase === 'recording') {
			voiceRecordSeconds += 1;
			voiceInterim = `Hearing you (${formatVoiceDuration(voiceRecordSeconds)}) \u2014 pause to send`;
			updateVoiceStatusDom();
		}
	}, 1000) as unknown as number;

	activeVoiceMonitorTimer = globalThis.setInterval(() => {
		if (token !== voiceSessionToken || voiceMode !== 'live' || !analyser || !timeDomainData) {
			return;
		}
		analyser.getByteTimeDomainData(timeDomainData);
		let sum = 0;
		for (let i = 0; i < timeDomainData.length; i++) {
			const v = (timeDomainData[i] - 128) / 128;
			sum += v * v;
		}
		const rms = Math.sqrt(sum / timeDomainData.length);
		voiceLevel = Math.min(100, rms * 450);
		updateVoiceStatusDom();

		const now = Date.now();
		if (liveCallMicMuted) {
			return;
		}
		if (voicePhase === 'listening') {
			if (rms > 0.025) {
				startLiveTurnRecorder(token);
			}
		} else if (voicePhase === 'recording' && liveSpeechActive) {
			if (rms > 0.018) {
				liveSilenceStartedAt = 0;
			} else {
				if (liveSilenceStartedAt === 0) {
					liveSilenceStartedAt = now;
				}
				if (now - liveSilenceStartedAt >= 1250 && now - liveSpeechStartedAt >= 350) {
					finishLiveTurnRecording();
				}
			}
		} else if (voicePhase === 'speaking' || voicePhase === 'thinking') {
			// Barge-in: sustained user speech while agent is replying or speaking immediately interrupts!
			if (rms > 0.058) {
				if (liveBargeInStartedAt === 0) {
					liveBargeInStartedAt = now;
				} else if (now - liveBargeInStartedAt >= 280) {
					liveBargeInStartedAt = 0;
					interruptAgentAndVoice(true);
				}
			} else {
				liveBargeInStartedAt = 0;
			}
		}
	}, 65) as unknown as number;
}

async function refreshReviewDiffs(runId?: string): Promise<void> {
	if (!commandServiceRef) {
		return;
	}
	try {
		const res = await commandServiceRef.executeCommand<{ runId: string | null; files: ReviewDiffItem[] }>('nodal.internal.getRunDiffs', runId);
		if (res) {
			reviewRunId = res.runId;
			reviewDiffs = Array.isArray(res.files) ? res.files : [];
			if (overlayVisible) {
				renderOverlay();
			}
		}
	} catch {
		// Ignore
	}
}

function clearDemoTimers(chatId: string): void {
	const list = demoTimersByChat[chatId];
	if (list) {
		for (const id of list) {
			globalThis.clearTimeout(id);
		}
		delete demoTimersByChat[chatId];
	}
}

function runDemoAgentSequence(chatId: string, messageId: string, modelLabel: string): void {
	clearDemoTimers(chatId);
	const timers: Array<ReturnType<typeof setTimeout>> = [];
	const schedule = (ms: number, fn: () => void) => {
		timers.push(globalThis.setTimeout(fn, ms));
	};

	const baseTitles = [
		`Connect to ${modelLabel} & load AGENTS.md`,
		'Inspect project structure & workspace files',
		'Run workspace verification command',
		'Check safety walls & command permissions',
		'Synthesize response & finalize preview'
	];

	const emitPlan = (statuses: Array<'pending' | 'in_progress' | 'done'>) => {
		handleNodalAgentEvent({
			type: 'plan_steps',
			chatId,
			messageId,
			steps: baseTitles.map((title, i) => ({ title, status: statuses[i] }))
		});
	};

	// Step 1 starts immediately
	schedule(250, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['in_progress', 'pending', 'pending', 'pending', 'pending']);
		handleNodalAgentEvent({ type: 'status', chatId, messageId, status: 'thinking', text: `1/5 Connecting to ${modelLabel}...` });
	});

	// Step 1 done -> Step 2 loading
	schedule(2100, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['done', 'in_progress', 'pending', 'pending', 'pending']);
		handleNodalAgentEvent({ type: 'status', chatId, messageId, status: 'thinking', text: '2/5 Inspecting project files...' });
	});

	// Step 2 done -> Steps 3 & 4 running in parallel (both show loading!)
	schedule(4200, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['done', 'done', 'in_progress', 'in_progress', 'pending']);
		handleNodalAgentEvent({ type: 'status', chatId, messageId, status: 'running_cmd', text: '3/5 & 4/5 Running verification & checking permissions...' });
	});

	// Step 3 done -> Step 4 waiting approval amber terminal
	schedule(6400, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['done', 'done', 'done', 'in_progress', 'pending']);
		handleNodalAgentEvent({ type: 'status', chatId, messageId, status: 'awaiting_approval', text: '4/5 Verifying safety walls & permissions...' });
	});

	// Step 4 done -> Step 5 loading
	schedule(8200, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['done', 'done', 'done', 'done', 'in_progress']);
		handleNodalAgentEvent({ type: 'status', chatId, messageId, status: 'thinking', text: '5/5 Synthesizing response...' });
		handleNodalAgentEvent({ type: 'file_edited', chatId, messageId, path: 'src/app/page.tsx' });
	});

	const replyWords = 'Hello, thanks for reaching out.'.split(' ');
	replyWords.forEach((word, idx) => {
		schedule(9600 + idx * 90, () => {
			if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
			handleNodalAgentEvent({ type: 'delta', chatId, messageId, text: `${idx === 0 ? '' : ' '}${word}` });
		});
	});

	schedule(9600 + replyWords.length * 90 + 180, () => {
		if (!chatRunStates[chatId] || chatRunStates[chatId].messageId !== messageId) { return; }
		emitPlan(['done', 'done', 'done', 'done', 'done']);
		handleNodalAgentEvent({ type: 'done', chatId, messageId, modifiedFiles: [], creditsSpent: 0 });
		clearDemoTimers(chatId);
	});

	demoTimersByChat[chatId] = timers;
}

function submitAgentPrompt(text: string): void {
	const trimmed = text.trim();
	if (!trimmed || !commandServiceRef) {
		return;
	}
	const proj = getActiveProject();
	const chat = getActiveChat();
	if (!proj || !chat) {
		return;
	}
	if (!chat.messages) {
		chat.messages = [];
	}
	// Mid-run follow-up steering: if Nodal is already working on this chat, inject the
	// user's new prompt directly into the active run so Nodal handles it and continues smoothly!
	const prevRun = chatRunStates[chat.id];
	const fullPrompt = attachedFiles.length > 0
		? `${attachedFiles.map(f => `@${f}`).join(' ')}\n\n${trimmed}`
		: trimmed;
	cancelSpeechSynthesis();
	attachedFiles = [];
	attachMenuOpen = false;
	const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

	if (prevRun && prevRun.status !== 'idle') {
		chat.messages.push({
			id: `u_${Date.now().toString(36)}`,
			role: 'user',
			text: fullPrompt,
			queued: true,
			time: nowTime
		});
		activePromptDotIdx = chat.messages.filter(m => m.role === 'user').length - 1;
		prevRun.statusText = 'Integrating your follow-up into active task...';
		chatRunStates[chat.id] = prevRun;
		saveProjects();
		renderOverlay();
		renderIdeAgentPanel();
		void commandServiceRef.executeCommand('nodal.internal.injectUserFollowUp', chat.id, fullPrompt);
		return;
	}

	if (voiceMode === 'live') {
		liveCallTranscript.push({ role: 'user', text: fullPrompt, time: nowTime });
	}
	pushChatNav(proj.id, chat.id);
	if (chat.title === 'Start first conversation' || chat.title.startsWith('Conversation ')) {
		chat.title = trimmed.slice(0, 48);
	}
	const history = chat.messages.slice(-10).map(m => ({ role: m.role, content: m.text }));
	chat.messages.push({
		id: `u_${Date.now().toString(36)}`,
		role: 'user',
		text: fullPrompt,
		time: nowTime
	});
	activePromptDotIdx = chat.messages.filter(m => m.role === 'user').length - 1;
	const assistantId = `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
	chat.messages.push({
		id: assistantId,
		role: 'assistant',
		text: '',
		narration: [],
		actions: [],
		startedAt: Date.now(),
		streaming: true,
		time: nowTime
	});
	chatRunStates[chat.id] = {
		status: 'thinking',
		messageId: assistantId,
		statusText: `Connecting to ${MODELS.find(m => m.id === activeModel)?.label || activeModel}...`,
		editedFiles: []
	};
	saveProjects();
	pendingScrollToLatestUserPrompt = true;
	renderOverlay();
	renderIdeAgentPanel();

	if (DEV_DEMO_AGENT_MODE) {
		const modelLabel = MODELS.find(m => m.id === activeModel)?.label || activeModel;
		runDemoAgentSequence(chat.id, assistantId, modelLabel);
		return;
	}

	void commandServiceRef.executeCommand('nodal.internal.runAgentTurn', {
		chatId: chat.id,
		messageId: assistantId,
		prompt: fullPrompt,
		model: activeModel,
		token: authState.token || '',
		workspacePath: proj.path || workspaceInfo.path || '',
		history
	}).catch((err: unknown) => {
		const detail = err instanceof Error ? err.message : String(err);
		handleNodalAgentEvent({
			chatId: chat.id,
			messageId: assistantId,
			type: 'error',
			error: detail || 'Nodal Agent backend could not be reached. Please reload the window and try again.'
		});
	});
}

export function handleNodalAgentEvent(ev: NodalAgentOverlayEvent): void {
	let targetChat: ChatItem | undefined;
	for (const p of projects) {
		const found = p.chats.find(c => c.id === ev.chatId);
		if (found) {
			targetChat = found;
			break;
		}
	}
	if (!targetChat?.messages) {
		return;
	}
	const msg = targetChat.messages.find(m => m.id === ev.messageId);
	if (!msg) {
		return;
	}
	if (ev.type === 'status') {
		const hadExisting = Boolean(chatRunStates[ev.chatId] && chatRunStates[ev.chatId].status !== 'idle');
		const cur = chatRunStates[ev.chatId] ?? { status: 'thinking', messageId: ev.messageId, editedFiles: [] };
		cur.status = ev.status || 'thinking';
		if (ev.text) {
			cur.statusText = ev.text;
		}
		chatRunStates[ev.chatId] = cur;
		if (hadExisting) {
			return;
		}
	} else if (ev.type === 'file_edited' && ev.path) {
		const cur = chatRunStates[ev.chatId] ?? { status: 'thinking', messageId: ev.messageId, editedFiles: [] };
		if (!cur.editedFiles.includes(ev.path)) {
			cur.editedFiles.push(ev.path);
		}
		cur.statusText = `Edited ${ev.path} (${cur.editedFiles.length} file${cur.editedFiles.length === 1 ? '' : 's'})`;
		chatRunStates[ev.chatId] = cur;
	} else if (ev.type === 'plan_steps' && Array.isArray(ev.steps)) {
		msg.planSteps = ev.steps;
		if (patchWorkingDetailsInPlace(msg)) {
			return;
		}
	} else if (ev.type === 'delta' && ev.text) {
		msg.text += ev.text;
		// Fast in-place DOM update so scrolling & typing are NEVER interrupted during streaming
		const doc = globalThis.document;
		let patchedAny = false;
		const amBody = doc?.getElementById(`nodal-am-body-${msg.id}`);
		if (amBody) {
			setSafeHtml(amBody, `${renderAssistantMarkdown(msg.text)}${msg.streaming ? '<span class="nodal-spinner" style="width:11px;height:11px;margin-left:6px;vertical-align:middle;"></span>' : ''}`);
			patchedAny = true;
		}
		const ideBody = doc?.getElementById(`nodal-ide-body-${msg.id}`);
		if (ideBody) {
			setSafeHtml(ideBody, renderAssistantMarkdown(msg.text));
			patchedAny = true;
		}
		if (patchedAny) {
			return;
		}
	} else if (ev.type === 'narration' && ev.text) {
		msg.narration = msg.narration ?? [];
		msg.narration.push(ev.text);
		if (patchWorkingDetailsInPlace(msg)) {
			return;
		}
	} else if (ev.type === 'button' && ev.title && ev.command) {
		msg.actions = msg.actions ?? [];
		msg.actions.push({ title: ev.title, command: ev.command, args: ev.args });
	} else if (ev.type === 'permission_request' && ev.permission) {
		pendingPermissionByChat[ev.chatId] = ev.permission;
	} else if (ev.type === 'memory_saved' && Array.isArray(ev.items) && ev.items.length > 0) {
		savedMemoryToast = ev.items[0];
	} else if (ev.type === 'done') {
		delete pendingPermissionByChat[ev.chatId];
		msg.streaming = false;
		msg.runId = ev.runId;
		msg.durationMs = ev.durationMs ?? (msg.startedAt ? Date.now() - msg.startedAt : undefined);
		if (typeof ev.linesAdded === 'number') { msg.linesAdded = ev.linesAdded; }
		if (typeof ev.linesRemoved === 'number') { msg.linesRemoved = ev.linesRemoved; }
		if (ev.interrupted) {
			msg.error = false;
			if (!msg.text.trim()) {
				msg.text = ev.text || 'Cancelled by user.';
			} else if (ev.text && !msg.text.includes(ev.text)) {
				msg.text += `\n\n_${ev.text}_`;
			}
		}
		// Finalize any still-active checklist steps cleanly and keep working details collapsed unless user opened them
		if (msg.planSteps && msg.planSteps.length > 0 && !ev.interrupted) {
			msg.planSteps = msg.planSteps.map(s => s.status === 'in_progress' ? { ...s, status: 'done' } : s);
		}
		if (msg.narration && msg.narration.length > 0 && msg.workCollapsed === undefined) {
			msg.workCollapsed = true;
		}
		if (Array.isArray(ev.modifiedFiles) && ev.modifiedFiles.length > 0) {
			msg.modifiedFiles = ev.modifiedFiles;
			msg.reviewStatus = 'pending';
			void refreshReviewDiffs(ev.runId);
			void loadWorkspaceData(false);
		}
		if (typeof ev.creditsRemaining === 'number') {
			authState = { ...authState, credits: ev.creditsRemaining };
		}
		delete chatRunStates[ev.chatId];
		saveProjects();
		if (voiceMode === 'live' && ev.chatId === activeChatId && msg.text.trim()) {
			liveCallTranscript.push({
				role: 'assistant',
				text: cleanTextForSpeech(msg.text),
				time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
			});
			speakAgentReply(msg.text);
		}
	} else if (ev.type === 'error') {
		msg.streaming = false;
		msg.error = true;
		msg.text = ev.message || 'Nodal Agent could not complete this turn.';
		delete chatRunStates[ev.chatId];
		saveProjects();
		if (voiceMode === 'live' && ev.chatId === activeChatId) {
			voicePhase = 'listening';
			voiceInterim = 'Live Voice ready \u2014 speak anytime';
		}
	}
	if (overlayVisible) {
		renderOverlay();
	}
	renderIdeAgentPanel();
}

async function executeChatRewind(req: { chatId: string; msgIndex: number; promptText: string; runIds: string[] }): Promise<void> {
	const chat = getActiveChat();
	const activePath = getActiveProject()?.path || workspaceInfo.path || '';
	clearDemoTimers(req.chatId);
	void commandServiceRef?.executeCommand('nodal.internal.cancelAgentTurn', req.chatId);
	delete chatRunStates[req.chatId];

	if (req.runIds.length > 0 && commandServiceRef) {
		await commandServiceRef.executeCommand('nodal.internal.rewindRuns', req.runIds, activePath);
	}
	if (chat && chat.id === req.chatId && chat.messages) {
		chat.messages = chat.messages.slice(0, req.msgIndex);
		saveProjects();
	}
	pendingRewind = null;

	// Restore the rewound prompt text into BOTH drafts so re-renders never clear it
	amInputDraft = req.promptText;
	ideInputDraft = req.promptText;

	if (overlayVisible) {
		renderOverlay();
	}
	renderIdeAgentPanel();

	// Focus the active composer with cursor at the end of the restored prompt
	const targetInput = (
		overlayVisible
			? globalThis.document?.getElementById('nodalAmInput')
			: globalThis.document?.getElementById('nodalIdeInput')
	) as HTMLTextAreaElement | null;
	if (targetInput) {
		targetInput.value = req.promptText;
		resizeComposerInput(targetInput);
		targetInput.focus();
		try {
			targetInput.setSelectionRange(req.promptText.length, req.promptText.length);
		} catch {
			// Ignore selection errors
		}
	}
	void refreshReviewDiffs();
	void loadWorkspaceData(false);
}

function copyTextToClipboard(text: string): void {
	if (!text) {
		return;
	}
	// 1. Native VS Code / Electron OS clipboard via extension host (100% reliable in vscode-file://)
	void commandServiceRef?.executeCommand('nodal.internal.copyToClipboard', text);
	// 2. Synchronous DOM fallback for immediate clipboard write
	try {
		const doc = globalThis.document;
		if (doc?.body) {
			const ta = doc.createElement('textarea');
			ta.value = text;
			ta.setAttribute('readonly', 'true');
			ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
			doc.body.appendChild(ta);
			ta.select();
			doc.execCommand('copy');
			ta.remove();
		}
	} catch {
		// Ignore DOM fallback error
	}
	// 3. Async Web Clipboard API fallback
	try {
		void globalThis.navigator?.clipboard?.writeText(text);
	} catch {
		// Ignore permission error
	}
}

function bindOverlayEvents(root: HTMLElement): void {
	root.querySelectorAll<HTMLElement>('[data-stopprop]').forEach(el => {
		el.addEventListener('click', (e) => e.stopPropagation());
	});
	// Click outside any open dropdown/popover to dismiss cleanly
	root.onclick = (e) => {
		const target = e.target as HTMLElement | null;
		if (!target) {
			return;
		}
		const inModelArea = Boolean(target.closest('.nodal-model-menu') || target.closest('[data-action="toggleModelMenu"]'));
		const inOverviewArea = Boolean(target.closest('.nodal-overview-popup') || target.closest('[data-action="toggleOverviewPopup"]'));
		const inTopMenuArea = Boolean(target.closest('.nodal-top-menubar'));
		const inProjMenuArea = Boolean(target.closest('.nodal-proj-menu') || target.closest('[data-projmenu]'));

		let changed = false;
		if (modelMenuOpen && !inModelArea) {
			modelMenuOpen = false;
			showUsagePreview = false;
			changed = true;
		}
		if (overviewPopupOpen && !inOverviewArea) {
			overviewPopupOpen = false;
			changed = true;
		}
		if (openTopMenu && !inTopMenuArea) {
			openTopMenu = null;
			changed = true;
		}
		if (openProjectMenuId && !inProjMenuArea) {
			openProjectMenuId = null;
			changed = true;
		}
		if ((chatContextMenu || projectContextMenu || fileContextMenu) && !target.closest('.nodal-chat-ctx-menu')) {
			chatContextMenu = null;
			projectContextMenu = null;
			fileContextMenu = null;
			changed = true;
		}
		if (changed) {
			renderOverlay();
		}
	};

	// Auto-expanding 1-row to 4-row composer input + Enter to send
	const composerEl = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
	if (composerEl) {
		const autoGrow = () => {
			amInputDraft = composerEl.value;
			composerEl.style.height = 'auto';
			composerEl.style.height = `${Math.min(composerEl.scrollHeight, 84)}px`;
		};
		composerEl.oninput = autoGrow;
		composerEl.onkeydown = (e) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				const text = composerEl.value.trim();
				if (text) {
					amInputDraft = '';
					composerEl.value = '';
					composerEl.style.height = 'auto';
					submitAgentPrompt(text);
				}
			}
		};
		autoGrow();
	}

	root.querySelectorAll<HTMLElement>('[data-permdecision]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-permdecision') || '';
			const [cid, pid, dec] = raw.split(':');
			if (cid && pid && (dec === 'once' || dec === 'project' || dec === 'app' || dec === 'deny')) {
				handlePermissionDecision(cid, pid, dec);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-pendingact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-pendingact');
			if (act === 'accept' || act === 'undo') {
				void handlePendingChangesAction(act);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-reviewact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-reviewact') || '';
			const sep = raw.indexOf(':');
			if (sep > 0) {
				void handleReviewCardAction(raw.slice(0, sep), raw.slice(sep + 1));
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-reviewopen]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const relPath = el.getAttribute('data-reviewopen') || '';
			const activePath = getActiveProject()?.path || workspaceInfo.path || '';
			if (relPath && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.openFile', relPath, activePath);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-exturl]').forEach(el => {
		el.onclick = (e) => {
			e.preventDefault();
			e.stopPropagation();
			const url = el.getAttribute('data-exturl') || '';
			if (url && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.openExternalUrl', url);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-ctxproj]').forEach(el => {
		el.oncontextmenu = (e) => {
			e.preventDefault();
			e.stopPropagation();
			const pid = el.getAttribute('data-ctxproj') || '';
			if (pid) {
				chatContextMenu = null;
				fileContextMenu = null;
				projectContextMenu = { x: e.clientX, y: e.clientY, projectId: pid };
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-ctxfile]').forEach(el => {
		el.oncontextmenu = (e) => {
			e.preventDefault();
			e.stopPropagation();
			const relPath = el.getAttribute('data-ctxfile') || '';
			const name = el.getAttribute('data-ctxname') || relPath;
			const kind = (el.getAttribute('data-ctxkind') === 'directory' ? 'directory' : 'file') as 'file' | 'directory';
			chatContextMenu = null;
			projectContextMenu = null;
			fileContextMenu = { x: e.clientX, y: e.clientY, path: relPath, name, kind };
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-ctxprojact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [act, pid] = (el.getAttribute('data-ctxprojact') || '').split(':');
			const p = projects.find(x => x.id === pid);
			projectContextMenu = null;
			if (!p) {
				renderOverlay();
				return;
			}
			if (act === 'pin') {
				p.pinned = !p.pinned;
				saveProjects();
			} else if (act === 'newchat') {
				const cid = `c_${Date.now().toString(36)}`;
				p.chats.unshift({ id: cid, title: `Conversation ${p.chats.length + 1}`, age: 'now' });
				p.expanded = true;
				activeProjectId = p.id;
				activeChatId = cid;
				saveProjects();
			} else if (act === 'rename') {
				const nextName = globalThis.prompt?.('Rename project:', p.name)?.trim();
				if (nextName) {
					p.name = nextName;
					saveProjects();
				}
			} else if (act === 'copyname') {
				copyTextToClipboard(p.name);
			} else if (act === 'copypath') {
				copyTextToClipboard(p.path || p.name);
			} else if (act === 'reveal' && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.revealInExplorer', p.path || workspaceInfo.path || '');
			} else if (act === 'delete') {
				const idx = projects.findIndex(x => x.id === pid);
				if (idx !== -1 && projects.length > 1) {
					projects.splice(idx, 1);
					if (activeProjectId === pid) {
						activeProjectId = projects[0].id;
						activeChatId = projects[0].chats[0]?.id || '';
					}
					saveProjects();
				}
			}
			renderOverlay();
			renderIdeAgentPanel();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-ctxfileact]').forEach(el => {
		el.onclick = async (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-ctxfileact') || '';
			const f = fileContextMenu;
			fileContextMenu = null;
			if (!f) {
				renderOverlay();
				return;
			}
			const baseDir = getActiveProject()?.path || workspaceInfo.path || '';
			const fullPath = baseDir && f.path ? `${baseDir.replace(/[\\/]+$/, '')}\\${f.path.replace(/^[\\/]+/, '').replace(/\//g, '\\')}` : (baseDir || f.path);
			if (act === 'open' && commandServiceRef) {
				await commandServiceRef.executeCommand('nodal.internal.openFile', f.path, baseDir);
				overlayVisible = false;
				savePersistedMode('ide');
				renderOverlay();
				renderIdeAgentPanel();
				return;
			} else if (act === 'copyrel') {
				copyTextToClipboard(f.path || f.name);
			} else if (act === 'copyabs') {
				copyTextToClipboard(fullPath);
			} else if (act === 'copyname') {
				copyTextToClipboard(f.name);
			} else if (act === 'copycontent' && commandServiceRef) {
				const res = await commandServiceRef.executeCommand<{ path: string; content: string } | null>('nodal.internal.readFilePreview', f.path, baseDir);
				if (res?.content) {
					copyTextToClipboard(res.content);
				}
			} else if (act === 'reveal' && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.revealInExplorer', fullPath);
			}
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-ctxchat]').forEach(el => {
		el.oncontextmenu = (e) => {
			e.preventDefault();
			e.stopPropagation();
			const [pid, cid] = (el.getAttribute('data-ctxchat') || '').split(':');
			if (pid && cid) {
				projectContextMenu = null;
				fileContextMenu = null;
				chatContextMenu = { x: e.clientX, y: e.clientY, projectId: pid, chatId: cid };
				renderOverlay();
			}
		};
	});

	const threadEl = root.querySelector<HTMLElement>('#nodalChatThread');
	if (threadEl) {
		threadEl.oncontextmenu = (e) => {
			const proj = getActiveProject();
			const chat = getActiveChat();
			if (proj && chat) {
				e.preventDefault();
				const sel = globalThis.getSelection?.()?.toString()?.trim() || '';
				projectContextMenu = null;
				fileContextMenu = null;
				chatContextMenu = { x: e.clientX, y: e.clientY, projectId: proj.id, chatId: chat.id, selectedText: sel || undefined };
				renderOverlay();
			}
		};
	}

	root.querySelectorAll<HTMLElement>('[data-ctxexp]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const fmt = (el.getAttribute('data-ctxexp') || 'md') as 'md' | 'txt' | 'pdf' | 'copy' | 'copysel' | 'delete';
			if (chatContextMenu) {
				if (fmt === 'copysel' && chatContextMenu.selectedText) {
					copyTextToClipboard(chatContextMenu.selectedText);
				} else if (fmt === 'delete') {
					const p = projects.find(x => x.id === chatContextMenu!.projectId);
					if (p) {
						const idx = p.chats.findIndex(c => c.id === chatContextMenu!.chatId);
						if (idx !== -1) {
							const [removed] = p.chats.splice(idx, 1);
							lastDeletedChat = { projectId: p.id, chat: removed };
							if (p.chats.length === 0) {
								const freshId = `c_${Date.now().toString(36)}`;
								p.chats.push({ id: freshId, title: 'New Conversation', age: 'now' });
							}
							if (activeChatId === removed.id) {
								activeChatId = p.chats[0]?.id || '';
							}
							saveProjects();
							renderIdeAgentPanel();
						}
					}
				} else if (fmt === 'md' || fmt === 'txt' || fmt === 'pdf' || fmt === 'copy') {
					exportChatDocument(chatContextMenu.projectId, chatContextMenu.chatId, fmt);
				}
				chatContextMenu = null;
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-jumpprompt]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [msgIdxStr, dotIdxStr] = (el.getAttribute('data-jumpprompt') || '').split(':');
			const targetDotIdx = Number(dotIdxStr || '0');
			activePromptDotIdx = targetDotIdx;
			promptRailManualLockUntil = Date.now() + 700;
			root.querySelectorAll<HTMLElement>('[data-jumpprompt]').forEach((dot, idx) => {
				dot.classList.toggle('active', idx === targetDotIdx);
			});
			const anchor = root.querySelector<HTMLElement>(`[data-promptanchor="${msgIdxStr}"]`);
			anchor?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		};
	});

	bindWorkingDetailsToggles(root, false);

	root.querySelectorAll<HTMLElement>('[data-copymsg]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const mid = el.getAttribute('data-copymsg');
			const msg = getActiveChat()?.messages?.find(m => m.id === mid);
			if (msg?.text) {
				copyTextToClipboard(msg.text);
				copiedMsgId = msg.id;
				renderOverlay();
				globalThis.setTimeout(() => {
					if (copiedMsgId === msg.id) {
						copiedMsgId = null;
						if (overlayVisible) {
							renderOverlay();
						}
					}
				}, 1500);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-rewindmsg]').forEach(el => {
		el.onclick = async (e) => {
			e.stopPropagation();
			const idx = Number(el.getAttribute('data-rewindmsg') ?? '-1');
			const chat = getActiveChat();
			if (!chat?.messages || idx < 0 || idx >= chat.messages.length) {
				return;
			}
			const promptText = chat.messages[idx]?.text || '';
			const runIds = chat.messages
				.slice(idx)
				.map(m => m.runId)
				.filter((r): r is string => Boolean(r));
			const rect = el.getBoundingClientRect();
			const req = { chatId: chat.id, msgIndex: idx, promptText, runIds };
			const activePath = getActiveProject()?.path || workspaceInfo.path || '';
			const gitInfo = await commandServiceRef?.executeCommand<{ isPushed?: boolean }>('nodal.internal.checkGitPushed', activePath);
			// Always confirm before reversing/undoing
			pendingRewind = {
				...req,
				isPushed: Boolean(gitInfo?.isPushed),
				anchorRect: { left: rect.left, bottom: rect.bottom, top: rect.top, right: rect.right }
			};
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-msgaction]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [mid, idxStr] = (el.getAttribute('data-msgaction') || '').split(':');
			const chat = getActiveChat();
			const msg = chat?.messages?.find(m => m.id === mid);
			const act = msg?.actions?.[Number(idxStr)];
			if (act && commandServiceRef) {
				void commandServiceRef.executeCommand(act.command, ...(act.args ?? []));
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-topmenu]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const menu = el.getAttribute('data-topmenu') as TopMenuId;
			openTopMenu = openTopMenu === menu ? null : menu;
			overviewPopupOpen = false;
			openProjectMenuId = null;
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-projmenu]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-projmenu');
			openProjectMenuId = openProjectMenuId === id ? null : id;
			openTopMenu = null;
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-newchatproj]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-newchatproj');
			const p = projects.find(x => x.id === id);
			if (p) {
				p.expanded = true;
				const cid = `c_${Date.now().toString(36)}`;
				p.chats.unshift({
					id: cid,
					title: `Conversation ${p.chats.length + 1}`,
					age: 'now'
				});
				activeProjectId = p.id;
				activeChatId = cid;
				openProjectMenuId = null;
				saveProjects();
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-selectchat]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [pid, cid] = (el.getAttribute('data-selectchat') || '').split(':');
			const p = projects.find(x => x.id === pid);
			if (p) {
				const projectChanged = activeProjectId !== p.id;
				activeProjectId = p.id;
				activeChatId = cid || p.chats[0]?.id || activeChatId;
				mainScreenView = 'chat';
				p.expanded = true;
				if (projectChanged) {
					selectedPreviewFile = null;
					terminalHistory += `\nSwitched active terminal project to: ${p.path || p.name}\n\n`;
					void loadWorkspaceData(false);
				}
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-projact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [act, id] = (el.getAttribute('data-projact') || '').split(':');
			const p = projects.find(x => x.id === id);
			openProjectMenuId = null;
			if (!p) {
				return;
			}
			if (act === 'pin') {
				p.pinned = !p.pinned;
				saveProjects();
				renderOverlay();
			} else if (act === 'copy') {
				void globalThis.navigator?.clipboard?.writeText(p.name);
				renderOverlay();
			} else if (act === 'settings') {
				settingsModalOpen = true;
				renderOverlay();
			} else if (act === 'reveal') {
				void commandServiceRef?.executeCommand('nodal.internal.revealInExplorer', p.path || workspaceInfo.path);
				renderOverlay();
			} else if (act === 'delete') {
				projects = projects.filter(x => x.id !== id);
				if (activeProjectId === id && projects[0]) {
					activeProjectId = projects[0].id;
					activeChatId = projects[0].chats[0]?.id || activeChatId;
				}
				saveProjects();
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-delchat]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [pid, cid] = (el.getAttribute('data-delchat') || '').split(':');
			const p = projects.find(x => x.id === pid);
			if (p) {
				const idx = p.chats.findIndex(c => c.id === cid);
				if (idx !== -1) {
					const [removed] = p.chats.splice(idx, 1);
					lastDeletedChat = { projectId: pid, chat: removed };
					if (activeChatId === cid) {
						activeChatId = p.chats[0]?.id || '';
					}
					saveProjects();
					renderOverlay();
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-exportchat]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [pid, cid] = (el.getAttribute('data-exportchat') || '').split(':');
			const p = projects.find(x => x.id === pid);
			const c = p?.chats.find(x => x.id === cid);
			if (p && c) {
				const blob = new Blob([`# ${p.name} \u2014 ${c.title}\n\nExported from Nodal Agent Mode.\n`], { type: 'text/markdown' });
				const url = URL.createObjectURL(blob);
				const a = globalThis.document.createElement('a');
				a.href = url;
				a.download = `${c.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
				a.click();
				URL.revokeObjectURL(url);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-pickmodel]').forEach(el => {
		el.onclick = () => {
			activeModel = el.getAttribute('data-pickmodel') || activeModel;
			modelMenuOpen = false;
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-upgrade]').forEach(el => {
		el.onclick = () => {
			const plan = el.getAttribute('data-upgrade') || 'pro';
			globalThis.open?.(`https://nodal-web-app.vercel.app/pricing?plan=${encodeURIComponent(plan)}`, '_blank', 'noopener');
		};
	});

	const usageBtn = root.querySelector<HTMLElement>('#nodalViewUsageBtn');
	if (usageBtn) {
		usageBtn.onmouseenter = () => {
			if (!showUsagePreview) {
				showUsagePreview = true;
				renderOverlay();
			}
		};
	}

	root.querySelectorAll<HTMLElement>('[data-action]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-action');
			if (act === 'toggleModelMenu') {
				modelMenuOpen = !modelMenuOpen;
				if (!modelMenuOpen) {
					showUsagePreview = false;
				}
				renderOverlay();
				return;
			}
			if (act === 'toggleUsagePreview') {
				showUsagePreview = !showUsagePreview;
				renderOverlay();
				return;
			}
			openTopMenu = null;
			openProjectMenuId = null;
			if (act === 'close') {
				overviewPopupOpen = false;
				switchToIdeWindow();
			} else if (act === 'signIn') {
				void commandServiceRef?.executeCommand('nodal.openSetupWizard');
			} else if (act === 'signOut') {
				authState = { signedIn: false };
				settingsModalOpen = false;
				renderStandaloneSettingsModal();
				void commandServiceRef?.executeCommand('nodal.signOut');
				renderOverlay();
				syncSidebarSignedOutSplash();
			} else if (act === 'previewSignedIn') {
				authState = { signedIn: true, name: 'Preview Mode', email: 'Sign in via Settings to connect credits', credits: 100 };
				renderOverlay();
				void loadWorkspaceData();
			} else if (act === 'openPluginsMain') {
				mainScreenView = 'plugins';
				selectedPluginIdx = null;
				overviewPopupOpen = false;
				if (!openVsxLoadedOnce) {
					void fetchOpenVsx(pluginSearchQuery);
				}
				renderOverlay();
			} else if (act === 'closePluginsMain') {
				mainScreenView = 'chat';
				selectedPluginIdx = null;
				renderOverlay();
			} else if (act === 'refreshGit') {
				void refreshGitState();
			} else if (act === 'toggleLeft') {
				leftRailOpen = !leftRailOpen;
				if (leftRailOpen) {
					animateLeftOpen = true;
					// On small/split screens (<= 1000px), smoothly close right sidebar as left sidebar opens
					if (isSmallViewport() && rightDrawerOpen) {
						rightDrawerOpen = false;
						animateRightClose = true;
					}
					renderOverlay();
				} else {
					const leftEl = root.querySelector<HTMLElement>('#nodalLeftRail');
					const resEl = root.querySelector<HTMLElement>('#nodalLeftResizer');
					if (leftEl && resEl) {
						leftEl.classList.add('collapsed');
						resEl.classList.add('hidden');
						globalThis.setTimeout(() => renderOverlay(), 260);
					} else {
						renderOverlay();
					}
				}
			} else if (act === 'toggleOverviewPopup') {
				overviewPopupOpen = !overviewPopupOpen;
				renderOverlay();
			} else if (act === 'toggleRightDrawer') {
				rightDrawerOpen = !rightDrawerOpen;
				overviewPopupOpen = false;
				if (rightDrawerOpen) {
					animateRightOpen = true;
					// Opening the right sidebar directly shows the centered tool launcher list
					currentRightTab = 'launcher';
					// On small/split screens (<= 1000px), smoothly close left sidebar as right sidebar opens
					if (isSmallViewport() && leftRailOpen) {
						leftRailOpen = false;
						animateLeftClose = true;
					}
					renderOverlay();
				} else {
					const rightEl = root.querySelector<HTMLElement>('#nodalRightDrawer');
					const resEl = root.querySelector<HTMLElement>('#nodalRightResizer');
					if (rightEl && resEl) {
						rightEl.classList.add('collapsed');
						resEl.classList.add('hidden');
						globalThis.setTimeout(() => renderOverlay(), 260);
					} else {
						renderOverlay();
					}
				}
			} else if (act === 'openProjectState') {
				const targetRoot = getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand('nodal.projectMemory.openState', targetRoot);
			} else if (act === 'openProjectHandoff') {
				const targetRoot = getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand('nodal.projectMemory.openHandoff', targetRoot);
			} else if (act === 'resumeProjectMemory') {
				const targetRoot = getActiveProject()?.path || workspaceInfo.path || '';
				void (async () => {
					const report = await commandServiceRef?.executeCommand<{ whereWeLeftOff?: string }>('nodal.projectMemory.resume', targetRoot);
					const chat = getActiveChat();
					if (chat && report?.whereWeLeftOff) {
						chat.messages = chat.messages ?? [];
						chat.messages.push({
							id: `resume_${Date.now().toString(36)}`,
							role: 'assistant',
							text: report.whereWeLeftOff,
							time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
						});
						saveProjects();
						renderOverlay();
						renderIdeAgentPanel();
					}
				})();
			} else if (act === 'resetProjectMemory') {
				const targetRoot = getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand('nodal.projectMemory.reset', targetRoot);
			} else if (act === 'createProject' || act === 'openFolder') {
				newProjectParentPath = getActiveProject()?.path || workspaceInfo.path || '';
				newProjectNameDraft = '';
				newProjectGithubUrl = '';
				newProjectError = '';
				newProjectCloning = false;
				newProjectSource = 'choose';
				newProjectModalOpen = true;
				renderOverlay();
			} else if (act === 'projSourceChoose') {
				newProjectSource = 'choose';
				newProjectError = '';
				renderOverlay();
			} else if (act === 'projSourceCloud') {
				newProjectSource = 'cloud';
				newProjectError = '';
				renderOverlay();
				globalThis.setTimeout(() => root.querySelector<HTMLInputElement>('#nodalGithubUrlInput')?.focus(), 20);
			} else if (act === 'projSourceLocal') {
				newProjectSource = 'local';
				newProjectShowNameStep = false;
				newProjectError = '';
				renderOverlay();
			} else if (act === 'projSkipToCreate') {
				newProjectShowNameStep = true;
				renderOverlay();
				globalThis.setTimeout(() => root.querySelector<HTMLInputElement>('#nodalNewProjName')?.focus(), 20);
			} else if (act === 'projBackToAddFolder') {
				newProjectShowNameStep = false;
				renderOverlay();
			} else if (act === 'closeNewProjectModal') {
				newProjectModalOpen = false;
				newProjectShowNameStep = false;
				newProjectError = '';
				renderOverlay();
			} else if (act === 'openExistingLocalFolder') {
				const initDir = getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand<{ cancelled?: boolean; path?: string }>('nodal.internal.pickFolderDialog', initDir).then(res => {
					if (res && !res.cancelled && res.path) {
						const folderName = res.path.split(/[\\/]/).filter(Boolean).pop() || res.path;
						const proj = syncWorkspaceProject(folderName, res.path);
						newProjectModalOpen = false;
						selectedPreviewFile = null;
						terminalHistory += `\nOpened project folder: ${proj.path}\n\n`;
						void loadWorkspaceData(false);
						renderOverlay();
					}
				});
			} else if (act === 'browseNewProjectParent') {
				const nameEl = root.querySelector<HTMLInputElement>('#nodalNewProjName');
				if (nameEl) {
					newProjectNameDraft = nameEl.value;
				}
				const initDir = newProjectParentPath || getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand<{ cancelled?: boolean; path?: string }>('nodal.internal.pickFolderDialog', initDir).then(res => {
					if (res && !res.cancelled && res.path) {
						newProjectParentPath = res.path;
						renderOverlay();
					}
				});
			} else if (act === 'commandPalette') {
				// Stay in Agent Mode - open Nodal Overview quick launcher instead of leaving Agent Mode
				overviewPopupOpen = true;
				renderOverlay();
			} else if (act === 'resetSizes') {
				leftWidth = 264;
				rightWidth = 520;
				saveNumber(LEFT_WIDTH_KEY, leftWidth);
				saveNumber(RIGHT_WIDTH_KEY, rightWidth);
				renderOverlay();
			} else if (act === 'reloadWindow') {
				globalThis.location?.reload();
			} else if (act === 'undoDeleteChat' && lastDeletedChat) {
				const target = projects.find(p => p.id === lastDeletedChat!.projectId);
				if (target) {
					target.chats.unshift(lastDeletedChat.chat);
					activeChatId = lastDeletedChat.chat.id;
					saveProjects();
				}
				lastDeletedChat = null;
				renderOverlay();
			} else if (act === 'newChat') {
				mainScreenView = 'chat';
				const target = getActiveProject();
				if (target) {
					target.expanded = true;
					const cid = `c_${Date.now().toString(36)}`;
					target.chats.unshift({
						id: cid,
						title: `Conversation ${target.chats.length + 1}`,
						age: 'now'
					});
					activeChatId = cid;
					saveProjects();
					renderOverlay();
				}
			} else if (act === 'openSettings') {
				settingsModalOpen = true;
				overviewPopupOpen = false;
				renderOverlay();
			} else if (act === 'closeSettings' || act === 'closeSettingsBackdrop') {
				settingsModalOpen = false;
				renderStandaloneSettingsModal();
				if (overlayVisible) {
					renderOverlay();
				}
			} else if (act === 'checkUpdates') {
				void commandServiceRef?.executeCommand('nodal.checkForUpdates');
			} else if (act === 'openVsSettings') {
				// Stay in Agent Mode - open Themes & Layout tab inside Nodal Settings
				settingsModalOpen = true;
				settingsTab = 'themes';
				renderOverlay();
			} else if (act === 'refreshFiles') {
				void loadWorkspaceData(false);
			} else if (act === 'voiceDictate') {
				void toggleVoiceSession('dictate');
			} else if (act === 'liveVoice') {
				void toggleVoiceSession('live');
			} else if (act === 'finishVoiceDictate') {
				finishDictationRecording();
			} else if (act === 'sendLiveNow') {
				finishLiveTurnRecording();
			} else if (act === 'interruptVoice') {
				interruptAgentAndVoice(false);
			} else if (act === 'dismissVoiceError') {
				voiceError = '';
				renderVoiceUiPreservingDraft();
			} else if (act === 'stopVoice') {
				stopVoiceSession();
			} else if (act === 'endLiveCall') {
				endLiveCallAndSummarize();
			} else if (act === 'toggleCallMicMute') {
				liveCallMicMuted = !liveCallMicMuted;
				renderVoiceUiPreservingDraft();
			} else if (act === 'toggleCallSpeakerMute') {
				liveCallSpeakerMuted = !liveCallSpeakerMuted;
				if (liveCallSpeakerMuted) { cancelSpeechSynthesis(); }
				renderVoiceUiPreservingDraft();
			} else if (act === 'toggleCallCollapse') {
				liveCallCollapsed = !liveCallCollapsed;
				renderVoiceUiPreservingDraft();
			} else if (act === 'undoSavedMemory') {
				if (savedMemoryToast && commandServiceRef) {
					const activePath = getActiveProject()?.path || workspaceInfo.path || '';
					void commandServiceRef.executeCommand('nodal.internal.deleteMemoryItem', savedMemoryToast.id, savedMemoryToast.scope, activePath);
				}
				savedMemoryToast = null;
				renderOverlay();
				renderIdeAgentPanel();
			} else if (act === 'dismissSavedMemory') {
				savedMemoryToast = null;
				renderOverlay();
				renderIdeAgentPanel();
			} else if (act === 'toggleCanvasInspect') {
				canvasInspectMode = !canvasInspectMode;
				renderOverlay();
			} else if (act === 'clearHighlightedEl') {
				highlightedUiElement = null;
				void commandServiceRef?.executeCommand('nodal.internal.setHighlightedElement', null);
				renderOverlay();
			} else if (act === 'navBack') {
				if (chatNavIndex > 0) {
					chatNavIndex -= 1;
					const item = chatNavHistory[chatNavIndex];
					if (item) {
						activeProjectId = item.projectId;
						activeChatId = item.chatId;
						renderOverlay();
					}
				}
			} else if (act === 'navForward') {
				if (chatNavIndex < chatNavHistory.length - 1) {
					chatNavIndex += 1;
					const item = chatNavHistory[chatNavIndex];
					if (item) {
						activeProjectId = item.projectId;
						activeChatId = item.chatId;
						renderOverlay();
					}
				}
			} else if (act === 'toggleSidebarSearch') {
				sidebarSearchOpen = !sidebarSearchOpen;
				if (!sidebarSearchOpen) {
					sidebarSearchQuery = '';
				}
				renderOverlay();
				if (sidebarSearchOpen) {
					root.querySelector<HTMLInputElement>('#nodalSidebarSearchInput')?.focus();
				}
			} else if (act === 'toggleAttachMenu') {
				attachMenuOpen = !attachMenuOpen;
				if (attachMenuOpen && !workspaceFileTree) {
					void loadWorkspaceData(false);
				}
				renderOverlay();
			} else if (act === 'cancelRewindModal') {
				pendingRewind = null;
				pendingUndoRunId = null;
				renderOverlay();
			} else if (act === 'confirmRewindLocal' && pendingRewind) {
				void executeChatRewind(pendingRewind);
			} else if (act === 'confirmUndoRun' && pendingUndoRunId) {
				const rid = pendingUndoRunId;
				pendingUndoRunId = null;
				renderOverlay();
				void commandServiceRef?.executeCommand('nodal.undoLastRun', rid === '__latest__' ? undefined : rid).then(() => {
					void refreshReviewDiffs();
					void loadWorkspaceData(false);
				});
			} else if (act === 'closeTemplatePreview') {
				previewTemplate = null;
				renderOverlay();
			} else if (act === 'buildCustomTemplate' && previewTemplate) {
				const t = previewTemplate;
				previewTemplate = null;
				renderOverlay();
				submitAgentPrompt(`Build a responsive Next.js page inspired by template "${t.name}" (id: ${t.id}, owner: ${t.owner}, licence: ${t.licence}). Apply my customized design tokens: Primary colour ${customTplPrimary}, Accent colour ${customTplAccent}, Font family ${customTplFont}. First propose a detailed plan with propose_plan and wait for my approval before creating files.`);
			} else if (act === 'reloadRulebook') {
				void loadAgentsRulebook();
			} else if (act === 'saveRulebook') {
				const ed = root.querySelector<HTMLTextAreaElement>('#nodalRulebookEditor');
				const nextContent = ed ? ed.value : rulebookContent;
				rulebookContent = nextContent;
				const activePath = getActiveProject()?.path || workspaceInfo.path || '';
				void commandServiceRef?.executeCommand<{ ok: boolean; path?: string; error?: string }>('nodal.internal.saveAgentsRulebook', activePath, nextContent).then(res => {
					rulebookStatus = res?.ok ? `Saved to ${res.path}` : (res?.error || 'Could not save AGENTS.md');
					renderOverlay();
				});
			} else if (act === 'refreshReview') {
				void refreshReviewDiffs();
			} else if (act === 'undoLastRun') {
				pendingUndoRunId = reviewRunId || '__latest__';
				renderOverlay();
			} else if (act === 'undoSavedMemory') {
				if (savedMemoryToast && commandServiceRef) {
					const activePath = getActiveProject()?.path || workspaceInfo.path || '';
					void commandServiceRef.executeCommand('nodal.internal.deleteMemoryItem', savedMemoryToast.id, savedMemoryToast.scope, activePath);
				}
				savedMemoryToast = null;
				if (overlayVisible) { renderOverlay(); }
				renderIdeAgentPanel();
			} else if (act === 'dismissSavedMemory') {
				savedMemoryToast = null;
				if (overlayVisible) { renderOverlay(); }
				renderIdeAgentPanel();
			} else if (act === 'cancelRewindModal') {
				pendingRewind = null;
				pendingUndoRunId = null;
				renderIdeAgentPanel();
			} else if (act === 'confirmRewindLocal' && pendingRewind) {
				void executeChatRewind(pendingRewind);
			} else if (act === 'cancelTurn') {
				interruptAgentAndVoice(false);
			} else if (act === 'sendPrompt') {
				const input = root.querySelector<HTMLTextAreaElement>('#nodalAmInput');
				const text = (input?.value || amInputDraft).trim();
				if (text) {
					amInputDraft = '';
					if (input) {
						input.value = '';
						input.style.height = 'auto';
					}
					submitAgentPrompt(text);
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-attachfile]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const fp = el.getAttribute('data-attachfile');
			if (fp && !attachedFiles.includes(fp)) {
				attachedFiles.push(fp);
			}
			attachMenuOpen = false;
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-rmattach]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const fp = el.getAttribute('data-rmattach');
			attachedFiles = attachedFiles.filter(f => f !== fp);
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-previewtpl]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-previewtpl');
			const t = templateCards.find(x => x.id === id);
			if (t) {
				previewTemplate = t;
				customTplPrimary = t.palette[0] || '#0B0F14';
				customTplAccent = t.palette[1] || '#22C55E';
				customTplFont = (t.fonts || 'Inter').split('+')[0].trim() || 'Inter';
				renderOverlay();
			}
		};
	});

	const sidebarSearchEl = root.querySelector<HTMLInputElement>('#nodalSidebarSearchInput');
	if (sidebarSearchEl) {
		sidebarSearchEl.oninput = () => {
			sidebarSearchQuery = sidebarSearchEl.value;
			renderOverlay();
			const next = root.querySelector<HTMLInputElement>('#nodalSidebarSearchInput');
			if (next) {
				next.focus();
				next.selectionStart = next.selectionEnd = next.value.length;
			}
		};
	}

	const tplSearchForm = root.querySelector<HTMLFormElement>('#nodalTplSearchForm');
	if (tplSearchForm) {
		tplSearchForm.onsubmit = (e) => {
			e.preventDefault();
			templateSearchQuery = root.querySelector<HTMLInputElement>('#nodalTplSearchInput')?.value.trim() || '';
			void fetchTemplateCards(templateCategory, templateSearchQuery);
		};
	}

	const tplPrimaryEl = root.querySelector<HTMLInputElement>('#nodalTplPrimary');
	if (tplPrimaryEl) {
		tplPrimaryEl.onchange = () => { customTplPrimary = tplPrimaryEl.value; renderOverlay(); };
	}
	const tplAccentEl = root.querySelector<HTMLInputElement>('#nodalTplAccent');
	if (tplAccentEl) {
		tplAccentEl.onchange = () => { customTplAccent = tplAccentEl.value; renderOverlay(); };
	}
	const tplFontEl = root.querySelector<HTMLSelectElement>('#nodalTplFont');
	if (tplFontEl) {
		tplFontEl.onchange = () => { customTplFont = tplFontEl.value; renderOverlay(); };
	}

	root.querySelectorAll<HTMLElement>('[data-tplcat]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			templateCategory = el.getAttribute('data-tplcat') || 'All';
			void fetchTemplateCards(templateCategory);
		};
	});

	root.querySelectorAll<HTMLElement>('[data-usetpl]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const id = el.getAttribute('data-usetpl');
			const t = templateCards.find(x => x.id === id);
			if (t) {
				submitAgentPrompt(`Build a responsive Next.js page inspired by template "${t.name}" (id: ${t.id}, owner: ${t.owner}, licence: ${t.licence}, palette: ${t.palette.join(', ')}, fonts: ${t.fonts}). First propose a plan with propose_plan and wait for my approval before creating files.`);
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-openplugin]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const idx = Number(el.getAttribute('data-openplugin') ?? '-1');
			selectedPluginIdx = idx >= 0 ? idx : null;
			mainScreenView = 'plugins';
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-plugintab]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const mode = el.getAttribute('data-plugintab');
			if (mode === 'marketplace' || mode === 'installed') {
				pluginTabMode = mode;
				selectedPluginIdx = null;
				renderOverlay();
			}
		};
	});

	const gitCommitForm = root.querySelector<HTMLFormElement>('#nodalGitCommitForm');
	const gitCommitInput = root.querySelector<HTMLInputElement>('#nodalGitCommitMsg');
	if (gitCommitInput) {
		gitCommitInput.oninput = () => {
			gitCommitMessageDraft = gitCommitInput.value;
		};
	}
	if (gitCommitForm && gitCommitInput) {
		gitCommitForm.onsubmit = async (e) => {
			e.preventDefault();
			const msg = gitCommitInput.value.trim();
			if (!msg || !commandServiceRef || gitCommitBusy) {
				return;
			}
			gitCommitBusy = true;
			gitCommitFeedback = '';
			renderOverlay();
			try {
				const activePath = getActiveProject()?.path || workspaceInfo.path || '';
				const res = await commandServiceRef.executeCommand<{ ok: boolean; output?: string; error?: string }>(
					'nodal.internal.gitCommit',
					activePath,
					msg
				);
				if (res?.ok) {
					gitCommitMessageDraft = '';
					gitCommitFeedback = 'Committed changes successfully.';
					await refreshGitState();
				} else {
					gitCommitFeedback = res?.error || 'Commit failed.';
				}
			} catch (err) {
				gitCommitFeedback = err instanceof Error ? err.message : String(err);
			} finally {
				gitCommitBusy = false;
				renderOverlay();
			}
		};
	}

	root.querySelectorAll<HTMLElement>('[data-toggleplugin]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const idx = Number(el.getAttribute('data-toggleplugin') ?? '-1');
			if (idx >= 0 && TOP_AGENT_PLUGINS[idx]) {
				TOP_AGENT_PLUGINS[idx].active = !TOP_AGENT_PLUGINS[idx].active;
				renderOverlay();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-rtab]').forEach(el => {
		el.onclick = () => {
			const targetTab = (el.getAttribute('data-rtab') as RightTabId) || 'launcher';
			if (targetTab === 'plugins') {
				mainScreenView = 'plugins';
				selectedPluginIdx = null;
				overviewPopupOpen = false;
				if (!openVsxLoadedOnce) {
					void fetchOpenVsx(pluginSearchQuery);
				}
				renderOverlay();
				return;
			}
			const wasClosed = !rightDrawerOpen;
			currentRightTab = targetTab;
			rightDrawerOpen = true;
			if (wasClosed) {
				animateRightOpen = true;
			}
			if (isSmallViewport() && leftRailOpen) {
				leftRailOpen = false;
				animateLeftClose = true;
			}
			overviewPopupOpen = false;
			openTopMenu = null;
			if (currentRightTab === 'files') {
				void loadWorkspaceData(false);
			}
			if (currentRightTab === 'review') {
				void refreshReviewDiffs();
				void refreshGitState();
			}
			if (currentRightTab === 'templates' && !templatesLoadedOnce) {
				void fetchTemplateCards(templateCategory);
			}
			renderOverlay();
		};
	});

	root.querySelectorAll<HTMLElement>('[data-toggleproj]').forEach(el => {
		el.onclick = () => {
			const id = el.getAttribute('data-toggleproj');
			const p = projects.find(x => x.id === id);
			if (p) {
				const projectChanged = activeProjectId !== p.id;
				if (projectChanged) {
					p.expanded = true;
					activeProjectId = p.id;
					activeChatId = p.chats[0]?.id || activeChatId;
					selectedPreviewFile = null;
					terminalHistory += `\nSwitched active terminal project to: ${p.path || p.name}\n\n`;
					saveProjects();
					void loadWorkspaceData(false);
				} else {
					p.expanded = !p.expanded;
					saveProjects();
				}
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

	root.querySelectorAll<HTMLElement>('[data-previewfile]').forEach(el => {
		el.onclick = async () => {
			const relPath = el.getAttribute('data-previewfile');
			if (relPath && commandServiceRef) {
				const activePath = getActiveProject()?.path || workspaceInfo.path || '';
				const res = await commandServiceRef.executeCommand<{ path: string; content: string } | null>('nodal.internal.readFilePreview', relPath, activePath);
				selectedPreviewFile = res ?? { path: relPath, content: '(Unable to preview binary or unreadable file)' };
				renderOverlay();
			}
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
					input.style.height = 'auto';
					input.style.height = `${Math.min(input.scrollHeight, 84)}px`;
					input.focus();
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-openfile]').forEach(el => {
		el.onclick = async () => {
			const relPath = el.getAttribute('data-openfile');
			if (relPath && commandServiceRef) {
				const activePath = getActiveProject()?.path || workspaceInfo.path || '';
				await commandServiceRef.executeCommand('nodal.internal.openFile', relPath, activePath);
				overlayVisible = false;
				savePersistedMode('ide');
				renderOverlay();
				renderIdeAgentPanel();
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

	root.querySelectorAll<HTMLElement>('[data-memact]').forEach(el => {
		el.onclick = async (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-memact') || '';
			const [op, scope, id] = raw.split(':');
			const activePath = getActiveProject()?.path || workspaceInfo.path || '';
			if (op === 'edit') {
				const list = scope === 'project' ? overlayMemoryState.project : overlayMemoryState.global;
				const item = list.find(i => i.id === id);
				if (item) {
					editingMemoryId = item.id;
					editingMemoryDraft = item.text;
					renderOverlay();
				}
				return;
			}
			if (op === 'cancel') {
				editingMemoryId = null;
				editingMemoryDraft = '';
				renderOverlay();
				return;
			}
			if (op === 'save' && commandServiceRef) {
				const inp = root.querySelector<HTMLInputElement>('#nodalMemEditInput');
				const nextText = (inp?.value ?? editingMemoryDraft).trim();
				if (nextText) {
					await commandServiceRef.executeCommand('nodal.internal.updateMemoryItem', id, scope, nextText, activePath);
				}
				editingMemoryId = null;
				editingMemoryDraft = '';
				await loadOverlayMemory();
				return;
			}
			if (op === 'del' && commandServiceRef) {
				await commandServiceRef.executeCommand('nodal.internal.deleteMemoryItem', id, scope, activePath);
				await loadOverlayMemory();
				return;
			}
			if (op === 'clear' && commandServiceRef) {
				await commandServiceRef.executeCommand('nodal.internal.clearMemory', scope || 'all', activePath);
				await loadOverlayMemory();
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-stab]').forEach(el => {
		el.onclick = () => {
			const nextTab = (el.getAttribute('data-stab') as SettingsTabId) || 'general';
			settingsTab = nextTab;
			// Switch sections in-place with ZERO modal reload/flicker
			root.querySelectorAll<HTMLElement>('[data-stab]').forEach(btn => {
				btn.classList.toggle('active', btn.getAttribute('data-stab') === nextTab);
			});
			root.querySelectorAll<HTMLElement>('[data-spanel]').forEach(panelEl => {
				panelEl.style.display = panelEl.getAttribute('data-spanel') === nextTab ? 'flex' : 'none';
			});
			if (nextTab === 'memory' && overlayMemoryState.global.length === 0 && overlayMemoryState.project.length === 0) {
				void loadOverlayMemory();
			}
			if (nextTab === 'rulebook') {
				const activePath = getActiveProject()?.path || workspaceInfo.path || '';
				if (!rulebookContent || rulebookLoadedFor !== activePath) {
					void loadAgentsRulebook();
				}
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-setpref]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-setpref') || '';
			const sep = raw.indexOf(':');
			if (sep <= 0) { return; }
			const key = raw.slice(0, sep);
			const val = raw.slice(sep + 1);
			if (key === 'queueMode' && (val === 'queue' || val === 'immediate')) {
				agentQueueMode = val;
				globalThis.localStorage?.setItem('nodal.agent.queueMode', val);
			} else if (key === 'sendKey' && (val === 'enter' || val === 'ctrl+enter')) {
				agentSendKey = val;
				globalThis.localStorage?.setItem('nodal.agent.sendKey', val);
			} else if (key === 'notifyComplete') {
				agentNotifyComplete = val === 'true';
				globalThis.localStorage?.setItem('nodal.agent.notifyComplete', String(agentNotifyComplete));
			} else if (key === 'notifyApproval') {
				agentNotifyApproval = val === 'true';
				globalThis.localStorage?.setItem('nodal.agent.notifyApproval', String(agentNotifyApproval));
			} else if (key === 'approvalPolicy' && (val === 'risky' || val === 'always')) {
				agentApprovalPolicy = val;
				globalThis.localStorage?.setItem('nodal.agent.approvalPolicy', val);
			}
			const segWrap = el.closest('.nodal-set-seg');
			if (segWrap) {
				segWrap.querySelectorAll<HTMLElement>('button').forEach(b => b.classList.remove('active'));
				el.classList.add('active');
			}
		};
	});

	root.querySelectorAll<HTMLElement>('[data-model]').forEach(el => {
		el.onclick = () => {
			activeModel = el.getAttribute('data-model') || activeModel;
			if (overlayVisible) {
				renderOverlay();
			} else {
				renderStandaloneSettingsModal();
			}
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
			applySchemeBothWays(schemeSelect.value);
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

	const previewUrlForm = root.querySelector<HTMLFormElement>('#nodalPreviewUrlForm');
	if (previewUrlForm) {
		previewUrlForm.onsubmit = (e) => {
			e.preventDefault();
			const val = root.querySelector<HTMLInputElement>('#nodalPreviewUrlInput')?.value.trim();
			if (val) {
				previewUrl = /^https?:\/\//i.test(val) ? val : `http://${val}`;
				renderOverlay();
			}
		};
	}

	const elTargetForm = root.querySelector<HTMLFormElement>('#nodalElementTargetForm');
	if (elTargetForm) {
		elTargetForm.onsubmit = async (e) => {
			e.preventDefault();
			const raw = root.querySelector<HTMLInputElement>('#nodalElText')?.value.trim();
			if (!raw || !commandServiceRef) {
				return;
			}
			const isTag = /^[a-z][a-z0-9-]*$/i.test(raw) && raw.length <= 12;
			const resolved = await commandServiceRef.executeCommand<{
				tagName: string;
				label?: string;
				className?: string;
				textContent?: string;
				sourceFile?: string;
				startLine?: number;
			} | null>('nodal.internal.setHighlightedElement', {
				tagName: isTag ? raw.toLowerCase() : 'div',
				label: raw,
				className: raw.includes('-') || raw.includes('_') ? raw : undefined,
				textContent: raw,
				domPath: `body > ... > ${raw}`,
				pageLayoutSummary: `Active preview at ${previewUrl}`,
				workspacePath: getActiveProject()?.path || workspaceInfo.path || ''
			});
			highlightedUiElement = resolved ?? { tagName: isTag ? raw.toLowerCase() : 'div', label: raw, textContent: raw };
			renderOverlay();
		};
	}

	const cloneForm = root.querySelector<HTMLFormElement>('#nodalCloneGithubForm');
	if (cloneForm) {
		cloneForm.onsubmit = async (e) => {
			e.preventDefault();
			const urlVal = root.querySelector<HTMLInputElement>('#nodalGithubUrlInput')?.value.trim() || '';
			const parentVal = root.querySelector<HTMLInputElement>('#nodalCloneParentInput')?.value.trim() || '';
			if (!urlVal || !commandServiceRef) {
				return;
			}
			newProjectGithubUrl = urlVal;
			newProjectParentPath = parentVal;
			newProjectCloning = true;
			newProjectError = '';
			renderOverlay();
			const res = await commandServiceRef.executeCommand<{ ok: boolean; name?: string; path?: string; error?: string }>('nodal.internal.cloneGithubRepo', urlVal, parentVal);
			newProjectCloning = false;
			if (res?.ok && res.path) {
				newProjectModalOpen = false;
				syncWorkspaceProject(res.name || 'GitHub Project', res.path);
				selectedPreviewFile = null;
				terminalHistory += `\nCloned GitHub repository to: ${res.path}\n\n`;
				void loadWorkspaceData(false);
			} else {
				newProjectError = res?.error || 'Could not clone repository.';
			}
			renderOverlay();
		};
	}

	const newProjForm = root.querySelector<HTMLFormElement>('#nodalNewProjectForm');
	if (newProjForm) {
		newProjForm.onsubmit = async (e) => {
			e.preventDefault();
			const nameInput = root.querySelector<HTMLInputElement>('#nodalNewProjName');
			const parentInput = root.querySelector<HTMLInputElement>('#nodalNewProjParent');
			const name = nameInput?.value.trim() || '';
			const parentDir = parentInput?.value.trim() || newProjectParentPath || workspaceInfo.path || '';
			if (!name || !commandServiceRef) {
				return;
			}
			const created = await commandServiceRef.executeCommand<{ name: string; path: string } | null>('nodal.internal.createProjectFolder', parentDir, name);
			newProjectModalOpen = false;
			if (created?.path) {
				syncWorkspaceProject(created.name, created.path);
				selectedPreviewFile = null;
				terminalHistory += `\nCreated and opened project folder: ${created.path}\n\n`;
				void loadWorkspaceData(false);
			}
			renderOverlay();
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

function renderIdeAgentPanel(): void {
	const doc = globalThis.document;
	if (!doc) {
		return;
	}
	const auxBar = doc.querySelector<HTMLElement>('.part.auxiliarybar');
	if (!auxBar) {
		return;
	}
	ensureStyles();
	auxBar.style.position = 'relative';

	if (!idePanelResizeBound && typeof ResizeObserver !== 'undefined') {
		idePanelResizeBound = true;
		let rafPending = false;
		const ro = new ResizeObserver(() => {
			if (overlayVisible || rafPending) {
				return;
			}
			rafPending = true;
			globalThis.requestAnimationFrame?.(() => {
				rafPending = false;
				if (!overlayVisible) {
					renderIdeAgentPanel();
				}
			});
		});
		ro.observe(auxBar);
	}

	let panel = doc.getElementById(IDE_AGENT_PANEL_ID);
	if (!panel) {
		panel = doc.createElement('div');
		panel.id = IDE_AGENT_PANEL_ID;
		auxBar.appendChild(panel);
	}

	// Preserve IDE composer draft, focus, caret, and scroll position across live streaming updates
	const prevIdeInput = panel.querySelector<HTMLTextAreaElement>('#nodalIdeInput');
	if (prevIdeInput) {
		ideInputDraft = prevIdeInput.value;
	}
	const ideHadFocus = Boolean(prevIdeInput && doc.activeElement === prevIdeInput);
	const ideSelStart = prevIdeInput?.selectionStart ?? ideInputDraft.length;
	const ideSelEnd = prevIdeInput?.selectionEnd ?? ideInputDraft.length;
	const prevIdeThread = panel.querySelector<HTMLElement>('#nodalIdeChatThread');
	const prevIdeScrollTop = prevIdeThread ? prevIdeThread.scrollTop : null;
	const ideWasNearBottom = prevIdeThread
		? (prevIdeThread.scrollHeight - prevIdeThread.scrollTop - prevIdeThread.clientHeight < 56)
		: true;

	const winW = globalThis.innerWidth || 1280;
	const auxWidth = Math.round(auxBar.getBoundingClientRect().width || auxBar.clientWidth);
	const isWide50 = auxWidth >= winW * 0.50;
	if (lastIdeWide50 !== null && lastIdeWide50 !== isWide50) {
		// Crossing the 50% threshold always auto-opens (or auto-collapses) Sessions
		ideSessionsManualToggle = null;
	}
	lastIdeWide50 = isWide50;
	const showSessions = ideSessionsManualToggle !== null ? ideSessionsManualToggle : isWide50;

	const activeProj = getActiveProject();
	const activeChat = getActiveChat();
	const msgs = activeChat?.messages ?? [];
	const userPrompts = msgs.map((m, idx) => ({ msg: m, idx })).filter(x => x.msg.role === 'user');
	const clampedDot = Math.min(activePromptDotIdx, Math.max(0, userPrompts.length - 1));
	const curRun = getChatRunState(activeChat?.id);
	// Show sessions belonging specifically to the currently open IDE project
	const projectChats = (activeProj?.chats ?? []).map(c => ({ proj: activeProj, chat: c }));

	setSafeHtml(panel, `
		<div style="flex:1;display:flex;flex-direction:column;min-width:0;position:relative;background:var(--vscode-sideBar-background, #0B100D);">
			<header style="height:38px;padding:0 10px;border-bottom:1px solid var(--vscode-sideBar-border, var(--vscode-panel-border, rgba(255,255,255,0.08)));background:var(--vscode-sideBarSectionHeader-background, var(--vscode-sideBar-background, transparent));display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;">
				<div style="display:flex;align-items:center;gap:7px;min-width:0;">
					<span style="display:inline-flex;">${renderNodalLogo(16)}</span>
					<span style="font-weight:600;font-size:12px;color:var(--vscode-foreground, #F8FAFC);">Nodal Agent</span>
					<span style="font-size:10.5px;color:var(--vscode-descriptionForeground, #64748B);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(activeProj?.name || '')}</span>
				</div>
				<div style="display:flex;align-items:center;gap:4px;">
					<button class="nodal-icon-btn" style="width:24px;height:24px;" title="New Conversation" data-ideact="newChat">${ICONS.plus}</button>
					<button class="nodal-pill" style="padding:2px 8px;font-size:10.5px;border-color:rgba(34,197,94,0.4);color:#4ADE80;" data-ideact="openFullAgent" title="Open Full-Screen Agent Mode">Expand</button>
					<button class="nodal-icon-btn ${showSessions ? 'active' : ''}" style="width:24px;height:24px;" title="Toggle Sessions on Right (auto-opens at 50% width)" data-ideact="toggleSessions">${ICONS.rightSidebar}</button>
				</div>
			</header>

			<div style="flex:1;position:relative;min-height:0;display:flex;flex-direction:column;">
				${userPrompts.length > 0 ? `
					<div class="nodal-prompt-rail" style="left:4px;">
						<span style="font-size:9px;color:var(--vscode-descriptionForeground, #64748B);font-weight:600;">${userPrompts.length}</span>
						${userPrompts.map((up, pIdx) => `
							<div class="nodal-pdot-wrap">
								<button class="nodal-pdot ${pIdx === clampedDot ? 'active' : ''}" data-idejump="${up.idx}:${pIdx}"></button>
								<div class="nodal-pdot-tip">#${pIdx + 1} · ${escapeHtml(up.msg.text.replace(/\s+/g, ' ').slice(0, 48))}</div>
							</div>
						`).join('')}
					</div>
				` : ''}
				<button id="nodalIdeScrollBottom" class="nodal-scroll-bottom-btn" title="Scroll to bottom" aria-label="Scroll to bottom">
					<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>
				</button>
				<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;padding:12px 12px 12px ${userPrompts.length > 0 ? '28px' : '12px'};gap:12px;min-height:0;" id="nodalIdeChatThread">
				${msgs.length === 0 ? `
					<div style="margin:auto;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;padding:18px 14px;">
						<div style="display:inline-flex;padding:12px;border-radius:16px;background:radial-gradient(circle, rgba(34,197,94,0.14) 0%, transparent 72%);">${renderNodalLogo(40)}</div>
						<div style="font-weight:600;font-size:14.5px;color:var(--vscode-foreground, #F8FAFC);letter-spacing:-0.01em;">Build with Nodal Agent</div>
						<div style="font-size:11.5px;color:var(--vscode-descriptionForeground, #64748B);max-width:240px;line-height:1.5;">Ask Nodal to plan, edit UI, or build features in <strong style="color:var(--vscode-foreground, #CBD5E1);font-weight:500;">${escapeHtml(activeProj?.name || 'your project')}</strong>.</div>
						<div style="font-size:10.5px;color:var(--vscode-descriptionForeground, #64748B);opacity:0.8;">Enter to send · Shift+Enter for new line</div>
					</div>
				` : msgs.map((m, idx) => m.role === 'user' ? `
					<div class="nodal-msg-group" data-ideanchor="${idx}" style="align-self:flex-end;max-width:90%;display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
						<div class="nodal-ide-user-bubble">${escapeHtml(m.text)}</div>
						<div class="nodal-msg-meta" style="display:flex;align-items:center;gap:5px;">
							<span style="font-size:9.5px;color:var(--vscode-descriptionForeground, #64748B);">${escapeHtml(m.time || '')}</span>
							<button class="nodal-icon-btn" style="width:22px;height:22px;color:${copiedMsgId === m.id ? '#4ADE80' : '#94A3B8'};border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);" data-idecopy="${escapeHtml(m.id)}" title="${copiedMsgId === m.id ? 'Copied!' : 'Copy'}">${copiedMsgId === m.id ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>' : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'}</button>
							<button class="nodal-icon-btn" style="width:22px;height:22px;color:#FCD34D;border:1px solid rgba(245,158,11,0.28);background:rgba(245,158,11,0.08);" data-iderewind="${idx}" title="Undo to this prompt (reverts changes &amp; restores text)">
								<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
							</button>
						</div>
					</div>
				` : `
					<div class="nodal-msg-group" style="align-self:flex-start;width:100%;display:flex;flex-direction:column;gap:7px;">
						${renderWorkingDetails(m, true)}
						<div id="nodal-ide-body-${escapeHtml(m.id)}" class="nodal-ide-ai-body" style="${m.error ? 'color:#FCA5A5;border-left-color:#EF4444;background:rgba(239,68,68,0.08);border-radius:8px;padding:8px 10px;' : ''}">${m.text
							? (m.error ? `<div style="white-space:pre-wrap;">${escapeHtml(m.text)}</div>` : renderAssistantMarkdown(m.text))
							: (m.streaming ? '<div style="display:inline-flex;align-items:center;gap:8px;"><span class="nodal-spinner" style="width:14px;height:14px;"></span><span class="nodal-loader-dots"><span></span><span></span><span></span></span></div>' : '')
						}</div>
						${!m.streaming && m.text ? `<div class="nodal-msg-meta" style="display:flex;align-items:center;gap:5px;padding-left:10px;"><button class="nodal-icon-btn" style="width:22px;height:22px;color:${copiedMsgId === m.id ? '#4ADE80' : '#94A3B8'};border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);" data-idecopy="${escapeHtml(m.id)}" title="${copiedMsgId === m.id ? 'Copied!' : 'Copy AI reply'}">${copiedMsgId === m.id ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>' : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'}</button><span style="font-size:9.5px;color:var(--vscode-descriptionForeground, #64748B);">${escapeHtml(m.time || '')}</span></div>` : ''}
						${renderChangesReviewCard(m)}
						${(() => {
							const visibleActions = (m.actions ?? []).filter(a => a.command !== 'nodal.undoLastRun');
							if (!visibleActions.length) {
								return '';
							}
							return `<div style="display:flex;flex-wrap:wrap;gap:6px;padding-left:10px;margin-top:2px;">${visibleActions.map((a, idx) => `<button class="nodal-pill" style="padding:4px 10px;font-size:11px;border-color:rgba(34,197,94,0.45);background:rgba(34,197,94,0.1);color:#4ADE80;" data-idemsgact="${escapeHtml(m.id)}:${idx}">${ICONS.web}<span>${escapeHtml(a.title)}</span></button>`).join('')}</div>`;
						})()}
					</div>
				`).join('')}
				${msgs.length > 0 ? '<div class="nodal-thread-spacer" style="min-height:62vh;flex-shrink:0;pointer-events:none;"></div>' : ''}
			</div>
			</div>

			<div style="padding:8px 10px 10px;border-top:1px solid var(--vscode-sideBar-border, var(--vscode-panel-border, rgba(255,255,255,0.08)));background:var(--vscode-sideBar-background, transparent);display:flex;flex-direction:column;gap:6px;">
				${renderPermissionRequestCard(activeChat?.id)}
				${renderSavedMemoryToast('data-ideact')}
				${renderPendingChangesDock(activeChat)}
				<div class="nodal-ide-composer">
					${ideModelMenuOpen ? (() => {
						const planInfo = getPlanUpgradeInfo(authState.plan);
						const creditsLeft = authState.credits ?? 100;
						const claudeUsed = (authState.modelUsage ?? []).filter(u => u.modelId.startsWith('claude')).reduce((a, b) => a + b.creditsUsed, 0);
						const geminiUsed = (authState.modelUsage ?? []).filter(u => u.modelId.startsWith('gemini')).reduce((a, b) => a + b.creditsUsed, 0);
						const claudePct = Math.max(0, Math.min(100, Math.round(100 - claudeUsed)));
						const geminiPct = Math.max(0, Math.min(100, Math.round(100 - geminiUsed)));
						return `
						<div class="nodal-model-menu" style="left:0;bottom:calc(100% + 6px);width:265px;z-index:950;">
							<div style="font-size:10px;color:#64748B;padding:3px 7px 2px;">Agent</div>
							<button class="nodal-nav-btn" style="padding:5px 7px;font-size:11.5px;justify-content:space-between;background:rgba(255,255,255,0.06);" data-idepickmodel="nodal">
								<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;">
									<span style="display:inline-flex;flex-shrink:0;">${NODAL_LOGO_SVG}</span>
									<span style="color:#F8FAFC;font-weight:600;white-space:nowrap;">Nodal</span>
									<span style="font-size:10px;color:#4ADE80;">Auto</span>
								</span>
								<span style="font-size:11px;color:#4ADE80;">\u2713</span>
							</button>
							<div style="font-size:10px;color:#64748B;padding:2px 7px 4px;line-height:1.35;">Automatically switches across available providers (Gemini, Groq, Mistral, OpenRouter).</div>
							<div style="border-top:1px solid rgba(255,255,255,0.07);margin:3px 0;"></div>
							<button class="nodal-nav-btn" style="padding:5px 7px;font-size:11.5px;justify-content:space-between;color:#CBD5E1;background:${ideShowUsagePreview ? 'rgba(255,255,255,0.06)' : 'transparent'};" data-ideact="toggleIdeUsage">
								<span style="display:inline-flex;align-items:center;gap:7px;">
									<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
									<span>View Usage</span>
								</span>
								<span style="display:inline-flex;color:#64748B;">${ICONS.chevron}</span>
							</button>
							${ideShowUsagePreview ? `
								<div style="margin:4px 6px;padding:8px 10px;border-radius:8px;background:#080C12;border:1px solid rgba(255,255,255,0.09);display:flex;flex-direction:column;gap:5px;font-size:10.5px;">
									<div style="display:flex;justify-content:space-between;color:#94A3B8;"><span>Gemini Models</span><span style="color:#4ADE80;">${geminiPct}% left</span></div>
									<div style="display:flex;justify-content:space-between;color:#94A3B8;"><span>Claude Models</span><span style="color:#4ADE80;">${claudePct}% left</span></div>
									<div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:4px;display:flex;justify-content:space-between;color:#CBD5E1;"><span>Remaining</span><strong>${creditsLeft} cr</strong></div>
								</div>
							` : ''}
							<div style="border-top:1px solid rgba(255,255,255,0.07);margin:3px 0;"></div>
							<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 7px 3px;">
								<div style="min-width:0;">
									<div style="font-size:11.5px;font-weight:600;color:#F8FAFC;">${escapeHtml(planInfo.currentName)}</div>
									<div style="font-size:10px;color:#64748B;">${escapeHtml(planInfo.subtitle)}</div>
								</div>
								${planInfo.nextSlug
									? `<button class="nodal-upgrade-link" data-ideupgrade="${planInfo.nextSlug}">Upgrade to ${escapeHtml(planInfo.nextName || '')}</button>`
									: `<span style="font-size:10.5px;color:#4ADE80;">Max</span>`
								}
							</div>
						</div>
						`;
					})() : ''}
					${renderVoiceBannerHtml('data-ideact')}
					<textarea id="nodalIdeInput" class="nodal-ide-textarea" rows="1" placeholder="Ask Nodal..."></textarea>
					<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;width:100%;">
						<button class="nodal-pill" style="padding:4px 9px;font-size:11px;gap:6px;min-width:0;white-space:nowrap;" data-ideact="toggleIdeModelMenu">
							<span style="display:inline-flex;flex-shrink:0;">${NODAL_LOGO_SVG}</span>
							<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:120px;font-weight:600;">Nodal</span>
							<span style="display:inline-flex;flex-shrink:0;transform:rotate(90deg);opacity:0.65;">${ICONS.chevron}</span>
						</button>
						<div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
							<button class="nodal-icon-btn ${voiceMode === 'dictate' ? 'voice-recording-red' : ''}" style="width:30px;height:30px;flex-shrink:0;" title="${voiceMode === 'dictate' ? 'Stop Voice Dictation' : 'Voice Record to Text'}" data-ideact="voiceDictate">${ICONS.mic}</button>
							<button class="nodal-icon-btn ${voiceMode === 'live' ? 'voice-recording-red' : ''}" style="width:30px;height:30px;flex-shrink:0;" title="${voiceMode === 'live' ? 'End Live Voice Call' : 'Live Voice Call'}" data-ideact="liveVoice">${ICONS.live}</button>
							${curRun.status !== 'idle'
								? `<button class="nodal-send-circle" style="width:30px;height:30px;flex-shrink:0;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.45);color:#FCA5A5;" title="Stop" data-ideact="cancelTurn"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg></button><button class="nodal-send-circle" style="width:32px;height:32px;flex-shrink:0;" title="Send follow-up to active run" data-ideact="sendIdePrompt">${ICONS.send}</button>`
								: `<button class="nodal-send-circle" style="width:32px;height:32px;flex-shrink:0;" title="Send" data-ideact="sendIdePrompt">${ICONS.send}</button>`
							}
						</div>
					</div>
				</div>
			</div>
		</div>
		<aside class="nodal-ide-sessions ${showSessions ? '' : 'collapsed'}">
			<div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px 6px;">
				<span style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;color:var(--vscode-descriptionForeground, #64748B);text-transform:uppercase;">Sessions (${projectChats.length})</span>
				<button class="nodal-icon-btn" style="width:22px;height:22px;" title="New Session in ${escapeHtml(activeProj?.name || 'Project')}" data-ideact="newChat">${ICONS.plus}</button>
			</div>
			<div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:3px;">
				${projectChats.map(({ proj, chat }) => {
					const isCur = proj.id === activeProjectId && chat.id === activeChatId;
					const badge = renderChatStatusBadge(chat.id);
					return `
						<div class="nodal-chat-row" style="padding:2px 4px;border-radius:7px;background:${isCur ? 'rgba(34,197,94,0.13)' : 'transparent'};display:flex;align-items:center;gap:4px;">
							<button style="border:none;border-radius:6px;padding:5px 4px;background:transparent;color:${isCur ? 'var(--vscode-foreground, #F8FAFC)' : 'var(--vscode-descriptionForeground, #94A3B8)'};font-size:11.5px;cursor:pointer;display:flex;align-items:center;gap:6px;text-align:left;flex:1;min-width:0;" data-idesel="${proj.id}:${chat.id}">
								${badge}
								<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${escapeHtml(chat.title)}</span>
							</button>
							<button class="nodal-icon-btn" style="width:22px;height:22px;flex-shrink:0;color:#94A3B8;opacity:0.75;" title="Delete Session" data-idedelchat="${proj.id}:${chat.id}">
								<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
							</button>
						</div>
					`;
				}).join('')}
			</div>
		</aside>
		${renderRewindConfirmModal()}
	`);

	const ideThread = panel.querySelector<HTMLElement>('#nodalIdeChatThread');
	savePersistedUiLayout();
	if (ideThread) {
		if (pendingScrollToLatestUserPrompt) {
			const anchors = ideThread.querySelectorAll<HTMLElement>('[data-ideanchor]');
			const lastAnchor = anchors[anchors.length - 1];
			if (lastAnchor) {
				const threadRect = ideThread.getBoundingClientRect();
				const anchorRect = lastAnchor.getBoundingClientRect();
				const desiredTopOffset = Math.min(200, Math.round(ideThread.clientHeight * 0.22));
				const targetTop = ideThread.scrollTop + (anchorRect.top - threadRect.top) - desiredTopOffset;
				ideThread.scrollTop = Math.max(0, targetTop);
			} else {
				ideThread.scrollTop = ideThread.scrollHeight;
			}
			pendingScrollToLatestUserPrompt = false;
		} else if (prevIdeScrollTop !== null) {
			// Keep the reader's current scroll position anchored so streaming text grows downward
			ideThread.scrollTop = prevIdeScrollTop;
		} else if (ideWasNearBottom) {
			ideThread.scrollTop = ideThread.scrollHeight;
		}
		attachPromptRailScrollSync(panel, ideThread, 'data-ideanchor', 'data-idejump', 'nodalIdeScrollBottom');
	}

	const ideInput = panel.querySelector<HTMLTextAreaElement>('#nodalIdeInput');
	const autoGrowIdeInput = () => {
		if (!ideInput) {
			return;
		}
		ideInputDraft = ideInput.value;
		const maxSixRowsPx = 120; // 6 rows * 20px line-height
		ideInput.style.height = 'auto';
		const natural = ideInput.scrollHeight;
		const clamped = Math.max(20, Math.min(natural, maxSixRowsPx));
		ideInput.style.height = `${clamped}px`;
		if (natural > maxSixRowsPx) {
			ideInput.style.overflowY = 'auto';
			ideInput.scrollTop = ideInput.scrollHeight;
		} else {
			ideInput.style.overflowY = 'hidden';
		}
	};
	if (ideInput) {
		if (ideInputDraft) {
			ideInput.value = ideInputDraft;
		}
		ideInput.oninput = autoGrowIdeInput;
		ideInput.onkeydown = (e) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				const txt = ideInput.value.trim();
				if (txt) {
					ideInputDraft = '';
					ideInput.value = '';
					autoGrowIdeInput();
					submitAgentPrompt(txt);
				}
			}
		};
		autoGrowIdeInput();
		if (ideHadFocus) {
			ideInput.focus();
			try {
				ideInput.setSelectionRange(ideSelStart, ideSelEnd);
			} catch {
				// Ignore selection range errors
			}
		}
	}

	panel.querySelectorAll<HTMLElement>('[data-permdecision]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-permdecision') || '';
			const [cid, pid, dec] = raw.split(':');
			if (cid && pid && (dec === 'once' || dec === 'project' || dec === 'app' || dec === 'deny')) {
				handlePermissionDecision(cid, pid, dec);
			}
		};
	});

	panel.querySelectorAll<HTMLElement>('[data-pendingact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-pendingact');
			if (act === 'accept' || act === 'undo') {
				void handlePendingChangesAction(act);
			}
		};
	});

	panel.querySelectorAll<HTMLElement>('[data-reviewact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const raw = el.getAttribute('data-reviewact') || '';
			const sep = raw.indexOf(':');
			if (sep > 0) {
				void handleReviewCardAction(raw.slice(0, sep), raw.slice(sep + 1));
			}
		};
	});

	panel.querySelectorAll<HTMLElement>('[data-reviewopen]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const relPath = el.getAttribute('data-reviewopen') || '';
			const activePath = getActiveProject()?.path || workspaceInfo.path || '';
			if (relPath && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.openFile', relPath, activePath);
			}
		};
	});

	panel.querySelectorAll<HTMLElement>('[data-exturl]').forEach(el => {
		el.onclick = (e) => {
			e.preventDefault();
			e.stopPropagation();
			const url = el.getAttribute('data-exturl') || '';
			if (url && commandServiceRef) {
				void commandServiceRef.executeCommand('nodal.internal.openExternalUrl', url);
			}
		};
	});
	panel.onclick = (e) => {
		const target = e.target as HTMLElement | null;
		if (ideModelMenuOpen && target && !target.closest('.nodal-model-menu') && !target.closest('[data-ideact="toggleIdeModelMenu"]')) {
			ideModelMenuOpen = false;
			ideShowUsagePreview = false;
			renderIdeAgentPanel();
		}
	};
	panel.querySelectorAll<HTMLElement>('[data-idepickmodel]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			activeModel = el.getAttribute('data-idepickmodel') || activeModel;
			ideModelMenuOpen = false;
			ideShowUsagePreview = false;
			renderIdeAgentPanel();
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-ideupgrade]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const plan = el.getAttribute('data-ideupgrade') || 'pro';
			globalThis.open?.(`https://nodal-web-app.vercel.app/pricing?plan=${encodeURIComponent(plan)}`, '_blank', 'noopener');
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-ideact]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-ideact');
			if (act === 'toggleIdeModelMenu') {
				ideModelMenuOpen = !ideModelMenuOpen;
				if (!ideModelMenuOpen) { ideShowUsagePreview = false; }
				renderIdeAgentPanel();
			} else if (act === 'toggleIdeUsage') {
				ideShowUsagePreview = !ideShowUsagePreview;
				renderIdeAgentPanel();
			} else if (act === 'toggleSessions') {
				ideSessionsManualToggle = !showSessions;
				renderIdeAgentPanel();
			} else if (act === 'newChat') {
				const proj = getActiveProject();
				if (proj) {
					const cid = `c_${Date.now().toString(36)}`;
					proj.chats.unshift({ id: cid, title: `Conversation ${proj.chats.length + 1}`, age: 'now' });
					activeChatId = cid;
					saveProjects();
					renderIdeAgentPanel();
				}
			} else if (act === 'openFullAgent' && commandServiceRef) {
				openNodalAgentModeOverlay(commandServiceRef);
			} else if (act === 'voiceDictate') {
				void toggleVoiceSession('dictate');
			} else if (act === 'liveVoice') {
				void toggleVoiceSession('live');
			} else if (act === 'finishVoiceDictate') {
				finishDictationRecording();
			} else if (act === 'sendLiveNow') {
				finishLiveTurnRecording();
			} else if (act === 'interruptVoice') {
				interruptAgentAndVoice(false);
			} else if (act === 'dismissVoiceError') {
				voiceError = '';
				renderVoiceUiPreservingDraft();
			} else if (act === 'stopVoice') {
				stopVoiceSession();
			} else if (act === 'endLiveCall') {
				endLiveCallAndSummarize();
			} else if (act === 'toggleCallMicMute') {
				liveCallMicMuted = !liveCallMicMuted;
				renderVoiceUiPreservingDraft();
			} else if (act === 'toggleCallSpeakerMute') {
				liveCallSpeakerMuted = !liveCallSpeakerMuted;
				if (liveCallSpeakerMuted) { cancelSpeechSynthesis(); }
				renderVoiceUiPreservingDraft();
			} else if (act === 'toggleCallCollapse') {
				liveCallCollapsed = !liveCallCollapsed;
				renderVoiceUiPreservingDraft();
			} else if (act === 'undoSavedMemory') {
				if (savedMemoryToast && commandServiceRef) {
					const activePath = getActiveProject()?.path || workspaceInfo.path || '';
					void commandServiceRef.executeCommand('nodal.internal.deleteMemoryItem', savedMemoryToast.id, savedMemoryToast.scope, activePath);
				}
				savedMemoryToast = null;
				if (overlayVisible) { renderOverlay(); }
				renderIdeAgentPanel();
			} else if (act === 'dismissSavedMemory') {
				savedMemoryToast = null;
				if (overlayVisible) { renderOverlay(); }
				renderIdeAgentPanel();
			} else if (act === 'cancelRewindModal') {
				pendingRewind = null;
				pendingUndoRunId = null;
				renderIdeAgentPanel();
			} else if (act === 'confirmRewindLocal' && pendingRewind) {
				void executeChatRewind(pendingRewind);
			} else if (act === 'cancelTurn') {
				interruptAgentAndVoice(false);
			} else if (act === 'sendIdePrompt') {
				const txt = (ideInput?.value || ideInputDraft).trim();
				if (txt) {
					ideInputDraft = '';
					if (ideInput) {
						ideInput.value = '';
						autoGrowIdeInput();
					}
					submitAgentPrompt(txt);
				}
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-idesel]').forEach(el => {
		el.onclick = () => {
			const [pid, cid] = (el.getAttribute('data-idesel') || '').split(':');
			if (pid && cid) {
				activeProjectId = pid;
				activeChatId = cid;
				renderIdeAgentPanel();
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-idedelchat]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const [pid, cid] = (el.getAttribute('data-idedelchat') || '').split(':');
			const p = projects.find(x => x.id === pid);
			if (p) {
				const idx = p.chats.findIndex(c => c.id === cid);
				if (idx !== -1) {
					const [removed] = p.chats.splice(idx, 1);
					lastDeletedChat = { projectId: pid, chat: removed };
					if (p.chats.length === 0) {
						const freshId = `c_${Date.now().toString(36)}`;
						p.chats.push({ id: freshId, title: 'New Conversation', age: 'now' });
					}
					if (activeChatId === cid) {
						activeChatId = p.chats[0]?.id || '';
					}
					saveProjects();
					renderIdeAgentPanel();
					if (overlayVisible) {
						renderOverlay();
					}
				}
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-idejump]').forEach(el => {
		el.onclick = () => {
			const [mIdx, dIdx] = (el.getAttribute('data-idejump') || '').split(':');
			const targetDotIdx = Number(dIdx || '0');
			activePromptDotIdx = targetDotIdx;
			promptRailManualLockUntil = Date.now() + 700;
			panel?.querySelectorAll<HTMLElement>('[data-idejump]').forEach((dot, idx) => {
				dot.classList.toggle('active', idx === targetDotIdx);
			});
			panel?.querySelector<HTMLElement>(`[data-ideanchor="${mIdx}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-idemsgact]').forEach(el => {
		el.onclick = () => {
			const [mid, idxStr] = (el.getAttribute('data-idemsgact') || '').split(':');
			const msg = getActiveChat()?.messages?.find(m => m.id === mid);
			const visibleActions = (msg?.actions ?? []).filter(a => a.command !== 'nodal.undoLastRun');
			const act = visibleActions[Number(idxStr)];
			if (act && commandServiceRef) {
				void commandServiceRef.executeCommand(act.command, ...(act.args ?? []));
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-idecopy]').forEach(el => {
		el.onclick = () => {
			const mid = el.getAttribute('data-idecopy');
			const msg = getActiveChat()?.messages?.find(m => m.id === mid);
			if (msg?.text) {
				copyTextToClipboard(msg.text);
				copiedMsgId = msg.id;
				renderIdeAgentPanel();
				globalThis.setTimeout(() => { if (copiedMsgId === msg.id) { copiedMsgId = null; renderIdeAgentPanel(); } }, 1400);
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-action]').forEach(el => {
		el.onclick = (e) => {
			e.stopPropagation();
			const act = el.getAttribute('data-action');
			if (act === 'cancelRewindModal') {
				pendingRewind = null;
				pendingUndoRunId = null;
				renderIdeAgentPanel();
			} else if (act === 'confirmRewindLocal' && pendingRewind) {
				void executeChatRewind(pendingRewind);
			}
		};
	});
	panel.querySelectorAll<HTMLElement>('[data-iderewind]').forEach(el => {
		el.onclick = async () => {
			const idx = Number(el.getAttribute('data-iderewind') ?? '-1');
			const chat = getActiveChat();
			if (!chat?.messages || idx < 0 || idx >= chat.messages.length) { return; }
			const rect = el.getBoundingClientRect();
			const activePath = getActiveProject()?.path || workspaceInfo.path || '';
			const gitInfo = await commandServiceRef?.executeCommand<{ isPushed?: boolean }>('nodal.internal.checkGitPushed', activePath);
			const promptText = chat.messages[idx]?.text || '';
			const runIds = chat.messages.slice(idx).map(m => m.runId).filter((r): r is string => Boolean(r));
			pendingRewind = {
				chatId: chat.id,
				msgIndex: idx,
				promptText,
				runIds,
				isPushed: Boolean(gitInfo?.isPushed),
				anchorRect: { left: rect.left, bottom: rect.bottom, top: rect.top, right: rect.right }
			};
			renderIdeAgentPanel();
		};
	});
	bindWorkingDetailsToggles(panel, true);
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
		renderIdeAgentPanel();
		if (commandService && !workspaceInfo.path) {
			void loadWorkspaceData(true).then(() => renderIdeAgentPanel());
		}
		return;
	}
	doc.getElementById(IDE_AGENT_PANEL_ID)?.remove();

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
	setSafeHtml(splash, `
		<div class="nodal-so-halo" style="width:240px;height:240px;"></div>
		<div class="nodal-so-center" style="max-width:260px;">
			<div style="display:inline-flex;">${renderNodalLogo(52)}</div>
			<h1 style="font-size:20px;margin-top:14px;">Nodal</h1>
			<p style="margin-bottom:18px;">Sign in to connect Nodal Agent models and AI credits</p>
			<button class="nodal-btn-green" id="nodalSidebarSignInBtn">Sign in to Nodal</button>
		</div>
	`);
	auxBar.appendChild(splash);
	const btn = splash.querySelector<HTMLButtonElement>('#nodalSidebarSignInBtn');
	if (btn) {
		btn.onclick = () => {
			void commandServiceRef?.executeCommand('nodal.openSetupWizard');
		};
	}
}

export function syncNodalWorkspaceFromIde(info: { name: string; path: string }, commandService?: ICommandService): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	if (!info?.path) {
		return;
	}
	workspaceInfo = info;
	syncWorkspaceProject(info.name, info.path);
	renderIdeAgentPanel();
	if (overlayVisible) {
		void loadWorkspaceData(false);
		renderOverlay();
	}
}

export function submitNodalPromptExternal(prompt: string, commandService?: ICommandService): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	if (prompt && prompt.trim()) {
		submitAgentPrompt(prompt.trim());
	}
}

let windowSyncInitialized = false;
let windowSyncChannel: BroadcastChannel | null = null;
let isDedicatedAgentWindow = false;
let focusWindowRef: (() => void) | null = null;
const WINDOW_INSTANCE_ID = `win_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const PENDING_WIN_ROLE_KEY = 'nodal.pendingWindowRole.v2';
const PENDING_WIN_PROJ_KEY = 'nodal.pendingWindowProject';
const OPEN_WINDOWS_KEY = 'nodal.openWindows.v1';
const WINDOW_HEARTBEAT_TTL_MS = 5000;

interface OpenWindowEntry {
	role: 'agent' | 'ide';
	lastSeen: number;
}

function readOpenWindows(): Record<string, OpenWindowEntry> {
	try {
		const raw = globalThis.localStorage?.getItem(OPEN_WINDOWS_KEY);
		if (!raw) {
			return {};
		}
		const parsed = JSON.parse(raw) as Record<string, OpenWindowEntry>;
		const now = Date.now();
		const live: Record<string, OpenWindowEntry> = {};
		for (const [id, entry] of Object.entries(parsed)) {
			if (entry && (entry.role === 'agent' || entry.role === 'ide') && now - entry.lastSeen < WINDOW_HEARTBEAT_TTL_MS) {
				live[id] = entry;
			}
		}
		return live;
	} catch {
		return {};
	}
}

function writeWindowHeartbeat(): void {
	try {
		const live = readOpenWindows();
		live[WINDOW_INSTANCE_ID] = {
			role: isDedicatedAgentWindow ? 'agent' : 'ide',
			lastSeen: Date.now()
		};
		globalThis.localStorage?.setItem(OPEN_WINDOWS_KEY, JSON.stringify(live));
	} catch {
		// ignore storage errors
	}
}

function unregisterWindowHeartbeat(): void {
	try {
		const live = readOpenWindows();
		delete live[WINDOW_INSTANCE_ID];
		globalThis.localStorage?.setItem(OPEN_WINDOWS_KEY, JSON.stringify(live));
	} catch {
		// ignore storage errors
	}
}

function hasOtherLiveWindow(role: 'agent' | 'ide'): boolean {
	const live = readOpenWindows();
	return Object.entries(live).some(([id, entry]) => id !== WINDOW_INSTANCE_ID && entry.role === role);
}

function focusThisWindow(): void {
	if (focusWindowRef) {
		focusWindowRef();
	} else {
		globalThis.window?.focus?.();
	}
}

let transitionLoaderTimer: ReturnType<typeof setTimeout> | null = null;

function showNodalTransitionLoader(label: string, autoHideMs?: number): void {
	const doc = globalThis.document;
	if (!doc?.body) {
		return;
	}
	ensureStyles();
	if (transitionLoaderTimer) {
		clearTimeout(transitionLoaderTimer);
		transitionLoaderTimer = null;
	}
	let el = doc.getElementById('nodal-transition-loader');
	if (!el) {
		el = doc.createElement('div');
		el.id = 'nodal-transition-loader';
		doc.body.appendChild(el);
	}
	el.classList.remove('hiding');
	setSafeHtml(el, `
		<div class="nodal-splash-ring-wrap">
			<div class="nodal-splash-ring"></div>
			<div class="nodal-splash-logo">${renderNodalLogo(48)}</div>
		</div>
		<div class="nodal-splash-label">${escapeHtml(label)}</div>
	`);
	if (autoHideMs && autoHideMs > 0) {
		transitionLoaderTimer = setTimeout(() => {
			hideNodalTransitionLoader();
		}, autoHideMs);
	}
}

function hideNodalTransitionLoader(): void {
	if (transitionLoaderTimer) {
		clearTimeout(transitionLoaderTimer);
		transitionLoaderTimer = null;
	}
	const doc = globalThis.document;
	const el = doc?.getElementById('nodal-transition-loader');
	if (!el) {
		return;
	}
	el.classList.add('hiding');
	globalThis.setTimeout(() => {
		if (el.classList.contains('hiding')) {
			el.remove();
		}
	}, 260);
}

function switchToIdeWindow(): void {
	ensureWindowSync();
	if (isDedicatedAgentWindow && globalThis.location?.protocol === 'vscode-file:') {
		showNodalTransitionLoader('Switching to Nodal IDE...', 300);
		if (hasOtherLiveWindow('ide')) {
			windowSyncChannel?.postMessage({ type: 'focus-ide' });
			return;
		}
		try {
			globalThis.localStorage?.setItem(
				PENDING_WIN_ROLE_KEY,
				JSON.stringify({ role: 'ide', ts: Date.now() })
			);
			void commandServiceRef?.executeCommand('workbench.action.newWindow');
			return;
		} catch {
			hideNodalTransitionLoader();
		}
	}
	showNodalTransitionLoader('Switching to Nodal IDE...', 420);
	overlayVisible = false;
	savePersistedMode('ide');
	renderOverlay();
}

export function initNodalWindowSync(commandService: ICommandService, focusWindow?: () => void): void {
	commandServiceRef = commandService;
	if (focusWindow) {
		focusWindowRef = focusWindow;
	}
	ensureWindowSync();

	// Auto-mount the right-hand IDE Agent chat panel immediately on startup/reload
	const mountIdeAgentIfReady = () => {
		if (overlayVisible) {
			return;
		}
		const auxBar = globalThis.document?.querySelector<HTMLElement>('.part.auxiliarybar');
		if (auxBar) {
			renderIdeAgentPanel();
		}
	};
	mountIdeAgentIfReady();
	globalThis.setTimeout(mountIdeAgentIfReady, 200);
	globalThis.setTimeout(mountIdeAgentIfReady, 750);
	globalThis.setTimeout(mountIdeAgentIfReady, 1500);
}

let pendingSpawnRole: { role: 'agent' | 'ide'; ts: number; proj?: { name: string; path: string } } | null = null;

function activateDedicatedAgentWindow(proj?: { name?: string; path?: string }): void {
	isDedicatedAgentWindow = true;
	showNodalTransitionLoader('Loading Nodal Agent...', 380);
	if (proj?.name && proj?.path) {
		syncWorkspaceProject(proj.name, proj.path);
	}
	overlayVisible = true;
	writeWindowHeartbeat();
	renderOverlay();
	// Dismiss loader right after first paint; loadWorkspaceData runs non-blocking in the background
	globalThis.requestAnimationFrame(() => {
		globalThis.setTimeout(() => hideNodalTransitionLoader(), 180);
	});
	void loadWorkspaceData();
}

function ensureWindowSync(): void {
	if (windowSyncInitialized) {
		return;
	}
	windowSyncInitialized = true;
	try {
		const params = new URLSearchParams(globalThis.location?.search || '');
		let pendingRole: 'agent' | 'ide' | null = null;
		const pendingRaw = globalThis.localStorage?.getItem(PENDING_WIN_ROLE_KEY);
		if (pendingRaw) {
			globalThis.localStorage?.removeItem(PENDING_WIN_ROLE_KEY);
			try {
				const parsed = JSON.parse(pendingRaw) as { role?: string; ts?: number };
				if ((parsed.role === 'agent' || parsed.role === 'ide') && Date.now() - (parsed.ts ?? 0) < 60000) {
					pendingRole = parsed.role;
				}
			} catch {
				// Ignore malformed pending role
			}
		}

		if (params.get('nodalWindow') === 'agent' || pendingRole === 'agent') {
			let pp: { name?: string; path?: string } | undefined;
			const pendingProjRaw = globalThis.localStorage?.getItem(PENDING_WIN_PROJ_KEY);
			if (pendingProjRaw) {
				globalThis.localStorage?.removeItem(PENDING_WIN_PROJ_KEY);
				pp = JSON.parse(pendingProjRaw) as { name?: string; path?: string };
			}
			activateDedicatedAgentWindow(pp);
		} else if (pendingRole === 'ide') {
			isDedicatedAgentWindow = false;
			overlayVisible = false;
			showNodalTransitionLoader('Loading Nodal IDE...', 750);
		}

		writeWindowHeartbeat();
		globalThis.window?.addEventListener?.('beforeunload', () => unregisterWindowHeartbeat());

		if (typeof BroadcastChannel !== 'undefined') {
			windowSyncChannel = new BroadcastChannel('nodal-window-sync');
			windowSyncChannel.onmessage = (ev: MessageEvent) => {
				const data = ev.data as { type?: string; windowId?: string; name?: string; path?: string };
				if (data?.type === 'window-booted' && data.windowId && data.windowId !== WINDOW_INSTANCE_ID) {
					// If we recently requested a new Agent window, hand it the agent role directly via BroadcastChannel as well
					if (pendingSpawnRole && pendingSpawnRole.role === 'agent' && Date.now() - pendingSpawnRole.ts < 30000) {
						const payload = pendingSpawnRole;
						pendingSpawnRole = null;
						windowSyncChannel?.postMessage({
							type: 'claim-agent-role',
							windowId: data.windowId,
							name: payload.proj?.name,
							path: payload.proj?.path
						});
					}
				} else if (data?.type === 'claim-agent-role' && data.windowId === WINDOW_INSTANCE_ID && !isDedicatedAgentWindow) {
					activateDedicatedAgentWindow({ name: data.name, path: data.path });
				} else if (data?.type === 'focus-agent' && isDedicatedAgentWindow) {
					if (data.name && data.path) {
						syncWorkspaceProject(data.name, data.path);
						void loadWorkspaceData(false);
					}
					overlayVisible = true;
					renderOverlay();
					focusThisWindow();
				} else if (data?.type === 'focus-ide' && !isDedicatedAgentWindow) {
					focusThisWindow();
				}
			};
			if (!isDedicatedAgentWindow) {
				windowSyncChannel.postMessage({ type: 'window-booted', windowId: WINDOW_INSTANCE_ID });
			}
		}
		globalThis.setInterval(() => {
			writeWindowHeartbeat();
		}, 1500);
	} catch {
		// ignore
	}
}

export function openNodalAgentModeOverlay(commandService: ICommandService): void {
	commandServiceRef = commandService;
	ensureAuthHandoffListener();
	ensureWindowSync();
	consumeLocalAuthHandoff();
	const activeProj = getActiveProject();
	const projPayload = { name: activeProj?.name || workspaceInfo.name, path: activeProj?.path || workspaceInfo.path };

	// If we are in an IDE window on Electron Desktop, either focus the open Agent window or spawn a new Agent window
	if (!isDedicatedAgentWindow && globalThis.location?.protocol === 'vscode-file:') {
		if (hasOtherLiveWindow('agent')) {
			showNodalTransitionLoader('Opening Nodal Agent...', 260);
			windowSyncChannel?.postMessage({ type: 'focus-agent', ...projPayload });
			return;
		}
		showNodalTransitionLoader('Opening Nodal Agent...', 450);
		try {
			pendingSpawnRole = { role: 'agent', ts: Date.now(), proj: projPayload };
			globalThis.localStorage?.setItem(
				PENDING_WIN_ROLE_KEY,
				JSON.stringify({ role: 'agent', ts: Date.now() })
			);
			globalThis.localStorage?.setItem(PENDING_WIN_PROJ_KEY, JSON.stringify(projPayload));
			void commandService.executeCommand('workbench.action.newWindow');
			return;
		} catch {
			hideNodalTransitionLoader();
		}
	}

	showNodalTransitionLoader('Loading Nodal Agent...', 320);
	overlayVisible = true;
	savePersistedMode('agent');
	renderOverlay();
	globalThis.requestAnimationFrame(() => {
		globalThis.setTimeout(() => hideNodalTransitionLoader(), 160);
	});
	void loadWorkspaceData();
}

export function setNodalAuthOverlayState(state: NodalAuthOverlayState, commandService?: ICommandService): void {
	if (commandService) {
		commandServiceRef = commandService;
	}
	ensureAuthHandoffListener();
	ensureWindowSync();
	const prevToken = authState.token;
	authState = { ...state, token: state.token ?? (state.signedIn ? prevToken : undefined) };
	consumeLocalAuthHandoff();
	if (!overlayVisible && isDedicatedAgentWindow) {
		overlayVisible = true;
		void loadWorkspaceData();
	}
	renderOverlay();
	syncSidebarSignedOutSplash();
}
