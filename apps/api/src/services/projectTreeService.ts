import { panelLabel, type Breadcrumb, type ProjectTree, type TreePanel } from '@hardlypanels/shared';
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

		const roots: TreePanel[] = [];
		for (const panel of panels) {
			const node = nodeById.get(panel.id)!;
			if (panel.parentPanelId && nodeById.has(panel.parentPanelId)) {
				nodeById.get(panel.parentPanelId)!.children.push(node);
			} else {
				roots.push(node);
			}
		}

		// Breadcrumb: root → ... → current panel
		const breadcrumb: Breadcrumb[] = [];
		if (currentPanelId && nodeById.has(currentPanelId)) {
			const chain: TreePanel[] = [];
			let cursor: TreePanel | undefined = nodeById.get(currentPanelId);
			const guard = new Set<string>();
			while (cursor && !guard.has(cursor.id)) {
				guard.add(cursor.id);
				chain.unshift(cursor);
				cursor = cursor.parentPanelId ? nodeById.get(cursor.parentPanelId) : undefined;
			}
			chain.forEach((node, index) => {
				breadcrumb.push({ id: node.id, label: panelLabel(node, index) });
			});
		}

		return { project, currentPanelId, roots, breadcrumb };
	}
}
