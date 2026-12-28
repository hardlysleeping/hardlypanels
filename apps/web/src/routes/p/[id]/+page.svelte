<script lang="ts">
	import PanelArt from "#lib/components/PanelArt.svelte";
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import {
		MAX_IDEAS_PER_RENDER,
		defaultTemplateId,
		MAX_UPLOAD_BYTES,
		UPLOAD_MIME_TYPES,
		panelLabel,
		type BranchIdea,
		type GenerationDirection,
		type HealthResponse,
		type PanelDetail,
		type ProjectDetail,
		type ProjectTree,
		type Render,
		type StoryFormat
	} from '@hardlypanels/shared';
	import {
		api,
		branchLabel,
		buildStorySteps,
		errorMessage,
		imageCostHint,
		previewItemsFromSteps,
		resolveStoryPath,
		type PreviewItem,
		type StepBranch,
		type StoryStep
	} from '#lib';
	import { fetchPanel, fetchProject, fetchTree, getCachedPanel, getCachedProject, getCachedTree } from '#lib/cache.js';
	import { clearStoryPath, pathState } from '#lib/pathState.svelte.js';
	import { reviewPanelLettering, stitchPanelsToPng } from '#lib/stitch.js';
	import BranchCanvas from '#lib/components/BranchCanvas.svelte';
	import BranchTree from '#lib/components/BranchTree.svelte';
	import LetterEditor from '#lib/components/LetterEditor.svelte';
	import CustomBranchCard from '#lib/components/CustomBranchCard.svelte';
	import DecisionTimeline from '#lib/components/DecisionTimeline.svelte';
	import IdeaCard from '#lib/components/IdeaCard.svelte';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import PathPicker from '#lib/components/PathPicker.svelte';
	import ProgressStrip from '#lib/components/ProgressStrip.svelte';
	import PageLayoutPicker from '#lib/components/PageLayoutPicker.svelte';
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

	type Busy = '' | 'uploading' | 'ideas' | 'render' | 'select' | 'focus' | 'custom' | 'reroll' | 'version';
	let busy = $state<Busy>('');
	let ideasMore = $state(false);
	let rerollingId = $state('');
	let ideaDirection = $state<GenerationDirection>('after');

	const busyLabel = $derived(
		busy === 'uploading'
			? 'Uploading and reading the panel…'
			: busy === 'ideas'
				? ideasMore
					? 'Reading the panel and dreaming up more branches…'
					: ideaDirection === 'before'
					? 'Reading the panel and imagining what came before…'
					: 'Reading the panel and dreaming up branches…'
				: busy === 'reroll'
					? 'Rolling a fresh take on that branch…'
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

	// Stitched strip download (webtoon projects)
	let stripBusy = $state(false);
	let stripError = $state('');
	let stripNotice = $state('');
	let stripIssues = $state<Array<{ panelId: string; index: number; warnings: string[] }>>([]);
	let stripReviewToken = 0;

	// Story continuity (project bible)
	let storyOpen = $state(false);
	let storyFormat = $state<StoryFormat>('panel');
	let storyStyle = $state('');
	let storyCast = $state('');
	let storySaving = $state(false);
	let storyError = $state('');
	let storySyncedKey = '';

	const currentPanel = $derived(project?.currentPanel ?? null);
	const isWebtoon = $derived(project?.project.format === 'webtoon');
	const ideas = $derived(detail?.ideas ?? []);
	const filteredIdeas = $derived(ideas.filter((idea) => (idea.direction ?? 'after') === ideaDirection));
	const renders = $derived(detail?.renders ?? []);
	let panelCount = $state(1);
	let layoutTemplate = $derived(defaultTemplateId(panelCount, isWebtoon ? 'webtoon' : 'panel'));
	const selectedIds = $derived(Object.keys(selected).filter((id) => selected[id]));
	const pendingIdeas = $derived(new Set(renders.filter((r) => r.status === 'pending').map((r) => r.branchIdeaId)));
	const pendingRenders = $derived(pendingIdeas.size > 0);
	const duplicate = $derived(selectedIds.some((id) => pendingIdeas.has(id)));
	const renderDirection = $derived.by<GenerationDirection | 'mixed'>(() => {
		if (renders.length === 0) return 'after';
		const directions = new Set(renders.map((r) => r.idea?.direction ?? 'after'));
		if (directions.size > 1) return 'mixed';
		return directions.has('before') ? 'before' : 'after';
	});
	const renderHeading = $derived(
		renderDirection === 'before'
			? 'Rendered previous panels'
			: renderDirection === 'after'
				? 'Rendered next panels'
				: 'Rendered branch panels'
	);
	const renderProgressLabel = $derived(
		renderDirection === 'before'
			? 'Rendering previous panels'
			: renderDirection === 'after'
				? 'Rendering next panels'
				: 'Rendering panels'
	);
	const breadcrumb = $derived(tree?.breadcrumb ?? []);
	const storedPathIds = $derived(pathState.selected[projectId] ?? null);
	const activePath = $derived(tree ? resolveStoryPath(tree, storedPathIds) : null);
	const pathIds = $derived(activePath?.panelIds ?? breadcrumb.map((crumb) => crumb.id));
	const crumbs = $derived.by(() => {
		if (activePath && activePath.steps.length > 0) {
			return activePath.steps.map((step, index) => ({
				id: step.panel.id,
				label: panelLabel(step.panel, index),
				active: step.panel.id === project?.currentPanelId
			}));
		}
		return breadcrumb.map((crumb) => ({ ...crumb, active: crumb.id === project?.currentPanelId }));
	});
	const textLive = $derived(!!health && health.providers.text !== 'mock');
	const storySteps = $derived(tree ? buildStorySteps(tree.roots, pathIds) : []);
	// Canonical path in breadcrumb order (chronological), falling back to the
	// flagged-on-path steps if the breadcrumb is momentarily empty.
	const pathSteps = $derived.by<StoryStep[]>(() => {
		if (activePath && activePath.steps.length > 0) return activePath.steps;
		const byId = new Map(storySteps.map((step) => [step.panel.id, step]));
		const ordered = pathIds
			.map((id) => byId.get(id))
			.filter((step): step is StoryStep => !!step);
		return ordered.length > 0 ? ordered : storySteps.filter((step) => step.onPath);
	});
	$effect(() => {
		const panels = isWebtoon ? pathSteps.map((step) => step.panel) : [];
		const token = ++stripReviewToken;
		stripIssues = [];
		if (panels.length === 0) return;
		void reviewPanelLettering(panels).then((issues) => {
			if (token === stripReviewToken) stripIssues = issues;
		});
	});
	const timelinePreview = $derived(previewItemsFromSteps(storySteps));
	const doneRenders = $derived(renders.filter((render) => render.status === 'done' && render.imageUrl));
	const storyDirty = $derived.by(() => {
		const p = project?.project;
		if (!p) return false;
		return storyFormat !== p.format || storyStyle !== p.stylePrompt || storyCast !== p.cast.join('\n');
	});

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
		const [proj, fetchedTree] = await Promise.all([fetchProject(projectId), fetchTree(projectId)]);
		project = proj;
		tree = fetchedTree;
		if (proj.currentPanelId) {
			const nextDetail = await fetchPanel(proj.currentPanelId);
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
		detail = await fetchPanel(id);
	}

	async function refreshTree(): Promise<void> {
		try {
			tree = await fetchTree(projectId);
		} catch {
			/* non-fatal: the tree catches up on the next refresh */
		}
	}

	async function init(): Promise<void> {
		const cachedProject = getCachedProject(projectId);
		const cachedTree = getCachedTree(projectId);
		if (cachedProject && cachedTree) {
			project = cachedProject;
			tree = cachedTree;
			detail = cachedProject.currentPanelId ? getCachedPanel(cachedProject.currentPanelId) : null;
			loaded = true;
		} else {
			loaded = false;
		}
		loadError = '';
		error = '';
		notice = '';
		try {
			const healthPromise = api.health().catch(() => null);
			await refreshAll();
			health = await healthPromise;
			loaded = true;
		} catch (err) {
			if (!loaded) loadError = errorMessage(err);
			loaded = true;
		}
	}

	let startedFor = '';
	$effect(() => {
		const id = projectId;
		if (!id || id === startedFor) return;
		startedFor = id;
		ideaDirection = page.url.searchParams.get('direction') === 'before' ? 'before' : 'after';
		void init();
	});

	// Keep the continuity editor in step with the saved project, without clobbering unsaved edits.
	$effect(() => {
		const p = project?.project;
		if (!p) return;
		const savedCast = p.cast.join('\n');
		const key = `${p.id}:${p.updatedAt}:${p.format}:${p.stylePrompt}:${savedCast}`;
		if (key === storySyncedKey) return;
		const sameProject = storySyncedKey.startsWith(`${p.id}:`);
		const dirty =
			sameProject && (storyFormat !== p.format || storyStyle !== p.stylePrompt || storyCast !== savedCast);
		storySyncedKey = key;
		if (dirty) return;
		storyFormat = p.format;
		storyStyle = p.stylePrompt;
		storyCast = savedCast;
		storyError = '';
	});

	// Poll while any render for the current panel is pending.
	let hadPending = false;
	$effect(() => {
		const pending = pendingRenders;
		const panelId = detail?.panel.id;
		if (!pending || !panelId) {
			if (hadPending) {
				hadPending = false;
				void api.health().then((fresh) => { health = fresh; }).catch(() => {});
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

	// ---- webtoon strip download ---------------------------------------------

	async function downloadStrip(): Promise<void> {
		if (stripBusy) return;
		stripError = '';
		stripNotice = '';
		const steps = pathSteps.length > 0 ? pathSteps : storySteps.filter((step) => step.panel.id === currentPanel?.id);
		if (steps.length === 0) {
			stripError = 'There are no panels on the chosen path to stitch yet.';
			return;
		}
		stripBusy = true;
		try {
			const blob = await stitchPanelsToPng(
				steps.map((step) => step.panel),
				{ width: 1200 }
			);
			const objectUrl = URL.createObjectURL(blob);
			const anchor = document.createElement('a');
			anchor.href = objectUrl;
			anchor.download = `hardlypanels-${projectId || 'story'}-strip.png`;
			document.body.appendChild(anchor);
			anchor.click();
			anchor.remove();
			setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
			stripNotice = `Strip downloaded with ${steps.length} ${steps.length === 1 ? 'panel' : 'panels'}.`;
		} catch (err) {
			stripError = errorMessage(err);
		} finally {
			stripBusy = false;
		}
	}

	// ---- branching loop -----------------------------------------------------

	function setIdeaDirection(next: GenerationDirection): void {
		if (next === ideaDirection || busy === 'ideas') return;
		ideaDirection = next;
		selected = {};
		notice = '';
		error = '';
	}

	async function generateIdeas(
		instruction?: string,
		forDirection: GenerationDirection = ideaDirection,
		append = false
	): Promise<void> {
		const panelId = currentPanel?.id;
		if (!panelId || busy === 'ideas' || busy === 'uploading') return;
		error = '';
		notice = '';
		ideasMore = append;
		busy = 'ideas';
		try {
			const cleanInstruction = instruction?.trim() || undefined;
			const res = await api.generateIdeas(panelId, cleanInstruction, forDirection, append);
			await refreshAll(append);
			await scrollTo(ideasSection);
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
			ideasMore = false;
		}
	}

	async function saveStory(): Promise<void> {
		if (storySaving || busy) return;
		storyError = '';
		storySaving = true;
		try {
			const cast = storyCast
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean);
			const updated = await api.updateProject(projectId, {
				format: storyFormat,
				stylePrompt: storyStyle.trim(),
				cast
			});
			project = updated;
			const savedCast = updated.project.cast.join('\n');
			storySyncedKey = `${updated.project.id}:${updated.project.updatedAt}:${updated.project.format}:${updated.project.stylePrompt}:${savedCast}`;
			storyFormat = updated.project.format;
			storyStyle = updated.project.stylePrompt;
			storyCast = savedCast;
			error = '';
			notice = 'Story continuity saved. New renders will follow this style and cast.';
			void refreshTree();
		} catch (err) {
			storyError = errorMessage(err);
		} finally {
			storySaving = false;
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

	async function createCustomBranch(input: {
		prompt: string;
		title: string;
		reference: File | null;
		direction: GenerationDirection;
	}): Promise<void> {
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

	function replaceIdea(updated: BranchIdea): void {
		if (detail) {
			detail = { ...detail, ideas: detail.ideas.map((item) => (item.id === updated.id ? updated : item)) };
		}
	}

	async function rerollIdea(id: string): Promise<void> {
		if (busy) return;
		error = '';
		notice = '';
		rerollingId = id;
		busy = 'reroll';
		try {
			const { idea } = await api.rerollIdea(id, direction.trim() || undefined);
			replaceIdea(idea);
			void refreshTree();
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
			rerollingId = '';
		}
	}

	async function setIdeaVersion(id: string, index: number): Promise<void> {
		if (busy) return;
		error = '';
		notice = '';
		busy = 'version';
		try {
			const { idea } = await api.setIdeaVersion(id, index);
			replaceIdea(idea);
			void refreshTree();
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = '';
		}
	}

	async function saveIdea(id: string, patch: { title: string; description: string }): Promise<void> {
		const { idea } = await api.updateIdea(id, patch);
		replaceIdea(idea);
		void refreshTree();
	}

	async function renderSelected(): Promise<void> {
		const panelId = currentPanel?.id;
		if (!panelId || selectedIds.length === 0 || duplicate || busy) return;
		error = '';
		notice = '';
		busy = 'render';
		try {
			await api.renderIdeas(panelId, selectedIds, { panelCount, layoutTemplate });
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
		const dir: GenerationDirection = render.idea?.direction ?? 'after';
		busy = 'select';
		try {
			await api.selectRender(render.id);
			await refreshAll();
			busy = '';
			window.scrollTo({ top: 0, behavior: 'smooth' });
			if (dir === 'before') {
				// Choosing a previous panel splices it into the chain; don't generate ideas on top of it.
				notice =
					'Previous panel created and placed before the current one. The canonical story chain now leads into it.';
				return;
			}
			// Keep the loop moving: suggest the next three branches for the chosen panel.
			if (ideaDirection !== 'after') {
				ideaDirection = 'after';
				selected = {};
			}
			await generateIdeas(undefined, 'after');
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
		busy = 'render';
		try {
			await api.rerender(render.id, prompt);
			await refreshDetail();
			await refreshTree();
			await scrollTo(rendersSection);
		} catch (err) {
			throw err instanceof Error ? err : new Error(errorMessage(err));
		} finally {
			busy = '';
		}
	}

	async function focusPanel(panelId: string): Promise<void> {
		if (busy || panelId === project?.currentPanelId) return;
		error = '';
		notice = '';
		busy = 'focus';
		try {
			if (!pathIds.includes(panelId)) clearStoryPath(projectId);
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

{#snippet directionSwitch(label: string)}
	<div class="seg" role="group" aria-label={label}>
		<button
			type="button"
			class="seg-btn"
			aria-pressed={ideaDirection === 'after'}
			title="Panels that continue after this one"
			disabled={busy !== ''}
			onclick={() => setIdeaDirection('after')}
		>
			After
		</button>
		<button
			type="button"
			class="seg-btn"
			aria-pressed={ideaDirection === 'before'}
			title="Panels that lead into this one"
			disabled={busy !== ''}
			onclick={() => setIdeaDirection('before')}
		>
			Before
		</button>
	</div>
{/snippet}

<div>
	<main class="mx-auto w-full max-w-5xl px-4 pb-24 pt-5 sm:px-6">
		{#if project && crumbs.length > 1}
			<nav
				aria-label="Branch path"
				class="no-scrollbar -mx-4 mb-4 flex items-center gap-1 overflow-x-auto border-b border-line-soft px-4 pb-2 text-xs sm:mx-0 sm:px-0"
			>
				{#each crumbs as crumb, index (crumb.id)}
					{#if index > 0}
						<span class="shrink-0 text-faint" aria-hidden="true">›</span>
					{/if}
					<button
						type="button"
						class="min-h-11 max-w-[11rem] shrink-0 truncate rounded-full border px-2.5 py-1 font-medium transition {crumb.active
							? 'border-ember/60 bg-ember/10 text-ember'
							: 'border-line text-muted enabled:hover:border-line enabled:hover:text-cream'}"
						aria-current={crumb.active ? 'page' : undefined}
						disabled={busy !== '' || crumb.active}
						onclick={() => focusPanel(crumb.id)}
					>
						{crumb.label}
					</button>
				{/each}
			</nav>
		{/if}
		{#if !loaded}
			<div role="status" aria-live="polite">
				<span class="sr-only">Opening story…</span>
				<div class="space-y-4" aria-hidden="true">
					<div class="card overflow-hidden">
						<div class="shimmer aspect-[4/3] max-h-[48vh] w-full"></div>
						<div class="flex items-center gap-2 p-4">
							<div class="h-5 w-24 rounded-full bg-surface-2"></div>
							<div class="h-5 w-40 rounded-full bg-surface-2"></div>
						</div>
					</div>
					<div class="card space-y-3 p-4 sm:p-5">
						<div class="h-4 w-1/3 rounded bg-surface-2"></div>
						<div class="h-12 w-full rounded-full bg-surface-2"></div>
						<div class="mx-auto h-4 w-40 rounded bg-surface-2"></div>
					</div>
					<div class="grid gap-3 md:grid-cols-2">
						{#each [1, 2] as n (n)}
							<div class="branch-card">
								<div class="shimmer h-1.5 w-full"></div>
								<div class="space-y-2.5 p-4">
									<div class="h-4 w-1/3 rounded bg-surface-2"></div>
									<div class="h-5 w-4/5 rounded bg-surface-2"></div>
									<div class="h-16 w-full rounded bg-surface-2"></div>
									<div class="h-10 w-full rounded-full bg-surface-2"></div>
								</div>
							</div>
						{/each}
					</div>
				</div>
			</div>
		{:else if loadError}
			<div class="card mx-auto mt-10 flex max-w-md flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not open this story.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<div class="flex flex-wrap gap-2">
					<button type="button" class="btn btn-sm btn-primary min-h-11" onclick={() => init()}>Try again</button>
					<a class="btn btn-sm min-h-11" href="/">Back to stories</a>
				</div>
			</div>
		{:else if project}
			{#if busy && busyLabel}
				<div class="notice mb-4" role="status" aria-live="polite">
					<Spinner />
					<div class="min-w-0 flex-1">
						<div>{busyLabel}</div>
						<div class="mt-2">
							<ProgressStrip label={busyLabel} thin />
						</div>
					</div>
				</div>
			{/if}
			{#if error}
				<div class="notice notice-error mb-4" role="alert">
					<span class="min-w-0 flex-1">{error}</span>
					<button type="button" class="notice-action min-h-11" onclick={() => (error = '')}>Dismiss</button>
				</div>
			{/if}
			{#if notice}
				<div class="notice notice-ok mb-4" role="status" aria-live="polite">
					<span class="min-w-0 flex-1">{notice}</span>
					<button type="button" class="notice-action min-h-11" onclick={() => (notice = '')}>Dismiss</button>
				</div>
			{/if}

			<!-- Story continuity -->
			<details class="card mb-4 overflow-hidden" bind:open={storyOpen}>
				<summary class="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
					<span class="text-sm font-semibold text-cream">Story continuity</span>
					<span class="chip">{project.project.format === 'webtoon' ? 'Vertical strip' : 'Panel'}</span>
					{#if storyDirty}
						<span class="chip chip-ember">Unsaved</span>
					{/if}
					<span class="ml-auto inline-flex items-center gap-1.5 text-xs text-faint">
						{storyOpen ? 'Hide' : 'Style & cast'}
						<span class="disclosure-chevron inline-block text-[0.95rem] leading-none {storyOpen ? 'disclosure-chevron-open' : ''}" aria-hidden="true">›</span>
					</span>
				</summary>
				<div class="border-t border-line-soft px-4 pb-4 pt-3.5">
					<p class="text-xs leading-relaxed text-faint">
						Style and cast guide every render. Leave either empty and vision analysis fills it from your first panel's image.
					</p>
					<div class="mt-3">
						<span class="text-xs font-semibold text-muted">Format</span>
						<div class="seg mt-1.5" role="group" aria-label="Story format">
							<button
								type="button"
								class="seg-btn"
								aria-pressed={storyFormat === 'panel'}
								disabled={storySaving || busy !== ''}
								onclick={() => (storyFormat = 'panel')}
							>
								Panel
							</button>
							<button
								type="button"
								class="seg-btn"
								aria-pressed={storyFormat === 'webtoon'}
								disabled={storySaving || busy !== ''}
								onclick={() => (storyFormat = 'webtoon')}
							>
								Vertical strip
							</button>
						</div>
						<p class="mt-1.5 text-xs text-faint">Vertical strip renders tall webtoon panels that stack seamlessly in the reader.</p>
					</div>
					<label class="mt-3 block text-xs font-semibold text-muted" for="story-style">Style prompt</label>
					<textarea
						id="story-style"
						class="field mt-1.5 !py-2.5 text-[0.92rem]"
						rows="3"
						maxlength="1200"
						placeholder="e.g. 1980s hand-inked comic, heavy shadows, muted teal and rust palette"
						bind:value={storyStyle}
						disabled={storySaving || busy !== ''}
					></textarea>
					<label class="mt-3 block text-xs font-semibold text-muted" for="story-cast">
						Cast <span class="font-normal text-faint">· one character per line</span>
					</label>
					<textarea
						id="story-cast"
						class="field mt-1.5 !py-2.5 text-[0.92rem]"
						rows="4"
						placeholder="e.g. Mara — mid-20s, shoulder-length black hair, scar over left brow, olive field jacket"
						bind:value={storyCast}
						disabled={storySaving || busy !== ''}
					></textarea>
					<p class="mt-1.5 text-xs text-faint">Auto-fills from vision analysis when left empty · up to 12 characters.</p>
					{#if storyError}
						<p class="mt-2 text-xs text-danger" role="alert">{storyError}</p>
					{/if}
					<div class="mt-3 flex flex-wrap items-center justify-between gap-2">
						<span class="text-xs font-semibold {storyDirty ? 'text-ember' : 'text-natural'}" role="status" aria-live="polite">
							{storyDirty ? 'Unsaved changes' : 'Saved'}
						</span>
						<button type="button" class="btn btn-sm btn-primary min-h-11" disabled={storySaving || busy !== ''} onclick={() => void saveStory()}>
							{#if storySaving}<Spinner size={12} /> Saving…{:else}Save continuity{/if}
						</button>
					</div>
				</div>
			</details>

			{#if !currentPanel}
				<!-- Empty project: the first upload -->
				<section class="card card-key fade-in mx-auto max-w-xl p-5 sm:p-7">
					<p class="eyebrow">New story</p>
					<h2 class="display mt-1.5 text-4xl sm:text-5xl">Start with a panel.</h2>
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
						<div class="panel-frame mt-5">
							<button type="button" class="block w-full cursor-pointer" onclick={pickFile} aria-label="Change the selected image">
								<img src={previewUrl} alt="Selected panel preview" class="max-h-[46vh] w-full bg-ink-2 object-contain" />
							</button>
						</div>
						<div class="mt-2 flex items-center justify-between gap-3 text-xs text-faint">
							<span class="min-w-0 truncate">{chosenFile?.name}</span>
							<button type="button" class="min-h-11 shrink-0 underline underline-offset-2 transition hover:text-cream" onclick={pickFile}>Change image</button>
						</div>
					{:else}
						<button
							type="button"
							onclick={pickFile}
							class="mt-5 flex min-h-11 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-ink-2/70 px-4 py-10 text-center transition hover:border-ember/60"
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

					<button type="button" class="btn btn-primary btn-lg btn-block mt-4" disabled={!chosenFile || busy !== ''} onclick={uploadFirstPanel}>
						{#if busy === 'uploading'}<Spinner /> Uploading & reading…{:else}Use this panel{/if}
					</button>
					<p class="mt-3 text-center text-xs text-faint">You'll get three varied next-panel ideas in one tap.</p>
				</section>
			{:else}
				<!-- Current panel -->
				<section class="fade-in">
					<div class="panel-frame">
						<button
							type="button"
							class="group relative block w-full cursor-zoom-in"
							onclick={openCurrentPanelPreview}
							aria-label="Open the current panel full size"
						>
							<PanelArt panel={currentPanel} alt="Current comic panel" limit="62vh" />
							<span class="pointer-events-none absolute bottom-3 right-3 grid h-9 w-9 place-items-center rounded-full border border-cream/15 bg-ink/80 text-sm text-cream transition group-hover:border-ember/60 group-hover:text-ember" aria-hidden="true">⤢</span>
						</button>
					</div>
					<div class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2">
						<span class="chip">{currentPanel.sourceType === 'upload' ? 'Starting panel' : 'Chosen branch'}</span>
						{#if currentPanel.selectedBranchLabel}
							<span class="min-w-0 truncate text-sm font-medium text-muted">{currentPanel.selectedBranchLabel}</span>
						{/if}
						<div class="ml-auto flex flex-wrap items-center gap-2">
							{#key currentPanel.id}
								<LetterEditor panel={currentPanel} saved={()=>refreshAll(true)} live={textLive} />
							{/key}
							{#if isWebtoon}
								<button
									type="button"
									class="btn btn-sm min-h-11"
									disabled={stripBusy}
									aria-busy={stripBusy ? 'true' : undefined}
									onclick={() => void downloadStrip()}
									title="Stitch the chosen path into one downloadable PNG"
								>
									{#if stripBusy}<Spinner size={12} /> Stitching strip…{:else}Download strip (.png){/if}
								</button>
							{/if}
							<span class="text-xs text-faint">Tap the panel to preview full size</span>
						</div>
					</div>
					{#if stripError}
						<p class="notice notice-error mt-2" role="alert">{stripError}</p>
					{/if}
					{#if stripNotice}
						<p class="notice notice-ok mt-2" role="status" aria-live="polite">{stripNotice}</p>
					{/if}
					{#if isWebtoon && stripIssues.length > 0}
						<div class="notice mt-2 border-ember/50 bg-ember/5" role="status" aria-live="polite">
							<div class="min-w-0">
								<p class="text-sm font-semibold text-cream">Check lettering before export</p>
								<ul class="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed">
									{#each stripIssues as issue (issue.panelId)}
										{#each issue.warnings as warning (warning)}
											<li>Panel {issue.index + 1}: {warning}</li>
										{/each}
									{/each}
								</ul>
							</div>
						</div>
					{/if}
					{#if currentPanel.sceneSummary}
						<div class="mt-3">
							<SceneRead summary={currentPanel.sceneSummary} />
						</div>
					{/if}
				</section>

				<!-- Primary action + optional direction -->
				<section class="card mt-4 p-4 sm:p-5">
					<div class="flex flex-wrap items-center justify-between gap-3">
						<div class="min-w-0">
							<h2 class="text-sm font-semibold text-cream">Branch direction</h2>
							<p class="mt-0.5 text-xs leading-relaxed text-faint">
								{ideaDirection === 'before' ? 'Imagine a panel that leads into this one.' : 'Imagine what happens in the next panel.'}
							</p>
						</div>
						{@render directionSwitch('Branch direction')}
					</div>
					<button
						type="button"
						class="btn btn-primary btn-lg btn-block mt-3"
						disabled={busy !== ''}
						onclick={() => generateIdeas(direction.trim() || undefined)}
					>
						{#if busy === 'ideas'}<Spinner /> Reading & brainstorming…{:else}
							{ideaDirection === 'before' ? 'Generate previous options' : 'Generate next options'}
						{/if}
					</button>
					{#if busy === 'ideas'}
						<div class="mt-3">
							<ProgressStrip label={busyLabel} thin />
						</div>
					{/if}
					<div class="mt-2 flex justify-center">
						<button
							type="button"
							class="btn btn-quiet btn-sm min-h-11"
							aria-expanded={showDirection}
							aria-controls="direction-panel"
							onclick={() => (showDirection = !showDirection)}
						>
							{showDirection ? '− Hide direction' : '+ Add a direction (optional)'}
						</button>
					</div>
					{#if showDirection}
						<div class="fade-in mt-1" id="direction-panel">
							<label class="sr-only" for="direction-input">
								{ideaDirection === 'before' ? 'Direction for the previous panel' : 'Direction for the next panel'}
							</label>
							<input
								id="direction-input"
								class="field"
								placeholder={ideaDirection === 'before'
									? 'e.g. tension right before · same setting · she holds the letter · quiet dread'
									: 'e.g. make it suspenseful · same setting · close-up reaction · romantic'}
								maxlength="300"
								bind:value={direction}
								disabled={busy === 'ideas'}
							/>
							<div class="mt-2 flex flex-wrap gap-2">
								{#each ['Slow down', 'Build tension', 'Advance the plot', 'Silent beat'] as pace (pace)}
									<button class="btn btn-sm" disabled={busy!==''} onclick={()=>direction=[direction.trim(),pace].filter(Boolean).join('. ').slice(0,300)}>{pace}</button>
								{/each}
							</div>
							<p class="mt-1.5 text-xs text-faint">Applies the next time you generate ideas.</p>
						</div>
					{/if}
				</section>

				<!-- Branch ideas sheet -->
				<section class="mt-8 scroll-mt-28" bind:this={ideasSection} id="ideas">
					<div class="flex flex-wrap items-end justify-between gap-2">
						<div class="min-w-0">
							<h2 class="section-title">{ideaDirection === 'before' ? 'Previous-panel ideas' : 'Next-panel ideas'}</h2>
						</div>
						<div class="flex flex-wrap items-center gap-2">
							<button
								type="button"
								class="btn btn-quiet btn-sm min-h-11 shrink-0"
								disabled={busy !== ''}
								onclick={() => generateIdeas(direction.trim() || undefined)}
							>
								{#if busy === 'ideas' && !ideasMore}Regenerating…{:else}Regenerate ideas{/if}
							</button>
						</div>
					</div>
					<p class="mt-1.5 text-sm text-muted">
						{#if ideaDirection === 'before'}
							AI takes on what leads into this panel — natural, action, mystery, comedy and more, with Show more for fresh angles — plus your own <span class="font-semibold text-ember">Custom</span> branch (a prompt, a reference image, or both). Pick up to three to render.
						{:else}
							AI takes on what happens next — natural, action, mystery, comedy and more, with Show more for fresh angles — plus your own <span class="font-semibold text-ember">Custom</span> branch (a prompt, a reference image, or both). Pick up to three to render.
						{/if}
					</p>
					{#if busy === 'ideas' && filteredIdeas.length === 0}
						<div class="mt-3 grid gap-3 md:grid-cols-2" aria-hidden="true">
							{#each [1, 2, 3] as n (n)}
								<div class="branch-card">
									<div class="shimmer h-1.5 w-full"></div>
									<div class="space-y-2.5 p-4">
										<div class="h-4 w-1/3 rounded bg-surface-2"></div>
										<div class="h-5 w-4/5 rounded bg-surface-2"></div>
										<div class="h-20 w-full rounded bg-surface-2"></div>
										<div class="h-10 w-full rounded-full bg-surface-2"></div>
									</div>
								</div>
							{/each}
						</div>
					{:else if filteredIdeas.length === 0}
						<p class="mt-3 rounded-xl border border-dashed border-line bg-ink-2/50 px-4 py-5 text-center text-sm text-faint">
							{#if ideaDirection === 'before'}
								No previous-panel ideas yet. Generate previous options or add a custom branch below.
							{:else}
								No next-panel ideas yet. Generate next options or add a custom branch below.
							{/if}
						</p>
					{/if}
					<div class="mt-3 grid gap-3 md:grid-cols-2">
						{#each filteredIdeas as idea (idea.id)}
							<IdeaCard
								{idea}
								selected={!!selected[idea.id]}
								disabled={busy !== ''}
								rerolling={busy === 'reroll' && rerollingId === idea.id}
								onToggle={toggleIdea}
								onReroll={rerollIdea}
								onVersion={setIdeaVersion}
								onSave={saveIdea}
								onPreview={openIdeaPreview}
							/>
						{/each}
						<CustomBranchCard disabled={busy !== ''} direction={ideaDirection} onCreate={createCustomBranch} />
					</div>
					{#if filteredIdeas.length > 0}
						<div class="mt-4 flex flex-col items-center gap-1.5">
							<button
								type="button"
								class="btn btn-quiet min-h-11 w-full sm:w-auto"
								disabled={busy !== ''}
								onclick={() => generateIdeas(direction.trim() || undefined, ideaDirection, true)}
							>
								{#if busy === 'ideas' && ideasMore}<Spinner /> Generating more…{:else}Show more ideas{/if}
							</button>
							<p class="text-xs text-faint">Not feeling these? Show more adds three fresh options without replacing them.</p>
						</div>
					{/if}
					<PageLayoutPicker
						bind:count={panelCount}
						bind:template={layoutTemplate}
						branches={selectedIds.length}
						disabled={busy !== ''}
					/>
					<div class="mt-4 flex flex-col items-center gap-2">
						{#if selectedIds.length}
							<p role="status" class="text-center text-sm text-muted">
								{duplicate ? 'A selected branch is already rendering. Deselect it to start the others.' : imageCostHint(health, selectedIds.length * panelCount)}
							</p>
						{/if}
						<button
							type="button"
							class="btn btn-primary btn-lg w-full sm:w-auto sm:min-w-[19rem]"
							disabled={selectedIds.length === 0 || duplicate || busy !== ''}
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
					</div>
				</section>

				<!-- Render results -->
				{#if renders.length > 0}
					<section class="mt-8 scroll-mt-28" bind:this={rendersSection} id="renders">
						<div class="flex flex-wrap items-end justify-between gap-3">
							<h2 class="section-title">{renderHeading}</h2>
							{#if pendingRenders}
								<span class="chip chip-ember" role="status" aria-live="polite"><Spinner size={11} /> rendering</span>
							{/if}
						</div>
						<p class="mt-1.5 text-sm text-muted">Tap an image to preview it full size. Choose one to make it canon and continue from it.</p>
						{#if pendingRenders}
							<div class="mt-3">
								<ProgressStrip label={renderProgressLabel} thin />
							</div>
						{/if}
						<div class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
							{#each renders as render (render.id)}
								<RenderCard
									{render}
									{health}
									inProgress={pendingIdeas.has(render.branchIdeaId)}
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

			<!-- Story canvas preview -->
			{#if tree && tree.roots.length > 0}
				<section class="mt-10 scroll-mt-28" id="story-canvas">
					<hr class="rule mb-6" />
					<div class="flex flex-wrap items-end justify-between gap-3">
						<div class="min-w-0">
							<h2 class="section-title">Story canvas</h2>
							<p class="mt-1.5 max-w-2xl text-sm text-muted">
								Every chosen panel stays in the story map — including panels inserted before or after. Click a panel to make it the current one, or open the full canvas to compare branches.
							</p>
						</div>
						<a
							href={`/p/${projectId}/canvas`}
							class="btn btn-quiet btn-sm min-h-11 shrink-0"
						>Open full canvas →</a
						>
					</div>
					<div class="mt-4">
						<PathPicker {projectId} {tree} />
					</div>
					<div class="canvas-preview mt-3 overflow-hidden rounded-[1.25rem] border border-line bg-ink">
						<BranchCanvas
							{projectId}
							viewKey="create-preview"
							{pathIds}
							selectedId={project.currentPanelId ?? ''}
							roots={tree.roots}
							links={tree.links ?? []}
							currentPanelId={project.currentPanelId}
							disabled={busy !== ''}
							onFocus={focusPanel}
						/>
					</div>
					<details class="card mt-4 overflow-hidden px-4 sm:px-5">
						<summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-3 text-sm font-semibold text-cream [&::-webkit-details-marker]:hidden">
							<span class="flex items-center gap-2"><span class="text-muted" aria-hidden="true">↳</span> List view</span>
							<span class="text-xs font-normal text-faint">Accessible tree of every panel</span>
						</summary>
						<div class="border-t border-line-soft py-3">
							<BranchTree
								roots={tree.roots}
								currentPanelId={project.currentPanelId}
								disabled={busy !== ''}
								onFocus={focusPanel}
							/>
						</div>
					</details>
				</section>
			{/if}

			<!-- Decision timeline -->
			{#if tree && storySteps.length > 0}
				<section class="mt-10">
					<hr class="rule mb-6" />
					<div class="flex flex-wrap items-end justify-between gap-3">
						<h2 class="section-title">Decision timeline</h2>
						<a href={`/p/${projectId}/read`} class="btn btn-quiet btn-sm min-h-11 shrink-0">Read as comic →</a>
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

<style>
	.canvas-preview {
		height: clamp(360px, 46vh, 460px);
	}
	.canvas-preview :global(.branch-canvas) {
		border: 0;
		border-radius: 0;
	}
	@media (max-width: 520px) {
		.canvas-preview {
			height: 360px;
		}
	}
	.disclosure-chevron {
		transition: transform 150ms ease;
	}
	.disclosure-chevron-open {
		transform: rotate(90deg);
	}
	@media (prefers-reduced-motion: reduce) {
		.disclosure-chevron {
			transition: none;
		}
	}
</style>
