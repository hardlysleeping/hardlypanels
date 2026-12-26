<script lang="ts" module>
	function readRememberedProject(): string {
		if (typeof localStorage === 'undefined') return '';
		try {
			return localStorage.getItem('hardlypanels:lastProject') ?? '';
		} catch {
			return '';
		}
	}

	function readStoredSpend(): import('@hardlypanels/shared').SpendSummary | null {
		if (typeof localStorage === 'undefined') return null;
		try {
			const raw = localStorage.getItem('hardlypanels:spendSummary');
			if (!raw) return null;
			const parsed = JSON.parse(raw) as Partial<import('@hardlypanels/shared').SpendSummary>;
			if (typeof parsed.todayUsd !== 'number' || !Number.isFinite(parsed.todayUsd)) return null;
			return {
				todayUsd: parsed.todayUsd,
				source: parsed.source === 'openrouter' ? 'openrouter' : 'local',
				keyConfigured: !!parsed.keyConfigured,
				updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : ''
			};
		} catch {
			return null;
		}
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import type { HealthResponse, SpendSummary, StoryFormat } from '@hardlypanels/shared';
	import { api, formatUsd } from '#lib';
	import {
		getCachedHealth,
		getCachedSpendSummary,
		putCachedHealth,
		putCachedSpendSummary
	} from '#lib/cache.js';
	import { projectMeta, rememberProjectMeta } from '#lib/shell.svelte.js';
	import BrandMark from './BrandMark.svelte';

	let fetched = $state<HealthResponse | null>(getCachedHealth());
	let remembered = $state(readRememberedProject());
	let spend = $state<SpendSummary | null>(getCachedSpendSummary() ?? readStoredSpend());
	let spendRefreshing = false;

	const pathname = $derived(page.url.pathname);
	const paramProject = $derived(page.params.id ?? '');
	const queryProject = $derived(
		pathname.startsWith('/settings') ? page.url.searchParams.get('project') ?? '' : ''
	);
	const project = $derived(paramProject || queryProject || remembered);
	const active = $derived.by(() => {
		const clean = pathname.replace(/\/+$/, '') || '/';
		if (clean === '/') return 'home';
		if (clean.startsWith('/settings')) return 'settings';
		if (clean === '/spend' || clean.startsWith('/spend/')) return 'spend';
		const match = /^\/p\/[^/]+(?:\/(canvas|read))?$/.exec(clean);
		if (match) return match[1] ?? 'create';
		return 'home';
	});

	$effect(() => {
		const id = paramProject;
		if (!id) return;
		remembered = id;
		try {
			localStorage.setItem('hardlypanels:lastProject', id);
		} catch {
			/* storage disabled */
		}
	});

	$effect(() => {
		const id = project;
		if (!id || projectMeta[id]) return;
		let cancelled = false;
		api
			.getProject(id)
			.then((detail) => {
				if (!cancelled) rememberProjectMeta(id, detail.project.title, detail.project.format);
			})
			.catch(() => {
				/* header project label is non-fatal */
			});
		return () => {
			cancelled = true;
		};
	});

	onMount(() => {
		if (!paramProject) {
			try {
				remembered = localStorage.getItem('hardlypanels:lastProject') ?? '';
			} catch {
				/* storage disabled */
			}
		}
		if (!fetched) {
			api
				.health()
				.then((value) => {
					fetched = value;
					putCachedHealth(value);
				})
				.catch(() => {
					/* header status is non-fatal */
				});
		}
		void refreshSpend();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void refreshSpend();
		}, 20_000);
		const onVisibility = (): void => {
			if (document.visibilityState === 'visible') void refreshSpend();
		};
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});

	async function refreshSpend(): Promise<void> {
		if (spendRefreshing) return;
		spendRefreshing = true;
		try {
			const next = await api.spendSummary();
			spend = next;
			putCachedSpendSummary(next);
			try {
				localStorage.setItem('hardlypanels:spendSummary', JSON.stringify(next));
			} catch {
				/* storage disabled */
			}
		} catch {
			/* keep the last shown daily total */
		} finally {
			spendRefreshing = false;
		}
	}

	const settingsHref = $derived(
		project ? `/settings?project=${encodeURIComponent(project)}` : '/settings'
	);
	const meta = $derived(project ? projectMeta[project] : undefined);
	const shownTitle = $derived(paramProject ? meta?.title ?? '' : '');
	const shownFormat = $derived<StoryFormat>(meta?.format ?? 'panel');

	const textLive = $derived(!!fetched && fetched.providers.text !== 'mock');
	const imageLive = $derived(!!fetched && fetched.providers.image !== 'mock');
	const statusLabel = $derived(
		fetched ? (textLive && imageLive ? 'Live AI' : textLive || imageLive ? 'Partly live' : 'Demo mode') : ''
	);
	const spendText = $derived(spend ? formatUsd(spend.todayUsd) : '—');
	const spendTitle = $derived(
		spend
			? `Today's spend ${formatUsd(spend.todayUsd)}${spend.source === 'openrouter' ? ' (OpenRouter usage)' : ' (logged calls)'} — open spending dashboard`
			: 'Open spending dashboard'
	);
