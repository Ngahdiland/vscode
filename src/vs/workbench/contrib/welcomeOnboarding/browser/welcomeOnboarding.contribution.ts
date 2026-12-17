/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft, Inc. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize2 } from '../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { showNodalSetupModal } from '../../../browser/parts/titlebar/nodalAgentModeOverlay.js';
import { IOnboardingService } from '../common/onboardingService.js';

class NodalOnboardingService extends Disposable implements IOnboardingService {
	declare readonly _serviceBrand: undefined;

	private readonly _onDidDismiss = this._register(new Emitter<void>());
	readonly onDidDismiss = this._onDidDismiss.event;

	constructor(
		@ICommandService private readonly commandService: ICommandService,
	) {
		super();
	}

	show(): void {
		showNodalSetupModal(this.commandService, () => this._onDidDismiss.fire());
	}
}

registerSingleton(IOnboardingService, NodalOnboardingService, InstantiationType.Delayed);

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
