/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

export interface ProposedPlanStep {
	readonly title: string;
	readonly description: string;
	readonly affectedFiles: string[];
}

export interface PendingPlanAction {
	readonly kind: 'plan';
	readonly id: string;
	readonly originalPrompt: string;
	readonly title: string;
	readonly summary: string;
	readonly steps: ProposedPlanStep[];
	readonly createdAt: number;
}

export interface DiagnosisOption {
	readonly id: string;
	readonly title: string;
	readonly summary: string;
	readonly tradeoffs: string;
}

export interface PendingDiagnosisAction {
	readonly kind: 'diagnosis';
	readonly id: string;
	readonly originalPrompt: string;
	readonly rootCause: string;
	readonly isExternalCause: boolean;
	readonly options: DiagnosisOption[];
	readonly createdAt: number;
}

export type PendingTierAction = PendingPlanAction | PendingDiagnosisAction;

/**
 * Milestone A6: Manages pending Big-tier plans and Complicated-tier diagnoses
 * so Approve and Choose cards render inline in chat and resume cleanly.
 */
export class NodalTierCoordinator {
	private pending: PendingTierAction | null = null;

	public getPending(): PendingTierAction | null {
		return this.pending;
	}

	public clearPending(): void {
		this.pending = null;
	}

	public setPendingPlan(input: Omit<PendingPlanAction, 'kind' | 'id' | 'createdAt'>): PendingPlanAction {
		const action: PendingPlanAction = {
			kind: 'plan',
			id: `plan_${Date.now().toString(36)}`,
			createdAt: Date.now(),
			...input
		};
		this.pending = action;
		return action;
	}

	public setPendingDiagnosis(input: Omit<PendingDiagnosisAction, 'kind' | 'id' | 'createdAt'>): PendingDiagnosisAction {
		const action: PendingDiagnosisAction = {
			kind: 'diagnosis',
			id: `diag_${Date.now().toString(36)}`,
			createdAt: Date.now(),
			...input
		};
		this.pending = action;
		return action;
	}

	public renderPlanCard(plan: PendingPlanAction, stream: vscode.ChatResponseStream): void {
		stream.markdown(`\n\n### Plan: ${plan.title}\n\n${plan.summary}\n\n`);
		for (let i = 0; i < plan.steps.length; i++) {
			const step = plan.steps[i];
			const files = step.affectedFiles.length > 0 ? ` — Files: ${step.affectedFiles.map(f => `\`${f}\``).join(', ')}` : '';
			stream.markdown(`${i + 1}. **${step.title}**: ${step.description}${files}\n`);
		}
		stream.markdown('\nApprove this plan to start editing, or reply with changes.\n\n');
		stream.button({
			command: 'nodal.approvePlan',
			title: 'Approve and Run Plan',
			arguments: [plan.id]
		});
	}

	public renderDiagnosisCard(diagnosis: PendingDiagnosisAction, stream: vscode.ChatResponseStream): void {
		const scopeLabel = diagnosis.isExternalCause ? 'External Cause Diagnosis' : 'Root Cause Diagnosis';
		stream.markdown(`\n\n### ${scopeLabel}\n\n${diagnosis.rootCause}\n\n#### Options\n\n`);
		for (let i = 0; i < diagnosis.options.length; i++) {
			const opt = diagnosis.options[i];
			stream.markdown(`**Option ${i + 1}: ${opt.title}**\n\n${opt.summary}\n\n*Trade-offs:* ${opt.tradeoffs}\n\n`);
		}
		stream.markdown('Choose an option below or describe your preferred approach:\n\n');
		for (let i = 0; i < diagnosis.options.length; i++) {
			const opt = diagnosis.options[i];
			stream.button({
				command: 'nodal.chooseDiagnosisOption',
				title: `Choose Option ${i + 1}: ${opt.title}`,
				arguments: [diagnosis.id, opt.id, opt.title]
			});
		}
	}

	/**
	 * Checks whether the user's message is approving a pending plan or picking a diagnosis option,
	 * returning an enriched execution prompt if so.
	 */
	public resolvePendingFromPrompt(userPrompt: string): { resolvedPrompt: string; wasPendingAction: boolean } {
		if (!this.pending) {
			return { resolvedPrompt: userPrompt, wasPendingAction: false };
		}

		const lower = userPrompt.trim().toLowerCase();
		if (this.pending.kind === 'plan') {
			const isApproval =
				lower === 'approve' ||
				lower === 'approved' ||
				lower === 'yes' ||
				lower === 'go ahead' ||
				lower.startsWith('approve plan') ||
				lower.includes(this.pending.id.toLowerCase());

			if (isApproval) {
				const plan = this.pending;
				this.pending = null;
				const stepsText = plan.steps
					.map((s, idx) => `${idx + 1}. ${s.title} (${s.affectedFiles.join(', ')}): ${s.description}`)
					.join('\n');
				return {
					wasPendingAction: true,
					resolvedPrompt:
						`The user approved your plan "${plan.title}" for: "${plan.originalPrompt}".\n` +
						`Execute these approved steps now using your file tools (do NOT call propose_plan again):\n${stepsText}`
				};
			}
		} else if (this.pending.kind === 'diagnosis') {
			const diag = this.pending;
			const matchedOption = diag.options.find((opt, idx) =>
				lower === String(idx + 1) ||
				lower.includes(`option ${idx + 1}`) ||
				lower.includes(opt.id.toLowerCase()) ||
				lower.includes(opt.title.toLowerCase())
			);

			if (matchedOption) {
				this.pending = null;
				return {
					wasPendingAction: true,
					resolvedPrompt:
						`The user chose Option "${matchedOption.title}" (${matchedOption.summary}) for the problem: "${diag.originalPrompt}".\n` +
						`Proceed to implement this chosen option now (propose a plan first only if it spans many files, otherwise execute directly).`
				};
			}
		}

		return { resolvedPrompt: userPrompt, wasPendingAction: false };
	}
}

export const TIER_CLASSIFICATION_PROMPT = [
	'Execution Mode (get real work done immediately):',
	'1. BUILD & EDIT (creating new pages, websites, components, styling, animations, or editing code): Inspect the workspace briefly if needed, then IMMEDIATELY create and edit the real files using create_file and edit_file. Write complete, polished, production-ready code (full semantic HTML, responsive modern CSS with smooth animations, interactive JS) — never stop after just listing files and never return placeholder stubs.',
	'2. DESTRUCTIVE / LARGE EXISTING REFACTOR (rewriting many existing production files or deleting major modules): Call propose_plan first with numbered steps tied to files and wait for approval.',
	'3. COMPLICATED DEBUGGING (unclear root cause with multiple trade-offs): Call propose_diagnosis explaining the cause and 2 to 3 options.',
	'4. Do NOT ask unnecessary clarifying questions when the user already gave enough details to build something great. Make smart, cohesive design choices and deliver working files.',
	'In every task, the user\'s own preference always comes first.'
].join('\n');
