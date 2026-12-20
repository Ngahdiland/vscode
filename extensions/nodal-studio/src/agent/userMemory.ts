/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { NodalConversationMessage } from './agentTypes';
import { streamGatewayTurn } from './gatewayClient';

export type MemoryScope = 'global' | 'project';
export type MemoryStatus = 'tentative' | 'confirmed';

export interface UserMemoryItem {
	readonly id: string;
	readonly text: string;
	readonly scope: MemoryScope;
	readonly status: MemoryStatus;
	readonly seenCount: number;
	readonly createdAt: number;
	readonly updatedAt: number;
}

export interface MemoryExtractionPayload {
	readonly add: Array<{ readonly text: string; readonly scope: MemoryScope }>;
	readonly update: Array<{ readonly id: string; readonly text?: string; readonly repeat?: boolean }>;
	readonly remove: readonly string[];
}

export interface MemoryExtractionResult {
	readonly added: UserMemoryItem[];
	readonly updated: UserMemoryItem[];
	readonly removedIds: string[];
	readonly askUndoRemember: boolean;
}

export const MAX_MEMORY_ITEMS_PER_FILE = 40;
export const MAX_MEMORY_TEXT_BYTES_PER_FILE = 4096;
const MAX_PROMPT_PREFERENCES_CHARS = 3600; // < 1,000 tokens

