import type { TreePanel } from '@hardlypanels/shared';

export interface FlatTreeRow {
	node: TreePanel;
	depth: number;
}

/** Depth-first flattening of the panel tree so the UI can render it as simple indented rows. */
export function flattenTree(roots: TreePanel[]): FlatTreeRow[] {
	const rows: FlatTreeRow[] = [];
	const visit = (nodes: TreePanel[], depth: number): void => {
		for (const node of nodes ?? []) {
			if (!node) continue;
			rows.push({ node, depth });
			visit(node.children ?? [], depth + 1);
		}
	};
	visit(roots ?? [], 0);
	return rows;
}
