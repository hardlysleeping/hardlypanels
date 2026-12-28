import type { HealthResponse } from '@hardlypanels/shared';
import { api } from './api.js';

export { api, ApiRequestError } from './api.js';
export { flattenTree } from './tree.js';
export { branchLabel, buildStorySteps, previewItemsFromSteps } from './story.js';
export type { StepBranch, StoryStep, PreviewItem } from './story.js';
export { enumerateStoryPaths, resolveStoryPath, storyPathId } from './paths.js';
export type { StoryPath } from './paths.js';
export type { FlatTreeRow } from './tree.js';

export function formatUsd(value: number): string {
	const n = Number.isFinite(value) && value > 0 ? value : 0;
	if (n === 0) return '$0.00';
	if (n < 0.01) return `$${n.toFixed(4)}`;
	if (n < 1) return `$${n.toFixed(3)}`;
	return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function imageCostHint(health: HealthResponse | null, count: number): string {
	if (!health) return 'Image cost unavailable';
	if (health.providers.image === 'mock') return 'Demo images · No image charge';
	if (health.providers.image === 'local') return 'Local images · Cost not tracked';
	const estimate = health.imageEstimate;
	if (!estimate) return 'Image cost unknown · No recent charges for this model';
	const { meanUsd, samples } = estimate;
	return `About ${formatUsd(meanUsd * count)} for images · Based on ${samples} recent ${samples === 1 ? 'charge' : 'charges'} for this model`;
}

export function errorMessage(err: unknown): string {
	if (err instanceof Error && err.message) return err.message;
	return 'Something went wrong.';
}

export function timeAgo(iso: string): string {
	const then = new Date(iso).getTime();
	if (!Number.isFinite(then)) return '';
	const diff = Math.max(0, Date.now() - then);
	const mins = Math.floor(diff / 60_000);
	if (mins < 1) return 'just now';
	if (mins < 60) return `${mins}m ago`;
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days}d ago`;
	return new Date(then).toLocaleDateString();
}

export async function fetchHealth() {
	return api.health();
}
