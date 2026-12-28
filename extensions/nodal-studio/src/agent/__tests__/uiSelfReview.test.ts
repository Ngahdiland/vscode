/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRunUiSelfReview, SMALL_UI_EDIT_MAX_CHANGED_LINES } from '../nodalAgentLoop';

test('shouldRunUiSelfReview skips small edits to a single existing UI file (< 20 changed lines)', () => {
	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['components/SiteHeader.tsx'],
			createdUiFiles: [],
			totalChangedLines: 2,
			alreadyDone: false
		}),
		false
	);

	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['app/globals.css'],
			createdUiFiles: [],
			totalChangedLines: SMALL_UI_EDIT_MAX_CHANGED_LINES - 1,
			alreadyDone: false
		}),
		false
	);
});

test('shouldRunUiSelfReview runs for new UI files, larger edits (>= 20 lines), and multi-file UI edits', () => {
	// New page / new UI file (even if small)
	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['app/pricing/page.tsx'],
			createdUiFiles: ['app/pricing/page.tsx'],
			totalChangedLines: 8,
			alreadyDone: false
		}),
		true
	);

	// Larger edit to a single existing UI file (>= 20 changed lines)
	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['app/page.tsx'],
			createdUiFiles: [],
			totalChangedLines: SMALL_UI_EDIT_MAX_CHANGED_LINES,
			alreadyDone: false
		}),
		true
	);

	// Multiple existing UI files edited
	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['components/SiteHeader.tsx', 'app/globals.css'],
			createdUiFiles: [],
			totalChangedLines: 6,
			alreadyDone: false
		}),
		true
	);
});

test('shouldRunUiSelfReview returns false when already done or when no UI files were modified', () => {
	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: ['app/page.tsx'],
			createdUiFiles: ['app/page.tsx'],
			totalChangedLines: 50,
			alreadyDone: true
		}),
		false
	);

	assert.equal(
		shouldRunUiSelfReview({
			modifiedUiFiles: [],
			createdUiFiles: [],
			totalChangedLines: 50,
			alreadyDone: false
		}),
		false
	);
});
