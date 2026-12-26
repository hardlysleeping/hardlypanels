<script lang="ts">
	import PanelArt from '#lib/components/PanelArt.svelte';
	import PathPicker from '#lib/components/PathPicker.svelte';
	import { page } from '$app/state';
	import type { ProjectTree, TreePanel } from '@hardlypanels/shared';
	import {
		branchLabel,
		buildStorySteps,
		errorMessage,
		previewItemsFromSteps,
		resolveStoryPath,
		type StoryStep
	} from '#lib';
	import { getCachedTree, fetchTree } from '#lib/cache.js';
	import { pathState } from '#lib/pathState.svelte.js';
	import { reviewPanelLettering, stitchPanelsToPng } from '#lib/stitch.js';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	type ReaderMode = 'single' | 'spread' | 'vertical';
	const MODE_KEY = 'hardlypanels:readerMode';

	function storedMode(): ReaderMode | null {
		if (typeof localStorage === 'undefined') return null;
		try {
			const value = localStorage.getItem(MODE_KEY);
			return value === 'single' || value === 'spread' || value === 'vertical' ? value : null;
		} catch {
			return null;
		}
	}

	const projectId = $derived(page.params.id ?? '');

	let tree = $state<ProjectTree | null>(null);
	let loaded = $state(false);
	let loadError = $state('');
	let lightboxIndex = $state<number | null>(null);
	let stitching = $state(false);
	let stitchError = $state('');
	let stitchLoaded = $state(0);
	let stitchTotal = $state(0);
	let letteringIssues = $state<Array<{ panelId: string; index: number; warnings: string[] }>>([]);
	let reviewToken = 0;

	let mode = $state<ReaderMode>(storedMode() ?? 'single');
	let pageIndex = $state(0);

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
		loadError = '';
		const id = projectId;
		const cached = getCachedTree(id);
		tree = cached;
		loaded = !!cached;
		try {
			const fresh = await fetchTree(id);
			if (projectId === id) tree = fresh;
		} catch (err) {
			if (projectId === id && !cached) loadError = errorMessage(err);
		} finally {
			if (projectId === id) loaded = true;
		}
	}

	$effect(() => {
		if (projectId) void load();
	});

	const storedIds = $derived(pathState.selected[projectId] ?? null);
	const activePath = $derived(tree ? resolveStoryPath(tree, storedIds) : null);
	const pathSteps = $derived<StoryStep[]>(activePath?.steps ?? []);
	const pathIds = $derived(activePath?.panelIds ?? []);
	const previewItems = $derived(previewItemsFromSteps(pathSteps));
	const panelCount = $derived(tree ? allNodes(tree.roots).length : 0);
	const isWebtoon = $derived(tree?.project.format === 'webtoon');

	// Default webtoon stories to the seamless vertical mode until the reader picks one.
	let defaultedFor = '';
	$effect(() => {
		const id = tree?.project.id;
		if (!id || defaultedFor === id) return;
		defaultedFor = id;
		if (!storedMode() && tree?.project.format === 'webtoon') mode = 'vertical';
	});

	$effect(() => {
		try {
			localStorage.setItem(MODE_KEY, mode);
		} catch {
			/* storage disabled */
		}
	});

	// Start at the first page whenever the selected path changes.
	let lastPathKey = '';
	$effect(() => {
		const key = pathIds.join('|');
		if (key === lastPathKey) return;
		lastPathKey = key;
		pageIndex = 0;
	});

	const total = $derived(pathSteps.length);
	const safeIndex = $derived(total > 0 ? Math.min(pageIndex, total - 1) : 0);
	const currentStep = $derived<StoryStep | undefined>(pathSteps[safeIndex]);
	const spreadStart = $derived(mode === 'spread' ? Math.floor(safeIndex / 2) * 2 : safeIndex);
	const spreadSteps = $derived(
		mode === 'spread' ? pathSteps.slice(spreadStart, spreadStart + 2) : []
	);
	const isVertical = $derived(mode === 'vertical');
	const canPrev = $derived(
		!isVertical && (mode === 'spread' ? spreadStart > 0 : safeIndex > 0)
	);
	const canNext = $derived(
		!isVertical && (mode === 'spread' ? spreadStart + 2 < total : safeIndex < total - 1)
	);

	$effect(() => {
		const panels = pathSteps.map((step) => step.panel);
		const token = ++reviewToken;
		letteringIssues = [];
		if (panels.length === 0) return;
		void reviewPanelLettering(panels).then((issues) => {
			if (token === reviewToken) letteringIssues = issues;
		});
	});

	function setMode(next: ReaderMode): void {
		if (mode === next) return;
		mode = next;
		if (next === 'vertical') return;
		pageIndex = next === 'spread' ? Math.floor(safeIndex / 2) * 2 : safeIndex;
	}

	// Page turns happen in place: never scroll the window on prev/next.
	function goPrev(): void {
		if (!canPrev) return;
		if (mode === 'spread') pageIndex = Math.max(0, spreadStart - 2);
		else pageIndex = Math.max(0, safeIndex - 1);
	}

	function goNext(): void {
		if (!canNext) return;
		if (mode === 'spread') pageIndex = Math.min(total - 1, spreadStart + 2);
		else pageIndex = Math.min(total - 1, safeIndex + 1);
	}

	function onReaderKeydown(event: KeyboardEvent): void {
		if (mode === 'vertical' || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
		if (target?.isContentEditable) return;
		if (document.querySelector('dialog[open]')) return;
		if (event.key === 'ArrowRight' || event.key === 'PageDown') {
			event.preventDefault();
			goNext();
		} else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
			event.preventDefault();
			goPrev();
		}
	}

	async function downloadStrip(): Promise<void> {
		if (stitching || pathSteps.length === 0) return;
		stitching = true;
		stitchError = '';
		stitchLoaded = 0;
		stitchTotal = pathSteps.length;
		try {
			// 1200px gives a crisp downloadable strip even if the display column is 680px.
			const blob = await stitchPanelsToPng(
				pathSteps.map((step) => step.panel),
				{
					width: 1200,
					onProgress: (done, total) => {
						stitchLoaded = done;
						stitchTotal = total;
					}
				}
			);
			const objectUrl = URL.createObjectURL(blob);
			const anchor = document.createElement('a');
			anchor.href = objectUrl;
			anchor.download = `hardlypanels-${projectId || 'story'}-strip.png`;
			document.body.appendChild(anchor);
			anchor.click();
			anchor.remove();
			// Give the browser time to start the download before releasing the blob URL.
			setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
		} catch (err) {
			stitchError = errorMessage(err);
		} finally {
			stitching = false;
		}
	}
