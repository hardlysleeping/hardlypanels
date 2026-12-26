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
		projectId: string;
		pathIds: string[];
		selectedId: string;
		roots: TreePanel[];
		links: PanelLink[];
		currentPanelId: string | null;
		disabled?: boolean;
		viewKey?: string;
		onFocus: (panelId: string) => void;
	}

	let { projectId, pathIds, selectedId, roots, links, currentPanelId, disabled = false, viewKey, onFocus }: Props = $props();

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

	const NODE_W = 212;
	const NODE_H = 202;
	const COL_STEP = 300;
	const ROW_STEP = 258;
	const MIN_ZOOM = 0.04;
	const MAX_ZOOM = 2.4;

	const BRANCH_COLORS: Record<NodeBranch, string> = {
		natural: '#3ecf9a',
		drama: '#ff7a45',
		twist: '#b08cff',
		action: '#ffd166',
		mystery: '#4cc9f0',
		comedy: '#ff8fb1',
		custom: '#ff8a4c',
		upload: '#a49db8'
	};

	const EDGE_COLORS = {
		natural: '#3ecf9a',
		drama: '#ff7a45',
		twist: '#b08cff',
		action: '#ffd166',
		mystery: '#4cc9f0',
		comedy: '#ff8fb1',
		custom: '#ff8a4c',
		ember: '#ff8a4c',
		muted: '#756e8d'
	} as const;

	type EdgeColorKey = keyof typeof EDGE_COLORS;
	const MARKER_COLORS: Array<[EdgeColorKey, string]> = (
		Object.keys(EDGE_COLORS) as EdgeColorKey[]
	).map((key) => [key, EDGE_COLORS[key]]);

	const LEGEND_BRANCHES: Array<{ key: string; label: string; color: string }> = [
		{ key: 'natural', label: 'Natural', color: BRANCH_COLORS.natural },
		{ key: 'drama', label: 'Drama', color: BRANCH_COLORS.drama },
		{ key: 'twist', label: 'Twist', color: BRANCH_COLORS.twist },
		{ key: 'action', label: 'Action', color: BRANCH_COLORS.action },
		{ key: 'mystery', label: 'Mystery', color: BRANCH_COLORS.mystery },
		{ key: 'comedy', label: 'Comedy', color: BRANCH_COLORS.comedy },
		{ key: 'custom', label: 'Custom', color: BRANCH_COLORS.custom }
	];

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

	const pathSet = $derived(new Set(pathIds));
	const nextOnPath = $derived(new Map(pathIds.map((id,i)=>[id,pathIds[i+1]])));
	const layout = $derived.by(() => buildLayout(roots, links.map(link=>({
		...link, canonical: nextOnPath.get(link.fromPanelId)===link.toPanelId
	}))));
	const mapBounds = $derived(layout.bounds);
	const nodeById = $derived(new Map(layout.nodes.map((node) => [node.panel.id, node])));

	const displayNodes = $derived(
		layout.nodes.map((node) => {
			const active = node.panel.id === currentPanelId;
			const branchLabel = node.branch === 'upload' ? 'Starting panel' : branchMeta(node.branch).label;
			return {
				node,
				id: node.panel.id,
				active,
				accent: BRANCH_COLORS[node.branch],
				title: panelLabel(node.panel, node.index),
				branchLabel,
				branchShort: node.panel.sourceType === 'upload' ? 'Upload' : 'Gen',
				sourceLabel: node.panel.sourceType === 'upload' ? 'Uploaded panel' : 'Generated panel'
			};
		})
	);

	let viewportEl = $state<HTMLDivElement | null>(null);
	let viewW = $state(0);
	let viewH = $state(0);
	let panX = $state(0);
	let panY = $state(0);
	let zoom = $state(1);
	let dragging = $state(false);

	const pointers = new Map<number, { x: number; y: number }>();
	let dragState: {
		pointerId: number;
		startX: number;
		startY: number;
		panX: number;
		panY: number;
	} | null = null;
	let pinchState: {
		startDist: number;
		startZoom: number;
		startMidX: number;
		startMidY: number;
		startPanX: number;
		startPanY: number;
	} | null = null;

	function localPoint(event: PointerEvent): { x: number; y: number } {
		const rect = viewportEl?.getBoundingClientRect();
		return {
			x: event.clientX - (rect?.left ?? 0),
			y: event.clientY - (rect?.top ?? 0)
		};
	}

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
		const pad = viewW < 480 ? 18 : 38;
		const top = 74;
		const bottom = viewW < 760 ? 56 : 106;
		const bw = Math.max(bounds.maxX - bounds.minX, 1);
		const bh = Math.max(bounds.maxY - bounds.minY, 1);
		const z = clamp(
			Math.min((viewW - pad * 2) / bw, (viewH - top - bottom) / bh),
			MIN_ZOOM,
			1.15
		);
		zoom = z;
		panX = (viewW - bw * z) / 2 - bounds.minX * z;
		panY = (viewH + top - bottom - bh * z) / 2 - bounds.minY * z;
	}

	function centerOnNode(panelId: string, desiredZoom?: number): void {
		const node = nodeById.get(panelId);
		if (!node || viewW <= 0 || viewH <= 0) return;
		const z = clamp(desiredZoom ?? untrack(() => zoom), MIN_ZOOM, MAX_ZOOM);
		zoom = z;
		panX = viewW / 2 - (node.x + NODE_W / 2) * z;
		panY = viewH / 2 - (node.y + NODE_H / 2) * z;
	}

	function resetView(): void {
		if (currentPanelId && nodeById.has(currentPanelId)) {
			centerOnNode(currentPanelId, 1);
		} else {
			fitView();
		}
	}

	// Keep the viewport in session memory, including when switching to list view.
	const storageKey = $derived('canvas:' + (viewKey ?? projectId));
	$effect(()=>{
		const key = storageKey;
		return ()=>{
			if (!initialized) return;
			try { sessionStorage.setItem(key,JSON.stringify({panX,panY,zoom,currentPanelId})); } catch { /* storage disabled */ }
		};
	});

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
			try {
				const saved=JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
				if (saved && saved.currentPanelId===current && [saved.panX,saved.panY,saved.zoom].every(Number.isFinite)) {
					panX=saved.panX; panY=saved.panY; zoom=clamp(saved.zoom,MIN_ZOOM,MAX_ZOOM);
					return;
				}
			} catch { /* use initial framing */ }
			if (current && nodeById.has(current)) {
				const initialZoom = w < 520 ? 0.78 : 0.92;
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
		const point = localPoint(event);
		pointers.set(event.pointerId, point);
		try {
			viewportEl?.setPointerCapture(event.pointerId);
		} catch {
			/* pointer capture may be unavailable */
		}
		if (pointers.size === 1) {
			pinchState = null;
			dragState = {
				pointerId: event.pointerId,
				startX: point.x,
				startY: point.y,
				panX,
				panY
			};
			dragging = true;
		} else if (pointers.size === 2) {
			const [a, b] = [...pointers.values()];
			const midX = (a.x + b.x) / 2;
			const midY = (a.y + b.y) / 2;
			pinchState = {
				startDist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
				startZoom: zoom,
				startMidX: midX,
				startMidY: midY,
				startPanX: panX,
				startPanY: panY
			};
			dragState = null;
			dragging = true;
		}
	}

	function onPointerMove(event: PointerEvent): void {
		if (!pointers.has(event.pointerId)) return;
		const point = localPoint(event);
		pointers.set(event.pointerId, point);

		if (pinchState && pointers.size >= 2) {
			const [a, b] = [...pointers.values()];
			const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
			const midX = (a.x + b.x) / 2;
			const midY = (a.y + b.y) / 2;
			const nextZoom = clamp(pinchState.startZoom * (dist / pinchState.startDist), MIN_ZOOM, MAX_ZOOM);
			const worldMidX = (pinchState.startMidX - pinchState.startPanX) / pinchState.startZoom;
			const worldMidY = (pinchState.startMidY - pinchState.startPanY) / pinchState.startZoom;
			zoom = nextZoom;
			panX = midX - worldMidX * nextZoom;
			panY = midY - worldMidY * nextZoom;
			return;
		}

		if (!dragState || event.pointerId !== dragState.pointerId) return;
		panX = dragState.panX + (point.x - dragState.startX);
		panY = dragState.panY + (point.y - dragState.startY);
	}

	function onPointerEnd(event: PointerEvent): void {
		if (!pointers.delete(event.pointerId)) return;
		try {
			viewportEl?.releasePointerCapture(event.pointerId);
		} catch {
			/* ignore */
		}
		if (pointers.size < 2) pinchState = null;
		if (pointers.size === 0) {
			dragState = null;
			dragging = false;
		} else if (pointers.size === 1) {
			const [id, point] = [...pointers.entries()][0];
			dragState = {
				pointerId: id,
				startX: point.x,
				startY: point.y,
				panX,
				panY
			};
		} else {
			dragState = null;
		}
	}

	function focusNodeById(panelId: string): void {
		if (!viewportEl) return;
		const buttons = viewportEl.querySelectorAll<HTMLButtonElement>('[data-node-id]');
		for (const button of buttons) {
			if (button.dataset.nodeId === panelId) {
				centerOnNode(panelId);
				button.focus({preventScroll:true});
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

	function onViewportKeydown(event: KeyboardEvent): void {
		if ((event.target as Element | null)?.closest('[data-node]')) return;
		const step = event.shiftKey ? 140 : 52;
		switch (event.key) {
			case 'ArrowLeft':
				panX += step;
				break;
			case 'ArrowRight':
				panX -= step;
				break;
			case 'ArrowUp':
				panY += step;
				break;
			case 'ArrowDown':
				panY -= step;
				break;
			case '+':
			case '=':
				zoomBy(1.2);
				break;
			case '-':
			case '_':
				zoomBy(1 / 1.2);
				break;
			case '0':
				resetView();
				break;
			case 'f':
			case 'F':
				fitView();
				break;
			default:
				return;
		}
		event.preventDefault();
	}

	function selectNode(panelId: string): void {
		if (disabled) return;
		onFocus(panelId);
	}

	interface ScreenEdge {
		key: string;
		d: string;
		stroke: string;
		marker: EdgeColorKey;
		dashed: boolean;
		opacity: number;
		width: number;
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
			if (edge.canonical) {
				marker = 'ember';
				stroke = EDGE_COLORS.ember;
			} else {
				marker = 'muted';
				stroke = EDGE_COLORS.muted;
			}

			const touchesCurrent =
				!!currentPanelId && (edge.from === currentPanelId || edge.to === currentPanelId);
			const baseOpacity = edge.canonical ? 0.92 : 0.5;
			items.push({
				key: `${edge.from}->${edge.to}`,
				d,
				stroke,
				marker,
				dashed: !edge.canonical,
				opacity: touchesCurrent ? Math.min(1, baseOpacity + 0.16) : baseOpacity,
				width: edge.canonical ? 3.5 : 1.5,
				canonical: edge.canonical
			});
		}
		return items;
	});

	const gridSize = $derived(Math.max(12, Math.min(64, 26 * zoom)));
	const gridStyle = $derived(
		`background-color: var(--color-ink); background-image: radial-gradient(rgba(164, 157, 184, 0.2) 1px, transparent 1px); background-size: ${gridSize}px ${gridSize}px; background-position: ${panX}px ${panY}px;`
	);
</script>

<div class="branch-canvas card" role="region" aria-label="Story branch canvas">
	{#if layout.nodes.length === 0}
		<div class="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
			<span class="grid h-11 w-11 place-items-center rounded-full border border-line bg-surface-2 text-lg text-faint" aria-hidden="true">⌘</span>
			<p class="text-sm font-semibold text-cream">The story canvas is empty.</p>
			<p class="max-w-xs text-xs leading-relaxed text-faint">
				Upload a starting panel in the workspace to see its branches laid out here.
			</p>
		</div>
	{:else}
		<p id="bc-canvas-help" class="sr-only">
			Press arrow keys on the canvas to pan. Press plus or minus to zoom, F to fit, and 0 to reset
			the view. Tab into a panel card and use arrow keys to move between panels.
		</p>
		<div
			bind:this={viewportEl}
			bind:clientWidth={viewW}
			bind:clientHeight={viewH}
			class="viewport {dragging ? 'dragging' : ''}"
			style={gridStyle}
			tabindex="0"
			role="tree"
			aria-label="Canvas viewport — drag or pinch to pan and zoom"
			aria-describedby="bc-canvas-help"
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerEnd}
			onpointercancel={onPointerEnd}
			onlostpointercapture={onPointerEnd}
			onkeydown={onViewportKeydown}
		>
			<div
				class="world"
				role="presentation"
				style={`transform: translate(${panX}px, ${panY}px) scale(${zoom});`}
			>
				{#each displayNodes as item (item.id)}
					<button
						type="button"
						role="treeitem"
						data-node
						data-node-id={item.id}
						class={['node-btn group',{preview:selectedId===item.id,alternate:!pathSet.has(item.id),current:item.active}]}
						disabled={disabled}
						aria-selected={selectedId===item.id ? 'true' : 'false'}
						aria-current={item.active ? 'true' : undefined}
						aria-level={item.node.layer + 1}
						aria-label={`${item.title} — ${item.branchLabel}, ${item.sourceLabel}${item.active ? ' (current panel)' : ''}`}
						style={`left: ${item.node.x}px; top: ${item.node.y}px; width: ${NODE_W}px; height: ${NODE_H}px; --node-accent: ${item.accent};`}
						onclick={() => selectNode(item.id)}
						onkeydown={(event) => onNodeKeydown(event, item.node)}
					>
						<span class="node-thumb">
							<img src={item.node.panel.imageUrl} alt="" draggable="false" loading="lazy" />
						</span>
						{#if item.active}
							<span class="node-current" aria-hidden="true">Current</span>
						{/if}
						<span class="node-title">{item.title}</span>
						<span class="node-meta">
							<span class="node-branch">{item.branchLabel}</span>
							<span class="node-source">{item.branchShort}</span>
						</span>
						<span class="node-tip" aria-hidden="true">
							<span class="node-tip-title">{item.title}</span>
							<span class="node-tip-sub">{item.branchLabel} · {item.sourceLabel}</span>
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
						stroke-width={edge.width}
						stroke-dasharray={edge.dashed ? '5 5' : undefined}
						stroke-linecap="round"
						opacity={edge.opacity}
						marker-end={`url(#bc-arrow-${edge.marker})`}
					/>
				{/each}
			</svg>
		</div>

		{#if mapBounds && layout.nodes.length>3}
			<svg class="mini" viewBox={`${mapBounds.minX-25} ${mapBounds.minY-25} ${mapBounds.maxX-mapBounds.minX+50} ${mapBounds.maxY-mapBounds.minY+50}`} aria-hidden="true">
				{#each layout.nodes as n (n.panel.id)}
					<rect x={n.x} y={n.y} width={NODE_W} height={NODE_H} rx="14" fill={pathSet.has(n.panel.id)?'#ff8a4c':'#756e8d'}/>
				{/each}
				<rect x={-panX/zoom} y={-panY/zoom} width={viewW/zoom} height={viewH/zoom} fill="#ffffff18" stroke="white" vector-effect="non-scaling-stroke"/>
			</svg>
		{/if}
		<div class="legend" aria-hidden="true">
			<span class="legend-item">
				<svg width="18" height="8" viewBox="0 0 18 8"><path d="M1 4h15" stroke="#ff8a4c" stroke-width="2.2" stroke-linecap="round" /></svg>
				Reader path
			</span>
			<span class="legend-item">
				<svg width="18" height="8" viewBox="0 0 18 8"><path d="M1 4h15" stroke="#9a93ae" stroke-width="1.8" stroke-dasharray="4 4" stroke-linecap="round" /></svg>
				Alternate
			</span>
			<span class="legend-sep" aria-hidden="true"></span>
			{#each LEGEND_BRANCHES as branch (branch.key)}
				<span class="legend-item">
					<span class="legend-dot" style={`background: ${branch.color}`}></span>
					{branch.label}
				</span>
			{/each}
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
			<button type="button" class="tool-btn tool-fit" onclick={fitView} aria-label="Fit canvas to view">Fit</button>
			<button type="button" class="tool-btn tool-fit" onclick={resetView} aria-label="Reset view to current panel">Reset</button>
		</div>

		<p class="canvas-hint" aria-hidden="true">Drag to pan · Pinch or scroll to zoom</p>
	{/if}
</div>

<style>
	.branch-canvas {
		position: relative;
		height: 100%;border-radius:0;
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
		outline-offset: -3px;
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
		z-index: 1;
	}

	.edge-layer {
		position: absolute;
		inset: 0;
		pointer-events: none;
		overflow: visible;
		z-index: 0;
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

	.node-btn::before {
		content: '';
		position: absolute;
		inset: 0 0 auto 0;
		z-index: 2;
		height: 3px;
		border-radius: 0.9rem 0.9rem 0 0;
		background: var(--node-accent, var(--color-ember));
		opacity: 0.85;
	}

	.node-btn:hover:not(:disabled) {
		border-color: var(--node-accent, var(--color-ember));
		transform: translateY(-2px);
	}

	.node-btn:disabled {
		cursor: default;
		opacity: 0.86;
	}

	.node-title {display:block;width:100%;padding:.35rem .55rem 0;font-weight:650;font-size:.84rem;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
	.node-btn.alternate:not(.preview):not(:hover):not(:focus-visible){opacity:.67}
	.node-btn.preview {outline:2px solid var(--color-cream);outline-offset:5px}
	.node-btn.current {
		border-color: var(--color-ember);
		box-shadow:
			0 0 0 2px var(--color-ember),
			0 0 30px -6px rgba(255, 138, 76, 0.6);
	}

	.node-thumb {
		display: block;
		height: 142px;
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
		object-fit: contain;
		object-position: center;
		user-select: none;
		pointer-events: none;
	}

	.node-current {
		position: absolute;
		left: 0.4rem;
		top: 0.45rem;
		z-index: 3;
		border-radius: 999px;
		border: 1px solid rgba(255, 138, 76, 0.7);
		background: rgba(12, 10, 19, 0.86);
		padding: 0.1rem 0.42rem;
		color: var(--color-ember);
		font-size: 0.55rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		backdrop-filter: blur(4px);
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
		top: 0.65rem;
		right: 0.65rem;
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.1rem;
		padding: 0.2rem;
		border: 1px solid var(--color-line);
		border-radius: 999px;
		background: rgba(12, 10, 19, 0.86);
		backdrop-filter: blur(8px);
	}

	.tool-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.85rem;
		height: 1.85rem;
		padding: 0 0.45rem;
		border: 1px solid transparent;
		border-radius: 999px;
		background: transparent;
		color: var(--color-cream);
		font-size: 0.8rem;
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
		font-size: 0.68rem;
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

	.mini {position:absolute;right:1rem;bottom:1rem;width:148px;height:92px;background:#100e19e8;border:1px solid var(--color-line);border-radius:.5rem;pointer-events:none;z-index:8}
	@media (max-width:960px){.mini,.canvas-hint,.legend .legend-item:nth-child(n+4),.legend-sep{display:none!important}.legend{bottom:.7rem!important}}
	.legend {
		position: absolute;
		left: 0.65rem;
		bottom: 2.55rem;
		z-index: 10;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.18rem 0.55rem;
		max-width: calc(100% - 185px);
		pointer-events: none;
		border: 1px solid var(--color-line-soft);
		border-radius: 0.7rem;
		background: rgba(12, 10, 19, 0.82);
		padding: 0.28rem 0.55rem;
		color: var(--color-muted);
		font-size: 0.6rem;
		font-weight: 650;
		letter-spacing: 0.02em;
		backdrop-filter: blur(6px);
	}

	.legend-item {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		white-space: nowrap;
	}

	.legend-dot {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 999px;
	}

	.legend-sep {
		width: 1px;
		height: 0.7rem;
		background: var(--color-line);
	}

	.canvas-hint {
		position: absolute;
		left: 0.65rem;
		bottom: 0.65rem;
		z-index: 10;
		pointer-events: none;
		border: 1px solid var(--color-line-soft);
		border-radius: 999px;
		background: rgba(12, 10, 19, 0.82);
		padding: 0.22rem 0.6rem;
		color: var(--color-faint);
		font-size: 0.63rem;
		white-space: nowrap;
		backdrop-filter: blur(6px);
	}

	@media (max-width: 420px) {
		.branch-canvas {
			height: 100%;
		}
		.toolbar {
			left: 0.65rem;
			right: 0.65rem;
			justify-content: center;
		}
		.canvas-hint {
			font-size: 0.58rem;
		}
	}

	@media (pointer: coarse) {
		.tool-btn {
			min-width: 2.75rem;
			height: 2.75rem;
		}
		.tool-fit {
			font-size: 0.72rem;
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
