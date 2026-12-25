<script lang="ts">
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import {
		MAX_IDEAS_PER_RENDER,
		MAX_UPLOAD_BYTES,
		UPLOAD_MIME_TYPES,
		type BranchIdea,
		type HealthResponse,
		type PanelDetail,
		type ProjectDetail,
		type ProjectTree,
		type Render
	} from '@hardlypanels/shared';
	import { api, branchLabel, buildStorySteps, errorMessage, previewItemsFromSteps, type PreviewItem, type StepBranch } from '#lib';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import BranchTree from '#lib/components/BranchTree.svelte';
	import CustomBranchCard from '#lib/components/CustomBranchCard.svelte';
	import DecisionTimeline from '#lib/components/DecisionTimeline.svelte';
	import IdeaCard from '#lib/components/IdeaCard.svelte';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import ProgressStrip from '#lib/components/ProgressStrip.svelte';
	import RenderCard from '#lib/components/RenderCard.svelte';
	import SceneRead from '#lib/components/SceneRead.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	const projectId = $derived(page.params.id ?? '');

	let health = $state<HealthResponse | null>(null);
	let project = $state<ProjectDetail | null>(null);
	let tree = $state<ProjectTree | null>(null);
	let detail = $state<PanelDetail | null>(null);
	let loaded = $state(false);
	let loadError = $state('');
	let error = $state('');
	let notice = $state('');

	type Busy = '' | 'uploading' | 'ideas' | 'render' | 'select' | 'focus' | 'custom';
	let busy = $state<Busy>('');

	const busyLabel = $derived(
		busy === 'uploading'
			? 'Uploading and reading the panel…'
			: busy === 'ideas'
				? 'Reading the panel and dreaming up branches…'
				: busy === 'render'
					? 'Starting the render…'
					: busy === 'select'
						? 'Making it canon…'
						: busy === 'focus'
							? 'Opening that panel…'
							: busy === 'custom'
								? 'Adding your custom branch…'
								: ''
	);

	// Full-size image preview (lightbox)
	let lightbox = $state<{ items: PreviewItem[]; index: number } | null>(null);

	// First-panel upload
	let fileInput = $state<HTMLInputElement | undefined>(undefined);
	let chosenFile = $state<File | null>(null);
	let previewUrl = $state('');
	let uploadNote = $state('');

	// Current panel controls
	let direction = $state('');
	let showDirection = $state(false);
	let selected = $state<Record<string, boolean>>({});
	let ideasSection = $state<HTMLElement | undefined>(undefined);
	let rendersSection = $state<HTMLElement | undefined>(undefined);

	const currentPanel = $derived(project?.currentPanel ?? null);
	const ideas = $derived(detail?.ideas ?? []);
	const renders = $derived(detail?.renders ?? []);
	const selectedIds = $derived(Object.keys(selected).filter((id) => selected[id]));
	const pendingRenders = $derived(renders.some((r) => r.status === 'pending'));
	const breadcrumb = $derived(tree?.breadcrumb ?? []);
	const crumbs = $derived(
		breadcrumb.map((crumb) => ({ ...crumb, active: crumb.id === project?.currentPanelId }))
	);
	const textLive = $derived(!!health && health.providers.text !== 'mock');
	const imageLive = $derived(!!health && health.providers.image !== 'mock');
	const statusLabel = $derived(
		health ? (textLive && imageLive ? 'Live AI' : textLive || imageLive ? 'Partly live' : 'Demo mode') : ''
	);
	const pathIds = $derived(breadcrumb.map((crumb) => crumb.id));
	const storySteps = $derived(tree ? buildStorySteps(tree.roots, pathIds) : []);
	const pathSteps = $derived(storySteps.filter((step) => step.onPath));
	const timelinePreview = $derived(previewItemsFromSteps(storySteps));
	const doneRenders = $derived(renders.filter((render) => render.status === 'done' && render.imageUrl));

	function openCurrentPanelPreview(): void {
		if (!currentPanel) return;
		const items = previewItemsFromSteps(pathSteps.length > 0 ? pathSteps : storySteps);
		const index = Math.max(0, pathSteps.findIndex((step) => step.panel.id === currentPanel.id));
		if (items.length === 0) {
			lightbox = {
				items: [{ src: currentPanel.imageUrl, alt: 'Current comic panel', label: 'Current panel', branch: currentPanel.sourceType === 'upload' ? 'upload' : 'custom' }],
				index: 0
			};
			return;
		}
		lightbox = { items, index };
	}

	function openTimelinePreview(index: number): void {
		if (timelinePreview.length > 0) lightbox = { items: timelinePreview, index };
	}

	function openRenderPreview(render: Render): void {
		const index = doneRenders.findIndex((item) => item.id === render.id);
		if (index < 0 || !render.imageUrl) return;
		const items: PreviewItem[] = doneRenders.map((item) => {
			const branch = (item.idea?.branchType ?? 'custom') as StepBranch;
			return {
				src: item.imageUrl ?? '',
				alt: `${branchLabel(branch)} render: ${item.idea?.title ?? 'Branch'}`,
				label: branchLabel(branch),
				sub: item.idea?.title ?? 'Rendered branch',
				branch
			};
		});
		lightbox = { items, index };
	}

	function openIdeaPreview(idea: BranchIdea): void {
		if (!idea.referenceImageUrl) return;
		lightbox = {
			items: [
				{
					src: idea.referenceImageUrl,
					alt: `Reference image for ${idea.title}`,
					label: 'Reference image',
					sub: idea.title,
					branch: idea.branchType as StepBranch
				}
			],
			index: 0
		};
	}

	async function refreshAll(keepSelection = false): Promise<void> {
		const [proj, fetchedTree] = await Promise.all([api.getProject(projectId), api.getTree(projectId)]);
		project = proj;
		tree = fetchedTree;
		if (proj.currentPanelId) {
			const nextDetail = await api.getPanel(proj.currentPanelId);
			detail = nextDetail;
			if (!keepSelection) {
				const next: Record<string, boolean> = {};
				for (const idea of nextDetail.ideas) next[idea.id] = false;
				selected = next;
			}
		} else {
			detail = null;
			selected = {};
		}
	}

	async function refreshDetail(): Promise<void> {
		const id = detail?.panel.id ?? project?.currentPanelId;
		if (!id) return;
		detail = await api.getPanel(id);
	}

	async function refreshTree(): Promise<void> {
		try {
			tree = await api.getTree(projectId);
		} catch {
			/* non-fatal: the tree catches up on the next refresh */
		}
	}

	async function init(): Promise<void> {
		loaded = false;
		loadError = '';
		error = '';
		notice = '';
		try {
			const healthPromise = api.health().catch(() => null);
			await refreshAll();
			health = await healthPromise;
			loaded = true;
		} catch (err) {
			loadError = errorMessage(err);
			loaded = true;
		}
	}

	let startedFor = '';
	$effect(() => {
		const id = projectId;
		if (!id || id === startedFor) return;
		startedFor = id;
		void init();
	});

	// Poll while any render for the current panel is pending.
	let hadPending = false;
	$effect(() => {
		const pending = pendingRenders;
		const panelId = detail?.panel.id;
		if (!pending || !panelId) {
			if (hadPending) {
				hadPending = false;
				void refreshTree();
			}
			return;
		}
		hadPending = true;
		const timer = setInterval(async () => {
			const id = detail?.panel.id;
			if (!id) return;
			try {
				const fresh = await api.getPanel(id);
				if (detail?.panel.id === id) detail = fresh;
			} catch {
				/* transient poll failure — try again on the next tick */
			}
		}, 1400);
		return () => clearInterval(timer);
	});

	async function scrollTo(el: HTMLElement | undefined): Promise<void> {
		await tick();
		el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}

	// ---- first panel upload -------------------------------------------------

	function pickFile(): void {
		fileInput?.click();
	}

	function onFileChange(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		error = '';
		if (!file) {
			chosenFile = null;
			previewUrl = '';
			return;
		}
		if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
			error = 'Use a PNG, JPEG, WebP or GIF image.';
			chosenFile = null;
			previewUrl = '';
			input.value = '';
			return;
		}
		if (file.size > MAX_UPLOAD_BYTES) {
			error = 'That image is larger than 12 MB.';
			chosenFile = null;
			previewUrl = '';
			input.value = '';
			return;
		}
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		chosenFile = file;
		previewUrl = URL.createObjectURL(file);
	}

	async function uploadFirstPanel(): Promise<void> {
		if (!chosenFile || busy) return;
		error = '';
		notice = '';
		busy = 'uploading';
		try {
			const res = await api.uploadPanel(projectId, chosenFile, uploadNote.trim() || undefined);
			if (previewUrl) URL.revokeObjectURL(previewUrl);
			previewUrl = '';
			chosenFile = null;
			uploadNote = '';
			if (fileInput) fileInput.value = '';
			if (res.analysisError) {
				notice = `The panel uploaded, but automatic analysis failed (${res.analysisError}). Generating ideas will try again.`;
			}
			busy = '';
			await refreshAll();
			await generateIdeas();
		} catch (err) {
			error = errorMessage(err);
			busy = '';
		}
	}

	// ---- branching loop -----------------------------------------------------

	async function generateIdeas(instruction?: string): Promise<void> {
		const panelId = currentPanel?.id;
		if (!panelId || busy === 'ideas' || busy === 'uploading') return;
		error = '';
		notice = '';
		busy = 'ideas';
		try {
			const cleanInstruction = instruction?.trim() || undefined;
			const res = await api.generateIdeas(panelId, cleanInstruction);
			await refreshAll();
			await scrollTo(ideasSection);
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
		}
	}

	function toggleIdea(id: string): void {
		const enabling = !selected[id];
		if (enabling) {
			const already = selectedIds.length;
			if (already >= MAX_IDEAS_PER_RENDER) {
				error = `You can render at most ${MAX_IDEAS_PER_RENDER} branches at once. Unselect one first.`;
				return;
			}
			error = '';
		}
		selected = { ...selected, [id]: enabling };
	}

	async function createCustomBranch(input: { prompt: string; title: string; reference: File | null }): Promise<void> {
		const panelId = currentPanel?.id;
		if (!panelId || busy) throw new Error('Hold on — still working on the last action.');
		error = '';
		notice = '';
		busy = 'custom';
		try {
			const { idea } = await api.createCustomIdea(panelId, input);
			if (detail) detail = { ...detail, ideas: [...detail.ideas, idea] };
			void refreshDetail().catch(() => undefined);
			void refreshTree();
			// Auto-select the new branch if there is room, so one tap on Render sends it.
			if (selectedIds.length < MAX_IDEAS_PER_RENDER) {
				selected = { ...selected, [idea.id]: true };
				notice = 'Custom branch added and selected. Render it with the button below.';
			} else {
				notice = 'Custom branch added. Unselect another branch, then select this one to render it.';
			}
			await scrollTo(ideasSection);
		} catch (err) {
			throw err instanceof Error ? err : new Error(errorMessage(err));
		} finally {
			busy = '';
		}
	}

	async function saveIdea(id: string, patch: { title: string; description: string }): Promise<void> {
		const { idea } = await api.updateIdea(id, patch);
		if (detail) {
			detail = { ...detail, ideas: detail.ideas.map((item) => (item.id === id ? idea : item)) };
		}
		void refreshTree();
	}

	async function renderSelected(): Promise<void> {
		const panelId = currentPanel?.id;
		if (!panelId || selectedIds.length === 0 || busy) return;
		error = '';
		notice = '';
		busy = 'render';
		try {
			await api.renderIdeas(panelId, selectedIds);
			selected = {};
			await refreshDetail();
			await refreshTree();
			await scrollTo(rendersSection);
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
		}
	}

	async function chooseRender(render: Render): Promise<void> {
		if (busy) throw new Error('Hold on — still working on the last action.');
		error = '';
		notice = '';
		busy = 'select';
		try {
			await api.selectRender(render.id);
			await refreshAll();
			busy = '';
			window.scrollTo({ top: 0, behavior: 'smooth' });
			// Keep the loop moving: suggest the next three branches for the chosen panel.
			await generateIdeas();
		} catch (err) {
			busy = '';
			throw err instanceof Error ? err : new Error(errorMessage(err));
		}
	}

	async function branchFrom(render: Render): Promise<void> {
		if (busy) throw new Error('Hold on — still working on the last action.');
		error = '';
		notice = '';
		busy = 'select';
		try {
			await api.selectRender(render.id);
			await refreshAll();
			busy = '';
			showDirection = true;
			direction = '';
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			busy = '';
			throw err instanceof Error ? err : new Error(errorMessage(err));
		}
	}

	async function rerender(render: Render, prompt?: string): Promise<void> {
		if (busy) throw new Error('Hold on — still working on the last action.');
		error = '';
		notice = '';
		try {
			await api.rerender(render.id, prompt);
			await refreshDetail();
			await refreshTree();
			await scrollTo(rendersSection);
		} catch (err) {
			throw err instanceof Error ? err : new Error(errorMessage(err));
		}
	}

	async function focusPanel(panelId: string): Promise<void> {
		if (busy || panelId === project?.currentPanelId) return;
		error = '';
		notice = '';
		busy = 'focus';
		try {
			await api.setCurrentPanel(projectId, panelId);
			await refreshAll();
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
		}
	}
