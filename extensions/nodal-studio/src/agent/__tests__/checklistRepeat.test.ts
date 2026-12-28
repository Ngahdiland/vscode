/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import { NODAL_CORE_TOOLS } from '../agentTypes';
import {
	buildChecklistToolOutput,
	buildCoreSystemPrompt,
	ChecklistRepeatTracker,
	filterToolsForTurn,
	MAX_FREE_CHECKLIST_REPEATS,
	normalizeChecklistSteps
} from '../nodalAgentLoop';

test('normalizeChecklistSteps accepts plain strings and {title, status} objects and rejects empty input', () => {
	const fromStrings = normalizeChecklistSteps(['Inspect header', '  Update CTA  ', '']);
	assert.deepEqual(fromStrings, [
		{ title: 'Inspect header', status: 'pending' },
		{ title: 'Update CTA', status: 'pending' }
	]);

	const mixed = normalizeChecklistSteps([
		{ title: 'Step 1', status: 'done' },
		'Step 2',
		{ title: 'Step 3', status: 'in_progress' }
	]);
	assert.deepEqual(mixed, [
		{ title: 'Step 1', status: 'done' },
		{ title: 'Step 2', status: 'pending' },
		{ title: 'Step 3', status: 'in_progress' }
	]);

	// Invalid / empty input returns empty array so update_checklist returns ok: false
	assert.deepEqual(normalizeChecklistSteps([]), []);
	assert.deepEqual(normalizeChecklistSteps(['   ', {}, null, 42]), []);
});

test('ChecklistRepeatTracker detects identical checklist updates and caps free repeats at 2', () => {
	const tracker = new ChecklistRepeatTracker(MAX_FREE_CHECKLIST_REPEATS);
	const initial = ['Inspect file', 'Edit button', 'Verify build'];

	// First update is accepted as changed
	const first = tracker.record(initial);
	assert.equal(first.unchanged, false);

	// Identical repeat #1 -> unchanged, free repeat #1 allowed
	const repeat1 = tracker.record([...initial]);
	assert.equal(repeat1.unchanged, true);
	assert.equal(repeat1.output, 'Checklist unchanged. Do the next action now.');
	assert.equal(tracker.tryConsumeFreeRepeat(), true);
	assert.equal(tracker.getFreeRepeatsUsed(), 1);

	// Identical repeat #2 -> unchanged, free repeat #2 allowed
	const repeat2 = tracker.record([...initial]);
	assert.equal(repeat2.unchanged, true);
	assert.equal(repeat2.output, 'Checklist unchanged. Do the next action now.');
	assert.equal(tracker.tryConsumeFreeRepeat(), true);
	assert.equal(tracker.getFreeRepeatsUsed(), 2);

	// Identical repeat #3 -> still flagged unchanged, but NO free repeat left (counts as a step)
	const repeat3 = tracker.record([...initial]);
	assert.equal(repeat3.unchanged, true);
	assert.equal(repeat3.output, 'Checklist unchanged. Do the next action now.');
	assert.equal(tracker.tryConsumeFreeRepeat(), false);
	assert.equal(tracker.getFreeRepeatsUsed(), 2);

	// Changed checklist content is accepted as changed
	const updated = tracker.record([
		{ title: 'Inspect file', status: 'done' },
		{ title: 'Edit button', status: 'in_progress' }
	]);
	assert.equal(updated.unchanged, false);
});

test('buildChecklistToolOutput explains {title, status} requirement for plain strings', () => {
	const initialPlain = buildChecklistToolOutput(3, false, true);
	assert.match(initialPlain, /Checklist updated \(3 steps\)/);
	assert.match(initialPlain, /\{title, status\}/);

	const unchangedPlain = buildChecklistToolOutput(3, true, true);
	assert.match(unchangedPlain, /Checklist unchanged/);
	assert.match(unchangedPlain, /\{title, status\}/);
	assert.match(unchangedPlain, /disabled for the rest of this task/);

	const initialObj = buildChecklistToolOutput(3, false, false);
	assert.equal(initialObj, 'Checklist updated (3 steps).');

	const unchangedObj = buildChecklistToolOutput(3, true, false);
	assert.match(unchangedObj, /disabled for the rest of this task/);
});

test('filterToolsForTurn removes update_checklist once disabled for the task', () => {
	const enabled = filterToolsForTurn(NODAL_CORE_TOOLS, false);
	assert.ok(enabled.some(t => t.name === 'update_checklist'));

	const disabled = filterToolsForTurn(NODAL_CORE_TOOLS, true);
	assert.equal(disabled.some(t => t.name === 'update_checklist'), false);
	assert.equal(disabled.length, NODAL_CORE_TOOLS.length - 1);
});

test('system prompt instructs skipping update_checklist for small 1-2 file edits', () => {
	const prompt = buildCoreSystemPrompt(process.cwd(), null);
	assert.match(prompt, /skip `update_checklist` for small 1-2 file edits/i);
});
