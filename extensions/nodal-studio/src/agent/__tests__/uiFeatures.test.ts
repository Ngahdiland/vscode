/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');

function readRepoFile(relPath: string): string {
	return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('1. Terminal blank-space fixes: GPU default off, relayout on show, dev-server launcher', () => {
	const pkg = JSON.parse(readRepoFile('extensions/nodal-studio/package.json')) as {
		contributes: { configurationDefaults: Record<string, unknown> };
	};
	assert.equal(pkg.contributes.configurationDefaults['terminal.integrated.gpuAcceleration'], 'off');
	assert.equal(pkg.contributes.configurationDefaults['workbench.secondarySideBar.defaultVisibility'], 'visible');

	const termView = readRepoFile('src/vs/workbench/contrib/terminal/browser/terminalView.ts');
	assert.match(termView, /requestAnimationFrame\([\s\S]*this\.layoutBody\(el\.offsetHeight, el\.offsetWidth\)/);

	const extTs = readRepoFile('extensions/nodal-studio/src/extension.ts');
	assert.match(extTs, /isDevServerCmd\s*=\s*\/.*npm\\s\+run\\s\+dev/);
	assert.match(extTs, /vscode\.window\.createTerminal\(/);
});

test('2. IDE Agent panel default-open, 60% max width, 50% sessions auto-open, and slide transitions', () => {
	const layoutTs = readRepoFile('src/vs/workbench/browser/layout.ts');
	assert.match(layoutTs, /this\.isNew\[StorageScope\.APPLICATION\]\s*&&\s*configuration\.value\s*!==\s*'hidden'/);

	const auxPart = readRepoFile('src/vs/workbench/browser/parts/auxiliarybar/auxiliaryBarPart.ts');
	assert.match(auxPart, /Math\.round\(containerWidth\s*\*\s*0\.60\)/);

	const auxActions = readRepoFile('src/vs/workbench/browser/parts/auxiliarybar/auxiliaryBarActions.ts');
	assert.match(auxActions, /nodal-aux-closing/);

	const auxCss = readRepoFile('src/vs/workbench/browser/parts/auxiliarybar/media/auxiliaryBarPart.css');
	assert.match(auxCss, /@keyframes nodalAuxSlideIn/);
	assert.match(auxCss, /\.nodal-aux-closing/);

	const overlay = readRepoFile('src/vs/workbench/browser/parts/titlebar/nodalAgentModeOverlay.ts');
	assert.match(overlay, /auxWidth\s*>=\s*winW\s*\*\s*0\.50/);
	assert.match(overlay, /lastIdeWide50 !== null && lastIdeWide50 !== isWide50/);
	assert.match(overlay, /querySelector<HTMLElement>\('\.monaco-workbench'\)/);

	const titlebarActions = readRepoFile('src/vs/workbench/browser/parts/titlebar/titlebarActions.ts');
	assert.match(titlebarActions, /executeCommand\('nodal\.openSettings', 'account'\)/);
	assert.match(titlebarActions, /nodal\.workbench\.ensureIdeAgentVisible/);

	const extTs = readRepoFile('extensions/nodal-studio/src/extension.ts');
	assert.match(extTs, /nodal\.workbench\.ensureIdeAgentVisible/);
});

test('3. Delete session icon in IDE Sessions panel', () => {
	const overlay = readRepoFile('src/vs/workbench/browser/parts/titlebar/nodalAgentModeOverlay.ts');
	assert.match(overlay, /data-idedelchat="/);
	assert.match(overlay, /querySelectorAll<HTMLElement>\('\[data-idedelchat\]'\)/);
});

test('4. Agent Mode keyboard shortcuts and right-click context menus', () => {
	const overlay = readRepoFile('src/vs/workbench/browser/parts/titlebar/nodalAgentModeOverlay.ts');
	// Native copy/paste/cut/select-all pass-through + shortcuts
	assert.match(overlay, /key === 'c' \|\| key === 'v' \|\| key === 'x' \|\| key === 'a' \|\| key === 'z'/);
	assert.match(overlay, /key === 'b' && !ev\.altKey && !ev\.shiftKey/);
	assert.match(overlay, /ev\.key === '`' \|\| key === 'j'/);
	// Project, File, and Selection context menus
	assert.match(overlay, /data-ctxproj="/);
	assert.match(overlay, /data-ctxprojact="pin:/);
	assert.match(overlay, /data-ctxprojact="rename:/);
	assert.match(overlay, /data-ctxprojact="copypath:/);
	assert.match(overlay, /data-ctxfile="/);
	assert.match(overlay, /data-ctxfileact="copyabs"/);
	assert.match(overlay, /data-ctxfileact="copycontent"/);
	assert.match(overlay, /data-ctxexp="copysel"/);
	assert.match(overlay, /nodal\.internal\.copyToClipboard/);
	assert.match(overlay, /nodal\.internal\.revealInExplorer/);
	assert.match(overlay, /nodal\.internal\.readFilePreview/);
	assert.doesNotMatch(overlay, /nodal\.internal\.revealProject/);
	assert.doesNotMatch(overlay, /'nodal\.internal\.readFile'/);
});

test('5. Plugin details layout fix prevents full-width button crush', () => {
	const overlay = readRepoFile('src/vs/workbench/browser/parts/titlebar/nodalAgentModeOverlay.ts');
	assert.match(overlay, /class="nodal-btn-green" style="width:auto;min-width:104px;.*white-space:nowrap;/);
	assert.match(overlay, /class="nodal-btn-green" style="width:auto;min-width:84px;.*white-space:nowrap;/);
});

test('6. Settings UI (IDE tab & Agent Mode): zero-reload switching, account footer, light-mode variables', () => {
	const overlay = readRepoFile('src/vs/workbench/browser/parts/titlebar/nodalAgentModeOverlay.ts');
	assert.match(overlay, /data-spanel="general"/);
	assert.match(overlay, /data-spanel="notifications"/);
	assert.match(overlay, /data-spanel="usage"/);
	assert.match(overlay, /querySelectorAll<HTMLElement>\('\[data-spanel\]'\)/);
	assert.match(overlay, /\.vscode-light #/);
	assert.match(overlay, /background:\s*var\(--vscode-editor-background/);

	const ideSettings = readRepoFile('extensions/nodal-studio/src/settings/nodalSettings.ts');
	assert.match(ideSettings, /function activateTab\(tabId\)/);
	assert.match(ideSettings, /class="account-chip" data-tab="account"/);
	assert.match(ideSettings, /body\.vscode-light \.badge/);
});

test('7. Canvas Prompt Picker button beside Canvas Edit with floating pinpoint popover and theme sync', () => {
	const canvas = readRepoFile('extensions/nodal-studio/src/views/canvasPanel.ts');
	assert.match(canvas, /id="btnCanvasEdit"/);
	assert.match(canvas, /id="btnPromptPicker"/);
	assert.match(canvas, /id="pinpointPopover"/);
	assert.match(canvas, /function sendPinpointPrompt\(\)/);
	assert.match(canvas, /background:\s*var\(--vscode-editorWidget-background/);
});
