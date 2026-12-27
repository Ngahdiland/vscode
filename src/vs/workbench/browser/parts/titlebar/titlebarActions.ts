/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ILocalizedString, localize, localize2 } from '../../../../nls.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { INodalAuthService, type NodalAuthSession } from '../../../contrib/welcomeOnboarding/browser/nodalAuthService.js';
import { registerWorkbenchContribution2, WorkbenchPhase, type IWorkbenchContribution } from '../../../common/contributions.js';
import { handleNodalAgentEvent, initNodalWindowSync, openNodalAgentModeOverlay, setNodalAuthOverlayState, submitNodalPromptExternal, syncNodalThemeFromIde, syncNodalWorkspaceFromIde, syncSidebarSignedOutSplash, type NodalAgentOverlayEvent, type NodalAuthOverlayState } from './nodalAgentModeOverlay.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { FocusMode } from '../../../../platform/native/common/native.js';
import { IHostService } from '../../../services/host/browser/host.js';
import { hookTemplateStoreActivityBarIcon, openNodalStoreOverlay } from './nodalStoreOverlay.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IWorkbenchLayoutService, LayoutSettings, Parts } from '../../../services/layout/browser/layoutService.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr, ContextKeyExpression, IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { ACCOUNTS_ACTIVITY_ID, GLOBAL_ACTIVITY_ID } from '../../../common/activity.js';
import { IAction } from '../../../../base/common/actions.js';
import { IsMainWindowFullscreenContext, IsCompactTitleBarContext, IsSessionsWindowContext, TitleBarStyleContext, TitleBarVisibleContext } from '../../../common/contextkeys.js';
import { CustomTitleBarVisibility, TitleBarSetting, TitlebarStyle } from '../../../../platform/window/common/window.js';
import { NotificationsPosition, NotificationsSettings } from '../../../common/notifications.js';

/**
 * Menu group for actions contributed to {@link MenuId.TitleBar} that should render
 * **before** the layout controls (instead of trailing them like the default group).
 * Use this group to surface a leading affordance that should remain visible even
 * when layout controls are toggled off.
 */
export const TitleBarLeadingActionsGroup = '0_leading';

// --- Context Menu Actions --- //

export class ToggleTitleBarConfigAction extends Action2 {

