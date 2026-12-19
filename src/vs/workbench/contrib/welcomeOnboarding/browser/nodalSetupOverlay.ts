/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { setSafeHtml } from '../../../browser/parts/titlebar/nodalAgentModeOverlay.js';
import { NODAL_LOGO_DATA_URI } from '../../../browser/parts/titlebar/nodalLogoDataUri.js';
import { INodalAuthService } from './nodalAuthService.js';

const NODAL_SETUP_OVERLAY_ID = 'nodal-setup-fullscreen';
const NODAL_SETUP_STYLE_ID = 'nodal-setup-fullscreen-styles';

type SetupStep = 'welcome' | 'oauth-waiting' | 'email' | 'preferences';
type EmailMode = 'login' | 'signup';
type NodalThemeId = 'emerald-cyber' | 'ocean-breeze' | 'violet-synth' | 'light-modern';
type NodalAiProviderId = 'auto' | 'anthropic' | 'google';

const THEME_OPTIONS: ReadonlyArray<{
	readonly id: NodalThemeId;
	readonly label: string;
	readonly accent: string;
	readonly vscodeTheme: string;
	readonly previewBg: string;
}> = [
	{ id: 'emerald-cyber', label: 'Emerald Dark', accent: '#22C55E', vscodeTheme: 'Default Dark Modern', previewBg: '#0B1018' },
	{ id: 'ocean-breeze', label: 'Ocean Dark', accent: '#38BDF8', vscodeTheme: 'Default Dark+', previewBg: '#09121C' },
	{ id: 'violet-synth', label: 'Violet Dark', accent: '#A855F7', vscodeTheme: 'Abyss', previewBg: '#100C1C' },
	{ id: 'light-modern', label: 'Light Modern', accent: '#16A34A', vscodeTheme: 'Default Light Modern', previewBg: '#F8FAFC' },
];

const AI_PROVIDER_OPTIONS: ReadonlyArray<{ readonly id: NodalAiProviderId; readonly label: string; readonly desc: string }> = [
	{ id: 'auto', label: 'Auto (Recommended)', desc: 'Routes tasks across Claude & Gemini automatically' },
	{ id: 'anthropic', label: 'Anthropic Claude', desc: 'Prefer Claude models for coding and planning' },
	{ id: 'google', label: 'Google Gemini', desc: 'Prefer Gemini models for large-context tasks' },
];

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function ensureSetupStyles(doc: Document): void {
	if (doc.getElementById(NODAL_SETUP_STYLE_ID)) {
		return;
	}
	const style = doc.createElement('style');
	style.id = NODAL_SETUP_STYLE_ID;
	style.textContent = `
		@keyframes nodalSetupSpin {
			from { transform: rotate(0deg); }
			to { transform: rotate(360deg); }
		}
		#${NODAL_SETUP_OVERLAY_ID} * { box-sizing: border-box; }
		#${NODAL_SETUP_OVERLAY_ID} input:focus {
			outline: none;
			border-color: var(--nodal-setup-accent, #22C55E) !important;
			box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.22);
		}
		#${NODAL_SETUP_OVERLAY_ID} button:disabled {
			opacity: 0.55;
			cursor: not-allowed;
		}
	`;
	doc.head.appendChild(style);
}

export class NodalSetupOverlay extends Disposable {
	private root: HTMLDivElement | undefined;
	private step: SetupStep = 'welcome';
	private emailMode: EmailMode = 'login';
	private emailValue = '';
	private passwordValue = '';
	private displayNameValue = '';
	private lastAuthUrl = '';
	private isBusy = false;
	private banner: { readonly kind: 'info' | 'error' | 'success'; readonly text: string } | undefined;

	private selectedTheme: NodalThemeId = 'emerald-cyber';
	private selectedAiProvider: NodalAiProviderId = 'auto';
	private telemetryEnabled = false;
	private crashReportsEnabled = false;
	private localOnlyMode = false;

	private readonly sessionListeners = this._register(new DisposableStore());

