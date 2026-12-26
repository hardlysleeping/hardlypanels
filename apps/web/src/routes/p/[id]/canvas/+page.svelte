<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { ProjectTree, TreePanel } from '@hardlypanels/shared';
	import { api, buildStorySteps, errorMessage, branchLabel } from '#lib';
	import BranchCanvas from '#lib/components/BranchCanvas.svelte';
	import BranchTree from '#lib/components/BranchTree.svelte';
	import PanelArt from '#lib/components/PanelArt.svelte';

	const id = $derived(page.params.id ?? '');
	let tree = $state<ProjectTree>();
	let selected = $state('');
	let pinned = $state('');
	let collapsed = $state<string[]>([]);
	let list = $state(false);
	let busy = $state(false);
	let error = $state('');
	const path = $derived(tree?.breadcrumb.map((c) => c.id) ?? []);
	const steps = $derived(buildStorySteps(tree?.roots ?? [], path));
	const focus = $derived(steps.find((s) => s.panel.id === selected));
	const compare = $derived(steps.find((s) => s.panel.id === pinned));
	function prune(nodes: TreePanel[]): TreePanel[] {
		return nodes.map((n) => ({ ...n, children: collapsed.includes(n.id) ? [] : prune(n.children) }));
	}
	const roots = $derived(prune(tree?.roots ?? []));
	$effect(() => {
		const project = id;
		let stale = false;
		tree = undefined;
		error = '';
		collapsed = [];
		pinned = '';
		api
			.getTree(project)
			.then((result) => {
				if (stale) return;
				tree = result;
				selected = result.currentPanelId ?? '';
			})
			.catch((err) => {
				if (!stale) error = errorMessage(err);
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
				await api.setCurrentPanel(id, selected);
				tree.currentPanelId = selected;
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
<main class="board">
	<header class="flex items-center gap-2 border-b border-line p-3 sm:px-5">
		<h1 class="display text-3xl text-ember">Canvas</h1>
		<span class="hidden min-w-0 truncate text-sm text-muted sm:block">{tree?.project.title}</span>
		<button class="btn btn-sm ml-auto" onclick={() => (list = !list)}>{list ? 'Map' : 'List'}</button>
		<a class="btn btn-sm" href={`/p/${id}`}>Create</a>
		<a class="btn btn-sm" href={`/p/${id}/read`}>Reader</a>
	</header>
	{#if error}<p role="alert" class="notice notice-error">{error}</p>{/if}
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
						pathIds={path}
						selectedId={selected}
						projectId={id}
						onFocus={(value) => (selected = value)}
					/>
				{/if}
			</section>
			{#if focus}
				<aside class="border-line bg-surface p-4">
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
				</aside>
			{/if}
		</div>
	{:else if !error}<p class="p-5 text-muted">Loading story…</p>{/if}
</main>

<style>
	.board {
		height: 100dvh;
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
		width: clamp(315px, 29vw, 510px);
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
			max-height: 42dvh;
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
