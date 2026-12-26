<script lang="ts">
	import { onMount } from 'svelte';
	import type { SpendBucket, SpendEvent, SpendReport, SpendSummary } from '@hardlypanels/shared';
	import { formatUsd, timeAgo } from '#lib';
	import {
		fetchSpendReportCached,
		getCachedSpendReport,
		getCachedSpendSummary
	} from '#lib/cache.js';
	import Spinner from '#lib/components/Spinner.svelte';

	let report = $state<SpendReport | null>(getCachedSpendReport());
	let summary = $state<SpendSummary | null>(getCachedSpendSummary());
	let loaded = $state(getCachedSpendReport() !== null);
	let refreshing = $state(false);
	let loadError = $state('');
	let refreshedAt = $state('');

	const todayUsd = $derived(report?.summary.todayUsd ?? summary?.todayUsd ?? 0);
	const sourceLabel = $derived(
		(report?.summary ?? summary)?.source === 'openrouter' ? 'OpenRouter key usage' : 'Logged calls'
	);
	const provider = $derived(report?.provider ?? null);
	const maxHourly = $derived(bucketMax(report?.hourly ?? []));
	const maxDaily = $derived(bucketMax(report?.daily ?? []));
	const maxModel = $derived(report?.byModel?.[0]?.costUsd ?? 0);
	const hourTotal = $derived((report?.hourly ?? []).reduce((sum, b) => sum + b.costUsd, 0));
	const dayTotal = $derived((report?.daily ?? []).reduce((sum, b) => sum + b.costUsd, 0));
	const hasHourly = $derived((report?.hourly ?? []).some((b) => b.costUsd > 0));
	const hasDaily = $derived((report?.daily ?? []).some((b) => b.costUsd > 0));

	function bucketMax(buckets: SpendBucket[]): number {
		return buckets.reduce((max, bucket) => Math.max(max, bucket.costUsd), 0);
	}

	function barPercent(value: number, max: number): string {
		if (max <= 0 || value <= 0) return '0%';
		return `${Math.max(2, Math.round((value / max) * 100))}%`;
	}

	function bucketTitle(bucket: SpendBucket): string {
		return `${bucket.label}: ${formatUsd(bucket.costUsd)}`;
	}

	function operationLabel(operation: SpendEvent['operation']): string {
		if (operation === 'analyze') return 'Panel read';
		if (operation === 'ideas') return 'Branch ideas';
		return 'Render';
	}

	function costSourceLabel(event: SpendEvent): string {
		if (event.costSource === 'provider') return 'reported';
		if (event.costSource === 'estimated') return 'estimated';
		if (event.costSource === 'free') return 'free';
		return 'unknown';
	}

	function modelShort(model: string): string {
		const slash = model.indexOf('/');
		return slash >= 0 ? model.slice(slash + 1) : model;
	}

	async function refresh(): Promise<void> {
		if (refreshing) return;
		refreshing = true;
		try {
			const next = await fetchSpendReportCached();
			report = next;
			summary = next.summary;
			refreshedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			loadError = '';
		} catch (err) {
			loadError = err instanceof Error && err.message ? err.message : 'Could not load spending data.';
		} finally {
			loaded = true;
			refreshing = false;
		}
	}

	onMount(() => {
		void refresh();
	});
</script>

