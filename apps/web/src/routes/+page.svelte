<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { HealthResponse, ProjectSummary } from '@hardlypanels/shared';
	import { api, errorMessage, timeAgo } from '#lib';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	let health = $state<HealthResponse | null>(null);
	let projects = $state<ProjectSummary[]>([]);
	let loading = $state(true);
	let loadError = $state('');
	let title = $state('');
	let creating = $state(false);
	let formError = $state('');

	const textLive = $derived(!!health && health.providers.text !== 'mock');
	const imageLive = $derived(!!health && health.providers.image !== 'mock');
	const statusLabel = $derived(health ? (textLive && imageLive ? 'Live AI' : textLive || imageLive ? 'Partly live' : 'Demo mode') : '');

	const steps = [
		['01', 'Upload a panel', 'A screenshot, manga panel or storyboard frame.'],
		['02', 'Pick a branch', 'Natural, Drama, Twist — or write your own Custom branch.'],
		['03', 'Render & continue', 'Render only what you like, choose one, keep going.']
	] as const;

	async function load(): Promise<void> {
		loading = true;
		loadError = '';
		try {
			const [h, list] = await Promise.all([api.health().catch(() => null), api.listProjects()]);
			health = h;
			projects = list.projects;
		} catch (err) {
			loadError = errorMessage(err);
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		void load();
	});

	async function startStory(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (creating) return;
		creating = true;
		formError = '';
		try {
			const detail = await api.createProject(title.trim());
			await goto(`/p/${detail.project.id}`);
		} catch (err) {
			formError = errorMessage(err);
			creating = false;
		}
	}
</script>

<svelte:head>
	<title>HardlyPanels — what happens next?</title>
</svelte:head>

<header class="border-b border-line-soft/70">
	<div class="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3.5 sm:px-6">
		<a href="/" class="flex items-center gap-2.5 text-cream" aria-label="HardlyPanels home">
			<BrandMark size={28} />
			<span class="display text-[1.45rem] leading-none">HardlyPanels</span>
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
			<a href="/settings" class="btn btn-quiet btn-sm" title="AI keys and model settings" aria-label="Settings">
				<span aria-hidden="true">⚙</span><span class="hidden sm:inline">Settings</span>
			</a>
		</span>
	</div>
</header>

<main class="mx-auto w-full max-w-5xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
	<section class="fade-in">
		<p class="text-[11px] font-bold uppercase tracking-[0.18em] text-ember">Branching comic continuation</p>
		<h1 class="display mt-2 text-6xl sm:text-7xl lg:text-8xl">
			What happens<br /><span class="text-ember">next?</span>
		</h1>
		<p class="mt-4 max-w-xl text-[1.02rem] leading-relaxed text-muted">
			Upload a comic panel. Get three ways the next panel could go — or add your own custom branch. Render the branches you like, pick one, and keep the story moving.
		</p>

		<form class="card mt-7 flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center" onsubmit={startStory}>
			<label class="sr-only" for="story-title">Story title</label>
			<input
				id="story-title"
				class="field flex-1 !border-transparent !bg-transparent"
				placeholder="Name your story (optional)"
				maxlength="80"
				bind:value={title}
				disabled={creating}
			/>
			<button type="submit" class="btn btn-primary btn-lg shrink-0" disabled={creating}>
				{#if creating}<Spinner /> Starting…{:else}Start a story →{/if}
			</button>
		</form>
		{#if formError}
			<p class="mt-2 text-sm text-danger" role="alert">{formError}</p>
		{/if}
	</section>

	<section class="mt-10 grid gap-3 sm:grid-cols-3" aria-label="How it works">
		{#each steps as [num, head, body]}
			<div class="rounded-2xl border border-line-soft bg-surface/60 px-4 py-3.5">
				<div class="flex items-baseline gap-2.5">
					<span class="display text-xl text-ember">{num}</span>
					<h2 class="text-sm font-semibold text-cream">{head}</h2>
				</div>
				<p class="mt-1 pl-8 text-[0.82rem] leading-relaxed text-faint">{body}</p>
			</div>
		{/each}
	</section>

	<section class="mt-12">
		<div class="flex items-end justify-between gap-3">
			<h2 class="section-title">Your stories</h2>
			{#if projects.length > 0}
				<span class="chip">{projects.length} {projects.length === 1 ? 'story' : 'stories'}</span>
			{/if}
		</div>
		<hr class="rule mt-3" />

		{#if loading}
			<div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{#each [1, 2, 3] as n (n)}
					<div class="card overflow-hidden">
						<div class="shimmer aspect-[4/3] w-full"></div>
						<div class="space-y-2 p-4">
							<div class="h-4 w-2/3 rounded bg-surface-2"></div>
							<div class="h-3 w-1/3 rounded bg-surface-2"></div>
						</div>
					</div>
				{/each}
			</div>
		{:else if loadError}
			<div class="card mt-5 flex flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm text-danger">{loadError}</p>
				<button class="btn btn-sm" onclick={load}>Try again</button>
			</div>
		{:else if projects.length === 0}
			<div class="card mt-5 flex flex-col items-center gap-2 px-6 py-12 text-center">
				<span class="grid h-12 w-12 place-items-center rounded-full border border-line bg-ink-2 text-ember" aria-hidden="true">
					<BrandMark size={26} />
				</span>
				<p class="text-sm font-semibold text-cream">No stories yet.</p>
				<p class="max-w-xs text-sm text-faint">Start one above, then upload the panel where your story begins.</p>
			</div>
		{:else}
			<div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{#each projects as project (project.id)}
					<a
						href={`/p/${project.id}`}
						class="card group overflow-hidden transition hover:border-ember/60"
					>
						<div class="relative aspect-[4/3] w-full overflow-hidden border-b border-line-soft bg-ink-2">
							{#if project.currentPanel}
								<img
									src={project.currentPanel.imageUrl}
									alt=""
									class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
									loading="lazy"
								/>
							{:else}
								<div class="grid h-full w-full place-items-center text-faint">
									<BrandMark size={34} />
								</div>
							{/if}
						</div>
						<div class="p-4">
							<h3 class="truncate text-[1.02rem] font-semibold text-cream transition group-hover:text-ember">{project.title}</h3>
							<p class="mt-1 text-xs text-faint">
								{project.panelCount} {project.panelCount === 1 ? 'panel' : 'panels'} · updated {timeAgo(project.updatedAt)}
							</p>
						</div>
					</a>
				{/each}
			</div>
		{/if}
	</section>

	<p class="mt-12 text-center text-xs leading-relaxed text-faint">
		{#if health && statusLabel === 'Demo mode'}
			Demo mode is on: analysis and renders use built-in placeholders.<br />
			<a href="/settings" class="font-semibold text-ember underline underline-offset-2">Open Settings</a> to add keys or switch to a local model — no file editing, no restart.
		{:else if health && statusLabel === 'Partly live'}
			Partly live — {textLive ? `ideas use ${health.providers.text === 'local' ? 'your local model' : 'OpenRouter'}` : 'ideas still use placeholders'}, {imageLive ? `renders use ${health.providers.image === 'local' ? 'your local image server' : 'fal'}` : 'renders still use placeholders'}.
			<a href="/settings" class="font-semibold text-ember underline underline-offset-2">Open Settings</a> to add the other half.
		{:else if health}
			Text: {health.providers.text} · {health.providers.textModel} &nbsp;·&nbsp; Images: {health.providers.image} · {health.providers.imageModel}
			&nbsp;·&nbsp; <a href="/settings" class="underline underline-offset-2 hover:text-cream">Settings</a>
		{/if}
	</p>
</main>
