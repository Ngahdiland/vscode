/*---------------------------------------------------------------------------------------------
 *  Copyright (c) DACdraft Inc. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { AgentRole, Task } from '../types';

export interface TaskCostEstimate {
	readonly taskId: string;
	readonly role: AgentRole;
	readonly model: string;
	readonly estimatedTokensIn: number;
	readonly estimatedTokensOut: number;
	readonly estimatedCredits: number;
}

export interface PlanCostEstimate {
	readonly tasks: readonly TaskCostEstimate[];
	readonly totalTokensIn: number;
	readonly totalTokensOut: number;
	readonly totalCredits: number;
	readonly agentCount: number;
}

export interface PreflightCreditCheck {
	readonly allowed: boolean;
	readonly estimate: PlanCostEstimate;
	readonly availableCredits: number;
	readonly suggestion?: string;
}

const MODEL_CREDIT_PER_1K_TOKENS: Record<string, number> = {
	'claude-opus-4-6': 0.045,
	'claude-sonnet-4-6': 0.02,
	'gemini-2.5-pro': 0.018,
	'gemini-2.5-flash': 0.005,
	'gemini-2.5-flash-live': 0.006
};

const ROLE_BASE_TOKENS: Record<AgentRole, { inTok: number; outTok: number }> = {
	orchestrator: { inTok: 1500, outTok: 600 },
	ui: { inTok: 3200, outTok: 1400 },
	backend: { inTok: 3000, outTok: 1300 },
	tester: { inTok: 2200, outTok: 900 },
	reviewer: { inTok: 2800, outTok: 900 },
	docs: { inTok: 1800, outTok: 900 },
	explorer: { inTok: 2000, outTok: 700 }
};

export function estimatePlanCost(
	tasks: readonly Task[],
	resolveModelForRole: (role: AgentRole, taskOverride?: string) => string
): PlanCostEstimate {
	const estimates: TaskCostEstimate[] = [];
	let totalTokensIn = 0;
	let totalTokensOut = 0;
	let totalCredits = 0;

	for (const task of tasks) {
		const model = resolveModelForRole(task.role, task.modelOverride);
		const base = ROLE_BASE_TOKENS[task.role] ?? { inTok: 2000, outTok: 900 };
		const rate = MODEL_CREDIT_PER_1K_TOKENS[model] ?? 0.015;
		const credits = Number((((base.inTok + base.outTok) / 1000) * rate).toFixed(4));

		estimates.push({
			taskId: task.id,
			role: task.role,
			model,
			estimatedTokensIn: base.inTok,
			estimatedTokensOut: base.outTok,
			estimatedCredits: credits
		});

		totalTokensIn += base.inTok;
		totalTokensOut += base.outTok;
		totalCredits += credits;
	}

	return {
		tasks: estimates,
		totalTokensIn,
		totalTokensOut,
		totalCredits: Number(totalCredits.toFixed(4)),
		agentCount: tasks.length
	};
}

/**
 * Pre-flight credit check (Section 15):
 * Refuses to start if estimated cost exceeds available credits and offers a reduced plan suggestion.
 */
export function checkPreflightCredits(
	estimate: PlanCostEstimate,
	availableCredits: number
): PreflightCreditCheck {
	if (estimate.totalCredits <= availableCredits) {
		return {
			allowed: true,
			estimate,
			availableCredits
		};
	}
	return {
		allowed: false,
		estimate,
		availableCredits,
		suggestion: `Estimated cost (${estimate.totalCredits} credits) exceeds available balance (${availableCredits} credits). Try switching roles to faster models (e.g. gemini-2.5-flash) or running in direct mode with fewer agents.`
	};
}
