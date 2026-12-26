import type { ProjectTree, TreePanel } from '@hardlypanels/shared';
import { buildStorySteps, type StoryStep } from './story.js';

export interface StoryPath {
	id: string;
	panelIds: string[];
	steps: StoryStep[];
}

export function storyPathId(panelIds: string[]): string {
	return panelIds.join('>');
}

function stepMap(tree: ProjectTree): Map<string, StoryStep> {
	return new Map(buildStorySteps(tree.roots ?? [], []).map((step) => [step.panel.id, step]));
}

function stepsForIds(panelIds: string[], steps: Map<string, StoryStep>): StoryStep[] {
	return panelIds
		.map((id) => steps.get(id))
		.filter((step): step is StoryStep => !!step)
		.map((step, index) => ({ ...step, order: index, onPath: true }));
}

/**
 * Every complete root-to-leaf route through the branch tree. Each fork's
 * children become alternative paths, so both branches are always selectable.
 */
export function enumerateStoryPaths(tree: ProjectTree): StoryPath[] {
	const steps = stepMap(tree);
	const routes: string[][] = [];
	const seenRoutes = new Set<string>();
	const visit = (node: TreePanel, trail: string[], visited: Set<string>): void => {
		if (!node || visited.has(node.id)) return;
		const nextTrail = [...trail, node.id];
		const nextVisited = new Set(visited);
		nextVisited.add(node.id);
		const children = (node.children ?? []).filter(Boolean);
		if (children.length === 0) {
			const id = storyPathId(nextTrail);
			if (!seenRoutes.has(id)) {
				seenRoutes.add(id);
				routes.push(nextTrail);
			}
			return;
		}
		for (const child of children) visit(child, nextTrail, nextVisited);
	};
	for (const root of tree.roots ?? []) visit(root, [], new Set());

	return routes.map((panelIds) => ({
		id: storyPathId(panelIds),
		panelIds,
		steps: stepsForIds(panelIds, steps)
	}));
}

function matchingPath(paths: StoryPath[], selectedIds: string[]): StoryPath | null {
	const exact = paths.find((path) => path.id === storyPathId(selectedIds));
	if (exact) return exact;
	// A saved path that gained a continuation after it was picked should keep
	// following that branch rather than falling back to the canonical one.
	return (
		paths.find(
			(path) =>
				path.panelIds.length >= selectedIds.length &&
				selectedIds.every((id, index) => path.panelIds[index] === id)
		) ?? null
	);
}

/**
 * Resolve a user-picked path for this exact tree, falling back to the canonical
 * breadcrumb path when nothing valid is selected.
 */
export function resolveStoryPath(
	tree: ProjectTree | null | undefined,
	selectedIds: string[] | null | undefined
): StoryPath | null {
	if (!tree) return null;
	const paths = enumerateStoryPaths(tree);
	if (selectedIds && selectedIds.length > 0) {
		const picked = matchingPath(paths, selectedIds);
		if (picked) return picked;
	}
	const breadcrumbIds = tree.breadcrumb.map((crumb) => crumb.id);
	if (breadcrumbIds.length === 0) return paths[0] ?? null;
	const steps = stepsForIds(breadcrumbIds, stepMap(tree));
	if (steps.length === 0) return paths[0] ?? null;
	return {
		id: storyPathId(steps.map((step) => step.panel.id)),
		panelIds: steps.map((step) => step.panel.id),
		steps
	};
}
