<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { ProjectTree, TreePanel } from '@hardlypanels/shared';
	import { api, buildStorySteps, errorMessage, branchLabel, resolveStoryPath } from '#lib';
	import { fetchTree, getCachedTree } from '#lib/cache.js';
	import { clearStoryPath, pathState } from '#lib/pathState.svelte.js';
	import BranchCanvas from '#lib/components/BranchCanvas.svelte';
	import BranchTree from '#lib/components/BranchTree.svelte';
	import PanelArt from '#lib/components/PanelArt.svelte';
	import PathPicker from '#lib/components/PathPicker.svelte';

	const id = $derived(page.params.id ?? '');
	let tree = $state<ProjectTree>();
	let selected = $state('');
	let pinned = $state('');
	let collapsed = $state<string[]>([]);
	let list = $state(false);
	let busy = $state(false);
	let error = $state('');

	const storedIds = $derived(pathState.selected[id] ?? null);
	const activePath = $derived(tree ? resolveStoryPath(tree, storedIds) : null);
	const pathIds = $derived(activePath?.panelIds ?? tree?.breadcrumb.map((c) => c.id) ?? []);
	const steps = $derived(buildStorySteps(tree?.roots ?? [], pathIds));
	const focus = $derived(steps.find((s) => s.panel.id === selected));

	// Keep the Canvas preview on the end of the chosen path when the path changes.
	let syncedPathId = '';
	$effect(() => {
		const path = activePath;
		if (!path || path.id === syncedPathId) return;
		syncedPathId = path.id;
		const end = path.panelIds[path.panelIds.length - 1];
		if (end) selected = end;
	});
	const compare = $derived(steps.find((s) => s.panel.id === pinned));
	function prune(nodes: TreePanel[]): TreePanel[] {
		return nodes.map((n) => ({ ...n, children: collapsed.includes(n.id) ? [] : prune(n.children) }));
	}
	const roots = $derived(prune(tree?.roots ?? []));
	$effect(() => {
		const project = id;
		let stale = false;
		const cached = getCachedTree(project);
		tree = cached ?? undefined;
		selected = cached?.currentPanelId ?? '';
		error = '';
		collapsed = [];
		pinned = '';
		void fetchTree(project)
			.then((result) => {
				if (stale) return;
				tree = result;
				if (!selected) selected = result.currentPanelId ?? '';
			})
			.catch((err) => {
				if (!stale && !tree) error = errorMessage(err);
			});
		return () => {
			stale = true;
		};
	});
	async function proceed(before = false) {
		if (!tree || !focus || busy) return;
		busy = true;
		error = '';
		try {
			if (selected !== tree.currentPanelId) {
				const onActivePath = pathIds.includes(selected);
				if (!onActivePath) clearStoryPath(id);
				await api.setCurrentPanel(id, selected);
				tree = await fetchTree(id);
			}
			await goto('/p/' + id + (before ? '?direction=before' : ''));
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{tree?.project.title ?? 'Story'} · Canvas · HardlyPanels</title></svelte:head>
<div class="flex min-h-0 flex-1 flex-col">
	<main class="board">
		<div class="flex items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
			<h1 class="display text-2xl leading-none text-ember">Canvas</h1>
			<span class="hidden min-w-0 truncate text-xs text-muted sm:block">Pan, zoom, compare and branch</span>
			<button class="btn btn-sm ml-auto" onclick={() => (list = !list)}>{list ? 'Map' : 'List'}</button>
		</div>
		{#if error}<p role="alert" class="notice notice-error m-3">{error}</p>{/if}
		{#if tree}
			<div class="body">
				<section class="map" aria-label="Explore branches">
					{#if list}
						<div class="h-full overflow-auto p-5">
							<BranchTree
								{roots}
								currentPanelId={tree.currentPanelId}
								disabled={busy}
								onFocus={(value) => (selected = value)}
							/>
						</div>
					{:else}
						<BranchCanvas
							{roots}
							links={tree.links}
							currentPanelId={tree.currentPanelId}
							disabled={busy}
							{pathIds}
							selectedId={selected}
							projectId={id}
							onFocus={(value) => (selected = value)}
						/>
					{/if}
				</section>
				<aside class="border-line bg-surface p-4">
					<div class="path-panel">
						<PathPicker projectId={id} {tree} compact />
					</div>
					{#if focus}
						<div class="mt-4 border-t border-line-soft pt-4">
							<div class="flex items-center justify-between gap-2">
								<p class="eyebrow">
									{focus.panel.id === tree.currentPanelId
										? 'Current panel'
										: focus.onPath
											? 'Reader path'
											: 'Alternate branch'}
								</p>
								<span class="chip">{steps.length} panels</span>
							</div>
							<div class="comparison">
								{#each compare && compare !== focus ? [compare, focus] : [focus] as step (step.panel.id)}
									<figure>
										<PanelArt panel={step.panel} alt={step.title} limit="32dvh" />
										<p class="mt-2 text-xs text-muted">
											{branchLabel(step.branch)} · {step === compare ? 'Pinned' : 'Preview'}
										</p>
										<h2 class="font-semibold">{step.title}</h2>
										<p class="mt-1 text-sm text-muted">{step.description}</p>
									</figure>
								{/each}
							</div>
							<div class="flex flex-wrap gap-2">
								<button class="btn btn-sm" onclick={() => (pinned = pinned ? '' : selected)}>
									{pinned ? 'Clear comparison' : 'Pin to compare'}
								</button>
								{#if focus.panel.children.length}
									<button
										class="btn btn-sm"
										onclick={() =>
											(collapsed = collapsed.includes(selected)
												? collapsed.filter((v) => v !== selected)
												: [...collapsed, selected])}
									>
										{collapsed.includes(selected) ? 'Expand' : 'Collapse'} branch
									</button>
								{/if}
								{#if collapsed.length}<button class="btn btn-sm" onclick={() => (collapsed = [])}>
										Expand all
									</button>{/if}
							</div>
							{#if pinned && compare === focus}<p class="mt-2 text-sm text-muted">
									Select another panel to compare.
								</p>{/if}
							<div class="mt-4 flex flex-wrap gap-2">
								<button class="btn btn-primary grow" disabled={busy} onclick={() => proceed()}>
									Continue here
								</button>
								<button class="btn grow" disabled={busy} onclick={() => proceed(true)}>Insert before</button>
							</div>
							<p class="mt-2 text-xs text-muted">Preview freely. Continue or insert to switch the Reader path.</p>
						</div>
					{/if}
				</aside>
			</div>
		{:else if !error}<p class="p-5 text-muted">Loading story…</p>{/if}
	</main>
</div>

<style>
	.board {
		min-height: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.body {
		display: flex;
		min-height: 0;
		flex: 1;
	}
	.map {
		flex: 1;
		min-width: 0;
		min-height: 0;
	}
	aside {
		width: clamp(330px, 30vw, 520px);
		overflow: auto;
		border-left-width: 1px;
	}
	.comparison {
		display: flex;
		gap: 0.75rem;
		margin: 1rem 0;
	}
	figure {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	@media (max-width: 760px) {
		.body {
			flex-direction: column;
		}
		aside {
			width: 100%;
			max-height: 48dvh;
			border-left: 0;
			border-top-width: 1px;
		}
		.comparison {
			margin: 0.6rem 0;
		}
		figure :global(.art) {
			max-height: 14dvh !important;
		}
	}
</style>
