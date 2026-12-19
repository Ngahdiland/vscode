/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize, localize2 } from '../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { setNodalAuthOverlayState } from '../../../browser/parts/titlebar/nodalAgentModeOverlay.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { IOnboardingService } from '../common/onboardingService.js';
import { INodalAuthService, NodalAuthService, NodalAuthSession } from './nodalAuthService.js';
import { NodalSetupOverlay } from './nodalSetupOverlay.js';

// Register nodal.* settings namespace (no hard-coded Supabase URL/key in source)
Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'nodal',
	order: 1,
	title: localize('nodalConfigurationTitle', "Nodal"),
	type: 'object',
	properties: {
		'nodal.auth.supabaseUrl': {
			type: 'string',
			default: '',
			description: localize('nodal.auth.supabaseUrl', "Supabase project URL used for Nodal authentication (e.g. https://your-project.supabase.co)."),
		},
		'nodal.auth.supabaseAnonKey': {
			type: 'string',
			default: '',
			description: localize('nodal.auth.supabaseAnonKey', "Supabase public anon key used for Nodal authentication."),
		},
		'nodal.cloud.apiUrl': {
			type: 'string',
			default: '',
			description: localize('nodal.cloud.apiUrl', "Optional Nodal cloud API base URL for syncing authenticated profiles and preferences to MongoDB."),
		},
		'nodal.theme': {
			type: 'string',
			enum: ['emerald-cyber', 'ocean-breeze', 'violet-synth', 'light-modern'],
			default: 'emerald-cyber',
			description: localize('nodal.theme', "Preferred Nodal color theme."),
		},
		'nodal.ai.provider': {
			type: 'string',
			enum: ['auto', 'anthropic', 'google'],
			default: 'auto',
			description: localize('nodal.ai.provider', "Preferred AI model provider for Nodal Agent."),
		},
		'nodal.privacy.telemetry': {
			type: 'boolean',
			default: false,
			description: localize('nodal.privacy.telemetry', "Allow sharing anonymous usage telemetry with Nodal."),
		},
		'nodal.privacy.crashReports': {
			type: 'boolean',
			default: false,
			description: localize('nodal.privacy.crashReports', "Allow sending automatic crash reports to Nodal."),
		},
		'nodal.privacy.localOnlyMode': {
			type: 'boolean',
			default: false,
			description: localize('nodal.privacy.localOnlyMode', "Keep workspace state local and disable cloud sync."),
		},
	}
});

registerSingleton(INodalAuthService, NodalAuthService, InstantiationType.Eager);

class NodalOnboardingService extends Disposable implements IOnboardingService {
	declare readonly _serviceBrand: undefined;

	private readonly _onDidDismiss = this._register(new Emitter<void>());
	readonly onDidDismiss = this._onDidDismiss.event;

	private readonly overlay: NodalSetupOverlay;

	constructor(
		@INodalAuthService private readonly authService: INodalAuthService,
		@IConfigurationService configurationService: IConfigurationService,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super();
		this.overlay = this._register(new NodalSetupOverlay(
			authService,
			configurationService,
			() => {
				this.syncSessionToOverlay(this.authService.currentSession);
				void this.authService.syncProfileToMongoBackend();
				this._onDidDismiss.fire();
			}
		));
	}

	show(initialMessage?: { readonly kind: 'info' | 'error' | 'success'; readonly text: string }, forceStep?: 'welcome' | 'preferences'): void {
		this.overlay.show(initialMessage, forceStep);
	}

	syncSessionToOverlay(session: NodalAuthSession | undefined): void {
		if (session) {
			setNodalAuthOverlayState({
				signedIn: true,
				name: session.user.name,
				email: session.user.email,
				provider: session.user.provider,
				credits: 250,
				plan: 'Pro',
				modelUsage: [],
			}, this.commandService);
		} else {
			setNodalAuthOverlayState({
				signedIn: false,
				credits: 0,
				plan: 'Free',
				modelUsage: [],
			}, this.commandService);
		}
	}
}

registerSingleton(IOnboardingService, NodalOnboardingService, InstantiationType.Eager);

class NodalSetupStartupContribution extends Disposable implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.nodalSetupStartup';

	constructor(
		@INodalAuthService private readonly authService: INodalAuthService,
		@IOnboardingService private readonly onboardingService: IOnboardingService,
	) {
		super();

		// Immediately gate workbench visibility before async restore if setup hasn't completed
		if (!this.authService.isSetupCompleted) {
			const workbench = globalThis.document?.querySelector<HTMLElement>('.monaco-workbench');
			if (workbench) {
				workbench.style.visibility = 'hidden';
				workbench.style.pointerEvents = 'none';
			}
		}

		this._register(this.authService.onDidChangeSession(session => {
			(this.onboardingService as NodalOnboardingService).syncSessionToOverlay(session);
			if (!session) {
				this.onboardingService.show();
			}
		}));

		void this.boot();
	}

	private async boot(): Promise<void> {
		await this.authService.initialize();
		const svc = this.onboardingService as NodalOnboardingService;
		svc.syncSessionToOverlay(this.authService.currentSession);

		if (!this.authService.isAuthenticated || !this.authService.isSetupCompleted) {
			this.onboardingService.show();
		} else {
			const workbench = globalThis.document?.querySelector<HTMLElement>('.monaco-workbench');
			if (workbench) {
				workbench.style.visibility = '';
				workbench.style.pointerEvents = '';
			}
		}
	}
}

registerWorkbenchContribution2(NodalSetupStartupContribution.ID, NodalSetupStartupContribution, WorkbenchPhase.BlockRestore);

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'nodal.openSetupWizard',
			title: localize2('nodal.openSetupWizard', "Setup Nodal Application..."),
			category: localize2('nodal.category', "Nodal"),
			f1: true,
			menu: [
				{
					id: MenuId.MenubarHelpMenu,
					group: '1_welcome',
					order: 0,
				}
			]
		});
	}

	run(accessor: ServicesAccessor): void {
		const onboardingService = accessor.get(IOnboardingService);
		onboardingService.show();
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'nodal.auth.logout',
			title: localize2('nodal.auth.logout', "Log Out"),
			category: localize2('nodal.category', "Nodal"),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const authService = accessor.get(INodalAuthService);
		const onboardingService = accessor.get(IOnboardingService) as NodalOnboardingService;
		await authService.logout();
		onboardingService.show({ kind: 'info', text: 'You have been logged out of Nodal.' }, 'welcome');
	}
});
