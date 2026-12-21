/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { describe, it, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
	getProjectMemoryPaths,
	getSharedProjectMemory,
	loadMapSections,
	readProjectMap,
	readProjectState,
	resetProjectMemory
} from '../projectMemory';

describe('Project Memory (.nodal/state.json, map.json, handoff.md) & Resume Flow', () => {
	const tempDirs: string[] = [];

	function makeGitWorkspace(): string {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodal-projmem-'));
		tempDirs.push(dir);
		execSync('git init', { cwd: dir, stdio: 'ignore' });
		execSync('git config user.email "nodal-test@example.com"', { cwd: dir, stdio: 'ignore' });
		execSync('git config user.name "Nodal Test"', { cwd: dir, stdio: 'ignore' });
		return dir;
	}

	afterEach(() => {
		for (const dir of tempDirs.splice(0)) {
			try {
				fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
			} catch {
				// Ignore Windows handle lag
			}
		}
	});

	it('builds halfway, closes, detects hand-edited file on reopen, inspects interrupted task, and scrubs secrets', async () => {
		const root = makeGitWorkspace();
		const coord = getSharedProjectMemory(root);

		// 1. Build a small project halfway (T1 done, T2 in_progress)
		fs.mkdirSync(path.join(root, 'src', 'app', 'api', 'responses'), { recursive: true });
		fs.mkdirSync(path.join(root, 'src', 'components'), { recursive: true });
		fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'mini-date-app', scripts: { build: 'node -e "process.exit(0)"' } }, null, 2));
		fs.writeFileSync(path.join(root, 'src', 'app', 'page.tsx'), 'export default function HomePage() {\n  return <main>Hello</main>;\n}\n', 'utf8');
		fs.writeFileSync(path.join(root, 'src', 'app', 'api', 'responses', 'route.ts'), 'export async function POST() { return { ok: true }; }\nexport async function GET() { return []; }\n', 'utf8');
		// Secret file must NEVER be indexed in map.json
		fs.writeFileSync(path.join(root, '.env.local'), 'MONGODB_URI=mongodb+srv://supersecret@cluster.example\n', 'utf8');

		// Half-finished T2 file on disk
		fs.writeFileSync(
			path.join(root, 'src', 'components', 'RunawayChoice.tsx'),
			'export function RunawayChoice() {\n  // TODO: add dodge handler\n  return <div>Yes / No</div>;\n}\n',
			'utf8'
		);

		const updateRes = await coord.updateAfterTask({
			state: {
				goalOrSpec: 'Build Ask-To-Date app from ask-date-spec.md (secret test sk-abc1234567890XYZ)',
				tasks: [
					{
						id: 'T1',
						title: 'Create home page and /api/responses route',
						status: 'done',
						evidence: ['build exited 0'],
						files: ['src/app/page.tsx', 'src/app/api/responses/route.ts']
					},
					{
						id: 'T2',
						title: 'Build RunawayChoice component with begging heading',
						status: 'in_progress',
						evidence: [],
						files: ['src/components/RunawayChoice.tsx', 'src/lib/begMessages.ts']
					},
					{
						id: 'T3',
						title: 'Run API and preview verification',
						status: 'waiting',
						evidence: []
					}
				],
				keyDecisions: [
					{ decision: 'Use inline SVG for hearts/butterflies', reason: 'No emojis allowed by spec section 7' }
				],
				openQuestions: [],
				commands: { install: 'npm install', run: 'npm run dev', test: 'npm run build' },
				lastChecks: {},
				nextStep: 'Finish RunawayChoice dodge behavior and create src/lib/begMessages.ts',
				updatedAt: new Date().toISOString()
			},
			changedFiles: ['package.json', 'src/app/page.tsx', 'src/app/api/responses/route.ts', 'src/components/RunawayChoice.tsx'],
			finishedTaskLabel: 'T1 - Create home page and API route',
			createGitCheckpoint: true
		});

		assert.ok(updateRes.commitHash, 'Expected git checkpoint commit after finished task');

		// Verify secret scrubbing and .env.local exclusion
		const paths = getProjectMemoryPaths(root);
		const rawState = fs.readFileSync(paths.statePath, 'utf8');
		const rawMap = fs.readFileSync(paths.mapPath, 'utf8');
		const rawHandoff = fs.readFileSync(paths.handoffPath, 'utf8');
		assert.equal(rawState.includes('sk-abc1234567890XYZ'), false);
		assert.equal(rawHandoff.includes('sk-abc1234567890XYZ'), false);
		assert.equal(rawMap.includes('.env.local'), false);
		assert.equal(rawMap.includes('supersecret'), false);

		// Verify area-scoped map loading
		const compOnly = loadMapSections(root, ['components']);
		assert.ok(compOnly?.areas?.components?.files['src/components/RunawayChoice.tsx']);
		assert.equal(compOnly?.areas?.api, undefined);

		const oldPageHash = readProjectMap(root)!.areas.app.files['src/app/page.tsx'].hash;

		// 2. Simulate closing the app while T2 was running
		await coord.markRunningTasksInterrupted();
		const closedState = readProjectState(root)!;
		assert.equal(closedState.tasks.find(t => t.id === 'T2')!.status, 'interrupted');

		// 3. Hand-edit src/app/page.tsx while app is closed
		fs.writeFileSync(
			path.join(root, 'src', 'app', 'page.tsx'),
			'export default function HomePage() {\n  return <main>Hand-edited greeting</main>;\n}\n',
			'utf8'
		);

		// 4. Reopen project and run resume flow
		const report = await coord.resumeProject({ runChecks: true });
		console.log('\n--- REAL RESUME TEST OUTPUT ---\n' + report.whereWeLeftOff + '\n-------------------------------\n');

		assert.equal(report.hasState, true);
		assert.equal(report.trustedNotes, false);
		assert.deepEqual(report.changedFiles.modified, ['src/app/page.tsx']);
		assert.ok(report.gitDiffFiles.includes('src/app/page.tsx'));
		assert.equal(report.interruptedInspections.length, 1);
		assert.equal(report.interruptedInspections[0].taskId, 'T2');
		assert.equal(report.interruptedInspections[0].existingFiles[0].path, 'src/components/RunawayChoice.tsx');
		assert.deepEqual(report.interruptedInspections[0].missingFiles, ['src/lib/begMessages.ts']);
		assert.match(report.whereWeLeftOff, /Hand-edited \/ modified: src\/app\/page\.tsx/);
		assert.match(report.whereWeLeftOff, /T2 \(Build RunawayChoice component/);

		// Files won over notes -> map.json hash for src/app/page.tsx was updated
		const newPageHash = readProjectMap(root)!.areas.app.files['src/app/page.tsx'].hash;
		assert.notEqual(newPageHash, oldPageHash);

		// 5. Two chats sharing the same project share the same coordinator and file locks
		const chatBCoord = getSharedProjectMemory(root);
		assert.strictEqual(chatBCoord, coord);
		const lockA = await coord.locks.acquire('chat_A', 'T_A', ['src/app/page.tsx']);
		assert.equal(chatBCoord.locks.tryAcquire('chat_B', 'T_B', ['src/app/page.tsx']), null);
		coord.locks.release(lockA.lockId);

		// 6. Start fresh clears .nodal state files
		resetProjectMemory(root);
		assert.equal(fs.existsSync(paths.statePath), false);
		assert.equal(fs.existsSync(paths.mapPath), false);
		assert.equal(fs.existsSync(paths.handoffPath), false);
	});
});
