import { panelLabel, type Breadcrumb, type PanelLink, type ProjectTree, type TreePanel } from '@hardlypanels/shared';
import type { Repo } from '../db/repo.js';

export class ProjectTreeService {
	constructor(private readonly repo: Repo) {}

	buildTree(projectId: string): ProjectTree | null {
		const project = this.repo.getProject(projectId);
		if (!project) return null;

		const panels = this.repo.listPanelsByProject(projectId);
		const currentPanelId = this.repo.getCurrentPanelId(projectId);

		const nodeById = new Map<string, TreePanel>();
		for (const panel of panels) {
			nodeById.set(panel.id, {
				...panel,
				ideas: this.repo.listIdeasForPanel(panel.id),
				renders: this.repo.listRendersForPanel(panel.id),
				children: []
			});
		}

		const edges = this.repo.listEdges(projectId);
		const links: PanelLink[] = edges.map((edge) => ({
			fromPanelId: edge.fromPanelId,
			toPanelId: edge.toPanelId,
			canonical: edge.canonical,
			branchType: edge.branchType
		}));

		// The story hierarchy follows canonical edges; legacy rows without edges fall back to parent_panel_id.
		const canonicalParent = new Map<string, string>();
		for (const edge of edges) {
			if (!edge.canonical) continue;
			if (nodeById.has(edge.fromPanelId) && nodeById.has(edge.toPanelId)) {
				canonicalParent.set(edge.toPanelId, edge.fromPanelId);
			}
		}
		for (const panel of panels) {
			if (canonicalParent.has(panel.id)) continue;
			if (panel.parentPanelId && nodeById.has(panel.parentPanelId)) {
				canonicalParent.set(panel.id, panel.parentPanelId);
			}
		}

		// Guard against malformed cycles: any node whose parent chain loops becomes a root.
		const hasCycle = (id: string): boolean => {
			const seen = new Set<string>();
			let cursor: string | undefined = id;
			while (cursor && canonicalParent.has(cursor)) {
				if (seen.has(cursor)) return true;
				seen.add(cursor);
				cursor = canonicalParent.get(cursor);
			}
			return false;
		};
		for (const panel of panels) {
			if (canonicalParent.has(panel.id) && hasCycle(panel.id)) {
				canonicalParent.delete(panel.id);
			}
		}

		const roots: TreePanel[] = [];
		for (const panel of panels) {
			const node = nodeById.get(panel.id)!;
			const parentId = canonicalParent.get(panel.id);
			const parent = parentId ? nodeById.get(parentId) : undefined;
			if (parent && parent !== node) {
				parent.children.push(node);
			} else {
				roots.push(node);
			}
		}
		// Canonical children first, then alternate forks that do not already have a canonical home.
		const placed = new Set<string>();
		const markPlaced = (node: TreePanel) => {
			if (placed.has(node.id)) return;
			placed.add(node.id);
			for (const child of node.children) markPlaced(child);
		};
		for (const root of roots) markPlaced(root);
		for (const edge of edges) {
			if (edge.canonical) continue;
			const source = nodeById.get(edge.fromPanelId);
			const target = nodeById.get(edge.toPanelId);
			if (!source || !target || placed.has(target.id)) continue;
			source.children.push(target);
			markPlaced(target);
		}

		// Breadcrumb: root → ... → current panel along canonical edges.
		const breadcrumb: Breadcrumb[] = [];
		if (currentPanelId && nodeById.has(currentPanelId)) {
			const chain: TreePanel[] = [];
			let cursor: TreePanel | undefined = nodeById.get(currentPanelId);
			const guard = new Set<string>();
			while (cursor && !guard.has(cursor.id)) {
				guard.add(cursor.id);
				chain.unshift(cursor);
				const parentId = canonicalParent.get(cursor.id);
				cursor = parentId ? nodeById.get(parentId) : undefined;
			}
			chain.forEach((node, index) => {
				breadcrumb.push({ id: node.id, label: panelLabel(node, index) });
			});
		}

		return { project, currentPanelId, roots, breadcrumb, links };
	}
}