	constructor(private readonly section: string, title: string, description: string | ILocalizedString | undefined, order: number, when?: ContextKeyExpression) {

		super({
			id: `toggle.${section}`,
			title,
			metadata: description ? { description } : undefined,
			toggled: ContextKeyExpr.equals(`config.${section}`, true),
			menu: [
				{
					id: MenuId.TitleBarContext,
					when,
					order,
					group: '2_config'
				},
				{
					id: MenuId.TitleBarTitleContext,
					when,
					order,
					group: '2_config'
				}
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		const value = configService.getValue(this.section);
		configService.updateValue(this.section, !value);
	}
}

registerAction2(class ToggleCommandCenter extends ToggleTitleBarConfigAction {
	constructor() {
		super(LayoutSettings.COMMAND_CENTER, localize('toggle.commandCenter', 'Command Center'), localize('toggle.commandCenterDescription', "Toggle visibility of the Command Center in title bar"), 1, IsCompactTitleBarContext.toNegated());
	}
});

registerAction2(class ToggleNavigationControl extends ToggleTitleBarConfigAction {
	constructor() {
		super('workbench.navigationControl.enabled', localize('toggle.navigation', 'Navigation Controls'), localize('toggle.navigationDescription', "Toggle visibility of the Navigation Controls in title bar"), 2, ContextKeyExpr.and(IsCompactTitleBarContext.toNegated(), ContextKeyExpr.has(`config.${LayoutSettings.COMMAND_CENTER}`)));
	}
});

registerAction2(class ToggleLayoutControl extends ToggleTitleBarConfigAction {
	constructor() {
		super(LayoutSettings.LAYOUT_ACTIONS, localize('toggle.layout', 'Layout Controls'), localize('toggle.layoutDescription', "Toggle visibility of the Layout Controls in title bar"), 4);
	}
});

registerAction2(class ToggleNotificationsButton extends ToggleTitleBarConfigAction {
	constructor() {
		super(NotificationsSettings.NOTIFICATIONS_BUTTON, localize('toggle.notifications', 'Notifications'), localize('toggle.notificationsDescription', "Toggle visibility of the Notifications button in title bar"), 5, ContextKeyExpr.equals(`config.${NotificationsSettings.NOTIFICATIONS_POSITION}`, NotificationsPosition.TOP_RIGHT));
	}
});

registerAction2(class ToggleCustomTitleBar extends Action2 {
	constructor() {
		super({
			id: `toggle.${TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY}`,
			title: localize('toggle.hideCustomTitleBar', 'Hide Custom Title Bar'),
			menu: [
				{ id: MenuId.TitleBarContext, order: 0, when: ContextKeyExpr.equals(TitleBarStyleContext.key, TitlebarStyle.NATIVE), group: '3_toggle' },
				{ id: MenuId.TitleBarTitleContext, order: 0, when: ContextKeyExpr.equals(TitleBarStyleContext.key, TitlebarStyle.NATIVE), group: '3_toggle' },
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.NEVER);
	}
});

registerAction2(class ToggleCustomTitleBarWindowed extends Action2 {
	constructor() {
		super({
			id: `toggle.${TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY}.windowed`,
			title: localize('toggle.hideCustomTitleBarInFullScreen', 'Hide Custom Title Bar In Full Screen'),
			menu: [
				{ id: MenuId.TitleBarContext, order: 1, when: IsMainWindowFullscreenContext, group: '3_toggle' },
				{ id: MenuId.TitleBarTitleContext, order: 1, when: IsMainWindowFullscreenContext, group: '3_toggle' },
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.WINDOWED);
	}
});

class ToggleCustomTitleBar extends Action2 {

	constructor() {
		super({
			id: `toggle.toggleCustomTitleBar`,
			title: localize('toggle.customTitleBar', 'Custom Title Bar'),
			toggled: TitleBarVisibleContext,
			menu: [
				{
					id: MenuId.MenubarAppearanceMenu,
					order: 6,
					when: ContextKeyExpr.and(
						IsSessionsWindowContext.negate(),
						ContextKeyExpr.or(
							ContextKeyExpr.and(
								ContextKeyExpr.equals(TitleBarStyleContext.key, TitlebarStyle.NATIVE),
								ContextKeyExpr.and(
									ContextKeyExpr.equals('config.workbench.layoutControl.enabled', false),
									ContextKeyExpr.equals('config.window.commandCenter', false),
									ContextKeyExpr.notEquals('config.workbench.editor.editorActionsLocation', 'titleBar'),
									ContextKeyExpr.notEquals('config.workbench.activityBar.location', 'top'),
									ContextKeyExpr.notEquals('config.workbench.activityBar.location', 'bottom')
								)?.negate()
							),
							IsMainWindowFullscreenContext
						)
					),
					group: '2_workbench_layout'
				},
			],
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		const contextKeyService = accessor.get(IContextKeyService);
		const titleBarVisibility = configService.getValue<CustomTitleBarVisibility>(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY);
		switch (titleBarVisibility) {
			case CustomTitleBarVisibility.NEVER:
				configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.AUTO);
				break;
			case CustomTitleBarVisibility.WINDOWED: {
				const isFullScreen = IsMainWindowFullscreenContext.evaluate(contextKeyService.getContext(null));
				if (isFullScreen) {
					configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.AUTO);
				} else {
					configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.NEVER);
				}
				break;
			}
			case CustomTitleBarVisibility.AUTO:
			default:
				configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.NEVER);
				break;
		}
	}
}
registerAction2(ToggleCustomTitleBar);

registerAction2(class ShowCustomTitleBar extends Action2 {
	constructor() {
		super({
			id: `showCustomTitleBar`,
			title: localize2('showCustomTitleBar', "Show Custom Title Bar"),
			precondition: TitleBarVisibleContext.negate(),
			f1: true
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.AUTO);
	}
});

registerAction2(class HideCustomTitleBar extends Action2 {
	constructor() {
		super({
			id: `hideCustomTitleBar`,
			title: localize2('hideCustomTitleBar', "Hide Custom Title Bar"),
			precondition: TitleBarVisibleContext,
			f1: true
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.NEVER);
	}
});

registerAction2(class HideCustomTitleBar extends Action2 {
	constructor() {
		super({
			id: `hideCustomTitleBarInFullScreen`,
			title: localize2('hideCustomTitleBarInFullScreen', "Hide Custom Title Bar In Full Screen"),
			precondition: ContextKeyExpr.and(TitleBarVisibleContext, IsMainWindowFullscreenContext),
			f1: true
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		configService.updateValue(TitleBarSetting.CUSTOM_TITLE_BAR_VISIBILITY, CustomTitleBarVisibility.WINDOWED);
	}
});

registerAction2(class ToggleEditorActions extends Action2 {
	static readonly settingsID = `workbench.editor.editorActionsLocation`;
	constructor() {

		const titleBarContextCondition = ContextKeyExpr.and(
			ContextKeyExpr.equals(`config.workbench.editor.showTabs`, 'none').negate(),
			ContextKeyExpr.equals(`config.${ToggleEditorActions.settingsID}`, 'default'),
		)?.negate();

		super({
			id: `toggle.${ToggleEditorActions.settingsID}`,
			title: localize('toggle.editorActions', 'Editor Actions'),
			toggled: ContextKeyExpr.equals(`config.${ToggleEditorActions.settingsID}`, 'hidden').negate(),
			menu: [
				{ id: MenuId.TitleBarContext, order: 3, when: titleBarContextCondition, group: '2_config' },
				{ id: MenuId.TitleBarTitleContext, order: 3, when: titleBarContextCondition, group: '2_config' }
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		const configService = accessor.get(IConfigurationService);
		const storageService = accessor.get(IStorageService);

		const location = configService.getValue<string>(ToggleEditorActions.settingsID);
		if (location === 'hidden') {
			const showTabs = configService.getValue<string>(LayoutSettings.EDITOR_TABS_MODE);

			// If tabs are visible, then set the editor actions to be in the title bar
			if (showTabs !== 'none') {
				configService.updateValue(ToggleEditorActions.settingsID, 'titleBar');
			}

			// If tabs are not visible, then set the editor actions to the last location the were before being hidden
			else {
				const storedValue = storageService.get(ToggleEditorActions.settingsID, StorageScope.PROFILE);
				configService.updateValue(ToggleEditorActions.settingsID, storedValue ?? 'default');
			}

			storageService.remove(ToggleEditorActions.settingsID, StorageScope.PROFILE);
		}
		// Store the current value (titleBar or default) in the storage service for later to restore
		else {
			configService.updateValue(ToggleEditorActions.settingsID, 'hidden');
			storageService.store(ToggleEditorActions.settingsID, location, StorageScope.PROFILE, StorageTarget.USER);
		}
	}
});

// --- Toolbar actions --- //

export const ACCOUNTS_ACTIVITY_TILE_ACTION: IAction = {
	id: ACCOUNTS_ACTIVITY_ID,
	label: localize('accounts', "Accounts"),
	tooltip: localize('accounts', "Accounts"),
	class: undefined,
	enabled: true,
	run: function (): void { }
};

export const GLOBAL_ACTIVITY_TITLE_ACTION: IAction = {
	id: GLOBAL_ACTIVITY_ID,
	label: localize('manage', "Manage"),
	tooltip: localize('manage', "Manage"),
	class: undefined,
	enabled: true,
	run: function (): void { }
};

// --- Nodal Top-Bar Actions (Agent Mode switcher + Settings + Account) --- //

registerAction2(class NodalTitleBarAgentModeAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.titleBar.openAgentMode',
			title: localize2('nodal.openAgentMode', "Agent"),
			icon: Codicon.sparkle,
			menu: [
				{
					id: MenuId.TitleBar,
					group: TitleBarLeadingActionsGroup,
					order: 1
				}
			]
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const commandService = accessor.get(ICommandService);
		const hostService = accessor.get(IHostService);
		initNodalWindowSync(commandService, () => {
			void hostService.focus(mainWindow, { mode: FocusMode.Force });
		});
		openNodalAgentModeOverlay(commandService);
	}
});

registerAction2(class NodalTitleBarAccountAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.titleBar.account',
			title: localize2('nodal.account', "Nodal Account"),
			icon: Codicon.account,
			menu: [
				{
					id: MenuId.TitleBar,
					group: TitleBarLeadingActionsGroup,
					order: 2
				}
			]
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const commandService = accessor.get(ICommandService);
		await commandService.executeCommand('nodal.openSettings', 'account');
	}
});

registerAction2(class NodalEnsureIdeAgentVisibleAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.ensureIdeAgentVisible',
			title: localize2('nodal.ensureIdeAgentVisible', "Ensure Nodal Agent Panel Visible")
		});
	}

	run(accessor: ServicesAccessor): void {
		const layoutService = accessor.get(IWorkbenchLayoutService);
		if (!layoutService.isVisible(Parts.AUXILIARYBAR_PART)) {
			layoutService.setPartHidden(false, Parts.AUXILIARYBAR_PART);
		}
	}
});

registerAction2(class NodalSyncAuthOverlayAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.syncAuthState',
			title: localize2('nodal.syncAuthState', "Sync Nodal Auth State")
		});
	}

	run(accessor: ServicesAccessor, state?: NodalAuthOverlayState): void {
		const commandService = accessor.get(ICommandService);
		hookTemplateStoreActivityBarIcon(commandService);
		if (state) {
			setNodalAuthOverlayState(state, commandService);
		} else {
			syncSidebarSignedOutSplash(commandService);
		}
	}
});

registerAction2(class NodalSyncWorkspaceAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.syncWorkspace',
			title: localize2('nodal.syncWorkspace', "Sync Nodal Active Workspace")
		});
	}

	run(accessor: ServicesAccessor, info?: { name: string; path: string }): void {
		if (info?.path) {
			syncNodalWorkspaceFromIde(info, accessor.get(ICommandService));
		}
	}
});

registerAction2(class NodalSyncThemeAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.syncThemeState',
			title: localize2('nodal.syncThemeState', "Sync Nodal Theme State")
		});
	}

	run(_accessor: ServicesAccessor, info?: { colorTheme?: string; kind?: 'dark' | 'light'; accent?: string }): void {
		if (info) {
			syncNodalThemeFromIde(info);
		}
	}
});

registerAction2(class NodalSubmitFromStoreAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.internal.submitFromStore',
			title: localize2('nodal.submitFromStore', "Send Store Design to Nodal Agent")
		});
	}

	run(accessor: ServicesAccessor, prompt?: string): void {
		if (prompt) {
			submitNodalPromptExternal(prompt, accessor.get(ICommandService));
		}
	}
});

registerAction2(class NodalOpenStoreOverlayAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.openTemplateStore',
			title: localize2('nodal.openStoreOverlay', "Open Nodal UI Store")
		});
	}

	run(accessor: ServicesAccessor): void {
		openNodalStoreOverlay(accessor.get(ICommandService));
	}
});