</script>

<header class="sticky top-0 z-30 border-b border-line-soft/80 bg-ink/90 backdrop-blur-md">
	<div class="mx-auto w-full max-w-5xl px-4 sm:px-6">
		<div class="flex items-center gap-2 py-2.5 sm:gap-3">
			<a
				href="/"
				class="flex min-h-11 shrink-0 items-center gap-2 text-cream transition hover:text-ember"
				aria-label="HardlyPanels stories"
			>
				<BrandMark size={24} class="sm:hidden" />
				<BrandMark size={26} class="hidden sm:block" />
				<span class="display text-[1.35rem] leading-none sm:text-[1.45rem]">HardlyPanels</span>
			</a>
			{#if paramProject && shownTitle}
				<span class="hidden h-5 w-px shrink-0 bg-line sm:block" aria-hidden="true"></span>
				<span class="min-w-0 truncate text-sm font-semibold text-cream">{shownTitle}</span>
				{#if shownFormat === 'webtoon'}
					<span class="chip chip-ember hidden shrink-0 sm:inline-flex">Vertical strip</span>
				{/if}
			{/if}
			<span class="ml-auto flex shrink-0 items-center gap-1.5">
				{#if fetched && statusLabel}
					{#if statusLabel === 'Demo mode'}
						<span class="chip" title="No API keys configured — analysis and renders use built-in placeholders.">Demo mode</span>
					{:else if statusLabel === 'Partly live'}
						<span class="chip chip-ember" title="One half is live; the other still uses built-in placeholders.">Partly live</span>
					{:else}
						<span class="chip chip-ok">Live AI</span>
					{/if}
				{/if}
				<a
					href="/spend"
					class="spend-pill"
					aria-label={spendTitle}
					title={spendTitle}
					aria-current={active === 'spend' ? 'page' : undefined}
				>
					<span class="spend-label">Today</span>
					<strong class="spend-value">{spendText}</strong>
				</a>
			</span>
		</div>
		<nav
			class="no-scrollbar -mx-4 flex items-center gap-1 overflow-x-auto border-t border-line-soft/60 px-4 py-1.5 sm:mx-0 sm:px-0"
			aria-label="Main navigation"
		>
			<a href="/" class="nav-tab" aria-current={active === 'home' ? 'page' : undefined}>Stories</a>
			{#if project}
				<a
					href={`/p/${project}`}
					class="nav-tab"
					aria-current={active === 'create' ? 'page' : undefined}>Create</a
				>
				<a
					href={`/p/${project}/canvas`}
					class="nav-tab"
					aria-current={active === 'canvas' ? 'page' : undefined}>Canvas</a
				>
				<a
					href={`/p/${project}/read`}
					class="nav-tab"
					aria-current={active === 'read' ? 'page' : undefined}>Reader</a
				>
			{/if}
			<a href="/spend" class="nav-tab" aria-current={active === 'spend' ? 'page' : undefined}>Spend</a>
			<a href={settingsHref} class="nav-tab" aria-current={active === 'settings' ? 'page' : undefined}
				>Settings</a
			>
		</nav>
	</div>
</header>

<style>
	.nav-tab {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.5rem;
		padding: 0.3rem 0.85rem;
		border-radius: 999px;
		border: 1px solid transparent;
		color: var(--color-muted);
		font-size: 0.82rem;
		font-weight: 650;
		line-height: 1.15;
		text-decoration: none;
		white-space: nowrap;
		transition:
			border-color 140ms ease,
			background-color 140ms ease,
			color 140ms ease;
	}

	.nav-tab:hover {
		border-color: var(--color-line);
		color: var(--color-cream);
	}

	.nav-tab[aria-current='page'] {
		border-color: rgba(255, 138, 76, 0.55);
		background: rgba(255, 138, 76, 0.1);
		color: var(--color-ember);
	}

	.spend-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 2.1rem;
		padding: 0.2rem 0.65rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 138, 76, 0.42);
		background: rgba(255, 138, 76, 0.08);
		color: var(--color-cream);
		text-decoration: none;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
		transition:
			border-color 140ms ease,
			color 140ms ease;
	}

	.spend-pill:hover {
		border-color: rgba(255, 138, 76, 0.8);
		color: var(--color-ember);
	}

	.spend-pill[aria-current='page'] {
		border-color: var(--color-ember);
	}

	.spend-label {
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--color-muted);
	}

	.spend-value {
		font-size: 0.82rem;
		font-weight: 700;
	}

	@media (max-width: 460px) {
		.spend-label {
			display: none;
		}
	}

	@media (pointer: coarse) {
		.nav-tab {
			min-height: 2.75rem;
			padding-inline: 1rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.nav-tab,
		.spend-pill {
			transition: none;
		}
	}
</style>