	constructor(
		private readonly authService: INodalAuthService,
		private readonly configurationService: IConfigurationService,
		private readonly onCompleted: () => void,
	) {
		super();
		this.loadSavedPreferences();
		this.sessionListeners.add(this.authService.onDidOAuthStatusChange(ev => {
			if (!this.root) {
				return;
			}
			if (ev.status === 'waiting') {
				this.step = 'oauth-waiting';
				this.banner = undefined;
				this.render();
			} else if (ev.status === 'success') {
				this.banner = { kind: 'success', text: ev.message || 'Signed in with GitHub.' };
				this.step = 'preferences';
				this.render();
			} else if (ev.status === 'cancelled') {
				this.banner = { kind: 'info', text: ev.message || 'Browser sign-in was cancelled.' };
				this.step = 'welcome';
				this.render();
			} else if (ev.status === 'error') {
				this.banner = { kind: 'error', text: ev.message || 'GitHub sign-in failed. Please try again.' };
				this.step = 'welcome';
				this.render();
			}
		}));
	}

	get isVisible(): boolean {
		return !!this.root;
	}

	show(initialMessage?: { readonly kind: 'info' | 'error' | 'success'; readonly text: string }, forceStep?: SetupStep): void {
		const doc = globalThis.document;
		if (!doc) {
			return;
		}
		ensureSetupStyles(doc);
		this.loadSavedPreferences();
		this.banner = initialMessage ?? (this.authService.expiredMessage ? { kind: 'error', text: this.authService.expiredMessage } : undefined);
		this.step = forceStep ?? (this.authService.isAuthenticated ? 'preferences' : 'welcome');
		this.isBusy = false;

		if (!this.root) {
			const existing = doc.getElementById(NODAL_SETUP_OVERLAY_ID);
			existing?.remove();
			const el = doc.createElement('div');
			el.id = NODAL_SETUP_OVERLAY_ID;
			el.setAttribute('role', 'dialog');
			el.setAttribute('aria-modal', 'true');
			el.setAttribute('aria-label', 'Nodal Setup');
			el.style.cssText = 'position:fixed;inset:0;z-index:200000;background:#06090F;display:flex;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#F8FAFC;overflow:hidden;';
			doc.body.appendChild(el);
			this.root = el;
		}

		this.setWorkbenchVisibility(false);
		this.render();
	}

	hide(): void {
		this.root?.remove();
		this.root = undefined;
		this.setWorkbenchVisibility(true);
	}

	private setWorkbenchVisibility(visible: boolean): void {
		const doc = globalThis.document;
		if (!doc) {
			return;
		}
		const workbench = doc.querySelector<HTMLElement>('.monaco-workbench');
		if (workbench) {
			workbench.style.visibility = visible ? '' : 'hidden';
			workbench.style.pointerEvents = visible ? '' : 'none';
		}
	}

	private loadSavedPreferences(): void {
		const theme = this.configurationService.getValue<string>('nodal.theme');
		if (theme === 'emerald-cyber' || theme === 'ocean-breeze' || theme === 'violet-synth' || theme === 'light-modern') {
			this.selectedTheme = theme;
		}
		const provider = this.configurationService.getValue<string>('nodal.ai.provider');
		if (provider === 'auto' || provider === 'anthropic' || provider === 'google') {
			this.selectedAiProvider = provider;
		}
		this.telemetryEnabled = this.configurationService.getValue<boolean>('nodal.privacy.telemetry') === true;
		this.crashReportsEnabled = this.configurationService.getValue<boolean>('nodal.privacy.crashReports') === true;
		this.localOnlyMode = this.configurationService.getValue<boolean>('nodal.privacy.localOnlyMode') === true;
	}