</script>

<svelte:head>
	<title>{project?.project.title ?? 'Story'} · HardlyPanels</title>
</svelte:head>

<div class="min-h-dvh">
	<header class="sticky top-0 z-20 border-b border-line-soft/80 bg-ink/85 backdrop-blur-md">
		<div class="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3 sm:px-6">
			<a href="/" class="flex items-center gap-2 text-cream transition hover:text-ember" aria-label="HardlyPanels home">
				<BrandMark size={26} />
				<span class="display text-[1.35rem] leading-none">HardlyPanels</span>
			</a>
			<span class="ml-auto flex items-center gap-1.5 sm:gap-2">
				<span class="hidden sm:inline-flex">
					{#if health && statusLabel === 'Demo mode'}
						<span class="chip" title="No API keys configured — analysis and renders use built-in placeholders.">Demo mode</span>
					{:else if health && statusLabel === 'Partly live'}
						<span class="chip chip-ember" title="One half is live; the other still uses built-in placeholders.">Partly live</span>
					{:else if health}
						<span class="chip chip-ok">Live AI</span>
					{/if}
				</span>
				{#if currentPanel}
					<a href={`/p/${projectId}/read`} class="btn btn-sm" title="Read the chosen path as a scroll-through comic">Reader</a>
				{/if}
				<a href="/settings" class="btn btn-quiet btn-sm" title="AI keys and model settings" aria-label="Settings">
					<span aria-hidden="true">⚙</span><span class="hidden sm:inline">Settings</span>
				</a>
			</span>
		</div>
	</header>

	<main class="mx-auto w-full max-w-4xl px-4 pb-24 pt-5 sm:px-6">
		{#if !loaded}
			<div class="flex flex-col items-center gap-3 py-20 text-muted" role="status">
				<Spinner size={22} />
				<span class="text-sm">Opening story…</span>
			</div>
		{:else if loadError}
			<div class="card mx-auto mt-10 flex max-w-md flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not open this story.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<div class="flex gap-2">
					<button class="btn btn-sm btn-primary" onclick={() => init()}>Try again</button>
					<a class="btn btn-sm" href="/">Back to stories</a>
				</div>
			</div>
		{:else if project}
			<div class="mb-4 flex items-start justify-between gap-3">
				<div class="min-w-0">
					<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-faint">Story</p>
					<h1 class="truncate text-2xl font-semibold tracking-tight text-cream">{project.project.title}</h1>
				</div>
			</div>

			{#if crumbs.length > 1}
				<nav aria-label="Branch path" class="no-scrollbar -mx-4 mb-4 flex items-center gap-1 overflow-x-auto px-4 pb-1 text-xs sm:mx-0 sm:px-0">
					{#each crumbs as crumb, index (crumb.id)}
						{#if index > 0}
							<span class="shrink-0 text-faint" aria-hidden="true">›</span>
						{/if}
						<button
							class="max-w-[10rem] shrink-0 truncate rounded-full border px-2.5 py-1 font-medium transition {crumb.active
								? 'border-ember/60 text-ember'
								: 'border-line text-muted hover:border-line hover:text-cream'}"
							disabled={busy !== '' || crumb.active}
							onclick={() => focusPanel(crumb.id)}
						>
							{crumb.label}
						</button>
					{/each}
				</nav>
			{/if}

			{#if busy && busyLabel}
				<div class="mb-4 rounded-xl border border-line bg-surface px-3 py-2.5" role="status" aria-live="polite">
					<div class="flex items-center gap-2 text-sm text-muted">
						<Spinner />
						<div class="min-w-0 flex-1">{busyLabel}</div>
					</div>
					<div class="mt-2">
						<ProgressStrip label={busyLabel} thin />
					</div>
				</div>
			{/if}
			{#if error}
				<div class="mb-4 flex items-start justify-between gap-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
					<span class="min-w-0 flex-1">{error}</span>
					<button class="shrink-0 font-semibold underline underline-offset-2" onclick={() => (error = '')}>Dismiss</button>
				</div>
			{/if}
			{#if notice}
				<div class="mb-4 flex items-start justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-muted" role="status">
					<span class="min-w-0 flex-1">{notice}</span>
					<button class="shrink-0 font-semibold underline underline-offset-2" onclick={() => (notice = '')}>Dismiss</button>
				</div>
			{/if}

			{#if !currentPanel}
				<!-- Empty project: the first upload -->
				<section class="card fade-in mx-auto max-w-xl p-5 sm:p-7">
					<h2 class="display text-4xl sm:text-5xl">Start with a panel.</h2>
					<p class="mt-2 text-sm leading-relaxed text-muted">
						Upload the comic panel where the story begins. HardlyPanels reads it and suggests three ways the next panel could go.
					</p>

					<input
						bind:this={fileInput}
						type="file"
						accept={UPLOAD_MIME_TYPES.join(',')}
						class="sr-only"
						onchange={onFileChange}
						aria-label="Choose a comic panel image"
					/>

					{#if previewUrl}
						<button type="button" class="panel-frame mt-5 block w-full cursor-pointer" onclick={pickFile} aria-label="Change the selected image">
							<img src={previewUrl} alt="Selected panel preview" class="max-h-[46vh] w-full bg-ink-2 object-contain" />
						</button>
						<div class="mt-2 flex items-center justify-between gap-3 text-xs text-faint">
							<span class="truncate">{chosenFile?.name}</span>
							<button type="button" class="shrink-0 underline underline-offset-2 transition hover:text-cream" onclick={pickFile}>Change image</button>
						</div>
					{:else}
						<button
							type="button"
							onclick={pickFile}
							class="mt-5 flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-ink-2/70 px-4 py-10 text-center transition hover:border-ember/60"
						>
							<span class="grid h-11 w-11 place-items-center rounded-full bg-surface-2 text-xl text-ember" aria-hidden="true">↑</span>
							<span class="text-sm font-semibold text-cream">Choose a panel image</span>
							<span class="text-xs text-faint">PNG, JPEG, WebP or GIF · up to 12 MB</span>
						</button>
					{/if}

					<label class="mt-4 block text-xs font-semibold text-muted" for="upload-note">Optional note (helps describe the panel)</label>
					<input
						id="upload-note"
						class="field mt-1.5"
						placeholder="e.g. webtoon style · close-up reaction expected"
						maxlength="280"
						bind:value={uploadNote}
						disabled={busy === 'uploading'}
					/>

					<button class="btn btn-primary btn-lg btn-block mt-4" disabled={!chosenFile || busy !== ''} onclick={uploadFirstPanel}>
						{#if busy === 'uploading'}<Spinner /> Uploading & reading…{:else}Use this panel{/if}
					</button>
					<p class="mt-3 text-center text-xs text-faint">You'll get three next-panel ideas in one tap.</p>
				</section>
			{:else}
				<!-- Current panel -->
				<section class="fade-in">
					<button
						type="button"
						class="panel-frame relative block w-full cursor-zoom-in"
						onclick={openCurrentPanelPreview}
						aria-label="Open the current panel full size"
					>
						<img src={currentPanel.imageUrl} alt="Current comic panel" class="block max-h-[62vh] w-full bg-ink-2 object-contain" />
						<span class="absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full bg-ink/80 text-sm text-cream" aria-hidden="true">⤢</span>
					</button>
					<div class="mt-3 flex flex-wrap items-center gap-2">
						<span class="chip">{currentPanel.sourceType === 'upload' ? 'Starting panel' : 'Chosen branch'}</span>
						{#if currentPanel.selectedBranchLabel}
							<span class="min-w-0 truncate text-sm font-medium text-muted">{currentPanel.selectedBranchLabel}</span>
						{/if}
						<span class="ml-auto text-xs text-faint">Tap the panel to preview full size</span>
					</div>
					{#if currentPanel.sceneSummary}
						<div class="mt-3">
							<SceneRead summary={currentPanel.sceneSummary} />
						</div>
					{/if}
				</section>

				<!-- Primary action + optional direction -->
				<section class="card mt-4 p-4">
					<button class="btn btn-primary btn-lg btn-block" disabled={busy !== ''} onclick={() => generateIdeas(direction.trim() || undefined)}>
						{#if busy === 'ideas'}<Spinner /> Reading & brainstorming…{:else}Generate next options{/if}
					</button>
					<div class="mt-3 flex justify-center">
						<button class="btn btn-quiet btn-sm" aria-expanded={showDirection} onclick={() => (showDirection = !showDirection)}>
							{showDirection ? '− Hide direction' : '+ Add a direction (optional)'}
						</button>
					</div>
					{#if showDirection}
						<div class="fade-in mt-1">
							<label class="sr-only" for="direction-input">Direction for the next panel</label>
							<input
								id="direction-input"
								class="field"
								placeholder="e.g. make it suspenseful · same setting · close-up reaction · romantic"
								maxlength="300"
								bind:value={direction}
								disabled={busy === 'ideas'}
							/>
							<p class="mt-1.5 text-xs text-faint">Applies the next time you generate ideas.</p>
						</div>
					{/if}
				</section>

				<!-- Branch ideas sheet -->
				<section class="mt-8 scroll-mt-20" bind:this={ideasSection} id="ideas">
					<div class="flex items-end justify-between gap-3">
						<h2 class="section-title">Next-panel ideas</h2>
						<button
							class="btn btn-quiet btn-sm shrink-0"
							disabled={busy !== ''}
							onclick={() => generateIdeas(direction.trim() || undefined)}
						>
							{#if busy === 'ideas'}Regenerating…{:else}Regenerate ideas{/if}
						</button>
					</div>
					<p class="mt-1.5 text-sm text-muted">
						Three AI takes plus your own <span class="font-semibold text-ember">Custom</span> branch — a prompt, a reference image, or both. Pick up to three to render.
					</p>
					{#if busy === 'ideas' && ideas.length === 0}
						<div class="mt-3 grid gap-3 md:grid-cols-2" aria-hidden="true">
							{#each [1, 2, 3] as n (n)}
								<div class="branch-card">
									<div class="shimmer h-2 w-full"></div>
									<div class="space-y-2 p-4">
										<div class="h-4 w-1/3 rounded bg-surface-2"></div>
										<div class="h-4 w-4/5 rounded bg-surface-2"></div>
										<div class="h-16 w-full rounded bg-surface-2"></div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
					<div class="mt-3 grid gap-3 md:grid-cols-2">
						{#each ideas as idea (idea.id)}
							<IdeaCard
								{idea}
								selected={!!selected[idea.id]}
								disabled={busy !== ''}
								onToggle={toggleIdea}
								onSave={saveIdea}
								onPreview={openIdeaPreview}
							/>
						{/each}
						<CustomBranchCard disabled={busy !== ''} onCreate={createCustomBranch} />
					</div>
					<div class="mt-4 flex flex-col items-center gap-2">
						<button
							class="btn btn-primary btn-lg w-full sm:w-auto sm:min-w-[19rem]"
							disabled={selectedIds.length === 0 || busy !== ''}
							onclick={renderSelected}
						>
							{#if busy === 'render'}
								<Spinner /> Starting renders…
							{:else if selectedIds.length === 0}
								Select 1–3 ideas to render
							{:else}
								Render {selectedIds.length} selected {selectedIds.length === 1 ? 'branch' : 'branches'}
							{/if}
						</button>
						<p class="text-xs text-faint">Only the branches you choose get rendered.</p>
					</div>
				</section>

				<!-- Render results -->
				{#if renders.length > 0}
					<section class="mt-8 scroll-mt-20" bind:this={rendersSection} id="renders">
						<div class="flex items-end justify-between gap-3">
							<h2 class="section-title">Rendered next panels</h2>
							{#if pendingRenders}
								<span class="chip chip-ember"><Spinner size={11} /> rendering</span>
							{/if}
						</div>
						<p class="mt-1.5 text-sm text-muted">Tap an image to preview it full size. Choose one to make it canon and continue from it.</p>
						{#if pendingRenders}
							<div class="mt-3">
								<ProgressStrip label="Rendering next panels" thin />
							</div>
						{/if}
						<div class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
							{#each renders as render (render.id)}
								<RenderCard
									{render}
									busy={busy !== ''}
									onChoose={chooseRender}
									onBranch={branchFrom}
									onRerender={rerender}
									onPreview={openRenderPreview}
								/>
							{/each}
						</div>
					</section>
				{/if}
			{/if}

			<!-- Decision timeline -->
			{#if tree && storySteps.length > 0}
				<section class="mt-10">
					<hr class="rule mb-6" />
					<div class="flex items-end justify-between gap-3">
						<h2 class="section-title">Decision timeline</h2>
						<a href={`/p/${projectId}/read`} class="btn btn-quiet btn-sm shrink-0">Read as comic →</a>
					</div>
					<p class="mt-1.5 text-sm text-muted">
						Every panel you've made, in order — tap any image to preview it, check where each branch sits in the story, or jump back to a panel to take a different turn.
					</p>
					<div class="mt-3">
						<DecisionTimeline
							steps={storySteps}
							currentPanelId={project.currentPanelId}
							disabled={busy !== ''}
							onJump={focusPanel}
							onPreview={openTimelinePreview}
						/>
					</div>
				</section>
			{/if}

			<!-- Branch history -->
			{#if tree && tree.roots.length > 0}
				<section class="mt-10">
					<hr class="rule mb-6" />
					<h2 class="section-title">Branch history</h2>
					<p class="mt-1.5 text-sm text-muted">
						Every chosen panel stays here. Tap an earlier one to go back and take a different turn.
					</p>
					<div class="mt-3">
						<BranchTree
							roots={tree.roots}
							currentPanelId={project.currentPanelId}
							disabled={busy !== ''}
							onFocus={focusPanel}
						/>
					</div>
				</section>
			{/if}
		{/if}
	</main>
</div>

{#if lightbox}
	<Lightbox
		items={lightbox.items}
		index={lightbox.index}
		onClose={() => (lightbox = null)}
		onIndex={(nextIndex) => (lightbox = lightbox ? { ...lightbox, index: nextIndex } : null)}
	/>
{/if}
