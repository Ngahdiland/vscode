/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';

const OUTBOUND_SECRET_PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
	/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
	/\bAIza[0-9A-Za-z_-]{20,}\b/g,
	/\bgh[pousr]_[0-9A-Za-z]{20,}\b/g,
	/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
	/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
	/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi,
	/\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s]+:[^@\s]+@[^\s"'`]+/gi
];

/**
 * Loads real env key-value pairs from local .env files in the workspace.
 * Values stay strictly in main/runtime memory for local child-process injection
 * and exact-match scrubbing — NEVER sent to any model or emitted in events.
 */
export function loadWorkspaceEnvMap(workspaceRoot: string): Record<string, string> {
	const result: Record<string, string> = {};
	const candidates = ['.env', '.env.local', '.env.development', '.env.production'];
	for (const name of candidates) {
		const full = path.join(workspaceRoot, name);
		if (!fs.existsSync(full)) {
			continue;
		}
		try {
			const stat = fs.statSync(full);
			if (!stat.isFile() || stat.size > 256 * 1024) {
				continue;
			}
			const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
			for (const rawLine of lines) {
				const line = rawLine.trim();
				if (!line || line.startsWith('#')) {
					continue;
				}
				const eqIdx = line.indexOf('=');
				if (eqIdx <= 0) {
					continue;
				}
				const key = line.slice(0, eqIdx).trim();
				let val = line.slice(eqIdx + 1).trim();
				if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
					val = val.slice(1, -1);
				}
				if (key && val) {
					result[key] = val;
				}
			}
		} catch {
			// Ignore unreadable env file
		}
	}
	return result;
}

function shannonEntropy(str: string): number {
	const counts = new Map<string, number>();
	for (const ch of str) {
		counts.set(ch, (counts.get(ch) ?? 0) + 1);
	}
	let entropy = 0;
	for (const count of counts.values()) {
		const p = count / str.length;
		entropy -= p * Math.log2(p);
	}
	return entropy;
}

export interface RedactionResult {
	readonly redacted: string;
	readonly redactionCount: number;
	readonly highEntropyFlags: string[];
}

/**
 * Outbound and output SecretRedactor (Section 12.2 & 12.3).
 * Replaces exact known secrets and common secret patterns with `{{SECRET_N}}` placeholders.
 * The placeholder-to-value map stays strictly in memory (restoration off by default).
 */
export class SecretRedactor {
	private readonly valueToPlaceholder = new Map<string, string>();
	private readonly placeholderToValue = new Map<string, string>();
	private counter = 0;

	private getOrAssignPlaceholder(secretValue: string): string {
		const existing = this.valueToPlaceholder.get(secretValue);
		if (existing) {
			return existing;
		}
		this.counter += 1;
		const placeholder = `{{SECRET_${this.counter}}}`;
		this.valueToPlaceholder.set(secretValue, placeholder);
		this.placeholderToValue.set(placeholder, secretValue);
		return placeholder;
	}

	public redactText(input: string, knownSecrets: readonly string[] = []): RedactionResult {
		let output = input;
		let redactionCount = 0;

		// 1. Exact match against loaded env / secret store values (longest first)
		const sortedSecrets = [...knownSecrets]
			.filter(s => typeof s === 'string' && s.length >= 6)
			.sort((a, b) => b.length - a.length);

		for (const secret of sortedSecrets) {
			if (output.includes(secret)) {
				const placeholder = this.getOrAssignPlaceholder(secret);
				const parts = output.split(secret);
				redactionCount += parts.length - 1;
				output = parts.join(placeholder);
			}
		}

		// 2. Pattern match for common provider keys, JWTs, private keys, DB URLs, bearer tokens
		for (const pattern of OUTBOUND_SECRET_PATTERNS) {
			output = output.replace(pattern, match => {
				redactionCount += 1;
				return this.getOrAssignPlaceholder(match);
			});
		}

		// 3. High-entropy heuristic (flag only, per Section 12.3)
		const highEntropyFlags: string[] = [];
		const tokenRegex = /(?:key|secret|token|password|passwd|auth)\s*[:=]\s*["']?([A-Za-z0-9+/=_-]{24,})["']?/gi;
		let m: RegExpExecArray | null;
		while ((m = tokenRegex.exec(output)) !== null) {
			const candidate = m[1];
			if (!candidate.includes('{{SECRET_') && shannonEntropy(candidate) >= 4.2) {
				highEntropyFlags.push(`High-entropy value near "${m[0].slice(0, 18)}..."`);
			}
		}

		return { redacted: output, redactionCount, highEntropyFlags };
	}

	public redactValue<T>(value: T, knownSecrets: readonly string[] = []): { value: T; redactionCount: number; highEntropyFlags: string[] } {
		let totalCount = 0;
		const flags: string[] = [];

		const walk = (node: unknown): unknown => {
			if (typeof node === 'string') {
				const res = this.redactText(node, knownSecrets);
				totalCount += res.redactionCount;
				flags.push(...res.highEntropyFlags);
				return res.redacted;
			}
			if (Array.isArray(node)) {
				return node.map(item => walk(item));
			}
			if (node && typeof node === 'object') {
				const out: Record<string, unknown> = {};
				for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
					out[k] = walk(v);
				}
				return out;
			}
			return node;
		};

		return {
			value: walk(value) as T,
			redactionCount: totalCount,
			highEntropyFlags: flags
		};
	}

	/**
	 * Local restoration (OFF by default per Section 12.3).
	 */
	public restorePlaceholders(text: string): string {
		let output = text;
		for (const [placeholder, value] of this.placeholderToValue.entries()) {
			if (output.includes(placeholder)) {
				output = output.split(placeholder).join(value);
			}
		}
		return output;
	}
}
