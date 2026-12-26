import type { BranchType, GenerationDirection, Render, TreePanel } from '@hardlypanels/shared';
import { flattenTree } from './tree.js';

export type StepBranch = BranchType | 'upload';

export interface StoryStep {
	panel: TreePanel;
	depth: number;
	order: number;
	onPath: boolean;
	branch: StepBranch;
	/** Whether this panel was chosen as the next or previous panel of its source. */
	direction: GenerationDirection;
	title: string;
	description: string;
	tone: string;
	shot: string;
}

export interface PreviewItem {
	panel?: TreePanel;
	src: string;
	alt: string;
	label: string;
	sub?: string;
	branch?: StepBranch;
	direction?: GenerationDirection;
}

const BRANCH_LABEL: Record<Exclude<StepBranch, 'upload'>, string> = {
	natural: 'Natural',
	drama: 'Drama',
	twist: 'Twist',
	action: 'Action',
	mystery: 'Mystery',
	comedy: 'Comedy',
	custom: 'Custom'
};

export function branchLabel(branch: StepBranch): string {
	return branch === 'upload' ? 'Starting panel' : BRANCH_LABEL[branch];
}

/** Friendly label for an idea/render direction; defaults legacy items to the forward flow. */
export function directionLabel(direction: GenerationDirection | null | undefined): 'After' | 'Before' {
	return direction === 'before' ? 'Before' : 'After';
}

/** Human description of how deep a panel sits in the branch tree. */
export function stepDepthLabel(depth: number): string {
	if (depth <= 0) return 'Starting panel';
	if (depth === 1) return 'Branch 1';
	return `Branch depth ${depth}`;
}

/**
 * Turn the project tree into a chronological list of decision steps:
 * which panel was uploaded or which branch idea was chosen to reach each panel.
 */
export function buildStorySteps(roots: TreePanel[], pathIds: string[]): StoryStep[] {
	const renders = new Map<string, Render>();
	for (const { node } of flattenTree(roots)) {
		for (const render of node.renders ?? []) renders.set(render.id, render);
	}
	const onPath = new Set(pathIds ?? []);

	return flattenTree(roots).map(({ node, depth }, order) => {
		if (node.sourceType === 'upload') {
			return {
				panel: node,
				depth,
				order,
				onPath: onPath.has(node.id),
				branch: 'upload' as const,
				direction: 'after' as const,
				title: 'Starting panel',
				description: node.userNote || node.sceneSummary?.likely_story_context || '',
				tone: '',
				shot: ''
			};
		}
		const render = node.parentRenderId ? renders.get(node.parentRenderId) : undefined;
		const idea = render?.idea ?? null;
		const branch = (idea?.branchType ?? 'custom') as StepBranch;
		return {
			panel: node,
			depth,
			order,
			onPath: onPath.has(node.id),
			branch,
			direction: idea?.direction ?? ('after' as const),
			title: idea?.title || node.selectedBranchLabel || 'Branch',
			description: idea?.description || '',
			tone: idea?.tone || '',
			shot: idea?.shotSuggestion || ''
		};
	});
}

/** Build lightbox items for a list of story steps. */
export function previewItemsFromSteps(steps: StoryStep[]): PreviewItem[] {
	return steps.map((step, index) => ({
		panel: step.panel,
		src: step.panel.imageUrl,
		alt: `Panel ${index + 1}: ${step.title}`,
		label: `${index + 1} / ${steps.length} · ${branchLabel(step.branch)}${step.direction === 'before' ? ' · Before' : ''}`,
		sub: step.branch === 'upload' ? 'Uploaded starting panel' : step.title,
		branch: step.branch,
		direction: step.direction
	}));
}