</script>

<svelte:window onkeydown={onReaderKeydown} />

<svelte:head>
	<title>{tree?.project.title ?? 'Story'} · Reader · HardlyPanels</title>
</svelte:head>

<main id="main" class="mx-auto w-full max-w-5xl px-4 pb-24 pt-5 sm:px-6 sm:pt-6">
	{#if !loaded}
		<div role="status" aria-live="polite">
			<span class="sr-only">Building the reader…</span>
			<div aria-hidden="true">
				<div class="space-y-2.5">
					<div class="h-3 w-24 rounded bg-surface-2"></div>
					<div class="h-10 w-3/4 rounded-lg bg-surface-2"></div>
					<div class="h-4 w-1/2 rounded bg-surface-2"></div>
				</div>
				<div class="mt-5 space-y-2.5">
					{#each [1, 2] as n (n)}
						<div class="shimmer aspect-[4/3] w-full rounded-2xl"></div>
						<div class="h-4 w-1/3 rounded bg-surface-2"></div>
						<div class="h-3 w-2/3 rounded bg-surface-2"></div>
					{/each}
				</div>
			</div>
		</div>
	{:else if loadError}
		<div class="card mx-auto mt-8 flex max-w-md flex-col items-start gap-3 p-5" role="alert">
			<p class="text-sm font-semibold text-cream">Could not open the reader.</p>
			<p class="text-sm text-danger">{loadError}</p>
			<div class="flex flex-wrap gap-2">
				<button type="button" class="btn btn-sm btn-primary min-h-11" onclick={() => void load()}>
					Try again
				</button>
				<a class="btn btn-sm min-h-11" href={`/p/${projectId}`}>Back to workspace</a>
			</div>
		</div>
	{:else if tree}
		<div class="mb-5">
			<div class="flex flex-wrap items-center gap-2">
				<p class="eyebrow">Chosen path</p>
				{#if isWebtoon}
					<span class="chip chip-ember">Vertical strip</span>
				{/if}
				{#if pathSteps.length > 0}
					<span class="chip">{pathSteps.length} {pathSteps.length === 1 ? 'panel' : 'panels'}</span>
				{/if}
			</div>
			<h1 class="display mt-1 text-[2.35rem] sm:text-5xl">{tree.project.title}</h1>
			<p class="mt-2 text-sm leading-relaxed text-muted">
				{pathSteps.length} {pathSteps.length === 1 ? 'panel' : 'panels'} in this story, read in order.
				{#if panelCount > pathSteps.length}
					· {panelCount - pathSteps.length} other {panelCount - pathSteps.length === 1 ? 'branch stays' : 'branches stay'} in the workspace timeline.
				{/if}
			</p>
			{#if pathSteps.length > 0}
				<div class="mt-4 flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="btn btn-primary btn-sm min-h-11"
						onclick={() => void downloadStrip()}
						disabled={stitching}
						aria-busy={stitching ? 'true' : undefined}
					>
						{#if stitching}<Spinner size={14} /> Stitching strip…{:else}Download comic (.png){/if}
					</button>
					{#if stitching}
						<span class="text-xs text-faint" role="status" aria-live="polite">
							Stacking {stitchLoaded} of {stitchTotal || pathSteps.length} {pathSteps.length === 1 ? 'panel' : 'panels'}…
						</span>
					{/if}
				</div>
				{#if stitchError}
					<p class="notice notice-error mt-2" role="alert">{stitchError}</p>
				{/if}
				{#if letteringIssues.length > 0}
					<div class="notice mt-2 border-ember/50 bg-ember/5" role="status" aria-live="polite">
						<div class="min-w-0">
							<p class="text-sm font-semibold text-cream">Check lettering before export</p>
							<ul class="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed">
								{#each letteringIssues as issue (issue.panelId)}
									{#each issue.warnings as warning (warning)}
										<li>Panel {issue.index + 1}: {warning}</li>
									{/each}
								{/each}
							</ul>
						</div>
					</div>
				{/if}
			{/if}
		</div>

		<div class="mb-5">
			<PathPicker {projectId} {tree} />
		</div>

		{#if pathSteps.length === 0}
			<div class="card flex flex-col items-center gap-2 px-6 py-12 text-center">
				<p class="text-sm font-semibold text-cream">Nothing chosen yet.</p>
				<p class="max-w-xs text-sm text-faint">Upload a panel and choose a render to start the story.</p>
				<a href={`/p/${projectId}`} class="btn btn-primary btn-sm mt-2 min-h-11">Go to workspace</a>
			</div>
		{:else}
			<div class="reader-toolbar card mb-4 flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
				<div class="seg" role="group" aria-label="Reading mode">
					<button
						type="button"
						class="seg-btn"
						aria-pressed={mode === 'single'}
						onclick={() => setMode('single')}
					>
						Single page
					</button>
					<button
						type="button"
						class="seg-btn"
						aria-pressed={mode === 'spread'}
						onclick={() => setMode('spread')}
					>
						Two-page spread
					</button>
					<button
						type="button"
						class="seg-btn"
						aria-pressed={mode === 'vertical'}
						onclick={() => setMode('vertical')}
					>
						Vertical strip
					</button>
				</div>
				{#if !isVertical}
					<div class="flex items-center gap-2" role="group" aria-label="Page navigation">
						<button
							type="button"
							class="btn btn-sm min-h-11"
							disabled={!canPrev}
							onclick={goPrev}
						>
							← Previous
						</button>
						<span class="min-w-[5.2rem] text-center text-xs font-semibold tabular-nums text-muted" aria-live="polite">
							{#if mode === 'spread'}
								Page {spreadStart + 1}{#if spreadSteps.length > 1}–{spreadStart + spreadSteps.length}{/if} of {total}
							{:else}
								Page {safeIndex + 1} of {total}
							{/if}
						</span>
						<button
							type="button"
							class="btn btn-sm min-h-11"
							disabled={!canNext}
							onclick={goNext}
						>
							Next →
						</button>
					</div>
				{/if}
			</div>

			{#if mode === 'vertical'}
				<div class="mx-auto w-full max-w-[760px]">
					<p class="mb-2 text-xs text-faint">Vertical strip · seamless top-to-bottom scroll, auto-stitched with no gaps.</p>
					<div class="strip-stack w-full" role="group" aria-label="Seamless vertical strip">
						{#each pathSteps as step, index (step.panel.id)}
							<button
								type="button"
								class="strip-panel cursor-zoom-in"
								onclick={() => (lightboxIndex = index)}
								aria-label={`Open panel ${index + 1} full size`}
							>
								<PanelArt panel={step.panel} alt={`Panel ${index + 1}: ${step.title}`} lazy={index > 1} />
							</button>
						{/each}
					</div>
				</div>
			{:else}
				<div class="reader-stage">
					<button
						type="button"
						class="reader-side reader-side-prev"
						onclick={goPrev}
						disabled={!canPrev}
						aria-label={mode === 'spread' ? 'Previous spread' : 'Previous page'}
						title={mode === 'spread' ? 'Previous spread' : 'Previous page'}
					>
						←
					</button>
					<div class="reader-stage-main">
						{#if mode === 'spread'}
							<div class="mx-auto w-full">
								<p class="mb-2 text-center text-xs text-faint">
									Two pages, left to right. Click the left page to turn back or the right page to turn forward.
								</p>
								<div class="spread-pages" dir="ltr">
									{#each spreadSteps as step, index (step.panel.id)}
										<article class="spread-page">
											<div class="reader-page-wrap">
												<button
													type="button"
													class="reader-page-turn"
													onclick={() => (index === 0 && spreadSteps.length > 1 ? goPrev() : goNext())}
													aria-label={index === 0 && spreadSteps.length > 1
														? 'Previous spread'
														: canNext
															? 'Next spread'
															: `Panel ${(spreadStart + index) + 1}`}
												>
													<PanelArt
														panel={step.panel}
														alt={`Panel ${(spreadStart + index) + 1}: ${step.title}`}
													/>
												</button>
												<button
													type="button"
													class="reader-expand"
													onclick={() => (lightboxIndex = (spreadStart + index))}
													aria-label={`Open panel ${(spreadStart + index) + 1} full size`}
													title="Open full size"
												>
													⤢
												</button>
											</div>
											<div class="mt-2 text-center">
												<p class="text-xs font-semibold text-cream">{String((spreadStart + index) + 1).padStart(2, '0')} · {step.title}</p>
												<p class="text-[0.68rem] text-faint">{branchLabel(step.branch)}</p>
											</div>
										</article>
									{/each}
								</div>
							</div>
						{:else if currentStep}
							<div class="mx-auto w-full max-w-3xl">
								<div class="reader-page-wrap">
									<button
										type="button"
										class="reader-page-turn"
										onclick={goNext}
										aria-label={canNext
											? `Turn to page ${safeIndex + 2} of ${total}`
											: `Last page, panel ${safeIndex + 1} of ${total}`}
									>
										<PanelArt
											panel={currentStep.panel}
											alt={`Panel ${safeIndex + 1}: ${currentStep.title}`}
										/>
									</button>
									<button
										type="button"
										class="reader-expand"
										onclick={() => (lightboxIndex = safeIndex)}
										aria-label={`Open panel ${safeIndex + 1} full size`}
										title="Open full size"
									>
										⤢
									</button>
								</div>
								<div class="mt-3 flex flex-wrap items-center justify-between gap-2 px-1">
									<div class="flex flex-wrap items-center gap-2">
										<span class="display text-2xl text-ember">{String(safeIndex + 1).padStart(2, '0')}</span>
										<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">{branchLabel(currentStep.branch)}</span>
										{#if currentStep.tone}<span class="chip">{currentStep.tone}</span>{/if}
										{#if currentStep.shot}<span class="chip">{currentStep.shot}</span>{/if}
									</div>
									<span class="text-xs text-faint">
										{canNext ? 'Click the page or press → to turn the page.' : 'End of the chosen path.'}
									</span>
								</div>
								<div class="mt-2 px-1">
									<h2 class="text-[1.05rem] font-semibold leading-snug text-cream">{currentStep.title}</h2>
									{#if currentStep.description}
										<p class="mt-1 text-[0.92rem] leading-relaxed text-muted">{currentStep.description}</p>
									{/if}
								</div>
							</div>
						{/if}
					</div>
					<button
						type="button"
						class="reader-side reader-side-next"
						onclick={goNext}
						disabled={!canNext}
						aria-label={mode === 'spread' ? 'Next spread' : 'Next page'}
						title={mode === 'spread' ? 'Next spread' : 'Next page'}
					>
						→
					</button>
				</div>
			{/if}

			{#if mode === 'vertical' || !canNext}
				<div class="mx-auto mt-10 flex max-w-2xl flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-6 text-center">
					<p class="text-sm font-semibold text-cream">End of the chosen path.</p>
					<p class="max-w-sm text-xs leading-relaxed text-faint">Continue the story from the workspace — generate the next options, or add your own custom branch.</p>
					<a href={`/p/${projectId}`} class="btn btn-primary btn-sm mt-1 min-h-11">Continue the story →</a>
				</div>
			{/if}
		{/if}
	{/if}
</main>

{#if lightboxIndex !== null}
	<Lightbox
		items={previewItems}
		index={lightboxIndex}
		onClose={() => (lightboxIndex = null)}
		onIndex={(next) => (lightboxIndex = next)}
	/>
{/if}

<style>
	.reader-page-wrap {
		position: relative;
	}
	.reader-page-turn {
		display: block;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 1px solid var(--color-line);
		border-radius: 1rem;
		overflow: hidden;
		background: var(--color-ink-2);
		line-height: 0;
		text-align: left;
	}
	.reader-page-turn:hover {
		border-color: rgba(255, 138, 76, 0.55);
	}
	.reader-page-turn:focus-visible {
		outline-offset: 3px;
	}
	.reader-expand {
		position: absolute;
		right: 0.65rem;
		top: 0.65rem;
		z-index: 2;
		display: grid;
		height: 2.4rem;
		width: 2.4rem;
		place-items: center;
		border-radius: 999px;
		border: 1px solid rgba(244, 239, 230, 0.18);
		background: rgba(12, 10, 19, 0.82);
		color: var(--color-cream);
		font-size: 0.95rem;
	}
	.reader-expand:hover {
		border-color: rgba(255, 138, 76, 0.65);
		color: var(--color-ember);
	}
	.reader-stage {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.4rem;
	}
	.reader-stage-main {
		min-width: 0;
	}
	.reader-side {
		display: grid;
		height: 3rem;
		width: 2.35rem;
		place-items: center;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-cream);
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
		transition:
			border-color 140ms ease,
			color 140ms ease,
			opacity 140ms ease;
	}
	.reader-side:hover:not(:disabled) {
		border-color: rgba(255, 138, 76, 0.65);
		color: var(--color-ember);
	}
	.reader-side:focus-visible {
		outline-offset: 3px;
	}
	.reader-side:disabled {
		opacity: 0.3;
		cursor: default;
	}
	@media (min-width: 640px) {
		.reader-stage {
			gap: 0.75rem;
		}
		.reader-side {
			height: 3.4rem;
			width: 2.75rem;
			font-size: 1.25rem;
		}
	}
	.spread-pages {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.65rem;
		align-items: start;
	}
	.spread-page {
		min-width: 0;
	}
	@media (min-width: 760px) {
		.spread-pages {
			gap: 1rem;
		}
	}
	.strip-stack {
		display: flex;
		flex-direction: column;
		gap: 0;
		margin: 0;
		padding: 0;
		background: var(--color-ink-2);
		border-radius: 0.75rem;
		overflow: hidden;
	}
	.strip-panel {
		display: block;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		line-height: 0;
	}
	.strip-panel + .strip-panel {
		margin-top: 0;
	}
	.strip-panel:focus-visible {
		outline-offset: -3px;
	}
</style>
