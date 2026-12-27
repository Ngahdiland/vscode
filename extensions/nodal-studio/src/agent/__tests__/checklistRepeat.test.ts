/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import { ChecklistRepeatTracker, MAX_FREE_CHECKLIST_REPEATS, normalizeChecklistSteps } from '../nodalAgentLoop';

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