	private async savePreferences(): Promise<void> {
		const themeDef = THEME_OPTIONS.find(t => t.id === this.selectedTheme) ?? THEME_OPTIONS[0];
		await Promise.all([
			this.configurationService.updateValue('nodal.theme', this.selectedTheme, ConfigurationTarget.USER),
			this.configurationService.updateValue('workbench.colorTheme', themeDef.vscodeTheme, ConfigurationTarget.USER),
			this.configurationService.updateValue('nodal.ai.provider', this.selectedAiProvider, ConfigurationTarget.USER),
			this.configurationService.updateValue('nodal.privacy.telemetry', this.telemetryEnabled, ConfigurationTarget.USER),
			this.configurationService.updateValue('nodal.privacy.crashReports', this.crashReportsEnabled, ConfigurationTarget.USER),
			this.configurationService.updateValue('nodal.privacy.localOnlyMode', this.localOnlyMode, ConfigurationTarget.USER),
		]);
	}

	private getActiveTheme() {
		return THEME_OPTIONS.find(t => t.id === this.selectedTheme) ?? THEME_OPTIONS[0];
	}

	private renderBannerHtml(): string {
		if (!this.banner) {
			return '';
		}
		const styles = this.banner.kind === 'error'
			? 'background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);color:#FCA5A5;'
			: this.banner.kind === 'success'
				? 'background:rgba(34,197,94,0.14);border:1px solid rgba(34,197,94,0.45);color:#86EFAC;'
				: 'background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.38);color:#BAE6FD;';
		return `<div data-testid="nodal-setup-banner" style="padding:10px 13px;border-radius:10px;font-size:12.5px;line-height:1.45;${styles}">${escapeHtml(this.banner.text)}</div>`;
	}

