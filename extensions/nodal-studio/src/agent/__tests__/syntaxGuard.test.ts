/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { NodalLocalToolRunner } from '../localToolRunner';
import { NodalSafetyWall } from '../safetyWall';
import { NodalSnapshotManager } from '../snapshotManager';
import { validateJsTsNoBrokenEscapedQuotes } from '../syntaxGuard';

test('validateJsTsNoBrokenEscapedQuotes rejects broken TS/TSX/JS/JSX with \\" outside strings and allows valid code with \\"', () => {
	// Broken TSX (Gemini double-escaped quotes)
	const brokenTsx = '\\"use client\\";\nimport { useState } from \\"react\\";\nexport default function Btn() { return <button>Hi</button>; }\n';
	const errTsx = validateJsTsNoBrokenEscapedQuotes('app/dashboard/SignOutButton.tsx', brokenTsx);
	assert.ok(errTsx, 'broken TSX should be rejected');
	assert.match(errTsx, /plain quotes/i);

	// Broken TS route
	const brokenTs = 'import { NextResponse } from \\"next/server\\";\nexport async function POST() { return NextResponse.json({ ok: true }); }\n';
	assert.ok(validateJsTsNoBrokenEscapedQuotes('app/api/logout/route.ts', brokenTs));

	// Broken JS / JSX
	assert.ok(validateJsTsNoBrokenEscapedQuotes('lib/util.js', 'const x = \\"hello\\";\n'));
	assert.ok(validateJsTsNoBrokenEscapedQuotes('components/Card.jsx', 'export const Card = () => <div className=\\"card\\" />;\n'));

	// Valid TS/TSX legitimately containing \" inside strings and template literals
	const validTs = 'export const quote = "She said \\"hello\\" to me";\nexport const tmpl = `Also \\"valid\\"`;\n';
	assert.equal(validateJsTsNoBrokenEscapedQuotes('lib/valid.ts', validTs), null);

	const validTsx = 'export function Greeting() { return <p title={"Say \\"hi\\""}>{"Hello \\"world\\""}</p>; }\n';
	assert.equal(validateJsTsNoBrokenEscapedQuotes('components/Greeting.tsx', validTsx), null);

	// Normal syntax error (missing closing brace) where \" is ONLY inside a valid string -> not flagged as escaped-quote error
	const normalSyntaxErr = 'const msg = "Valid \\"quoted\\" string";\nexport function broken( {\n';
	assert.equal(validateJsTsNoBrokenEscapedQuotes('lib/other.ts', normalSyntaxErr), null);

	// Non-JS/TS files are ignored
	assert.equal(validateJsTsNoBrokenEscapedQuotes('README.md', '\\"hello\\"'), null);
});

test('create_file and edit_file refuse to write broken \\" code and preserve legitimate \\" without stripping', async () => {
	const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-syntax-guard-'));
	try {
		const snapshots = new NodalSnapshotManager();
		const safetyWall = new NodalSafetyWall();
		const runner = new NodalLocalToolRunner({
			workspaceRoot,
			snapshots,
			safetyWall
		});
		const snap = snapshots.beginStepSnapshot('run-syntax', 0, 'syntax test');

		// 1. create_file rejects broken TSX and does NOT write to disk
		const badCreate = await runner.execute(
			{
				id: 'c1',
				name: 'create_file',
				input: {
					path: 'app/SignOutButton.tsx',
					content: '\\"use client\\";\nexport default function SignOutButton() { return <button>Sign Out</button>; }\n'
				}
			},
			snap.id
		);
		assert.equal(badCreate.ok, false);
		assert.match(badCreate.error ?? '', /plain quotes/i);
		assert.equal(fs.existsSync(path.join(workspaceRoot, 'app/SignOutButton.tsx')), false);

		// 2. create_file accepts valid TS legitimately containing \" and writes it verbatim (never strips \)
		const validContent = 'export const greeting = "Say \\"hello\\"";\n';
		const goodCreate = await runner.execute(
			{
				id: 'c2',
				name: 'create_file',
				input: {
					path: 'lib/greeting.ts',
					content: validContent
				}
			},
			snap.id
		);
		assert.equal(goodCreate.ok, true);
		assert.equal(fs.readFileSync(path.join(workspaceRoot, 'lib/greeting.ts'), 'utf8'), validContent);

		// 3. edit_file rejects broken replacement and leaves original file untouched
		const badEdit = await runner.execute(
			{
				id: 'c3',
				name: 'edit_file',
				input: {
					path: 'lib/greeting.ts',
					target: 'export const greeting = "Say \\"hello\\"";',
					replacement: 'export const greeting = \\"broken\\";'
				}
			},
			snap.id
		);
		assert.equal(badEdit.ok, false);
		assert.match(badEdit.error ?? '', /plain quotes/i);
		assert.equal(fs.readFileSync(path.join(workspaceRoot, 'lib/greeting.ts'), 'utf8'), validContent);
	} finally {
		fs.rmSync(workspaceRoot, { recursive: true, force: true });
	}
});