const SECRET_LIKE_PATTERNS: RegExp[] = [
	/\b(sk-[a-zA-Z0-9_-]{16,}|gsk_[a-zA-Z0-9_-]{16,}|AIza[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|xox[baprs]-[a-zA-Z0-9-]{16,})\b/,
	/\b(api[_-]?key|secret[_-]?key|password|passwd|private[_-]?key|access[_-]?token|bearer\s+[a-zA-Z0-9._-]{16,})\b/i,
	/\b\d{3}-\d{2}-\d{4}\b/, // SSN
	/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ // Email / personal contact
];

export const MEMORY_EXTRACTION_PROMPT = [
	'You extract durable user preferences from a completed coding session.',
	'Return ONLY valid JSON with this exact shape and no extra text:',
	'{"add":[{"text":"...","scope":"global"|"project"}],"update":[{"id":"...","text":"...","repeat":true}],"remove":["id"]}',
	'Rules:',
	'1. Only save preferences the user explicitly stated, corrections they made, or choices they repeated.',
	'2. Never save secrets, API keys, tokens, passwords, or personal data (emails, phone numbers, addresses).',
	'3. One mention is tentative (put it in "add"). If an existing item is repeated, include it in "update" with "repeat": true (seenCount increases and confirms at 3).',
	'4. If a new preference conflicts with an existing item, include the old item id in "remove" and add the new one in "add".',
	'5. Do NOT save one-off task instructions (such as "make this button red" or "create a homepage").',
	'6. Use scope "global" for general style/tooling/communication preferences, and scope "project" for rules specific to this codebase.',
	'7. If the context mentions "user undid this change", do NOT save anything automatically from that undo event.',
	'8. Never add preferences that weaken verification, honesty, or safety rules.',
	'9. If nothing durable should be saved, return {"add":[],"update":[],"remove":[]}.'
].join('\n');

export function containsSensitiveData(text: string): boolean {
	return SECRET_LIKE_PATTERNS.some(re => re.test(text));
}

function enforceCaps(items: UserMemoryItem[]): UserMemoryItem[] {
	// Keep confirmed items before tentative items; within same status keep most recently updated
	const sorted = [...items].sort((a, b) => {
		if (a.status !== b.status) {
			return a.status === 'confirmed' ? -1 : 1;
		}
		return b.updatedAt - a.updatedAt;
	});

	const kept: UserMemoryItem[] = [];
	let totalBytes = 0;
	for (const item of sorted) {
		if (kept.length >= MAX_MEMORY_ITEMS_PER_FILE) {
			break;
		}
		const bytes = Buffer.byteLength(item.text, 'utf8');
		if (totalBytes + bytes > MAX_MEMORY_TEXT_BYTES_PER_FILE) {
			continue;
		}
		kept.push(item);
		totalBytes += bytes;
	}
	return kept;
}

function isValidMemoryItem(raw: unknown): raw is UserMemoryItem {
	if (!raw || typeof raw !== 'object') {
		return false;
	}
	const obj = raw as Record<string, unknown>;
	return (
		typeof obj.id === 'string' && obj.id.length > 0 &&
		typeof obj.text === 'string' && obj.text.trim().length > 0 &&
		(obj.scope === 'global' || obj.scope === 'project') &&
		(obj.status === 'tentative' || obj.status === 'confirmed') &&
		typeof obj.seenCount === 'number' && obj.seenCount >= 1 &&
		typeof obj.createdAt === 'number' &&
		typeof obj.updatedAt === 'number'
	);
}

export function parseAndValidateExtractionJson(rawText: string): MemoryExtractionPayload | null {
	const cleaned = (rawText || '')
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/i, '')
		.trim();
	if (!cleaned) {
		return null;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(cleaned);
	} catch {
		const start = cleaned.indexOf('{');
		const end = cleaned.lastIndexOf('}');
		if (start < 0 || end <= start) {
			return null;
		}
		try {
			parsed = JSON.parse(cleaned.slice(start, end + 1));
		} catch {
			return null;
		}
	}

	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return null;
	}
	const obj = parsed as Record<string, unknown>;
	if (!Array.isArray(obj.add) || !Array.isArray(obj.update) || !Array.isArray(obj.remove)) {
		return null;
	}

	const add: Array<{ text: string; scope: MemoryScope }> = [];
	for (const entry of obj.add) {
		if (!entry || typeof entry !== 'object') {
			return null;
		}
		const e = entry as Record<string, unknown>;
		if (typeof e.text !== 'string') {
			return null;
		}
		const text = e.text.trim().slice(0, 220);
		const scope: MemoryScope = e.scope === 'project' ? 'project' : 'global';
		if (text && !containsSensitiveData(text)) {
			add.push({ text, scope });
		}
	}

	const update: Array<{ id: string; text?: string; repeat?: boolean }> = [];
	for (const entry of obj.update) {
		if (!entry || typeof entry !== 'object') {
			return null;
		}
		const e = entry as Record<string, unknown>;
		if (typeof e.id !== 'string' || !e.id.trim()) {
			return null;
		}
		const nextText = typeof e.text === 'string' ? e.text.trim().slice(0, 220) : undefined;
		if (nextText && containsSensitiveData(nextText)) {
			continue;
		}
		update.push({
			id: e.id.trim(),
			text: nextText || undefined,
			repeat: Boolean(e.repeat)
		});
	}

	const remove: string[] = [];
	for (const entry of obj.remove) {
		if (typeof entry !== 'string') {
			return null;
		}
		if (entry.trim()) {
			remove.push(entry.trim());
		}
	}

	return { add, update, remove };
}

export class UserMemoryStore {
	private pendingUndoContext: string | null = null;

	constructor(private readonly globalStorageDir: string) { }

	public getGlobalFilePath(): string {
		return path.join(this.globalStorageDir, 'preferences.json');
	}

	public getProjectFilePath(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.nodal', 'memory.json');
	}

