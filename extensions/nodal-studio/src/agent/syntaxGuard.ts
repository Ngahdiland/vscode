/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';

const CHECKED_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);

type TsModule = typeof import('typescript');

let cachedTs: TsModule | null | undefined;
function loadTypeScript(): TsModule | null {
	if (cachedTs !== undefined) {
		return cachedTs;
	}
	try {
		// eslint-disable-next-line local/code-import-patterns
		cachedTs = require('typescript') as TsModule;
	} catch {
		cachedTs = null;
	}
	return cachedTs;
}

function hasEscapedQuoteOutsideStringWithTs(ts: TsModule, content: string, isJsx: boolean): boolean {
	const variant = isJsx ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, /* skipTrivia */ true, variant, content);
	let token = scanner.scan();
	while (token !== ts.SyntaxKind.EndOfFileToken) {
		if (token === ts.SyntaxKind.Unknown) {
			const pos = scanner.getTokenPos();
			if (content.slice(pos, pos + 2) === '\\"') {
				return true;
			}
		}
		token = scanner.scan();
	}
	return false;
}

function hasEscapedQuoteOutsideStringFallback(content: string): boolean {
	let inSingle = false;
	let inDouble = false;
	let inTemplate = false;
	let inLineComment = false;
	let inBlockComment = false;

	for (let i = 0; i < content.length; i++) {
		const ch = content[i];
		const next = content[i + 1];

		if (inLineComment) {
			if (ch === '\n') { inLineComment = false; }
			continue;
		}
		if (inBlockComment) {
			if (ch === '*' && next === '/') { inBlockComment = false; i++; }
			continue;
		}
		if (inSingle) {
			if (ch === '\\') { i++; continue; }
			if (ch === '\'') { inSingle = false; }
			continue;
		}
		if (inDouble) {
			if (ch === '\\') { i++; continue; }
			if (ch === '"') { inDouble = false; }
			continue;
		}
		if (inTemplate) {
			if (ch === '\\') { i++; continue; }
			if (ch === '`') { inTemplate = false; }
			continue;
		}

		if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
		if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
		if (ch === '\'') { inSingle = true; continue; }
		if (ch === '"') { inDouble = true; continue; }
		if (ch === '`') { inTemplate = true; continue; }

		if (ch === '\\' && next === '"') {
			return true;
		}
	}
	return false;
}

/**
 * Validates .ts, .tsx, .js, and .jsx content before writing to disk.
 * If the file has syntax errors AND contains `\"` outside a valid string,
 * returns an error instructing the model to resend with plain quotes.
 * Never modifies or strips backslashes automatically.
 */
export function validateJsTsNoBrokenEscapedQuotes(relPath: string, content: string): string | null {
	const ext = path.extname(relPath).toLowerCase();
	if (!CHECKED_EXTENSIONS.has(ext) || !content.includes('\\"')) {
		return null;
	}

	const isJsx = ext === '.tsx' || ext === '.jsx';
	const ts = loadTypeScript();
	if (ts) {
		const scriptKind =
			ext === '.tsx' ? ts.ScriptKind.TSX :
			ext === '.ts' ? ts.ScriptKind.TS :
			ext === '.jsx' ? ts.ScriptKind.JSX :
			ts.ScriptKind.JS;

		const sourceFile = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, false, scriptKind);
		const parseDiagnostics = (sourceFile as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
		if (parseDiagnostics.length === 0) {
			return null;
		}
		if (hasEscapedQuoteOutsideStringWithTs(ts, content, isJsx)) {
			return `Syntax error in "${relPath}": found backslash-escaped quote (\\") outside a valid string. File was NOT written. Please resend the file content using plain quotes (") instead of \\".`;
		}
		return null;
	}

	if (hasEscapedQuoteOutsideStringFallback(content)) {
		return `Syntax error in "${relPath}": found backslash-escaped quote (\\") outside a valid string. File was NOT written. Please resend the file content using plain quotes (") instead of \\".`;
	}
	return null;
}
