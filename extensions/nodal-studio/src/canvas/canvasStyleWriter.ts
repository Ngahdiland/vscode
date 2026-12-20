/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export interface VisualStylePatch {
	readonly color?: string;
	readonly backgroundColor?: string;
	readonly fontSize?: string;
	readonly fontWeight?: string;
	readonly padding?: string;
	readonly borderRadius?: string;
	readonly textContent?: string;
	readonly originalTextContent?: string;
}

export interface StyleWriteResult {
	readonly ok: boolean;
	readonly filePath: string;
	readonly changed: boolean;
	readonly error?: string;
}

function writeFileAtomicSync(absPath: string, content: string): void {
	const dir = path.dirname(absPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = path.join(dir, `.${path.basename(absPath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
	fs.writeFileSync(tmpPath, content, 'utf8');
	fs.renameSync(tmpPath, absPath);
}

function toKebabCase(prop: string): string {
	return prop.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`);
}

function buildStyleEntries(patch: VisualStylePatch): Array<[string, string]> {
	const entries: Array<[string, string]> = [];
	if (patch.color) { entries.push(['color', patch.color]); }
	if (patch.backgroundColor) { entries.push(['backgroundColor', patch.backgroundColor]); }
	if (patch.fontSize) { entries.push(['fontSize', patch.fontSize]); }
	if (patch.fontWeight) { entries.push(['fontWeight', patch.fontWeight]); }
	if (patch.padding) { entries.push(['padding', patch.padding]); }
	if (patch.borderRadius) { entries.push(['borderRadius', patch.borderRadius]); }
	return entries;
}

/**
 * Applies direct Visual Canvas edits (text + inline styles) atomically back into the
 * mapped `.tsx`, `.jsx`, or `.html` source file around `startLine` (zero AI credits).
 */
export function applyVisualPatchToSource(
	workspaceRoot: string,
	relFilePath: string,
	startLine: number,
	patch: VisualStylePatch
): StyleWriteResult {
	const resolvedRoot = path.resolve(workspaceRoot);
	const absPath = path.resolve(resolvedRoot, relFilePath);
	const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
	if (absPath !== resolvedRoot && !absPath.startsWith(rootWithSep)) {
		return { ok: false, filePath: relFilePath, changed: false, error: 'Path escapes workspace root.' };
	}
	if (!fs.existsSync(absPath)) {
		return { ok: false, filePath: relFilePath, changed: false, error: `File not found: ${relFilePath}` };
	}

	const raw = fs.readFileSync(absPath, 'utf8');
	const lines = raw.split(/\r?\n/);
	const lineIdx = Math.max(0, Math.min(lines.length - 1, startLine - 1));
	const windowEnd = Math.min(lines.length, lineIdx + 6);
	let changed = false;

	// 1. Update visible text content if edited
	if (
		typeof patch.textContent === 'string' &&
		typeof patch.originalTextContent === 'string' &&
		patch.originalTextContent.trim().length > 0 &&
		patch.textContent !== patch.originalTextContent
	) {
		const orig = patch.originalTextContent.trim();
		const next = patch.textContent.trim();
		for (let i = lineIdx; i < windowEnd; i++) {
			if (lines[i].includes(orig)) {
				lines[i] = lines[i].replace(orig, next);
				changed = true;
				break;
			}
		}
	}

	// 2. Apply style properties to the opening tag at/near lineIdx
	const styleEntries = buildStyleEntries(patch);
	if (styleEntries.length > 0) {
		const isHtml = path.extname(absPath).toLowerCase() === '.html';
		for (let i = lineIdx; i < windowEnd; i++) {
			const line = lines[i];
			if (!/<[a-zA-Z][\w:-]*/.test(line)) {
				continue;
			}

			if (isHtml) {
				const cssStr = styleEntries.map(([k, v]) => `${toKebabCase(k)}: ${v}`).join('; ');
				if (/style="[^"]*"/.test(line)) {
					lines[i] = line.replace(/style="([^"]*)"/, (_m, existing: string) => {
						const sep = existing.trim().endsWith(';') || !existing.trim() ? ' ' : '; ';
						return `style="${existing.trim()}${sep}${cssStr};"`;
					});
					changed = true;
					break;
				}
				if (/>/.test(line)) {
					lines[i] = line.replace(/>/, ` style="${cssStr};">`);
					changed = true;
					break;
				}
			} else {
				// JSX/TSX style={{ ... }}
				const jsxProps = styleEntries.map(([k, v]) => `${k}: '${v.replace(/'/g, "\\'")}'`).join(', ');
				if (/style=\{\{[^}]*\}\}/.test(line)) {
					lines[i] = line.replace(/style=\{\{([^}]*)\}\}/, (_m, existing: string) => {
						const trimmed = existing.trim().replace(/,\s*$/, '');
						return `style={{ ${trimmed ? `${trimmed}, ` : ''}${jsxProps} }}`;
					});
					changed = true;
					break;
				}
				if (/>/.test(line)) {
					lines[i] = line.replace(/>/, ` style={{ ${jsxProps} }}>`);
					changed = true;
					break;
				}
			}
		}
	}

	if (changed) {
		const eol = raw.includes('\r\n') ? '\r\n' : '\n';
		writeFileAtomicSync(absPath, lines.join(eol));
	}

	return { ok: true, filePath: relFilePath, changed };
}
