/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';

export interface ResolvedElementSource {
	readonly sourceFile: string;
	readonly startLine: number;
	readonly endLine: number;
}

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'out', 'dist', '.build', '.nodal', '.turbo', 'coverage']);
const UI_EXTS = new Set(['.tsx', '.jsx', '.html', '.vue', '.svelte']);

function walkUiFiles(root: string, dir: string, out: string[], maxFiles = 200): void {
	if (out.length >= maxFiles) {
		return;
	}
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (out.length >= maxFiles) {
			break;
		}
		if (IGNORED_DIRS.has(entry.name)) {
			continue;
		}
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkUiFiles(root, full, out, maxFiles);
		} else if (entry.isFile() && UI_EXTS.has(path.extname(entry.name).toLowerCase())) {
			out.push(full);
		}
	}
}

/**
 * Section 3.3: Resolves a highlighted UI element's tag, className, or visible text
 * back to its exact project source file and line range.
 */
export function resolveElementSource(
	workspaceRoot: string,
	hint: { tagName?: string; className?: string; textContent?: string; id?: string }
): ResolvedElementSource | null {
	if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
		return null;
	}
	const files: string[] = [];
	walkUiFiles(workspaceRoot, workspaceRoot, files);

	const tag = (hint.tagName || '').trim().toLowerCase();
	const cleanText = (hint.textContent || '').trim().slice(0, 60);
	const idToken = (hint.id || '').trim();
	const classTokens = (hint.className || '')
		.split(/\s+/)
		.map(t => t.trim())
		.filter(t => t.length >= 4)
		.slice(0, 4);

	let best: { file: string; line: number; score: number } | null = null;

	for (const fullPath of files) {
		let content: string;
		try {
			content = fs.readFileSync(fullPath, 'utf8');
		} catch {
			continue;
		}
		const lines = content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			let score = 0;
			if (idToken && (line.includes(`id="${idToken}"`) || line.includes(`id='${idToken}'`))) {
				score += 10;
			}
			if (cleanText.length >= 4 && line.includes(cleanText)) {
				score += 8;
			}
			if (tag && line.toLowerCase().includes(`<${tag}`)) {
				score += 3;
			}
			for (const tok of classTokens) {
				if (line.includes(tok)) {
					score += 2;
				}
			}
			if (score >= 5 && (!best || score > best.score)) {
				best = {
					file: path.relative(workspaceRoot, fullPath).replace(/\\/g, '/'),
					line: i + 1,
					score
				};
			}
		}
	}

	if (!best) {
		return null;
	}
	return {
		sourceFile: best.file,
		startLine: best.line,
		endLine: best.line + 4
	};
}
