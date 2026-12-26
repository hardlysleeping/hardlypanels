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
		['01', 'Upload a panel', 'A screenshot, manga panel or storyboard frame. AI vision reads the characters, setting, mood and camera.'],
		['02', 'Choose a branch', 'Natural, Drama or Twist ideas — or write a Custom branch. Fork the story After or Before the panel.'],
		['03', 'Render & continue', 'Render the branches you like, pick one as the next panel, and keep the story moving.']
	] as const;

	const features = [
		{
			title: 'Story continuity bible',
			body: 'Pin your recurring cast and a locked art style so every generated panel keeps the same faces, wardrobe and look.'
		},
		{
			title: 'Panels or vertical strips',
			body: 'Work panel by panel, or switch to webtoon format and render tall vertical strips — with a stitched PNG download.'
		},
		{
			title: 'Story canvas',
			body: 'Every fork lands on a pan-and-zoom branching board, so you can see alternate timelines at a glance and jump anywhere.'
		}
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

	function formatLabel(format: ProjectSummary['format']): string {
		return format === 'webtoon' ? 'Vertical strip' : 'Panel';
	}
</script>

<svelte:head>
	<title>HardlyPanels — what happens next?</title>
</svelte:head>

<header class="sticky top-0 z-20 border-b border-line-soft/70 bg-ink/85 backdrop-blur-md">
	<div class="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
		<a href="/" class="flex items-center gap-2.5 text-cream transition hover:text-ember" aria-label="HardlyPanels home">
			<BrandMark size={28} />
			<span class="display text-[1.45rem] leading-none">HardlyPanels</span>
		</a>
		<span class="ml-auto flex items-center gap-1.5 sm:gap-2">
			<span class="hidden sm:inline-flex">
				{#if health && statusLabel === 'Demo mode'}
					<span class="chip" title="No API key yet — analysis and renders use built-in placeholders.">Demo mode</span>
				{:else if health && statusLabel === 'Partly live'}
					<span class="chip chip-ember" title="One half is live; the other still uses built-in placeholders.">Partly live</span>
				{:else if health}
					<span class="chip chip-ok">Live AI</span>
				{/if}
			</span>
			<a href="/settings" class="btn btn-quiet" title="AI keys and model settings" aria-label="Settings">
				<span aria-hidden="true">⚙</span><span class="hidden sm:inline">Settings</span>
			</a>
		</span>
	</div>
</header>

<main id="main" class="mx-auto w-full max-w-5xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
	<section class="fade-in hero">
		<div class="hero-copy">
			<p class="eyebrow">Branching comic continuation</p>
			<h1 class="display mt-2 text-6xl sm:text-7xl lg:text-8xl">
				What happens<br /><span class="text-ember">next?</span>
			</h1>
			<p class="mt-4 max-w-xl text-[1.02rem] leading-relaxed text-muted">
				Upload a comic panel. AI vision reads the scene and gives you three ways the next beat could go — Natural, Drama
				or Twist — plus your own Custom branch. Render the ones you like, pick a winner, and keep the story moving, after
				or before the panel.
			</p>

			<form class="card start-form mt-7" onsubmit={startStory}>
				<label class="sr-only" for="story-title">Story title</label>
				<input
					id="story-title"
					class="field start-input"
					placeholder="Name your story (optional)"
					maxlength="80"
					autocomplete="off"
					bind:value={title}
					disabled={creating}
				/>
				<button type="submit" class="btn btn-primary btn-lg start-btn" disabled={creating}>
					{#if creating}<Spinner /> Starting…{:else}Start a story →{/if}
				</button>
			</form>
			<p class="mt-2.5 text-xs leading-relaxed text-faint">
				No account, nothing to install. One OpenRouter key unlocks every idea and render — or run local models, or
				start in placeholder mode.
			</p>
			{#if formError}
				<p class="mt-2 text-sm text-danger" role="alert">{formError}</p>
			{/if}
		</div>

		<div class="hero-art" aria-hidden="true">
			<div class="hero-panel">
				<div class="hero-panel-head">
					<span class="display text-sm text-cream">Panel</span>
					<span class="chip">Branch board</span>
				</div>
				<div class="hero-branches">
					<div class="hero-branch" data-branch="natural">
						<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">Natural</span>
						<span class="hero-branch-line"></span>
						<span class="hero-branch-line short"></span>
					</div>
					<div class="hero-branch" data-branch="drama">
						<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">Drama</span>
						<span class="hero-branch-line"></span>
						<span class="hero-branch-line short"></span>
					</div>
					<div class="hero-branch" data-branch="twist">
						<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">Twist</span>
						<span class="hero-branch-line"></span>
						<span class="hero-branch-line short"></span>
					</div>
					<div class="hero-branch" data-branch="custom">
						<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">Custom</span>
						<span class="hero-branch-line"></span>
						<span class="hero-branch-line short"></span>
					</div>
				</div>
			</div>
		</div>
	</section>

	<section class="mt-10 grid gap-3 sm:grid-cols-3" aria-label="How it works">
		{#each steps as [num, head, body]}
			<div class="step-card">
				<div class="flex items-baseline gap-2.5">
					<span class="display text-xl leading-none text-ember">{num}</span>
					<h2 class="text-sm font-semibold text-cream">{head}</h2>
				</div>
				<p class="mt-1.5 text-[0.82rem] leading-relaxed text-faint">{body}</p>
			</div>
		{/each}
	</section>

	<section class="mt-12" aria-labelledby="features-heading">
		<h2 id="features-heading" class="section-title">Built for long stories</h2>
		<hr class="rule mt-3" />
		<div class="mt-5 grid gap-3 sm:grid-cols-3">
			{#each features as feature}
				<article class="feature-card">
					<h3 class="text-sm font-semibold text-cream">{feature.title}</h3>
					<p class="mt-1.5 text-[0.82rem] leading-relaxed text-muted">{feature.body}</p>
				</article>
			{/each}
		</div>
	</section>

	<section class="mt-12" aria-labelledby="stories-heading">
		<div class="flex items-end justify-between gap-3">
			<h2 id="stories-heading" class="section-title">Your stories</h2>
			{#if projects.length > 0}
				<span class="chip">{projects.length} {projects.length === 1 ? 'story' : 'stories'}</span>
			{/if}
		</div>
		<hr class="rule mt-3" />

		{#if loading}
			<div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading stories">
				{#each [1, 2, 3] as n (n)}
					<div class="card overflow-hidden" aria-hidden="true">
						<div class="shimmer aspect-[4/3] w-full"></div>
						<div class="space-y-2 p-4">
							<div class="shimmer h-4 w-2/3 rounded"></div>
							<div class="shimmer h-3 w-1/3 rounded"></div>
						</div>
					</div>
				{/each}
				<span class="sr-only">Loading stories…</span>
			</div>
		{:else if loadError}
			<div class="card mt-5 flex flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not load your stories.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<button class="btn btn-primary" onclick={load}>Try again</button>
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
					<a href={`/p/${project.id}`} class="card card-link" aria-label={`Open story ${project.title}`}>
						<div class="relative aspect-[4/3] w-full overflow-hidden border-b border-line-soft bg-ink-2">
							{#if project.currentPanel}
								<img
									src={project.currentPanel.imageUrl}
									alt=""
									class="card-thumb h-full w-full object-cover"
									loading="lazy"
								/>
							{:else}
								<div class="grid h-full w-full place-items-center text-faint">
									<BrandMark size={34} />
								</div>
							{/if}
							<span class="chip format-chip absolute left-3 top-3">
								{formatLabel(project.format)}
							</span>
						</div>
						<div class="p-4">
							<h3 class="card-title truncate text-[1.02rem] font-semibold text-cream">{project.title || 'Untitled story'}</h3>
							<p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-faint">
								<span>{project.panelCount} {project.panelCount === 1 ? 'panel' : 'panels'}</span>
								<span aria-hidden="true">·</span>
								<span>updated {timeAgo(project.updatedAt)}</span>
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
			<a href="/settings" class="font-semibold text-ember underline underline-offset-2">Open Settings</a> to save one OpenRouter key
			for both ideas and renders — or switch either half to a local model. No file editing, no restart.
		{:else if health && statusLabel === 'Partly live'}
			Partly live — {textLive
				? `ideas use ${health.providers.text === 'local' ? 'your local model' : 'OpenRouter'}`
				: 'ideas still use placeholders'}, {imageLive
				? `renders use ${health.providers.image === 'local' ? 'your local image server' : 'OpenRouter'}`
				: 'renders still use placeholders'}.
			<a href="/settings" class="font-semibold text-ember underline underline-offset-2">Open Settings</a> to finish the connection.
		{:else if health}
			Ideas: {health.providers.text} · {health.providers.ideasModel} &nbsp;·&nbsp; Renders: {health.providers.image} · {health.providers.imageModel}
			&nbsp;·&nbsp; <a href="/settings" class="underline underline-offset-2 hover:text-cream">Settings</a>
		{/if}
	</p>
</main>

<style>
	.hero {
		display: grid;
		gap: 2.25rem;
		align-items: center;
	}

	@media (min-width: 900px) {
		.hero {
			grid-template-columns: minmax(0, 1.15fr) minmax(16rem, 0.85fr);
			gap: 3rem;
		}
	}

	.start-form {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		padding: 0.75rem;
	}

	@media (min-width: 560px) {
		.start-form {
			flex-direction: row;
			align-items: center;
		}
	}

	.start-input {
		flex: 1;
		min-width: 0;
		border-color: transparent;
		background: transparent;
	}

	.start-input:hover:not(:disabled):not(:focus) {
		border-color: transparent;
	}

	.start-btn {
		flex-shrink: 0;
		width: 100%;
	}

	@media (min-width: 560px) {
		.start-btn {
			width: auto;
		}
	}

	.hero-art {
		display: none;
	}

	@media (min-width: 900px) {
		.hero-art {
			display: block;
		}
	}

	.hero-panel {
		position: relative;
		border-radius: 1.35rem;
		border: 1px solid var(--color-line);
		background:
			radial-gradient(28rem 16rem at 110% -10%, rgba(255, 138, 76, 0.16), transparent 62%),
			var(--color-ink-2);
		padding: 1rem;
		box-shadow: 0 30px 70px -44px rgba(255, 138, 76, 0.55);
		transform: rotate(-1.2deg);
	}

	.hero-panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding-bottom: 0.75rem;
		border-bottom: 1px solid var(--color-line-soft);
	}

	.hero-branches {
		display: grid;
		gap: 0.55rem;
		padding-top: 0.85rem;
	}

	.hero-branch {
		display: grid;
		grid-template-columns: 4.25rem 1fr;
		align-items: center;
		gap: 0.5rem 0.75rem;
		border-radius: 0.9rem;
		border: 1px solid var(--color-line);
		border-left: 3px solid var(--accent, var(--color-ember));
		background: color-mix(in srgb, var(--color-surface) 82%, transparent);
		padding: 0.65rem 0.8rem;
	}

	.hero-branch-line {
		grid-column: 2;
		height: 0.42rem;
		border-radius: 999px;
		background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 55%, transparent), var(--color-surface-2));
	}

	.hero-branch-line.short {
		width: 62%;
		background: var(--color-surface-2);
	}

	.step-card {
		border-radius: 1.1rem;
		border: 1px solid var(--color-line-soft);
		background: color-mix(in srgb, var(--color-surface) 62%, transparent);
		padding: 1rem 1.05rem;
	}

	.feature-card {
		border-radius: 1.1rem;
		border: 1px solid var(--color-line-soft);
		background: var(--color-surface);
		padding: 1rem 1.05rem;
	}

	.format-chip {
		border-color: color-mix(in srgb, var(--color-line) 60%, transparent);
		background: color-mix(in srgb, var(--color-ink) 82%, transparent);
		color: var(--color-cream);
		backdrop-filter: blur(6px);
	}

	.card-thumb {
		transition: transform 320ms ease;
	}

	.card-link:hover .card-thumb,
	.card-link:focus-visible .card-thumb {
		transform: scale(1.025);
	}
</style>
