/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import test from 'node:test';
import {
	FAILED_CHECK_GUIDANCE,
	formatFailedRunCommandOutput,
	isVerificationCheckCommand
} from '../localToolRunner';

test('isVerificationCheckCommand matches build, typecheck, lint, and test commands', () => {
	assert.equal(isVerificationCheckCommand('npm run build'), true);
	assert.equal(isVerificationCheckCommand('npm run typecheck'), true);
	assert.equal(isVerificationCheckCommand('npx tsc --noEmit'), true);
	assert.equal(isVerificationCheckCommand('pnpm lint'), true);
	assert.equal(isVerificationCheckCommand('npm test'), true);
	assert.equal(isVerificationCheckCommand('npx vitest run'), true);
	assert.equal(isVerificationCheckCommand('eslint src/'), true);

	assert.equal(isVerificationCheckCommand('npm install'), false);
	assert.equal(isVerificationCheckCommand('git status'), false);
	assert.equal(isVerificationCheckCommand('ls -la'), false);
});

test('formatFailedRunCommandOutput appends exact guidance on failed verification checks only', () => {
	const buildOut = formatFailedRunCommandOutput('npm run build', 'Error: Turbopack build failed\n');
	assert.ok(buildOut.startsWith('Error: Turbopack build failed'));
	assert.ok(buildOut.endsWith(`\n\n${FAILED_CHECK_GUIDANCE}`));

	const emptyCheckOut = formatFailedRunCommandOutput('npm run typecheck', '');
	assert.equal(emptyCheckOut, FAILED_CHECK_GUIDANCE);

	const nonCheckOut = formatFailedRunCommandOutput('git status', 'fatal: not a git repository');
	assert.equal(nonCheckOut, 'fatal: not a git repository');
});
