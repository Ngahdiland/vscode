/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

export type NodalToolName =
	| 'list_files'
	| 'read_file'
	| 'edit_file'
	| 'create_file'
	| 'delete_file'
	| 'search_project'
	| 'run_command'
	| 'read_highlighted_element'
	| 'propose_plan'
	| 'propose_diagnosis'
	| 'web_search'
	| 'read_web_page'
	| 'search_templates'
	| 'get_template'
	| 'update_checklist'
	| 'start_process'
	| 'read_process_output'
	| 'stop_process'
	| 'preview_report';

export interface NodalChecklistStep {
	readonly title: string;
	readonly status: 'pending' | 'in_progress' | 'done' | 'failed';
}

export interface NodalToolDefinition {
	readonly name: NodalToolName;
	readonly description: string;
	readonly inputSchema: {
		readonly type: 'object';
		readonly properties: Record<string, unknown>;
		readonly required?: string[];
	};
}

export interface NodalToolCall {
	readonly id: string;
	readonly name: string;
	readonly input: Record<string, unknown>;
	readonly thoughtSignature?: string;
}

export interface NodalToolResult {
	readonly toolCallId: string;
	readonly name: string;
	readonly ok: boolean;
	readonly output: unknown;
	readonly error?: string;
	readonly diff?: string;
	readonly affectedPath?: string;
}

export interface NodalImagePart {
	readonly mimeType: string;
	readonly base64Data: string;
}

export interface NodalConversationMessage {
	readonly role: 'user' | 'assistant' | 'tool';
	readonly content: string;
	readonly images?: NodalImagePart[];
	readonly toolCalls?: NodalToolCall[];
	readonly toolResults?: NodalToolResult[];
	/**
	 * Exact raw parts returned by Google Gemini (including thoughtSignature on functionCall parts)
	 * so subsequent Gemini turns replay them unmodified.
	 */
	readonly geminiRawParts?: Array<Record<string, unknown>>;
}

export interface SnapshotFileEntry {
	existedBefore: boolean;
	beforeContent: string | null;
	afterContent: string | null;
	diff?: string;
}

export interface StepSnapshot {
	readonly id: string;
	readonly runId: string;
	readonly stepIndex: number;
	readonly stepTitle: string;
	readonly createdAt: number;
	readonly files: Record<string, SnapshotFileEntry>;
}

export interface RunSafetyLimits {
	readonly maxSteps: number;
	readonly maxCreditsPerRun: number;
}

export const DEFAULT_RUN_SAFETY_LIMITS: RunSafetyLimits = {
	maxSteps: 25,
	maxCreditsPerRun: 25
};

export interface HighlightedElementContext {
	readonly tagName: string;
	readonly label?: string;
	readonly className?: string;
	readonly textContent?: string;
	readonly domPath?: string;
	readonly sourceFile?: string;
	readonly startLine?: number;
	readonly endLine?: number;
	readonly computedStyles?: Record<string, string>;
	readonly pageLayoutSummary?: string;
	readonly screenshotBase64?: string;
	readonly capturedAt: number;
}

