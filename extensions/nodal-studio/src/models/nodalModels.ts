/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export type NodalModelProvider = 'anthropic' | 'google';

export interface NodalModelDefinition {
	readonly id: string;
	readonly provider: NodalModelProvider;
	readonly label: string;
	readonly badge: string;
	readonly bestFor: string;
	readonly capabilities: readonly ('coding' | 'planning' | 'vision' | 'video' | 'liveVoice' | 'audioToText')[];
}

/**
 * Curated 5-model roster for Nodal v2 (2 Claude + 3 Gemini), covering
 * full-stack coding, Image-to-Design vision, record-to-text, live voice chat,
 * and multimodal video planning.
 */
export const NODAL_MODELS: readonly NodalModelDefinition[] = [
	{
		id: 'claude-sonnet-4-6',
		provider: 'anthropic',
		label: 'Claude Sonnet 4.6',
		badge: 'Claude',
		bestFor: 'Daily full-stack coding, Visual Canvas AST edits, and Image-to-Design code generation.',
		capabilities: ['coding', 'vision']
	},
	{
		id: 'claude-opus-4-6',
		provider: 'anthropic',
		label: 'Claude Opus 4.6',
		badge: 'Claude',
		bestFor: 'Deep reasoning, Large Mode architecture planning, and complex multi-file refactors.',
		capabilities: ['coding', 'planning', 'vision']
	},
	{
		id: 'gemini-2.5-pro',
		provider: 'google',
		label: 'Gemini 2.5 Pro',
		badge: 'Gemini',
		bestFor: 'Long-context codebases, visual screenshot comparison, and multi-clip Video Storyboard planning.',
		capabilities: ['coding', 'planning', 'vision', 'video']
	},
	{
		id: 'gemini-2.5-flash',
		provider: 'google',
		label: 'Gemini 2.5 Flash',
		badge: 'Gemini',
		bestFor: 'Fast multimodal edits, instant image/screenshot analysis, and high-speed voice recording to text.',
		capabilities: ['coding', 'vision', 'video', 'audioToText']
	},
	{
		id: 'gemini-2.5-flash-live',
		provider: 'google',
		label: 'Gemini 2.5 Flash Live',
		badge: 'Gemini Live',
		bestFor: 'Low-latency native audio for Live Voice Chat and real-time interactive voice sessions.',
		capabilities: ['vision', 'liveVoice', 'audioToText']
	}
] as const;

export const DEFAULT_NODAL_MODEL_ID = 'claude-sonnet-4-6';

export function getNodalModelById(id: string | undefined): NodalModelDefinition {
	return NODAL_MODELS.find(m => m.id === id) ?? NODAL_MODELS[0];
}
