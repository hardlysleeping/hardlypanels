import type { SpendCostSource, SpendKind, SpendOperation } from '@hardlypanels/shared';

export interface UsageReport {
	kind: SpendKind;
	operation: SpendOperation;
	provider: string;
	model: string;
	inputTokens?: number;
	outputTokens?: number;
	/** Provider-reported USD cost when the response includes one. */
	costUsd?: number | null;
}

export type UsageReporter = (report: UsageReport) => void | Promise<void>;

/** Fire-and-forget: spend logging must never fail or delay a generation. */
export function reportUsage(reporter: UsageReporter | undefined, report: UsageReport): void {
	if (!reporter) return;
	try {
		void Promise.resolve(reporter(report)).catch(() => undefined);
	} catch {
		/* ignore */
	}
}

export function normalizeCostSource(value: unknown): SpendCostSource {
	return value === 'provider' || value === 'estimated' || value === 'free' || value === 'unknown'
		? value
		: 'unknown';
}
