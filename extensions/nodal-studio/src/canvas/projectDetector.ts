/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';

export type DetectedProjectKind = 'static-html' | 'dev-server' | 'non-web';

export interface DetectedProjectInfo {
	readonly kind: DetectedProjectKind;
	readonly framework: string;
	readonly language: string;
	readonly devCommand?: string;
	readonly previewUrl?: string;
	readonly entryHtmlFile?: string;
	readonly htmlFiles: string[];
	readonly runHint: string;
}

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', 'target']);

function findHtmlFiles(workspaceRoot: string, maxFiles = 20): string[] {
	const results: string[] = [];
	const walk = (dir: string, depth: number) => {
		if (depth > 3 || results.length >= maxFiles) {
			return;
		}
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (results.length >= maxFiles) {
				break;
			}
			if (entry.isDirectory()) {
				if (!IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
					walk(path.join(dir, entry.name), depth + 1);
				}
			} else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
				const rel = path.relative(workspaceRoot, path.join(dir, entry.name)).replace(/\\/g, '/');
				results.push(rel);
			}
		}
	};
	walk(workspaceRoot, 0);
	// Prioritize root index.html first
	results.sort((a, b) => {
		const aIdx = a.toLowerCase() === 'index.html' ? 0 : (a.includes('/') ? 2 : 1);
		const bIdx = b.toLowerCase() === 'index.html' ? 0 : (b.includes('/') ? 2 : 1);
		return aIdx - bIdx || a.localeCompare(b);
	});
	return results;
}

function detectPackageManager(workspaceRoot: string): 'pnpm' | 'yarn' | 'bun' | 'npm' {
	if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) { return 'pnpm'; }
	if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) { return 'yarn'; }
	if (fs.existsSync(path.join(workspaceRoot, 'bun.lockb')) || fs.existsSync(path.join(workspaceRoot, 'bun.lock'))) { return 'bun'; }
	return 'npm';
}

function formatRunCmd(pm: 'pnpm' | 'yarn' | 'bun' | 'npm', script: string): string {
	if (pm === 'npm') {
		return script === 'start' ? 'npm start' : `npm run ${script}`;
	}
	return `${pm} ${script}`;
}

function extractPortFromScript(scriptCmd: string, fallbackPort: number): number {
	const match = scriptCmd.match(/(?:--port|-p|PORT=)\s*=?\s*(\d{3,5})/i);
	if (match) {
		const port = Number(match[1]);
		if (port >= 80 && port <= 65535) {
			return port;
		}
	}
	return fallbackPort;
}

/**
 * Inspects a workspace folder to detect the project language, framework,
 * preview strategy (direct static HTML vs localhost dev server vs non-web),
 * and the exact command needed to run it.
 */