	private render(): void {
		const root = this.root;
		if (!root) {
			return;
		}
		const theme = this.getActiveTheme();
		const accent = theme.accent;
		const isLightPreview = theme.id === 'light-modern';
		const session = this.authService.currentSession;
		root.style.setProperty('--nodal-setup-accent', accent);

		const stepIdx = this.step === 'preferences' ? 1 : 0;

		let leftBody = '';
		if (this.step === 'welcome') {
			leftBody = `
				<div style="display:flex;flex-direction:column;gap:16px;margin:auto 0;">
					<div style="width:64px;height:64px;border-radius:16px;background:radial-gradient(circle at 30% 25%, ${accent}33, rgba(14,20,29,0.95));border:1px solid ${accent}55;display:flex;align-items:center;justify-content:center;">
						<img src="${NODAL_LOGO_DATA_URI}" width="40" height="40" alt="Nodal" style="display:block;" />
					</div>
					<div>
						<h1 style="margin:0;font-size:30px;font-weight:700;letter-spacing:-0.03em;color:#F8FAFC;">Welcome to Nodal</h1>
						<p style="margin:8px 0 0;font-size:13.5px;line-height:1.6;color:#94A3B8;">Sign in to unlock your Nodal workspace, AI providers, and synced preferences.</p>
					</div>
					${this.renderBannerHtml()}
					<div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
						<button id="nodalSetupGithubBtn" type="button" style="border:none;background:${accent};color:#051109;font-weight:600;font-size:13.5px;padding:11px 18px;border-radius:10px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:9px;">
							<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.98 10.98 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z"/></svg>
							<span>Continue with GitHub</span>
						</button>
						<button id="nodalSetupEmailBtn" type="button" style="border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);color:#F8FAFC;font-weight:500;font-size:13.5px;padding:11px 18px;border-radius:10px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;">
							<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>
							<span>Continue with Email</span>
						</button>
						<button id="nodalSetupPrefsBtn" type="button" style="border:1px solid rgba(255,255,255,0.09);background:transparent;color:#CBD5E1;font-weight:500;font-size:13px;padding:10px 16px;border-radius:10px;cursor:pointer;">Customize Theme &amp; Preferences</button>
					</div>
				</div>
			`;
		} else if (this.step === 'oauth-waiting') {
			leftBody = `
				<div style="display:flex;flex-direction:column;gap:18px;margin:auto 0;">
					<div style="width:48px;height:48px;border-radius:50%;border:3px solid rgba(255,255,255,0.12);border-top-color:${accent};animation:nodalSetupSpin 0.85s linear infinite;"></div>
					<div>
						<h1 style="margin:0;font-size:26px;font-weight:700;letter-spacing:-0.02em;color:#F8FAFC;">Waiting for GitHub sign-in</h1>
						<p style="margin:10px 0 0;font-size:13.5px;line-height:1.6;color:#94A3B8;">Finish authenticating in your browser window. Nodal will automatically advance to preferences once the callback is received.</p>
					</div>
					${this.renderBannerHtml()}
					<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:6px;">
						<button id="nodalSetupCopyOAuthBtn" type="button" style="border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#F8FAFC;font-weight:500;font-size:13px;padding:10px 18px;border-radius:10px;cursor:pointer;">Copy Sign-In Link</button>
						<button id="nodalSetupCancelOAuthBtn" type="button" style="border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.04);color:#CBD5E1;font-weight:500;font-size:13px;padding:10px 18px;border-radius:10px;cursor:pointer;">Cancel Sign-In</button>
					</div>
				</div>
			`;
		} else if (this.step === 'email') {
			const isSignup = this.emailMode === 'signup';
			leftBody = `
				<form id="nodalSetupEmailForm" novalidate style="display:flex;flex-direction:column;gap:14px;margin:auto 0;">
					<div>
						<h1 style="margin:0;font-size:26px;font-weight:700;letter-spacing:-0.02em;color:#F8FAFC;">${isSignup ? 'Create your Nodal account' : 'Sign in with Email'}</h1>
						<p style="margin:6px 0 0;font-size:13px;color:#94A3B8;">${isSignup ? 'Enter your details below to create a new account.' : 'Use your Nodal email and password to continue.'}</p>
					</div>
					<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:4px;border-radius:10px;background:#0D131D;border:1px solid rgba(255,255,255,0.08);">
						<button id="nodalEmailTabLogin" type="button" style="padding:7px 10px;border-radius:7px;border:none;cursor:pointer;font-size:12.5px;font-weight:600;background:${!isSignup ? accent : 'transparent'};color:${!isSignup ? '#051109' : '#94A3B8'};">Log In</button>
						<button id="nodalEmailTabSignup" type="button" style="padding:7px 10px;border-radius:7px;border:none;cursor:pointer;font-size:12.5px;font-weight:600;background:${isSignup ? accent : 'transparent'};color:${isSignup ? '#051109' : '#94A3B8'};">Sign Up</button>
					</div>
					${this.renderBannerHtml()}
					${isSignup ? `
						<label style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:#CBD5E1;">
							<span>Full Name (optional)</span>
							<input id="nodalEmailNameInput" type="text" autocomplete="name" value="${escapeHtml(this.displayNameValue)}" placeholder="Jane Doe" style="padding:10px 12px;border-radius:9px;border:1px solid rgba(255,255,255,0.14);background:#0D131D;color:#F8FAFC;font-size:13px;" />
						</label>
					` : ''}
					<label style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:#CBD5E1;">
						<span>Email Address</span>
						<input id="nodalEmailAddressInput" type="email" autocomplete="email" value="${escapeHtml(this.emailValue)}" placeholder="you@company.com" style="padding:10px 12px;border-radius:9px;border:1px solid rgba(255,255,255,0.14);background:#0D131D;color:#F8FAFC;font-size:13px;" />
					</label>
					<label style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:#CBD5E1;">
						<span>Password</span>
						<input id="nodalEmailPasswordInput" type="password" autocomplete="${isSignup ? 'new-password' : 'current-password'}" value="${escapeHtml(this.passwordValue)}" placeholder="${isSignup ? 'At least 6 characters' : 'Enter your password'}" style="padding:10px 12px;border-radius:9px;border:1px solid rgba(255,255,255,0.14);background:#0D131D;color:#F8FAFC;font-size:13px;" />
					</label>
					<div style="display:flex;gap:10px;margin-top:4px;">
						<button id="nodalEmailBackBtn" type="button" style="border:1px solid rgba(255,255,255,0.14);background:transparent;color:#CBD5E1;font-size:13px;padding:10px 16px;border-radius:10px;cursor:pointer;">Back</button>
						<button id="nodalEmailSubmitBtn" type="submit" ${this.isBusy ? 'disabled' : ''} style="flex:1;border:none;background:${accent};color:#051109;font-weight:700;font-size:13.5px;padding:10px 18px;border-radius:10px;cursor:pointer;">
							${this.isBusy ? (isSignup ? 'Creating account...' : 'Signing in...') : (isSignup ? 'Create Account' : 'Log In')}
						</button>
					</div>
				</form>
			`;
		} else {
			// preferences step
			leftBody = `
				<div style="display:flex;flex-direction:column;gap:16px;margin:auto 0;">
					<div>
						<h1 style="margin:0;font-size:26px;font-weight:700;letter-spacing:-0.02em;color:#F8FAFC;">Customize Theme &amp; Preferences</h1>
						<p style="margin:6px 0 0;font-size:13px;color:#94A3B8;">${session ? `Signed in as ${escapeHtml(session.user.email || session.user.name || 'Nodal user')}.` : 'Choose your theme, AI provider, and privacy settings.'}</p>
					</div>
					${this.renderBannerHtml()}

					<div style="display:flex;flex-direction:column;gap:7px;">
						<span style="font-size:11px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;">Theme</span>
						<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;">
							${THEME_OPTIONS.map(t => `
								<button type="button" data-nodal-theme="${t.id}" style="padding:9px 11px;border-radius:10px;border:1px solid ${this.selectedTheme === t.id ? t.accent : 'rgba(255,255,255,0.1)'};background:${this.selectedTheme === t.id ? `${t.accent}1A` : '#0D131D'};color:#F8FAFC;cursor:pointer;display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;">
									<span style="width:12px;height:12px;border-radius:50%;background:${t.accent};border:1px solid rgba(255,255,255,0.25);"></span>
									<span>${t.label}</span>
								</button>
							`).join('')}
						</div>
					</div>

					<div style="display:flex;flex-direction:column;gap:7px;">
						<span style="font-size:11px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;">AI Provider</span>
						<div style="display:flex;flex-direction:column;gap:6px;">
							${AI_PROVIDER_OPTIONS.map(p => `
								<button type="button" data-nodal-provider="${p.id}" style="padding:9px 12px;border-radius:10px;border:1px solid ${this.selectedAiProvider === p.id ? accent : 'rgba(255,255,255,0.1)'};background:${this.selectedAiProvider === p.id ? `${accent}16` : '#0D131D'};color:#F8FAFC;cursor:pointer;text-align:left;">
									<div style="font-weight:600;font-size:12.5px;">${p.label}</div>
									<div style="font-size:11px;color:#94A3B8;margin-top:2px;">${p.desc}</div>
								</button>
							`).join('')}
						</div>
					</div>

					<div style="display:flex;flex-direction:column;gap:7px;">
						<span style="font-size:11px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;">Privacy</span>
						<label style="display:flex;align-items:center;gap:9px;font-size:12.5px;color:#CBD5E1;cursor:pointer;">
							<input id="nodalPrefTelemetry" type="checkbox" ${this.telemetryEnabled ? 'checked' : ''} />
							<span>Share anonymous usage telemetry</span>
						</label>
						<label style="display:flex;align-items:center;gap:9px;font-size:12.5px;color:#CBD5E1;cursor:pointer;">
							<input id="nodalPrefCrashReports" type="checkbox" ${this.crashReportsEnabled ? 'checked' : ''} />
							<span>Send crash reports automatically</span>
						</label>
						<label style="display:flex;align-items:center;gap:9px;font-size:12.5px;color:#CBD5E1;cursor:pointer;">
							<input id="nodalPrefLocalOnly" type="checkbox" ${this.localOnlyMode ? 'checked' : ''} />
							<span>Local-only mode (disable cloud sync)</span>
						</label>
					</div>

					<div style="display:flex;gap:10px;margin-top:4px;">
						<button id="nodalPrefsBackBtn" type="button" style="border:1px solid rgba(255,255,255,0.14);background:transparent;color:#CBD5E1;font-size:13px;padding:10px 16px;border-radius:10px;cursor:pointer;">Back</button>
						<button id="nodalPrefsSaveBtn" type="button" ${this.isBusy ? 'disabled' : ''} style="flex:1;border:none;background:${accent};color:#051109;font-weight:700;font-size:13.5px;padding:10px 18px;border-radius:10px;cursor:pointer;">
							${session ? 'Finish Setup & Open Nodal' : 'Save Preferences & Continue to Sign In'}
						</button>
					</div>
				</div>
			`;
		}

		setSafeHtml(root, `
			<div style="width:46%;min-width:390px;max-width:560px;height:100%;padding:32px 44px;background:#0A0F17;border-right:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;justify-content:space-between;overflow-y:auto;">
				<div style="display:flex;align-items:center;justify-content:space-between;">
					<div style="display:flex;align-items:center;gap:10px;">
						<img src="${NODAL_LOGO_DATA_URI}" width="28" height="28" alt="Nodal" style="display:block;" />
						<span style="font-weight:700;font-size:15px;letter-spacing:-0.01em;">Nodal</span>
					</div>
					<div style="display:flex;align-items:center;gap:6px;">
						<span style="width:${stepIdx === 0 ? '22px' : '8px'};height:6px;border-radius:99px;background:${stepIdx === 0 ? accent : 'rgba(255,255,255,0.2)'};transition:all 180ms ease;"></span>
						<span style="width:${stepIdx === 1 ? '22px' : '8px'};height:6px;border-radius:99px;background:${stepIdx === 1 ? accent : 'rgba(255,255,255,0.2)'};transition:all 180ms ease;"></span>
					</div>
				</div>

				${leftBody}

				<div style="display:flex;align-items:center;justify-content:space-between;padding-top:14px;border-top:1px solid rgba(255,255,255,0.07);font-size:11px;color:#64748B;">
					<span>Powered by <strong style="color:#94A3B8;">DACdraft, Inc.</strong></span>
					<span>${session ? `Account: ${escapeHtml(session.user.email || session.user.name || 'Signed in')}` : 'Sign in required to continue'}</span>
				</div>
			</div>

			<div style="flex:1;height:100%;padding:40px;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 70% 25%, ${accent}22, transparent 55%), #06090F;position:relative;overflow:hidden;">
				<div style="width:100%;max-width:680px;height:460px;border-radius:16px;background:${theme.previewBg};border:1px solid rgba(255,255,255,0.12);box-shadow:0 36px 100px rgba(0,0,0,0.7);display:flex;flex-direction:column;overflow:hidden;color:${isLightPreview ? '#0F172A' : '#F8FAFC'};">
					<div style="height:36px;padding:0 14px;border-bottom:1px solid ${isLightPreview ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)'};background:${isLightPreview ? '#E2E8F0' : '#080C12'};display:flex;align-items:center;justify-content:space-between;font-size:11px;">
						<div style="display:flex;align-items:center;gap:8px;">
							<img src="${NODAL_LOGO_DATA_URI}" width="16" height="16" alt="Nodal" />
							<span style="font-weight:600;">Nodal — ${theme.label}</span>
						</div>
						<span style="padding:2px 8px;border-radius:99px;background:${accent}22;color:${accent};font-size:10px;font-weight:600;">${escapeHtml(this.selectedAiProvider.toUpperCase())} AI</span>
					</div>
					<div style="flex:1;display:flex;min-height:0;">
						<div style="width:155px;border-right:1px solid ${isLightPreview ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.07)'};padding:12px;display:flex;flex-direction:column;gap:8px;background:${isLightPreview ? '#F1F5F9' : '#090D14'};">
							<div style="font-size:10px;color:#64748B;font-weight:700;">WORKSPACE</div>
							<div style="padding:6px 8px;border-radius:7px;background:${accent}18;color:${accent};font-size:11px;font-weight:600;">my-next-app</div>
							<div style="padding:5px 8px;font-size:11px;color:#64748B;">app/page.tsx</div>
							<div style="padding:5px 8px;font-size:11px;color:#64748B;">components/Hero.tsx</div>
							<div style="padding:5px 8px;font-size:11px;color:#64748B;">Template Store</div>
						</div>
						<div style="flex:1;padding:18px;display:flex;flex-direction:column;justify-content:space-between;">
							<div style="display:flex;flex-direction:column;gap:10px;">
								<div style="align-self:flex-end;padding:8px 12px;border-radius:10px;background:${isLightPreview ? '#E2E8F0' : '#131B26'};font-size:11.5px;">Build a responsive SaaS hero with Full HD preview</div>
								<div style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:${accent};"><span>Completed</span><span style="color:#64748B;">5 steps</span></div>
								<div style="font-size:12px;color:${isLightPreview ? '#334155' : '#CBD5E1'};line-height:1.5;">Updated <code style="color:${accent};">Hero.tsx</code> and synced live preview. Ready to review or undo in 1 click.</div>
							</div>
							<div style="padding:10px 12px;border-radius:10px;border:1px solid ${accent}44;background:${isLightPreview ? '#FFFFFF' : '#0D131D'};display:flex;align-items:center;justify-content:space-between;">
								<span style="font-size:11.5px;color:#64748B;">Ask Nodal Agent anything...</span>
								<span style="width:24px;height:24px;border-radius:50%;background:${accent};color:#051109;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;">&#8593;</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		`);

		this.bindEvents(root);
	}

