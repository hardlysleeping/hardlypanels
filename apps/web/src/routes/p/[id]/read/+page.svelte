<script lang="ts">
	import { page } from '$app/state';
	import type { ProjectTree, TreePanel } from '@hardlypanels/shared';
	import { api, branchLabel, buildStorySteps, errorMessage, previewItemsFromSteps, type StoryStep } from '#lib';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	const projectId = $derived(page.params.id ?? '');

	let tree = $state<ProjectTree | null>(null);
	let loaded = $state(false);
	let loadError = $state('');
	let lightboxIndex = $state<number | null>(null);

	function allNodes(roots: TreePanel[]): TreePanel[] {
		const out: TreePanel[] = [];
		const visit = (nodes: TreePanel[]): void => {
			for (const node of nodes) {
				out.push(node);
				visit(node.children);
			}
		};
		visit(roots);
		return out;
	}

	async function load(): Promise<void> {
		loaded = false;
		loadError = '';
		try {
			tree = await api.getTree(projectId);
		} catch (err) {
			loadError = errorMessage(err);
		} finally {
			loaded = true;
		}
	}

	let startedFor = '';
	$effect(() => {
		const id = projectId;
		if (!id || id === startedFor) return;
		startedFor = id;
		void load();
	});

	const pathIds = $derived(tree?.breadcrumb.map((crumb) => crumb.id) ?? []);
	const pathSteps = $derived.by<StoryStep[]>(() => {
		if (!tree) return [];
		const all = buildStorySteps(tree.roots, pathIds);
		const byId = new Map(all.map((step) => [step.panel.id, step]));
		return pathIds.map((id) => byId.get(id)).filter((step): step is StoryStep => !!step);
	});
	const previewItems = $derived(previewItemsFromSteps(pathSteps));
	const panelCount = $derived(tree ? allNodes(tree.roots).length : 0);
</script>

<svelte:head>
	<title>{tree?.project.title ?? 'Story'} · Reader · HardlyPanels</title>
</svelte:head>

<div class="min-h-dvh">
	<header class="sticky top-0 z-20 border-b border-line-soft/80 bg-ink/85 backdrop-blur-md">
		<div class="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
			<a href={`/p/${projectId}`} class="flex items-center gap-2 text-cream transition hover:text-ember" aria-label="Back to the workspace">
				<BrandMark size={26} />
				<span class="display text-[1.35rem] leading-none">Reader</span>
			</a>
			<span class="ml-auto flex items-center gap-2">
				{#if pathSteps.length > 0}
					<span class="chip">{pathSteps.length} {pathSteps.length === 1 ? 'panel' : 'panels'}</span>
				{/if}
				<a href={`/p/${projectId}`} class="btn btn-sm">← Workspace</a>
			</span>
		</div>
	</header>

	<main class="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6">
		{#if !loaded}
			<div class="flex flex-col items-center gap-3 py-20 text-muted" role="status">
				<Spinner size={22} />
				<span class="text-sm">Building the reader…</span>
			</div>
		{:else if loadError}
			<div class="card flex max-w-md flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not open the reader.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<div class="flex gap-2">
					<button class="btn btn-sm btn-primary" onclick={load}>Try again</button>
					<a class="btn btn-sm" href={`/p/${projectId}`}>Back to workspace</a>
				</div>
			</div>
		{:else if tree}
			<div class="mb-5">
				<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-ember">Chosen path</p>
				<h1 class="display mt-1 text-5xl">{tree.project.title}</h1>
				<p class="mt-2 text-sm text-muted">
					{pathSteps.length} {pathSteps.length === 1 ? 'panel' : 'panels'} in this story, read in order.
					{#if panelCount > pathSteps.length}
						· {panelCount - pathSteps.length} other {panelCount - pathSteps.length === 1 ? 'branch stays' : 'branches stay'} in the workspace timeline.
					{/if}
				</p>
			</div>

			{#if pathSteps.length === 0}
				<div class="card flex flex-col items-center gap-2 px-6 py-12 text-center">
					<p class="text-sm font-semibold text-cream">Nothing chosen yet.</p>
					<p class="max-w-xs text-sm text-faint">Upload a panel and choose a render to start the story.</p>
					<a href={`/p/${projectId}`} class="btn btn-primary btn-sm mt-2">Go to workspace</a>
				</div>
			{:else}
				<ol class="flex flex-col gap-7">
					{#each pathSteps as step, index (step.panel.id)}
						<li class="fade-in" data-branch={step.branch}>
							<article class="reader-panel">
								<button
									type="button"
									class="panel-frame relative block w-full cursor-zoom-in"
									onclick={() => (lightboxIndex = index)}
									aria-label={`Open panel ${index + 1} full size`}
								>
									<img
										src={step.panel.imageUrl}
										alt={`Panel ${index + 1}: ${step.title}`}
										class="block max-h-[75vh] w-full bg-ink-2 object-contain"
									/>
									<span class="absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full bg-ink/80 text-sm text-cream" aria-hidden="true">⤢</span>
								</button>
								<div class="mt-3 flex flex-col gap-1.5 px-1">
									<div class="flex items-center gap-2">
										<span class="display text-2xl text-ember">{String(index + 1).padStart(2, '0')}</span>
										<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">{branchLabel(step.branch)}</span>
										{#if step.tone}<span class="chip">{step.tone}</span>{/if}
										{#if step.shot}<span class="chip">{step.shot}</span>{/if}
									</div>
									<h2 class="text-[1.05rem] font-semibold leading-snug text-cream">{step.title}</h2>
									{#if step.description}
										<p class="text-[0.92rem] leading-relaxed text-muted">{step.description}</p>
									{/if}
									<p class="mt-1 text-[11px] text-faint">
										{step.depth === 0 ? 'Starting panel' : step.depth === 1 ? 'Branch 1' : `Branch depth ${step.depth}`}
									</p>
								</div>
							</article>
						</li>
					{/each}
				</ol>

				<div class="mt-10 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-6 text-center">
					<p class="text-sm font-semibold text-cream">End of the chosen path.</p>
					<p class="max-w-sm text-xs leading-relaxed text-faint">Continue the story from the workspace — generate the next options, or add your own custom branch.</p>
					<a href={`/p/${projectId}`} class="btn btn-primary btn-sm mt-1">Continue the story →</a>
				</div>
			{/if}
		{/if}
	</main>
</div>

{#if lightboxIndex !== null}
	<Lightbox
		items={previewItems}
		index={lightboxIndex}
		onClose={() => (lightboxIndex = null)}
		onIndex={(next) => (lightboxIndex = next)}
	/>
{/if}
