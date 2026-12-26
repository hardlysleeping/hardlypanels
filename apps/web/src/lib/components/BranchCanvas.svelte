<script lang="ts">
	import { untrack } from 'svelte';
	import {
		branchMeta,
		panelLabel,
		type BranchType,
		type PanelLink,
		type TreePanel
	} from '@hardlypanels/shared';

	interface Props {
		roots: TreePanel[];
		links: PanelLink[];
		currentPanelId: string | null;
		disabled?: boolean;
		onFocus: (panelId: string) => void;
	}

	let { roots, links, currentPanelId, disabled = false, onFocus }: Props = $props();

	type NodeBranch = BranchType | 'upload';

	interface Edge {
		from: string;
		to: string;
		canonical: boolean;
		branchType: BranchType | null;
	}

	interface LayoutNode {
		panel: TreePanel;
		index: number;
		layer: number;
		row: number;
		x: number;
		y: number;
		branch: NodeBranch;
	}

	interface Layout {
		nodes: LayoutNode[];
		edges: Edge[];
		bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
	}

	const NODE_W = 176;
	const NODE_H = 162;
	const COL_STEP = 300;
	const ROW_STEP = 238;
	const MIN_ZOOM = 0.3;
	const MAX_ZOOM = 2.4;

	const BRANCH_COLORS: Record<NodeBranch, string> = {
		natural: '#3ecf9a',
		drama: '#ff7a45',
		twist: '#b08cff',
		custom: '#ff8a4c',
		upload: '#a49db8'
	};

	const EDGE_COLORS = {
		natural: '#3ecf9a',
		drama: '#ff7a45',
		twist: '#b08cff',
		custom: '#ff8a4c',
		ember: '#ff8a4c',
		muted: '#756e8d'
	} as const;

	type EdgeColorKey = keyof typeof EDGE_COLORS;
	const MARKER_COLORS: Array<[EdgeColorKey, string]> = (
		Object.keys(EDGE_COLORS) as EdgeColorKey[]
	).map((key) => [key, EDGE_COLORS[key]]);

	function clamp(value: number, min: number, max: number): number {
		return Math.min(max, Math.max(min, value));
	}

	function buildLayout(rootList: TreePanel[], linkList: PanelLink[]): Layout {
		const flat: TreePanel[] = [];
		const seen = new Set<string>();
		const indexById = new Map<string, number>();
		const collect = (list: TreePanel[]): void => {
			for (const panel of list ?? []) {
				if (!panel || seen.has(panel.id)) continue;
				seen.add(panel.id);
				indexById.set(panel.id, flat.length);
				flat.push(panel);
				collect(panel.children ?? []);
			}
		};
		collect(rootList ?? []);

		const byId = new Map(flat.map((panel) => [panel.id, panel]));

		const renderBranch = new Map<string, BranchType>();
		for (const panel of flat) {
			for (const render of panel.renders ?? []) {
				if (render.idea?.branchType) renderBranch.set(render.id, render.idea.branchType);
			}
		}

		const branchFromParent = (fromId: string, toId: string): BranchType | null => {
			const parent = byId.get(fromId);
			const child = byId.get(toId);
			if (!parent || !child || !child.parentRenderId) return null;
			const render = (parent.renders ?? []).find((item) => item.id === child.parentRenderId);
			return render?.idea?.branchType ?? null;
		};

		// Collect edges: prefer backend links, fall back to tree children for legacy trees.
		const edgeMap = new Map<string, Edge>();
		const keyOf = (from: string, to: string): string => `${from}\u0000${to}`;
		const addEdge = (edge: Edge): void => {
			if (!byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to) return;
			const key = keyOf(edge.from, edge.to);
			const prev = edgeMap.get(key);
			if (!prev) {
				edgeMap.set(key, edge);
				return;
			}
			if (edge.canonical && !prev.canonical) edgeMap.set(key, edge);
			else if (edge.canonical === prev.canonical && !prev.branchType && edge.branchType) {
				edgeMap.set(key, edge);
			}
		};

		if (linkList && linkList.length > 0) {
			for (const link of linkList) {
				addEdge({
					from: link.fromPanelId,
					to: link.toPanelId,
					canonical: !!link.canonical,
					branchType: link.branchType ?? branchFromParent(link.fromPanelId, link.toPanelId)
				});
			}
		} else {
			for (const parent of flat) {
				let childIndex = 0;
				for (const child of parent.children ?? []) {
					if (!byId.has(child.id)) continue;
					addEdge({
						from: parent.id,
						to: child.id,
						canonical: childIndex === 0,
						branchType: branchFromParent(parent.id, child.id)
					});
					childIndex++;
				}
			}
		}
		const edges = [...edgeMap.values()];

		const out = new Map<string, Edge[]>();
		const inc = new Map<string, Edge[]>();
		for (const id of byId.keys()) {
			out.set(id, []);
			inc.set(id, []);
		}
		for (const edge of edges) {
			out.get(edge.from)!.push(edge);
			inc.get(edge.to)!.push(edge);
		}

		// Break cycles for layout purposes: DFS spanning edges form a DAG.
		const color = new Map<string, 0 | 1 | 2>();
		const dagOut = new Map<string, string[]>();
		for (const id of byId.keys()) dagOut.set(id, []);
		const visitDfs = (id: string): void => {
			color.set(id, 1);
			const outgoing = [...(out.get(id) ?? [])].sort(
				(a, b) => Number(b.canonical) - Number(a.canonical)
			);
			for (const edge of outgoing) {
				const targetColor = color.get(edge.to) ?? 0;
				if (targetColor === 1) continue; // back edge closes a cycle
				const list = dagOut.get(id)!;
				if (!list.includes(edge.to)) list.push(edge.to);
				if (targetColor === 0) visitDfs(edge.to);
			}
			color.set(id, 2);
		};
		for (const panel of flat) {
			if ((color.get(panel.id) ?? 0) === 0) visitDfs(panel.id);
		}

		// Longest-path layers on the DAG (left -> right narrative order).
		const indeg = new Map<string, number>();
		for (const id of byId.keys()) indeg.set(id, 0);
		for (const targets of dagOut.values()) {
			for (const to of targets) indeg.set(to, (indeg.get(to) ?? 0) + 1);
		}
		const queue: string[] = flat
			.filter((panel) => (indeg.get(panel.id) ?? 0) === 0)
			.map((panel) => panel.id);
		const layer = new Map<string, number>();
		for (const id of queue) layer.set(id, 0);
		let qi = 0;
		while (qi < queue.length) {
			const id = queue[qi++];
			const baseLayer = layer.get(id) ?? 0;
			for (const to of dagOut.get(id) ?? []) {
				const next = baseLayer + 1;
				if (!layer.has(to) || next > (layer.get(to) ?? 0)) layer.set(to, next);
				const remaining = (indeg.get(to) ?? 1) - 1;
				indeg.set(to, remaining);
				if (remaining === 0) queue.push(to);
			}
		}
		// Safety net for any node Kahn did not reach.
		for (const panel of flat) if (!layer.has(panel.id)) layer.set(panel.id, 0);

		// Topological placement order: parents before children.
		const placedOrder: string[] = [];
		{
			const tmpIndeg = new Map<string, number>();
			for (const id of byId.keys()) tmpIndeg.set(id, 0);
			for (const targets of dagOut.values()) {
				for (const to of targets) tmpIndeg.set(to, (tmpIndeg.get(to) ?? 0) + 1);
			}
			const q = flat
				.filter((panel) => (tmpIndeg.get(panel.id) ?? 0) === 0)
				.map((panel) => panel.id);
			let index = 0;
			while (index < q.length) {
				const id = q[index++];
				placedOrder.push(id);
				for (const to of dagOut.get(id) ?? []) {
					const remaining = (tmpIndeg.get(to) ?? 1) - 1;
					tmpIndeg.set(to, remaining);
					if (remaining === 0) q.push(to);
				}
			}
			for (const panel of flat) if (!placedOrder.includes(panel.id)) placedOrder.push(panel.id);
		}

		const occupied = new Set<string>();
		const cell = (l: number, r: number): string => `${l}:${r}`;
		const isFree = (l: number, r: number): boolean => !occupied.has(cell(l, r));
		const findFreeNear = (l: number, preferred: number): number => {
			if (isFree(l, preferred)) return preferred;
			for (let step = 1; step < 512; step++) {
				if (isFree(l, preferred + step)) return preferred + step;
				if (isFree(l, preferred - step)) return preferred - step;
			}
			return preferred;
		};

		const rowOf = new Map<string, number>();
		const layerOf = new Map<string, number>();
		let nextRootRow = 0;

		for (const id of placedOrder) {
			const l = layer.get(id) ?? 0;
			const incoming = (inc.get(id) ?? []).filter((edge) => rowOf.has(edge.from));
			incoming.sort(
				(a, b) =>
					Number(b.canonical) - Number(a.canonical) ||
					(layer.get(b.from) ?? 0) - (layer.get(a.from) ?? 0)
			);

			let row: number;
			if (incoming.length > 0) {
				const chosen = incoming[0];
				const parentRow = rowOf.get(chosen.from)!;
				if (chosen.canonical) {
					row = findFreeNear(l, parentRow);
				} else {
					const parentOut = out.get(chosen.from) ?? [];
					const altIndex = parentOut
						.filter((edge) => !edge.canonical)
						.findIndex((edge) => edge.to === id);
					const k = Math.max(0, altIndex);
					// Alternate forks alternate below (+1), above (-1), +2, -2...
					const delta = k % 2 === 0 ? 1 + k / 2 : -(1 + (k - 1) / 2);
					row = findFreeNear(l, parentRow + delta);
					// Avoid landing back on the main row when a nearby row is free.
					if (row === parentRow) {
						for (let step = 1; step < 64; step++) {
							const below = parentRow + delta + (delta >= 0 ? step : -step);
							if (isFree(l, below)) {
								row = below;
								break;
							}
							const above = parentRow - delta + (delta >= 0 ? -step : step);
							if (isFree(l, above)) {
								row = above;
								break;
							}
						}
					}
				}
			} else {
				// Root of a component (or a node only reachable through a cycle).
				row = nextRootRow;
				while (!isFree(l, row)) row++;
				if (l === 0) nextRootRow = Math.max(nextRootRow, row + 1);
			}

			if (!isFree(l, row)) row = findFreeNear(l, row);
			occupied.add(cell(l, row));
			rowOf.set(id, row);
			layerOf.set(id, l);
		}

		const nodes: LayoutNode[] = flat.map((panel, index) => {
			const l = layerOf.get(panel.id) ?? 0;
			const r = rowOf.get(panel.id) ?? 0;
			let branch: NodeBranch;
			if (panel.sourceType === 'upload') {
				branch = 'upload';
			} else {
				const fromRender = panel.parentRenderId ? renderBranch.get(panel.parentRenderId) : undefined;
				const fromEdge = (inc.get(panel.id) ?? []).find((edge) => edge.branchType)?.branchType ?? null;
				branch = fromRender ?? fromEdge ?? 'custom';
			}
			return {
				panel,
				index: indexById.get(panel.id) ?? index,
				layer: l,
				row: r,
				x: l * COL_STEP,
				y: r * ROW_STEP,
				branch
			};
		});

		let bounds: Layout['bounds'] = null;
		for (const node of nodes) {
			if (!bounds) {
				bounds = {
					minX: node.x,
					minY: node.y,
					maxX: node.x + NODE_W,
					maxY: node.y + NODE_H
				};
			} else {
				bounds.minX = Math.min(bounds.minX, node.x);
				bounds.minY = Math.min(bounds.minY, node.y);
				bounds.maxX = Math.max(bounds.maxX, node.x + NODE_W);
				bounds.maxY = Math.max(bounds.maxY, node.y + NODE_H);
			}
		}

		return { nodes, edges, bounds };
	}

	const layout = $derived.by(() => buildLayout(roots, links ?? []));
	const nodeById = $derived(new Map(layout.nodes.map((node) => [node.panel.id, node])));

	let viewportEl = $state<HTMLDivElement | null>(null);
	let viewW = $state(0);
	let viewH = $state(0);
	let panX = $state(0);
	let panY = $state(0);
	let zoom = $state(1);
	let dragging = $state(false);
	let dragState: {
		pointerId: number;
		startX: number;
		startY: number;
		panX: number;
		panY: number;
	} | null = null;

	function zoomAt(pointX: number, pointY: number, nextZoom: number): void {
		const z = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
		if (z === zoom) return;
		const worldX = (pointX - panX) / zoom;
		const worldY = (pointY - panY) / zoom;
		panX = pointX - worldX * z;
		panY = pointY - worldY * z;
		zoom = z;
	}

	function zoomBy(factor: number): void {
		zoomAt(viewW / 2, viewH / 2, zoom * factor);
	}

	function fitView(): void {
		const bounds = layout.bounds;
		if (!bounds || viewW <= 0 || viewH <= 0) return;
		const pad = 44;
		const bw = Math.max(bounds.maxX - bounds.minX, 1);
		const bh = Math.max(bounds.maxY - bounds.minY, 1);
		const z = clamp(
			Math.min((viewW - pad * 2) / bw, (viewH - pad * 2) / bh),
			MIN_ZOOM,
			1.15
		);
		zoom = z;
		panX = (viewW - bw * z) / 2 - bounds.minX * z;
		panY = (viewH - bh * z) / 2 - bounds.minY * z;
	}

	function centerOnNode(panelId: string, desiredZoom?: number): void {
		const node = nodeById.get(panelId);
		if (!node || viewW <= 0 || viewH <= 0) return;
		const z = clamp(desiredZoom ?? untrack(() => zoom), MIN_ZOOM, MAX_ZOOM);
		zoom = z;
		panX = viewW / 2 - (node.x + NODE_W / 2) * z;
		panY = viewH / 2 - (node.y + NODE_H / 2) * z;
	}

	// Initial framing + auto-center when the current panel changes.
	let initialized = false;
	let lastCenteredId: string | null | undefined = undefined;
	$effect(() => {
		const current = currentPanelId;
		const nodes = layout.nodes;
		const w = viewW;
		const h = viewH;
		if (nodes.length === 0 || w <= 0 || h <= 0) return;

		if (!initialized) {
			initialized = true;
			lastCenteredId = current;
			if (current && nodeById.has(current)) {
				const initialZoom = w < 520 ? 0.72 : 0.9;
				centerOnNode(current, initialZoom);
			} else {
				fitView();
			}
			return;
		}
		if (current !== lastCenteredId) {
			lastCenteredId = current;
			if (current && nodeById.has(current)) centerOnNode(current);
		}
	});

	// Wheel zoom only while the pointer is over the canvas; non-passive so the page does not scroll.
	$effect(() => {
		const el = viewportEl;
		if (!el) return;
		const onWheel = (event: WheelEvent): void => {
			event.preventDefault();
			const rect = el.getBoundingClientRect();
			const mx = event.clientX - rect.left;
			const my = event.clientY - rect.top;
			const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
			zoomAt(mx, my, untrack(() => zoom) * factor);
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	function onPointerDown(event: PointerEvent): void {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const target = event.target as Element | null;
		if (target?.closest('[data-node]')) return;
		dragState = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			panX,
			panY
		};
		dragging = true;
		try {
			viewportEl?.setPointerCapture(event.pointerId);
		} catch {
			/* pointer capture may be unavailable */
		}
	}

	function onPointerMove(event: PointerEvent): void {
		if (!dragState || event.pointerId !== dragState.pointerId) return;
		panX = dragState.panX + (event.clientX - dragState.startX);
		panY = dragState.panY + (event.clientY - dragState.startY);
	}

	function onPointerEnd(event: PointerEvent): void {
		if (!dragState || event.pointerId !== dragState.pointerId) return;
		try {
			viewportEl?.releasePointerCapture(event.pointerId);
		} catch {
			/* ignore */
		}
		dragState = null;
		dragging = false;
	}

	function focusNodeById(panelId: string): void {
		if (!viewportEl) return;
		const buttons = viewportEl.querySelectorAll<HTMLButtonElement>('[data-node-id]');
		for (const button of buttons) {
			if (button.dataset.nodeId === panelId) {
				button.focus();
				return;
			}
		}
	}

	function moveFocus(node: LayoutNode, direction: 'left' | 'right' | 'up' | 'down'): void {
		let targetId: string | null = null;
		if (direction === 'right') {
			const outgoing = layout.edges
				.filter((edge) => edge.from === node.panel.id)
				.sort((a, b) => Number(b.canonical) - Number(a.canonical));
			targetId = outgoing[0]?.to ?? null;
		} else if (direction === 'left') {
			const incoming = layout.edges
				.filter((edge) => edge.to === node.panel.id)
				.sort((a, b) => Number(b.canonical) - Number(a.canonical));
			targetId = incoming[0]?.from ?? null;
		} else {
			const sign = direction === 'down' ? 1 : -1;
			let best: LayoutNode | null = null;
			let bestScore = Infinity;
			for (const candidate of layout.nodes) {
				if (candidate.panel.id === node.panel.id) continue;
				const dy = candidate.row - node.row;
				if (dy * sign <= 0) continue;
				const score = Math.abs(dy) * 3 + Math.abs(candidate.layer - node.layer);
				if (score < bestScore) {
					bestScore = score;
					best = candidate;
				}
			}
			targetId = best?.panel.id ?? null;
		}
		if (targetId) focusNodeById(targetId);
	}

	function onNodeKeydown(event: KeyboardEvent, node: LayoutNode): void {
		if (event.key === 'ArrowRight') {
			event.preventDefault();
			moveFocus(node, 'right');
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			moveFocus(node, 'left');
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			moveFocus(node, 'up');
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			moveFocus(node, 'down');
		}
	}

	function selectNode(panelId: string): void {
		if (disabled) return;
		onFocus(panelId);
	}

	function nodeTitle(node: LayoutNode): string {
		return panelLabel(node.panel, node.index);
	}

	function nodeBranchLabel(node: LayoutNode): string {
		return node.branch === 'upload' ? 'Starting panel' : branchMeta(node.branch).label;
	}

	function nodeSourceLabel(node: LayoutNode): string {
		return node.panel.sourceType === 'upload' ? 'Uploaded panel' : 'Generated panel';
	}

	interface ScreenEdge {
		key: string;
		d: string;
		stroke: string;
		marker: EdgeColorKey;
		dashed: boolean;
		opacity: number;
		canonical: boolean;
	}

	const screenEdges = $derived.by<ScreenEdge[]>(() => {
		const items: ScreenEdge[] = [];
		for (const edge of layout.edges) {
			const a = nodeById.get(edge.from);
			const b = nodeById.get(edge.to);
			if (!a || !b) continue;
			const sx = panX + (a.x + NODE_W) * zoom;
			const sy = panY + (a.y + NODE_H / 2) * zoom;
			const tx = panX + b.x * zoom;
			const ty = panY + (b.y + NODE_H / 2) * zoom;

			let d: string;
			if (tx > sx + 12) {
				const dx = Math.max(38, (tx - sx) * 0.45);
				d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
			} else {
				// Back edge or overlap (cycle / same column): arc around the cards.
				const lift = (b.row <= a.row ? -1 : 1) * Math.max(70, 60 * zoom);
				const dx = Math.max(60, 52 * zoom);
				d = `M ${sx} ${sy} C ${sx + dx} ${sy + lift}, ${tx - dx} ${ty + lift}, ${tx} ${ty}`;
			}

			let marker: EdgeColorKey;
			let stroke: string;
			if (edge.branchType) {
				marker = edge.branchType;
				stroke = EDGE_COLORS[edge.branchType];
			} else if (edge.canonical) {
				marker = 'ember';
				stroke = EDGE_COLORS.ember;
			} else {
				marker = 'muted';
				stroke = EDGE_COLORS.muted;
			}

			items.push({
				key: `${edge.from}->${edge.to}`,
				d,
				stroke,
				marker,
				dashed: !edge.canonical,
				opacity: edge.canonical ? 0.92 : 0.5,
				canonical: edge.canonical
			});
		}
		return items;
	});

	const gridStyle = $derived(
		`background-color: var(--color-ink); background-image: radial-gradient(rgba(164, 157, 184, 0.24) 1.1px, transparent 1.1px); background-size: ${Math.max(8, 26 * zoom)}px ${Math.max(8, 26 * zoom)}px; background-position: ${panX}px ${panY}px;`
	);
</script>

<div class="branch-canvas card" role="region" aria-label="Story branch canvas">
	{#if layout.nodes.length === 0}
		<div class="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
			<p class="text-sm font-semibold text-cream">The story canvas is empty.</p>
			<p class="max-w-xs text-xs leading-relaxed text-faint">
				Upload a starting panel in the workspace to see its branches laid out here.
			</p>
		</div>
	{:else}
		<div
			bind:this={viewportEl}
			bind:clientWidth={viewW}
			bind:clientHeight={viewH}
			class="viewport"
			class:dragging
			style={gridStyle}
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerEnd}
			onpointercancel={onPointerEnd}
			onlostpointercapture={onPointerEnd}
		>
			<div
				class="world"
				role="tree"
				aria-label="Story panels. Use arrow keys to move between panels."
				style={`transform: translate(${panX}px, ${panY}px) scale(${zoom});`}
			>
				{#each layout.nodes as node (node.panel.id)}
					{@const active = node.panel.id === currentPanelId}
					{@const accent = BRANCH_COLORS[node.branch]}
					<button
						type="button"
						role="treeitem"
						data-node
						data-node-id={node.panel.id}
						class="node-btn group"
						class:current={active}
						disabled={disabled}
						aria-selected={active ? 'true' : 'false'}
						aria-current={active ? 'true' : undefined}
						aria-level={node.layer + 1}
						aria-label={`${nodeTitle(node)} — ${nodeBranchLabel(node)}, ${nodeSourceLabel(node)}${active ? ' (current panel)' : ''}`}
						style={`left: ${node.x}px; top: ${node.y}px; width: ${NODE_W}px; height: ${NODE_H}px; --node-accent: ${accent};`}
						onclick={() => selectNode(node.panel.id)}
						onkeydown={(event) => onNodeKeydown(event, node)}
					>
						<span class="node-thumb">
							<img src={node.panel.imageUrl} alt="" draggable="false" loading="lazy" />
						</span>
						<span class="node-meta">
							<span class="node-branch">{nodeBranchLabel(node)}</span>
							<span class="node-source">{node.panel.sourceType === 'upload' ? 'Upload' : 'Gen'}</span>
						</span>
						<span class="node-tip" aria-hidden="true">
							<span class="node-tip-title">{nodeTitle(node)}</span>
							<span class="node-tip-sub">{nodeBranchLabel(node)} · {nodeSourceLabel(node)}</span>
						</span>
					</button>
				{/each}
			</div>

			<svg class="edge-layer" width={viewW} height={viewH} aria-hidden="true">
				<defs>
					{#each MARKER_COLORS as [key, color] (key)}
						<marker
							id={`bc-arrow-${key}`}
							viewBox="0 0 8 8"
							markerWidth="9"
							markerHeight="9"
							refX="6.6"
							refY="4"
							orient="auto-start-reverse"
							markerUnits="userSpaceOnUse"
						>
							<path d="M 0 0.8 L 7.4 4 L 0 7.2 z" fill={color} />
						</marker>
					{/each}
				</defs>
				{#each screenEdges as edge (edge.key)}
					<path
						d={edge.d}
						fill="none"
						stroke={edge.stroke}
						stroke-width={edge.canonical ? 2 : 1.5}
						stroke-dasharray={edge.dashed ? '5 5' : undefined}
						stroke-linecap="round"
						opacity={edge.opacity}
						marker-end={`url(#bc-arrow-${edge.marker})`}
					/>
				{/each}
			</svg>
		</div>

		<div class="toolbar" role="toolbar" aria-label="Canvas controls">
			<button
				type="button"
				class="tool-btn"
				onclick={() => zoomBy(1 / 1.2)}
				disabled={zoom <= MIN_ZOOM + 0.001}
				aria-label="Zoom out">−</button
			>
			<span class="zoom-readout" aria-live="polite">{Math.round(zoom * 100)}%</span>
			<button
				type="button"
				class="tool-btn"
				onclick={() => zoomBy(1.2)}
				disabled={zoom >= MAX_ZOOM - 0.001}
				aria-label="Zoom in">+</button
			>
			<span class="tool-sep" aria-hidden="true"></span>
			<button type="button" class="tool-btn tool-fit" onclick={fitView} aria-label="Fit canvas to view"
				>Fit</button
			>
		</div>

		<p class="canvas-hint" aria-hidden="true">Drag to pan · Scroll to zoom</p>
	{/if}
</div>

<style>
	.branch-canvas {
		position: relative;
		height: clamp(420px, 56vh, 500px);
		overflow: hidden;
		background: var(--color-ink);
		user-select: none;
		-webkit-user-select: none;
	}

	.viewport {
		position: absolute;
		inset: 0;
		overflow: hidden;
		touch-action: none;
		cursor: grab;
	}

	.viewport.dragging {
		cursor: grabbing;
	}

	.world {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		will-change: transform;
	}

	.edge-layer {
		position: absolute;
		inset: 0;
		pointer-events: none;
		overflow: visible;
	}

	.node-btn {
		position: absolute;
		display: flex;
		flex-direction: column;
		padding: 0;
		border: 1px solid var(--color-line);
		border-radius: 0.9rem;
		background: var(--color-surface);
		box-shadow: 0 10px 26px -18px rgba(0, 0, 0, 0.95);
		text-align: left;
		overflow: visible;
		transition:
			border-color 140ms ease,
			box-shadow 140ms ease,
			transform 140ms ease;
	}

	.node-btn:hover:not(:disabled) {
		border-color: var(--node-accent, var(--color-ember));
		transform: translateY(-2px);
	}

	.node-btn:disabled {
		cursor: default;
		opacity: 0.86;
	}

	.node-btn.current {
		border-color: var(--color-ember);
		box-shadow:
			0 0 0 2px var(--color-ember),
			0 0 26px -6px rgba(255, 138, 76, 0.55);
	}

	.node-thumb {
		display: block;
		height: 110px;
		width: 100%;
		flex-shrink: 0;
		overflow: hidden;
		border-radius: calc(0.9rem - 1px) calc(0.9rem - 1px) 0 0;
		background: var(--color-ink-2);
	}

	.node-thumb img {
		display: block;
		height: 100%;
		width: 100%;
		object-fit: cover;
		user-select: none;
		pointer-events: none;
	}

	.node-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		flex: 1;
		padding: 0.4rem 0.55rem;
		min-width: 0;
	}

	.node-branch {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--node-accent, var(--color-ember));
		font-size: 0.66rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.node-source {
		flex-shrink: 0;
		border: 1px solid var(--color-line);
		border-radius: 999px;
		padding: 0.08rem 0.32rem;
		color: var(--color-faint);
		font-size: 0.55rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.node-tip {
		position: absolute;
		left: 50%;
		bottom: calc(100% + 8px);
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: max-content;
		max-width: 230px;
		padding: 0.45rem 0.6rem;
		border: 1px solid var(--color-line);
		border-radius: 0.65rem;
		background: var(--color-ink);
		box-shadow: 0 12px 30px -12px rgba(0, 0, 0, 0.95);
		opacity: 0;
		pointer-events: none;
		transform: translate(-50%, 4px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.node-tip-title {
		color: var(--color-cream);
		font-size: 0.72rem;
		font-weight: 650;
		line-height: 1.25;
	}

	.node-tip-sub {
		color: var(--color-faint);
		font-size: 0.62rem;
		line-height: 1.25;
	}

	.node-btn:hover .node-tip,
	.node-btn:focus-visible .node-tip {
		opacity: 1;
		transform: translate(-50%, 0);
	}

	.toolbar {
		position: absolute;
		top: 0.7rem;
		right: 0.7rem;
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.1rem;
		padding: 0.2rem;
		border: 1px solid var(--color-line);
		border-radius: 999px;
		background: rgba(12, 10, 19, 0.82);
		backdrop-filter: blur(8px);
	}

	.tool-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.75rem;
		height: 1.75rem;
		padding: 0 0.4rem;
		border: 1px solid transparent;
		border-radius: 999px;
		background: transparent;
		color: var(--color-cream);
		font-size: 0.78rem;
		font-weight: 650;
		line-height: 1;
	}

	.tool-btn:hover:not(:disabled) {
		border-color: rgba(255, 138, 76, 0.65);
		color: var(--color-ember);
	}

	.tool-btn:disabled {
		opacity: 0.38;
	}

	.tool-fit {
		padding: 0 0.55rem;
		font-size: 0.7rem;
	}

	.tool-sep {
		width: 1px;
		height: 1rem;
		margin: 0 0.15rem;
		background: var(--color-line);
	}

	.zoom-readout {
		min-width: 2.6rem;
		text-align: center;
		color: var(--color-muted);
		font-size: 0.68rem;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}

	.canvas-hint {
		position: absolute;
		left: 0.7rem;
		bottom: 0.7rem;
		z-index: 10;
		pointer-events: none;
		border: 1px solid var(--color-line-soft);
		border-radius: 999px;
		background: rgba(12, 10, 19, 0.78);
		padding: 0.22rem 0.6rem;
		color: var(--color-faint);
		font-size: 0.64rem;
		white-space: nowrap;
		backdrop-filter: blur(6px);
	}

	@media (max-width: 420px) {
		.branch-canvas {
			height: 420px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.node-btn,
		.node-tip {
			transition: none;
		}
		.node-btn:hover:not(:disabled) {
			transform: none;
		}
	}
</style>