	private bindEvents(root: HTMLDivElement): void {
		if (this.step === 'welcome') {
			root.querySelector<HTMLButtonElement>('#nodalSetupGithubBtn')?.addEventListener('click', () => {
				this.banner = undefined;
				this.lastAuthUrl = '';
				void this.authService.startGitHubLogin().then(res => {
					if (res.authUrl) {
						this.lastAuthUrl = res.authUrl;
					}
				});
			});
			root.querySelector<HTMLButtonElement>('#nodalSetupEmailBtn')?.addEventListener('click', () => {
				this.banner = undefined;
				this.step = 'email';
				this.render();
			});
			root.querySelector<HTMLButtonElement>('#nodalSetupPrefsBtn')?.addEventListener('click', () => {
				this.banner = undefined;
				this.step = 'preferences';
				this.render();
			});
		} else if (this.step === 'oauth-waiting') {
			root.querySelector<HTMLButtonElement>('#nodalSetupCopyOAuthBtn')?.addEventListener('click', () => {
				if (this.lastAuthUrl && globalThis.navigator?.clipboard) {
					void globalThis.navigator.clipboard.writeText(this.lastAuthUrl).then(() => {
						this.banner = { kind: 'info', text: 'Sign-in link copied to clipboard.' };
						this.render();
					});
				}
			});
			root.querySelector<HTMLButtonElement>('#nodalSetupCancelOAuthBtn')?.addEventListener('click', () => {
				this.authService.cancelPendingLogin();
			});
		} else if (this.step === 'email') {
			const nameInput = root.querySelector<HTMLInputElement>('#nodalEmailNameInput');
			const emailInput = root.querySelector<HTMLInputElement>('#nodalEmailAddressInput');
			const passInput = root.querySelector<HTMLInputElement>('#nodalEmailPasswordInput');
			nameInput?.addEventListener('input', () => { this.displayNameValue = nameInput.value; });
			emailInput?.addEventListener('input', () => { this.emailValue = emailInput.value; });
			passInput?.addEventListener('input', () => { this.passwordValue = passInput.value; });

			root.querySelector<HTMLButtonElement>('#nodalEmailTabLogin')?.addEventListener('click', () => {
				this.emailMode = 'login';
				this.banner = undefined;
				this.render();
			});
			root.querySelector<HTMLButtonElement>('#nodalEmailTabSignup')?.addEventListener('click', () => {
				this.emailMode = 'signup';
				this.banner = undefined;
				this.render();
			});
			root.querySelector<HTMLButtonElement>('#nodalEmailBackBtn')?.addEventListener('click', () => {
				this.banner = undefined;
				this.step = 'welcome';
				this.render();
			});
			root.querySelector<HTMLFormElement>('#nodalSetupEmailForm')?.addEventListener('submit', (e) => {
				e.preventDefault();
				void this.handleEmailSubmit();
			});
		} else if (this.step === 'preferences') {
			root.querySelectorAll<HTMLButtonElement>('[data-nodal-theme]').forEach(btn => {
				btn.addEventListener('click', () => {
					const val = btn.getAttribute('data-nodal-theme') as NodalThemeId | null;
					if (val) {
						this.selectedTheme = val;
						this.render();
					}
				});
			});
			root.querySelectorAll<HTMLButtonElement>('[data-nodal-provider]').forEach(btn => {
				btn.addEventListener('click', () => {
					const val = btn.getAttribute('data-nodal-provider') as NodalAiProviderId | null;
					if (val) {
						this.selectedAiProvider = val;
						this.render();
					}
				});
			});
			const tel = root.querySelector<HTMLInputElement>('#nodalPrefTelemetry');
			const crash = root.querySelector<HTMLInputElement>('#nodalPrefCrashReports');
			const local = root.querySelector<HTMLInputElement>('#nodalPrefLocalOnly');
			tel?.addEventListener('change', () => { this.telemetryEnabled = tel.checked; });
			crash?.addEventListener('change', () => { this.crashReportsEnabled = crash.checked; });
			local?.addEventListener('change', () => { this.localOnlyMode = local.checked; });

			root.querySelector<HTMLButtonElement>('#nodalPrefsBackBtn')?.addEventListener('click', () => {
				this.banner = undefined;
				this.step = 'welcome';
				this.render();
			});
			root.querySelector<HTMLButtonElement>('#nodalPrefsSaveBtn')?.addEventListener('click', () => {
				void this.handlePreferencesSave();
			});
		}
	}

