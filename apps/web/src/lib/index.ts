import { api } from './api.js';

export { api, ApiRequestError } from './api.js';
export { flattenTree } from './tree.js';
export { branchLabel, buildStorySteps, previewItemsFromSteps } from './story.js';
export type { StepBranch, StoryStep, PreviewItem } from './story.js';
export type { FlatTreeRow } from './tree.js';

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