registerAction2(class NodalAgentEventOverlayAction extends Action2 {
	constructor() {
		super({
			id: 'nodal.workbench.agentEvent',
			title: localize2('nodal.agentEvent', "Dispatch Nodal Agent Event")
		});
	}

	run(_accessor: ServicesAccessor, event?: NodalAgentOverlayEvent): void {
		if (event) {
			handleNodalAgentEvent(event);
		}
	}
});

class NodalWorkbenchBootstrapContribution implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.nodalBootstrap';
	constructor(
		@ICommandService commandService: ICommandService,
		@IHostService hostService: IHostService,
		@INodalAuthService nodalAuthService: INodalAuthService
	) {
		initNodalWindowSync(commandService, () => {
			void hostService.focus(mainWindow, { mode: FocusMode.Force });
		});
		syncSidebarSignedOutSplash(commandService);
		hookTemplateStoreActivityBarIcon(commandService);

		const syncSessionToExtension = (session: NodalAuthSession | undefined) => {
			if (!session?.accessToken) {
				return;
			}
			setNodalAuthOverlayState({
				signedIn: true,
				token: session.accessToken,
				email: session.user.email,
				name: session.user.name,
				provider: session.user.provider
			}, commandService);
			void commandService.executeCommand('nodal.internal.completeWebAuth', {
				token: session.accessToken,
				provider: session.user.provider,
				email: session.user.email,
				name: session.user.name
			}).catch(() => { /* Extension host may still be starting; token is also passed on runAgentTurn */ });
		};

		void nodalAuthService.initialize().then(() => syncSessionToExtension(nodalAuthService.currentSession));
		nodalAuthService.onDidChangeSession(session => syncSessionToExtension(session));
	}
}

registerWorkbenchContribution2(NodalWorkbenchBootstrapContribution.ID, NodalWorkbenchBootstrapContribution, WorkbenchPhase.BlockRestore);