export function detectWorkspaceProject(workspaceRoot: string, activeFilePath?: string): DetectedProjectInfo {
	if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
		return {
			kind: 'non-web',
			framework: 'Unknown',
			language: 'Unknown',
			htmlFiles: [],
			runHint: 'Open a project folder to auto-detect preview settings.'
		};
	}

	const htmlFiles = findHtmlFiles(workspaceRoot);
	const activeRel = activeFilePath && activeFilePath.toLowerCase().startsWith(workspaceRoot.toLowerCase())
		? path.relative(workspaceRoot, activeFilePath).replace(/\\/g, '/')
		: undefined;
	const activeIsHtml = Boolean(activeRel && /\.html?$/i.test(activeRel));

	// 1. Check Node / JS / TS frameworks via package.json
	const pkgPath = path.join(workspaceRoot, 'package.json');
	if (fs.existsSync(pkgPath)) {
		try {
			const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
				scripts?: Record<string, string>;
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			};
			const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
			const scripts = pkg.scripts ?? {};
			const pm = detectPackageManager(workspaceRoot);
			const isTs = Boolean(deps['typescript'] || fs.existsSync(path.join(workspaceRoot, 'tsconfig.json')));
			const lang = isTs ? 'TypeScript' : 'JavaScript';

			if (deps['next']) {
				const script = scripts['dev'] ? 'dev' : (scripts['start'] ? 'start' : 'dev');
				const port = extractPortFromScript(scripts[script] || '', 3000);
				const cmd = formatRunCmd(pm, script);
				return {
					kind: 'dev-server',
					framework: 'Next.js',
					language: lang,
					devCommand: cmd,
					previewUrl: `http://localhost:${port}`,
					htmlFiles,
					runHint: `Run \`${cmd}\` to start the Next.js dev server on http://localhost:${port}.`
				};
			}

			if (deps['vite'] || deps['@sveltejs/kit'] || deps['nuxt'] || deps['astro']) {
				const framework = deps['@sveltejs/kit']
					? 'SvelteKit'
					: deps['nuxt']
						? 'Nuxt'
						: deps['astro']
							? 'Astro'
							: deps['react']
								? 'React (Vite)'
								: deps['vue']
									? 'Vue (Vite)'
									: 'Vite';
				const defaultPort = deps['astro'] ? 4321 : deps['nuxt'] ? 3000 : 5173;
				const script = scripts['dev'] ? 'dev' : (scripts['start'] ? 'start' : 'dev');
				const port = extractPortFromScript(scripts[script] || '', defaultPort);
				const cmd = formatRunCmd(pm, script);
				return {
					kind: 'dev-server',
					framework,
					language: lang,
					devCommand: cmd,
					previewUrl: `http://localhost:${port}`,
					htmlFiles,
					runHint: `Run \`${cmd}\` to start the ${framework} dev server on http://localhost:${port}.`
				};
			}

			if (deps['@angular/core']) {
				const script = scripts['start'] ? 'start' : 'dev';
				const port = extractPortFromScript(scripts[script] || '', 4200);
				const cmd = formatRunCmd(pm, script);
				return {
					kind: 'dev-server',
					framework: 'Angular',
					language: 'TypeScript',
					devCommand: cmd,
					previewUrl: `http://localhost:${port}`,
					htmlFiles,
					runHint: `Run \`${cmd}\` to start Angular on http://localhost:${port}.`
				};
			}

			if (deps['react-scripts']) {
				const cmd = formatRunCmd(pm, 'start');
				return {
					kind: 'dev-server',
					framework: 'Create React App',
					language: lang,
					devCommand: cmd,
					previewUrl: 'http://localhost:3000',
					htmlFiles,
					runHint: `Run \`${cmd}\` to start React on http://localhost:3000.`
				};
			}

			if (deps['express'] || deps['fastify'] || deps['koa'] || deps['hono']) {
				const script = scripts['dev'] ? 'dev' : (scripts['start'] ? 'start' : 'dev');
				const port = extractPortFromScript(scripts[script] || '', 3000);
				const cmd = formatRunCmd(pm, script);
				return {
					kind: 'dev-server',
					framework: deps['express'] ? 'Express' : deps['fastify'] ? 'Fastify' : deps['hono'] ? 'Hono' : 'Node.js Server',
					language: lang,
					devCommand: cmd,
					previewUrl: `http://localhost:${port}`,
					htmlFiles,
					runHint: `Run \`${cmd}\` to start the server on http://localhost:${port}.`
				};
			}

			if (scripts['dev'] || scripts['start']) {
				const script = scripts['dev'] ? 'dev' : 'start';
				const port = extractPortFromScript(scripts[script] || '', 3000);
				const cmd = formatRunCmd(pm, script);
				if (htmlFiles.length > 0 && !deps['http-server'] && !deps['serve']) {
					// Package.json exists, but no web server framework — prefer direct HTML preview
					const entry = activeIsHtml ? activeRel! : htmlFiles[0];
					return {
						kind: 'static-html',
						framework: 'HTML / CSS / JS',
						language: 'HTML',
						entryHtmlFile: entry,
						htmlFiles,
						runHint: `Previewing ${entry} directly in Nodal Visual Canvas.`
					};
				}
				return {
					kind: 'dev-server',
					framework: 'Node.js',
					language: lang,
					devCommand: cmd,
					previewUrl: `http://localhost:${port}`,
					htmlFiles,
					runHint: `Run \`${cmd}\` to start the project on http://localhost:${port}.`
				};
			}
		} catch {
			// Fall through to HTML / other language checks
		}
	}

	// 2. Check static HTML/CSS/JS project
	if (htmlFiles.length > 0) {
		const entry = activeIsHtml ? activeRel! : htmlFiles[0];
		return {
			kind: 'static-html',
			framework: 'HTML / CSS / JS',
			language: 'HTML',
			entryHtmlFile: entry,
			htmlFiles,
			runHint: `Previewing ${entry} directly in Nodal Visual Canvas.`
		};
	}

	// 3. Check Python web frameworks
	const managePy = path.join(workspaceRoot, 'manage.py');
	if (fs.existsSync(managePy)) {
		return {
			kind: 'dev-server',
			framework: 'Django',
			language: 'Python',
			devCommand: 'python manage.py runserver',
			previewUrl: 'http://localhost:8000',
			htmlFiles: [],
			runHint: 'Run `python manage.py runserver` to start Django on http://localhost:8000.'
		};
	}

	const reqPath = path.join(workspaceRoot, 'requirements.txt');
	const pyprojectPath = path.join(workspaceRoot, 'pyproject.toml');
	const pyDeps = [
		fs.existsSync(reqPath) ? fs.readFileSync(reqPath, 'utf8').toLowerCase() : '',
		fs.existsSync(pyprojectPath) ? fs.readFileSync(pyprojectPath, 'utf8').toLowerCase() : ''
	].join('\n');

	if (pyDeps.includes('fastapi') || pyDeps.includes('uvicorn')) {
		return {
			kind: 'dev-server',
			framework: 'FastAPI',
			language: 'Python',
			devCommand: 'uvicorn main:app --reload',
			previewUrl: 'http://localhost:8000',
			htmlFiles: [],
			runHint: 'Run `uvicorn main:app --reload` to start FastAPI on http://localhost:8000.'
		};
	}
	if (pyDeps.includes('flask')) {
		return {
			kind: 'dev-server',
			framework: 'Flask',
			language: 'Python',
			devCommand: 'flask run',
			previewUrl: 'http://localhost:5000',
			htmlFiles: [],
			runHint: 'Run `flask run` to start Flask on http://localhost:5000.'
		};
	}
	if (pyDeps.includes('streamlit')) {
		return {
			kind: 'dev-server',
			framework: 'Streamlit',
			language: 'Python',
			devCommand: 'streamlit run app.py',
			previewUrl: 'http://localhost:8501',
			htmlFiles: [],
			runHint: 'Run `streamlit run app.py` to start Streamlit on http://localhost:8501.'
		};
	}

	// 4. Non-web languages
	if (fs.existsSync(path.join(workspaceRoot, 'Cargo.toml'))) {
		return { kind: 'non-web', framework: 'Rust', language: 'Rust', devCommand: 'cargo run', htmlFiles: [], runHint: 'Rust project detected. Run `cargo run` in the terminal.' };
	}
	if (fs.existsSync(path.join(workspaceRoot, 'go.mod'))) {
		return { kind: 'non-web', framework: 'Go', language: 'Go', devCommand: 'go run .', htmlFiles: [], runHint: 'Go project detected. Run `go run .` in the terminal.' };
	}
	if (pyDeps.length > 0 || fs.existsSync(path.join(workspaceRoot, 'main.py'))) {
		return { kind: 'non-web', framework: 'Python', language: 'Python', devCommand: 'python main.py', htmlFiles: [], runHint: 'Python project detected. Run your entry script in the terminal.' };
	}

	return {
		kind: 'non-web',
		framework: 'Workspace',
		language: 'General',
		htmlFiles: [],
		runHint: 'No HTML entry file or web dev server was detected. Create an index.html or enter a localhost URL above.'
	};
}

/**
 * Checks whether a local HTTP dev server is currently reachable.
 */
export function probeLocalServer(targetUrl: string, timeoutMs = 1200): Promise<boolean> {
	return new Promise(resolve => {
		try {
			const req = http.get(targetUrl, { timeout: timeoutMs }, res => {
				res.resume();
				resolve(true);
			});
			req.on('error', () => resolve(false));
			req.on('timeout', () => {
				req.destroy();
				resolve(false);
			});
		} catch {
			resolve(false);
		}
	});
}