	private readFile(filePath: string): UserMemoryItem[] {
		try {
			if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
				return [];
			}
			const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
			if (!Array.isArray(parsed)) {
				return [];
			}
			return parsed.filter(isValidMemoryItem);
		} catch {
			return [];
		}
	}

	private writeFile(filePath: string, items: UserMemoryItem[]): void {
		const capped = enforceCaps(items);
		const dir = path.dirname(filePath);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(filePath, JSON.stringify(capped, null, 2), 'utf8');
	}

	public loadAll(workspaceRoot?: string): { global: UserMemoryItem[]; project: UserMemoryItem[] } {
		const globalItems = this.readFile(this.getGlobalFilePath());
		const projectItems = workspaceRoot ? this.readFile(this.getProjectFilePath(workspaceRoot)) : [];
		return { global: globalItems, project: projectItems };
	}

	public formatForSystemPrompt(workspaceRoot?: string): string {
		const { global, project } = this.loadAll(workspaceRoot);
		const all = [...global, ...project];
		if (all.length === 0) {
			return '';
		}

		// Confirmed first, then tentative
		const ordered = [
			...all.filter(i => i.status === 'confirmed'),
			...all.filter(i => i.status === 'tentative')
		];

		const lines: string[] = ['\n\n## User Preferences'];
		let chars = lines[0].length;

		for (const item of ordered) {
			const tag = item.status === 'tentative' ? ' [tentative]' : '';
			const scopeTag = item.scope === 'project' ? ' (project)' : '';
			const line = `- ${item.text}${scopeTag}${tag}`;
			if (chars + line.length + 1 > MAX_PROMPT_PREFERENCES_CHARS) {
				break;
			}
			lines.push(line);
			chars += line.length + 1;
		}

		return lines.length > 1 ? lines.join('\n') : '';
	}

	public recordUndoSignal(detail?: string): void {
		const note = detail ? `user undid this change (${detail})` : 'user undid this change';
		this.pendingUndoContext = note;
	}

	public consumeUndoSignal(): string | null {
		const val = this.pendingUndoContext;
		this.pendingUndoContext = null;
		return val;
	}

	public applyExtraction(payload: MemoryExtractionPayload, workspaceRoot?: string): MemoryExtractionResult {
		const now = Date.now();
		let { global: globalItems, project: projectItems } = this.loadAll(workspaceRoot);
		const removeSet = new Set(payload.remove);
		const removedIds: string[] = [];

		const filterRemoved = (list: UserMemoryItem[]) => list.filter(item => {
			if (removeSet.has(item.id)) {
				removedIds.push(item.id);
				return false;
			}
			return true;
		});

		globalItems = filterRemoved(globalItems);
		projectItems = filterRemoved(projectItems);

		const updated: UserMemoryItem[] = [];
		const applyUpdates = (list: UserMemoryItem[]) => list.map(item => {
			const upd = payload.update.find(u => u.id === item.id);
			if (!upd) {
				return item;
			}
			const nextSeen = upd.repeat ? item.seenCount + 1 : item.seenCount;
			const nextStatus: MemoryStatus = nextSeen >= 3 ? 'confirmed' : item.status;
			const nextItem: UserMemoryItem = {
				...item,
				text: upd.text ?? item.text,
				seenCount: nextSeen,
				status: nextStatus,
				updatedAt: now
			};
			updated.push(nextItem);
			return nextItem;
		});

		globalItems = applyUpdates(globalItems);
		projectItems = applyUpdates(projectItems);

		const added: UserMemoryItem[] = [];
		for (const item of payload.add) {
			const targetList = item.scope === 'project' && workspaceRoot ? projectItems : globalItems;
			const existingIdx = targetList.findIndex(e => e.text.toLowerCase() === item.text.toLowerCase());
			if (existingIdx >= 0) {
				const prev = targetList[existingIdx];
				const nextSeen = prev.seenCount + 1;
				const nextItem: UserMemoryItem = {
					...prev,
					seenCount: nextSeen,
					status: nextSeen >= 3 ? 'confirmed' : prev.status,
					updatedAt: now
				};
				targetList[existingIdx] = nextItem;
				updated.push(nextItem);
				continue;
			}
			const created: UserMemoryItem = {
				id: `mem_${crypto.randomBytes(5).toString('hex')}`,
				text: item.text,
				scope: item.scope === 'project' && workspaceRoot ? 'project' : 'global',
				status: 'tentative',
				seenCount: 1,
				createdAt: now,
				updatedAt: now
			};
			targetList.push(created);
			added.push(created);
		}

		if (removedIds.length > 0 || updated.length > 0 || added.length > 0) {
			this.writeFile(this.getGlobalFilePath(), globalItems);
			if (workspaceRoot) {
				this.writeFile(this.getProjectFilePath(workspaceRoot), projectItems);
			}
		}

		return { added, updated, removedIds, askUndoRemember: false };
	}

	public updateItem(id: string, scope: MemoryScope, newText: string, workspaceRoot?: string): boolean {
		const trimmed = newText.trim().slice(0, 220);
		if (!trimmed || containsSensitiveData(trimmed)) {
			return false;
		}
		const filePath = scope === 'project' && workspaceRoot
			? this.getProjectFilePath(workspaceRoot)
			: this.getGlobalFilePath();
		const items = this.readFile(filePath);
		const idx = items.findIndex(i => i.id === id);
		if (idx < 0) {
			return false;
		}
		items[idx] = { ...items[idx], text: trimmed, updatedAt: Date.now() };
		this.writeFile(filePath, items);
		return true;
	}

	public deleteItem(id: string, scope: MemoryScope, workspaceRoot?: string): boolean {
		const filePath = scope === 'project' && workspaceRoot
			? this.getProjectFilePath(workspaceRoot)
			: this.getGlobalFilePath();
		const items = this.readFile(filePath);
		const next = items.filter(i => i.id !== id);
		if (next.length === items.length) {
			return false;
		}
		this.writeFile(filePath, next);
		return true;
	}

	public clearScope(scope: MemoryScope | 'all', workspaceRoot?: string): void {
		if (scope === 'global' || scope === 'all') {
			this.writeFile(this.getGlobalFilePath(), []);
		}
		if ((scope === 'project' || scope === 'all') && workspaceRoot) {
			this.writeFile(this.getProjectFilePath(workspaceRoot), []);
		}
	}

	public async extractFromConversation(params: {
		readonly messages: NodalConversationMessage[];
		readonly workspaceRoot: string;
		readonly workspaceName: string;
		readonly gatewayUrl: string;
		readonly token: string;
		readonly model: string;
		readonly cancellationToken: vscode.CancellationToken;
	}): Promise<MemoryExtractionResult> {
		const undoSignal = this.consumeUndoSignal();
		const current = this.loadAll(params.workspaceRoot);
		const transcript = params.messages
			.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
			.slice(-8)
			.map(m => `${m.role.toUpperCase()}: ${m.content.slice(0, 800)}`)
			.join('\n\n');

		if (!transcript.trim() && !undoSignal) {
			return { added: [], updated: [], removedIds: [], askUndoRemember: false };
		}

		const userContent = [
			`Current saved memory:\n${JSON.stringify([...current.global, ...current.project])}`,
			undoSignal ? `\nUndo signal context: ${undoSignal}\n(Remember: do NOT save anything automatically from this undo.)` : '',
			`\nCompleted conversation:\n${transcript}`
		].filter(Boolean).join('\n');

		try {
			const res = await streamGatewayTurn({
				gatewayUrl: params.gatewayUrl,
				token: params.token,
				model: params.model,
				systemPrompt: MEMORY_EXTRACTION_PROMPT,
				messages: [{ role: 'user', content: userContent }],
				tools: [],
				workspaceName: params.workspaceName,
				onDelta: () => { },
				cancellationToken: params.cancellationToken
			});

			const validated = parseAndValidateExtractionJson(res.assistantText);
			if (!validated) {
				// Invalid JSON: skip silently
				return { added: [], updated: [], removedIds: [], askUndoRemember: Boolean(undoSignal) };
			}

			const applied = this.applyExtraction(validated, params.workspaceRoot);
			return {
				...applied,
				askUndoRemember: Boolean(undoSignal)
			};
		} catch {
			// Skip silently on extraction failure so the completed task is never disrupted
			return { added: [], updated: [], removedIds: [], askUndoRemember: Boolean(undoSignal) };
		}
	}
}