export const NODAL_CORE_TOOLS: NodalToolDefinition[] = [
	{
		name: 'list_files',
		description: 'List relative file paths inside the open project folder (excluding node_modules, .git, and secret files).',
		inputSchema: {
			type: 'object',
			properties: {
				directory: {
					type: 'string',
					description: 'Optional relative subdirectory to list (defaults to project root).'
				},
				maxResults: {
					type: 'number',
					description: 'Maximum number of paths to return (default 120).'
				}
			}
		}
	},
	{
		name: 'read_file',
		description: 'Read the UTF-8 text content of a file inside the project folder.',
		inputSchema: {
			type: 'object',
			properties: {
				path: {
					type: 'string',
					description: 'Relative path from the project root (for example src/components/Hero.tsx).'
				}
			},
			required: ['path']
		}
	},
	{
		name: 'edit_file',
		description: 'Edit an existing file inside the project folder. Provide exact target text and replacement text for surgical edits, or set mode to overwrite to replace the full file.',
		inputSchema: {
			type: 'object',
			properties: {
				path: {
					type: 'string',
					description: 'Relative path from the project root.'
				},
				mode: {
					type: 'string',
					enum: ['replace', 'overwrite'],
					description: 'Use replace when target is provided, or overwrite for full file replacement.'
				},
				target: {
					type: 'string',
					description: 'Exact existing text block to replace.'
				},
				replacement: {
					type: 'string',
					description: 'Replacement text or full file contents.'
				},
				summary: {
					type: 'string',
					description: 'Short one-line narration of the change.'
				}
			},
			required: ['path', 'replacement']
		}
	},
	{
		name: 'create_file',
		description: 'Create a new file inside the project folder with the given UTF-8 content.',
		inputSchema: {
			type: 'object',
			properties: {
				path: {
					type: 'string',
					description: 'Relative path for the new file.'
				},
				content: {
					type: 'string',
					description: 'Full contents of the new file.'
				},
				summary: {
					type: 'string',
					description: 'Short one-line narration of what is being created.'
				}
			},
			required: ['path', 'content']
		}
	},
	{
		name: 'delete_file',
		description: 'Delete a file inside the project folder. Always requires explicit user approval.',
		inputSchema: {
			type: 'object',
			properties: {
				path: {
					type: 'string',
					description: 'Relative path of the file to delete.'
				},
				reason: {
					type: 'string',
					description: 'Why this file needs to be deleted.'
				}
			},
			required: ['path']
		}
	},
	{
		name: 'search_project',
		description: 'Search for a substring or symbol across project source files, returning matching paths, line numbers, and snippets.',
		inputSchema: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: 'Text or symbol name to search for.'
				},
				filePattern: {
					type: 'string',
					description: 'Optional filename or extension filter (for example .tsx or styles/).'
				}
			},
			required: ['query']
		}
	},
	{
		name: 'run_command',
		description: 'Run a shell command in the project folder. Always requires explicit user approval.',
		inputSchema: {
			type: 'object',
			properties: {
				command: {
					type: 'string',
					description: 'Command string to run in the project root.'
				},
				cwd: {
					type: 'string',
					description: 'Optional relative working directory.'
				}
			},
			required: ['command']
		}
	},
	{
		name: 'read_highlighted_element',
		description: 'Read the currently highlighted UI element from the Nodal Visual Canvas preview, including its DOM path, source file and line, computed styles, page layout summary, and screenshot if available.',
		inputSchema: {
			type: 'object',
			properties: {}
		}
	},
	{
		name: 'propose_plan',
		description: 'For BIG requests (new page, feature, redesign, multi-file change), present a structured plan tied to files and pause for explicit user approval before editing.',
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string', description: 'Short plan title.' },
				summary: { type: 'string', description: 'Brief summary of what will be built or changed.' },
				steps: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							title: { type: 'string' },
							description: { type: 'string' },
							affectedFiles: {
								type: 'array',
								items: { type: 'string' }
							}
						},
						required: ['title', 'description', 'affectedFiles']
					}
				}
			},
			required: ['title', 'summary', 'steps']
		}
	},
	{
		name: 'propose_diagnosis',
		description: 'For COMPLICATED problems, explain the root cause and offer 2 or 3 ways to fix it with trade-offs, then pause for the user to choose.',
		inputSchema: {
			type: 'object',
			properties: {
				rootCause: { type: 'string', description: 'Clear explanation of what is causing the problem.' },
				isExternalCause: { type: 'boolean', description: 'True if the root cause is outside the codebase (such as a slow third-party service).' },
				options: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							id: { type: 'string' },
							title: { type: 'string' },
							summary: { type: 'string' },
							tradeoffs: { type: 'string' }
						},
						required: ['id', 'title', 'summary', 'tradeoffs']
					}
				}
			},
			required: ['rootCause', 'options']
		}
	},
	{
		name: 'web_search',
		description: 'Research Mode (A8): Search the web for documentation, libraries, or UI patterns and return concise results with URLs.',
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string', description: 'Search query string.' },
				maxResults: { type: 'number', description: 'Maximum results to return (default 5).' }
			},
			required: ['query']
		}
	},
	{
		name: 'read_web_page',
		description: 'Research Mode (A8): Fetch and read plain-text content from a public http/https documentation or reference URL.',
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', description: 'Public http:// or https:// URL to read.' }
			},
			required: ['url']
		}
	},
	{
		name: 'search_templates',
		description: 'Template Store (S4): Search the Nodal Template Store catalog by category or keyword. Always present choices and get user approval before generating code from a template.',
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string', description: 'Optional keyword search (e.g. dashboard, ecommerce, landing).' },
				category: { type: 'string', description: 'Optional category filter (e.g. SaaS, E-Commerce, Portfolio, Mobile, Dashboard).' }
			}
		}
	},
	{
		name: 'get_template',
		description: 'Template Store (S4): Fetch full details, licence, owner attribution, image URL, and design tokens for a specific template ID.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', description: 'Template ID from search_templates.' }
			},
			required: ['id']
		}
	},
	{
		name: 'update_checklist',
		description: 'Show and update a live step-by-step checklist plan in the chat UI. After analyzing the user request and workspace for any multi-step build or edit task, call this with 3 to 7 concise steps (mark the active step "in_progress", upcoming ones "pending"). Call it again as each step finishes to tick it "done" and advance the next step to "in_progress", and mark all steps "done" before your final reply.',
		inputSchema: {
			type: 'object',
			properties: {
				steps: {
					type: 'array',
					description: 'Ordered checklist of 3 to 7 short steps.',
					items: {
						type: 'object',
						properties: {
							title: { type: 'string', description: 'Short imperative step title (2-6 words).' },
							status: {
								type: 'string',
								enum: ['pending', 'in_progress', 'done', 'failed'],
								description: 'Current status of this step.'
							}
						},
						required: ['title', 'status']
					}
				}
			},
			required: ['steps']
		}
	},
	{
		name: 'start_process',
		description: 'Start a long-running background process (such as a dev server) with stdin closed and CI=1. Waits for its ready message and returns processId, URL, and initial output.',
		inputSchema: {
			type: 'object',
			properties: {
				command: { type: 'string', description: 'Command to start (for example "npm run dev").' },
				cwd: { type: 'string', description: 'Optional relative working directory.' },
				readyTimeoutMs: { type: 'number', description: 'Optional timeout in milliseconds to wait for ready message (default 25000).' }
			},
			required: ['command']
		}
	},
	{
		name: 'read_process_output',
		description: 'Read the latest buffered output and status of a running or exited background process started with start_process.',
		inputSchema: {
			type: 'object',
			properties: {
				processId: { type: 'string', description: 'Process ID returned by start_process.' },
				maxLines: { type: 'number', description: 'Number of trailing lines to return (default 200).' }
			},
			required: ['processId']
		}
	},
	{
		name: 'stop_process',
		description: 'Stop a background process started with start_process.',
		inputSchema: {
			type: 'object',
			properties: {
				processId: { type: 'string', description: 'Process ID returned by start_process.' }
			},
			required: ['processId']
		}
	},
	{
		name: 'preview_report',
		description: 'Inspect a running page in the Nodal preview (or probe a local URL) and return console errors, uncaught exceptions, failed network requests, broken images, and whether the page is blank.',
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', description: 'Optional local dev server URL (for example http://localhost:3000).' }
			}
		}
	}
];