	private async handleEmailSubmit(): Promise<void> {
		if (this.isBusy) {
			return;
		}
		const email = this.emailValue.trim();
		const password = this.passwordValue;

		if (!email) {
			this.banner = { kind: 'error', text: 'Email address is required.' };
			this.render();
			return;
		}
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			this.banner = { kind: 'error', text: 'Please enter a valid email address.' };
			this.render();
			return;
		}
		if (!password) {
			this.banner = { kind: 'error', text: 'Password is required.' };
			this.render();
			return;
		}
		if (this.emailMode === 'signup' && password.length < 6) {
			this.banner = { kind: 'error', text: 'Password must be at least 6 characters.' };
			this.render();
			return;
		}

		this.isBusy = true;
		this.banner = undefined;
		this.render();

		const result = this.emailMode === 'signup'
			? await this.authService.signUpWithEmail(email, password, this.displayNameValue)
			: await this.authService.signInWithEmail(email, password);

		this.isBusy = false;

		if (!result.ok) {
			this.banner = { kind: 'error', text: result.error || 'Authentication failed.' };
			this.render();
			return;
		}

		if (result.needsEmailConfirmation) {
			this.emailMode = 'login';
			this.passwordValue = '';
			this.banner = { kind: 'success', text: 'Account created! Check your email to confirm, then log in.' };
			this.render();
			return;
		}

		this.passwordValue = '';
		this.banner = { kind: 'success', text: `Signed in as ${result.session?.user.email || email}.` };
		this.step = 'preferences';
		this.render();
	}

	private async handlePreferencesSave(): Promise<void> {
		if (this.isBusy) {
			return;
		}
		this.isBusy = true;
		this.render();
		try {
			await this.savePreferences();
		} finally {
			this.isBusy = false;
		}

		if (this.authService.isAuthenticated) {
			this.authService.markSetupCompleted(true);
			this.hide();
			this.onCompleted();
		} else {
			this.banner = { kind: 'success', text: 'Theme and preferences saved. Sign in to open Nodal.' };
			this.step = 'welcome';
			this.render();
		}
	}

	override dispose(): void {
		this.hide();
		super.dispose();
	}
}