<main id="main" class="mx-auto w-full max-w-5xl px-4 pb-24 pt-8 sm:px-6 sm:pt-10">
	<section class="flex flex-wrap items-end justify-between gap-4 fade-in">
		<div>
			<p class="eyebrow">Spending</p>
			<h1 class="display mt-1 text-[2.4rem] text-cream sm:text-[3rem]">What the story costs</h1>
			<p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
				Today’s total comes from your OpenRouter key usage; hourly, daily and per-model views are built
				from the calls HardlyPanels logged itself.
			</p>
		</div>
		<div class="flex items-center gap-2">
			{#if refreshedAt}
				<span class="text-xs text-faint">Updated {refreshedAt}</span>
			{/if}
			<button class="btn btn-quiet min-h-10 px-4 text-sm" onclick={() => void refresh()} disabled={refreshing}>
				{#if refreshing}
					<Spinner size={14} />
				{/if}
				Refresh
			</button>
		</div>
	</section>

	{#if loadError}
		<div class="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-danger" role="alert">
			<span>{loadError}</span>
			<button class="btn btn-quiet min-h-9 px-3 text-xs" onclick={() => void refresh()}>Try again</button>
		</div>
	{/if}

	{#if !loaded && !report}
		<div class="mt-8 flex justify-center py-16">
			<Spinner size={24} />
		</div>
	{:else}
		<section class="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Spend totals">
			<article class="card stat-card stat-primary">
				<p class="stat-label">Today</p>
				<p class="stat-value">{formatUsd(todayUsd)}</p>
				<p class="stat-note">{sourceLabel}</p>
			</article>
			<article class="card stat-card">
				<p class="stat-label">Last 7 days</p>
				<p class="stat-value">{formatUsd(provider?.weekUsd ?? report?.local.weekUsd ?? 0)}</p>
				<p class="stat-note">{provider ? 'OpenRouter key' : 'Logged calls'}</p>
			</article>
			<article class="card stat-card">
				<p class="stat-label">Last 30 days</p>
				<p class="stat-value">{formatUsd(provider?.monthUsd ?? report?.local.monthUsd ?? 0)}</p>
				<p class="stat-note">{provider ? 'OpenRouter key' : 'Logged calls'}</p>
			</article>
			<article class="card stat-card">
				<p class="stat-label">Key total</p>
				<p class="stat-value">{formatUsd(provider?.totalUsd ?? report?.local.totalUsd ?? 0)}</p>
				<p class="stat-note">
					{#if provider?.limitUsd != null}
						Limit {formatUsd(provider.limitUsd)}{#if provider.limitRemainingUsd != null}
							· {formatUsd(provider.limitRemainingUsd)} left
						{/if}
					{:else if provider?.creditsTotalUsd != null}
						{formatUsd(provider.creditsUsedUsd ?? 0)} of {formatUsd(provider.creditsTotalUsd)} credits
					{:else}
						All logged calls
					{/if}
				</p>
			</article>
		</section>

		{#if report?.providerError}
			<p class="mt-3 text-xs text-muted">
				OpenRouter totals unavailable ({report.providerError}); showing logged calls only.
			</p>
		{/if}

		<section class="mt-7 grid gap-4 lg:grid-cols-2" aria-label="Spend charts">
			<article class="card chart-card">
				<header class="chart-head">
					<div>
						<p class="stat-label">By hour</p>
						<h2 class="chart-title">Last 24 hours</h2>
					</div>
					<span class="chart-total">{formatUsd(hourTotal)}</span>
				</header>
				{#if report && hasHourly}
					<div class="hour-bars" role="img" aria-label="Hourly spend over the last 24 hours">
						{#each report.hourly as bucket, index (bucket.key)}
							<div class="hour-col" title={bucketTitle(bucket)}>
								<div class="hour-track">
									<div class="hour-fill" style={`height:${barPercent(bucket.costUsd, maxHourly)}`}></div>
								</div>
								{#if index % 4 === 0}
									<span class="hour-label">{bucket.label}</span>
								{:else}
									<span class="hour-label hour-label-hidden" aria-hidden="true">&nbsp;</span>
								{/if}
							</div>
						{/each}
					</div>
				{:else}
					<div class="chart-empty">
						No calls logged in the last 24 hours. Hourly bars fill in as panels are read, ideas
						requested and renders made.
					</div>
				{/if}
			</article>

			<article class="card chart-card">
				<header class="chart-head">
					<div>
						<p class="stat-label">By day</p>
						<h2 class="chart-title">Last 14 days</h2>
					</div>
					<span class="chart-total">{formatUsd(dayTotal)}</span>
				</header>
				{#if report && hasDaily}
					<div class="day-bars" role="img" aria-label="Daily spend over the last 14 days">
						{#each report.daily as bucket (bucket.key)}
							<div class="day-col" title={bucketTitle(bucket)}>
								<div class="day-track">
									<div class="day-fill" style={`height:${barPercent(bucket.costUsd, maxDaily)}`}></div>
								</div>
								<span class="day-label">{bucket.label.split(' ')[1]}</span>
							</div>
						{/each}
					</div>
				{:else}
					<div class="chart-empty">No calls logged in the last 14 days.</div>
				{/if}
			</article>
		</section>

		<section class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" aria-label="Breakdown">
			<article class="card p-5">
				<header class="chart-head">
					<div>
						<p class="stat-label">By model</p>
						<h2 class="chart-title">Where the money went</h2>
					</div>
				</header>
				{#if report && report.byModel.length > 0}
					<ul class="model-list">
						{#each report.byModel as row (`${row.kind}:${row.model}`)}
							<li class="model-row">
								<div class="model-meta">
									<span class="model-name" title={row.model}>{modelShort(row.model)}</span>
									<span class="model-kind">{row.kind} · {row.calls} {row.calls === 1 ? 'call' : 'calls'}</span>
									<span class="model-cost">{formatUsd(row.costUsd)}</span>
								</div>
								<div class="model-track">
									<div
										class={`model-fill${row.kind === 'text' ? ' model-fill-text' : ''}`}
										style={`width:${barPercent(row.costUsd, maxModel)}`}
									></div>
								</div>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="chart-empty">No model spend logged yet.</p>
				{/if}
			</article>

			<article class="card p-5">
				<header class="chart-head">
					<div>
						<p class="stat-label">Recent calls</p>
						<h2 class="chart-title">Latest activity</h2>
					</div>
				</header>
				{#if report && report.recent.length > 0}
					<ul class="event-list">
						{#each report.recent as event (event.id)}
							<li class="event-row">
								<div class="event-main">
									<span class="event-op">{operationLabel(event.operation)}</span>
									<span class="event-model" title={event.model}>{modelShort(event.model)}</span>
								</div>
								<div class="event-side">
									<span class="event-cost">{formatUsd(event.costUsd)}</span>
									<span class="event-when" title={new Date(event.createdAt).toLocaleString()}>
										{costSourceLabel(event)} · {timeAgo(event.createdAt)}
									</span>
								</div>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="chart-empty">No calls logged yet.</p>
				{/if}
			</article>
		</section>

		{#if report && report.local.todayUsd > 0}
			<p class="mt-5 text-xs leading-relaxed text-faint">
				Logged calls today: {formatUsd(report.local.todayUsd)} · all time {formatUsd(report.local.totalUsd)}.
				OpenRouter’s usage.total includes calls made outside HardlyPanels with the same key.
			</p>
		{/if}
	{/if}
</main>

<style>
	.stat-card {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 1.05rem 1.15rem;
	}

	.stat-primary {
		border-color: rgba(255, 138, 76, 0.45);
		background:
			linear-gradient(160deg, rgba(255, 138, 76, 0.14), transparent 65%),
			var(--color-surface);
	}

	.stat-label {
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--color-muted);
	}

	.stat-value {
		font-family: var(--font-display);
		font-size: 2rem;
		line-height: 1;
		color: var(--color-cream);
		font-variant-numeric: tabular-nums;
	}

	.stat-note {
		font-size: 0.75rem;
		color: var(--color-faint);
	}

	.chart-card {
		padding: 1.05rem 1.15rem 1.15rem;
	}

	.chart-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem;
		margin-bottom: 0.85rem;
	}

	.chart-title {
		margin-top: 0.15rem;
		font-size: 1rem;
		font-weight: 650;
		color: var(--color-cream);
	}

	.chart-total {
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--color-ember);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.chart-empty {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 8.5rem;
		padding: 1rem;
		border-radius: 0.75rem;
		border: 1px dashed var(--color-line-soft);
		color: var(--color-faint);
		font-size: 0.82rem;
		line-height: 1.5;
		text-align: center;
	}

	.hour-bars {
		display: grid;
		grid-template-columns: repeat(24, minmax(0, 1fr));
		gap: 0.18rem;
		align-items: end;
		min-height: 9.5rem;
	}

	.hour-col,
	.day-col {
		display: flex;
		min-width: 0;
		flex-direction: column;
		align-items: stretch;
		gap: 0.3rem;
	}

	.hour-track,
	.day-track {
		display: flex;
		align-items: flex-end;
		height: 7.5rem;
		border-radius: 0.3rem;
		background: rgba(255, 255, 255, 0.035);
		overflow: hidden;
	}

	.hour-fill,
	.day-fill {
		width: 100%;
		border-radius: 0.3rem 0.3rem 0 0;
		background: linear-gradient(180deg, var(--color-ember), rgba(255, 138, 76, 0.35));
		min-height: 2px;
	}

	.hour-label,
	.day-label {
		font-size: 0.58rem;
		color: var(--color-faint);
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		font-variant-numeric: tabular-nums;
	}

	.hour-label-hidden {
		opacity: 0;
	}

	.day-bars {
		display: grid;
		grid-template-columns: repeat(14, minmax(0, 1fr));
		gap: 0.3rem;
		align-items: end;
		min-height: 9.5rem;
	}

	.model-list,
	.event-list {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}

	.model-row {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}

	.model-meta {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		min-width: 0;
	}

	.model-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-cream);
	}

	.model-kind {
		flex-shrink: 0;
		font-size: 0.68rem;
		color: var(--color-faint);
	}

	.model-cost {
		margin-left: auto;
		flex-shrink: 0;
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--color-ember);
		font-variant-numeric: tabular-nums;
	}

	.model-track {
		height: 0.42rem;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.05);
		overflow: hidden;
	}

	.model-fill {
		height: 100%;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--color-ember-strong), var(--color-ember));
	}

	.model-fill-text {
		background: linear-gradient(90deg, #8f6bff, var(--color-twist));
	}

	.event-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding-bottom: 0.65rem;
		border-bottom: 1px solid var(--color-line-soft);
	}

	.event-row:last-child {
		padding-bottom: 0;
		border-bottom: 0;
	}

	.event-main {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 0.12rem;
	}

	.event-op {
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-cream);
	}

	.event-model {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.7rem;
		color: var(--color-faint);
	}

	.event-side {
		display: flex;
		flex-shrink: 0;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.12rem;
	}

	.event-cost {
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-ember);
		font-variant-numeric: tabular-nums;
	}

	.event-when {
		font-size: 0.68rem;
		color: var(--color-faint);
		white-space: nowrap;
	}

	@media (max-width: 520px) {
		.hour-bars {
			gap: 0.12rem;
		}

		.hour-label {
			font-size: 0.5rem;
		}
	}
</style>
