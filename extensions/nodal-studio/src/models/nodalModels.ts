/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export type NodalModelProvider = 'nodal' | 'anthropic' | 'google' | 'mistral' | 'groq' | 'openrouter';

export interface NodalModelDefinition {
	readonly id: string;
	readonly provider: NodalModelProvider;
	readonly label: string;
	readonly badge: string;
	readonly bestFor: string;
	readonly capabilities: readonly ('coding' | 'planning' | 'vision' | 'video' | 'liveVoice' | 'audioToText')[];
}

/**
 * Curated model roster for Nodal v2 covering DACdraft Gateway models and
 * direct BYOK testing providers (Gemini, Mistral, Groq, OpenRouter).
 */
export const NODAL_MODELS: readonly NodalModelDefinition[] = [
	{
		id: 'nodal',
		provider: 'nodal',
		label: 'Nodal',
		badge: 'Auto',
		bestFor: 'Automatically routes and switches across available providers (Gemini, Groq, Mistral, OpenRouter) on every prompt.',
		capabilities: ['coding', 'planning', 'vision']
	},
	{
		id: 'gemini-2.5-flash',
		provider: 'google',
		label: 'Gemini 2.5 Flash',
		badge: 'Gemini',
		bestFor: 'Fast multimodal edits, instant image/screenshot analysis, and daily coding via Gemini API.',
		capabilities: ['coding', 'vision', 'video', 'audioToText']
	},
	{
		id: 'gemini-2.5-pro',
		provider: 'google',
		label: 'Gemini 2.5 Pro',
		badge: 'Gemini',
		bestFor: 'Long-context codebases, visual screenshot comparison, and architecture planning via Gemini API.',
		capabilities: ['coding', 'planning', 'vision', 'video']
	},
	{
		id: 'mistral-large-latest',
		provider: 'mistral',
		label: 'Mistral Large',
		badge: 'Mistral',
		bestFor: 'Strong reasoning, function calling, and full-stack coding via Mistral API.',
		capabilities: ['coding', 'planning']
	},
	{
		id: 'codestral-latest',
		provider: 'mistral',
		label: 'Codestral',
		badge: 'Mistral',
		bestFor: 'Fast code generation, refactors, and targeted edits via Mistral API.',
		capabilities: ['coding']
	},
	{
		id: 'groq/llama-3.3-70b-versatile',
		provider: 'groq',
		label: 'Llama 3.3 70B',
		badge: 'Groq',
		bestFor: 'Ultra-low-latency streaming and rapid tool calling via Groq.',
		capabilities: ['coding', 'planning']
	},
	{
		id: 'groq/qwen/qwen3-32b',
		provider: 'groq',
		label: 'Qwen3 32B',
		badge: 'Groq',
		bestFor: 'Fast reasoning and structured code edits via Groq.',
		capabilities: ['coding', 'planning']
	},
	{
		id: 'openrouter/anthropic/claude-sonnet-4',
		provider: 'openrouter',
		label: 'Claude Sonnet 4 (OpenRouter)',
		badge: 'OpenRouter',
		bestFor: 'Daily full-stack coding and multi-file edits routed through OpenRouter.',
		capabilities: ['coding', 'planning', 'vision']
	},
	{
		id: 'openrouter/google/gemini-2.5-flash',
		provider: 'openrouter',
		label: 'Gemini 2.5 Flash (OpenRouter)',
		badge: 'OpenRouter',
		bestFor: 'Fast coding and multimodal tasks routed through OpenRouter.',
		capabilities: ['coding', 'vision']
	},
	{
		id: 'openrouter/auto',
		provider: 'openrouter',
		label: 'OpenRouter Auto',
		badge: 'OpenRouter',
		bestFor: 'Automatic model routing via OpenRouter.',
		capabilities: ['coding', 'planning']
	},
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
		id: 'gemini-2.5-flash-live',
		provider: 'google',
		label: 'Gemini 2.5 Flash Live',
		badge: 'Gemini Live',
		bestFor: 'Low-latency native audio for Live Voice Chat and real-time interactive voice sessions.',
		capabilities: ['vision', 'liveVoice', 'audioToText']
	}
] as const;

export const DEFAULT_NODAL_MODEL_ID = 'nodal';

export function getNodalModelById(id: string | undefined): NodalModelDefinition {
	return NODAL_MODELS.find(m => m.id === id) ?? NODAL_MODELS[0];
}
