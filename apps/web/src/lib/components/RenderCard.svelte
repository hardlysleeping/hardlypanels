<script lang="ts">
	import { tick } from 'svelte';
	import { findTemplate, branchMeta, type GenerationDirection, type HealthResponse, type Render } from '@hardlypanels/shared';
	import { errorMessage, formatUsd, imageCostHint } from '#lib';
	import { directionLabel } from '#lib/story.js';
	import ProgressStrip from './ProgressStrip.svelte';
	import Spinner from './Spinner.svelte';

	interface Props {
		render: Render;
		health: HealthResponse | null;
		inProgress: boolean;
		busy: boolean;
		onChoose: (render: Render) => Promise<void>;
		onBranch: (render: Render) => Promise<void>;
		onRerender: (render: Render, prompt?: string) => Promise<void>;
		onPreview?: (render: Render) => void;
	}

	let { render, health, inProgress, busy, onChoose, onBranch, onRerender, onPreview }: Props = $props();

	const saved = $derived(render.completedPanels);
	const remaining = $derived(render.panelCount - saved);
	const retryCount = $derived(render.status === 'failed' ? remaining : render.panelCount);
	const idea = $derived(render.idea);
	const branchType = $derived(idea?.branchType ?? 'natural');
	const meta = $derived(branchMeta(branchType));
	const direction = $derived<GenerationDirection>(idea?.direction ?? 'after');
	const isBefore = $derived(direction === 'before');
	const sideLabel = $derived(isBefore ? 'previous' : 'next');

	let editingPrompt = $state(false);
	let draft = $state('');
	let actionError = $state('');
	let acting = $state('');
	let promptInputEl = $state<HTMLTextAreaElement | undefined>(undefined);

	async function openPromptEdit(): Promise<void> {
		draft = render.promptUsed || idea?.description || '';
		actionError = '';
		editingPrompt = true;
		await tick();
		promptInputEl?.focus();
	}

	async function run(kind: 'choose' | 'branch' | 'rerender' | 'prompt', prompt?: string): Promise<void> {
		if (acting || busy) return;
		acting = kind;
		actionError = '';
		try {
			if (kind === 'choose') await onChoose(render);
			else if (kind === 'branch') await onBranch(render);
			else await onRerender(render, prompt);
			if (kind === 'prompt') editingPrompt = false;
		} catch (err) {
			actionError = errorMessage(err);
		} finally {
			acting = '';
		}
	}

	function cancelPromptEdit(): void {
		if (acting !== '') return;
		editingPrompt = false;
		actionError = '';
	}
</script>

<article
	class="branch-card render-card fade-in"
	data-branch={branchType}
	data-render-status={render.status}
	aria-busy={acting !== '' || render.status === 'pending' ? 'true' : undefined}
>
	{#if render.status === 'pending'}
		<div
			class="shimmer flex aspect-square w-full flex-col items-center justify-center gap-3 px-8 text-muted"
			role="status"
			aria-live="polite"
		>
			<span class="grid h-12 w-12 place-items-center rounded-full bg-ink/70 text-ember"><Spinner size={22} /></span>
			{#if render.panelCount > 1}
				<span class="text-sm font-semibold text-cream">
					{remaining ? `Rendering panel ${saved + 1} of ${render.panelCount}` : 'Combining panels…'}
				</span>
				<progress class="progress w-full max-w-44 text-ember" value={saved} max={render.panelCount} aria-label="Panels saved"></progress>
				<span class="text-xs">{saved} of {render.panelCount} saved</span>
			{:else}
				<span class="text-sm font-semibold text-cream">Rendering {sideLabel} panel…</span>
				<div class="w-full max-w-[11rem]"><ProgressStrip label={`Rendering ${sideLabel} panel`} thin /></div>
			{/if}
		</div>
	{:else if render.status === 'failed'}
		<div class="flex aspect-square w-full flex-col items-center justify-center gap-2.5 bg-danger/[0.04] px-6 text-center">
			<span class="grid h-11 w-11 place-items-center rounded-full border border-danger/40 bg-danger/10 text-base text-danger" aria-hidden="true">!</span>
			<span class="chip chip-danger">Render failed</span>
			{#if saved}
				<p class="text-sm font-semibold text-cream">{saved} of {render.panelCount} panels saved</p>
				<p class="text-xs text-muted">Retry reuses available panels. Missing files are generated again.</p>
			{/if}
			<p class="max-w-[16rem] text-sm leading-relaxed text-muted">{render.error || 'The image model did not return a panel.'}</p>
		</div>
	{:else if render.imageUrl}
		<div class="relative">
			<button
				type="button"
				class="group relative block w-full cursor-zoom-in"
				onclick={() => onPreview?.(render)}
				aria-label={`Preview ${meta.label} branch render${idea?.title ? `: ${idea.title}` : ''} full size`}
			>
				<img
					src={render.imageUrl}
					alt={`${meta.label} branch render${idea?.title ? `: ${idea.title}` : ''}`}
					class="aspect-square w-full bg-ink object-contain transition duration-200 group-hover:opacity-95"
					loading="lazy"
				/>
				<span
					class="absolute bottom-3 right-3 grid h-9 w-9 place-items-center rounded-full border border-cream/15 bg-ink/80 text-sm text-cream"
					aria-hidden="true">⤢</span
				>
			</button>
			{#if render.selectedPanelId}
				<span class="chip chip-ok absolute left-3 top-3">Canon</span>
			{/if}
		</div>
	{/if}

	<div class="flex flex-1 flex-col gap-2 px-4 pb-4 pt-3.5">
		<div class="flex items-baseline gap-2">
			<span class="branch-tag shrink-0 text-[11px] font-bold uppercase tracking-[0.12em]">{meta.label}</span>
			{#if idea?.title}<h3 class="min-w-0 flex-1 truncate text-[1.02rem] font-semibold text-cream">{idea.title}</h3>{/if}
			<span class="chip shrink-0">{directionLabel(direction)}</span>
		</div>
		{#if render.panelCount > 1}
			<p class="text-xs font-semibold text-ember">{render.panelCount} panels · {findTemplate(render.layoutTemplate)?.label}</p>
		{/if}
		{#if render.costUsd > 0}
			<p class="text-sm font-semibold text-cream">{formatUsd(render.costUsd)} reported for this attempt</p>
		{:else if render.status !== 'pending'}
			<p class="text-xs text-muted">No image charge recorded for this attempt</p>
		{/if}
		{#if idea?.description}
			<p class="line-clamp-2 text-[0.88rem] leading-relaxed text-muted">{idea.description}</p>
		{/if}

		{#if actionError}
			<p class="rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger" role="alert">
				{actionError}
			</p>
		{/if}

		{#if render.status !== 'pending'}
			{#if inProgress}
				<p class="text-xs text-ember">This branch is already rendering.</p>
			{:else if retryCount && health?.providers.image === 'openrouter'}
				<p class="text-xs text-muted">Rerender · {imageCostHint(health, retryCount)}</p>
			{/if}
		{/if}
		{#if editingPrompt}
			<form
				class="mt-1 flex flex-col gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					if (!draft.trim()) {
						actionError = 'The prompt cannot be empty.';
						return;
					}
					void run('prompt', draft.trim());
				}}
			>
				<label class="text-xs font-semibold text-muted" for={`prompt-${render.id}`}>Edit the render prompt</label>
				<textarea
					bind:this={promptInputEl}
					id={`prompt-${render.id}`}
					class="field !py-2.5 text-[0.88rem]"
					bind:value={draft}
					rows="6"
					disabled={acting !== ''}
				></textarea>
				<div class="flex justify-end gap-2">
					<button type="button" class="btn btn-quiet btn-sm" onclick={cancelPromptEdit} disabled={acting !== ''}>
						Cancel
					</button>
					<button type="submit" class="btn btn-primary btn-sm" disabled={busy || inProgress || acting !== '' || !draft.trim()}>
						{#if acting === 'prompt'}<Spinner size={12} /> Rendering…{:else}Rerender with prompt{/if}
					</button>
				</div>
			</form>
		{:else}
			<div class="mt-auto flex flex-col gap-2 pt-1.5">
				{#if render.status === 'done'}
					<button
						type="button"
						class="btn btn-primary btn-block"
						disabled={busy || acting !== ''}
						onclick={() => run('choose')}
						title={isBefore
							? 'Place this panel immediately before the current one and lead the story into it'
							: 'Make this the current panel and get the next options'}
					>
						{#if acting === 'choose'}
							<Spinner size={13} /> Making it canon…
						{:else if isBefore}
							Choose as previous
						{:else}
							Choose as next
						{/if}
					</button>
					<div class="flex flex-wrap items-center justify-between gap-1">
						<button
							type="button"
							class="btn btn-quiet btn-sm"
							disabled={busy || acting !== ''}
							onclick={() => run('branch')}
							title="Make this the current panel without generating ideas yet"
						>
							{acting === 'branch' ? 'Opening…' : 'Branch from this'}
						</button>
						<button
							type="button"
							class="btn btn-quiet btn-sm"
							disabled={busy || inProgress || acting !== ''}
							onclick={() => run('rerender')}
						>
							{acting === 'rerender' ? 'Rendering…' : render.panelCount > 1 ? `Rerender ${render.panelCount} images` : 'Rerender'}
						</button>
						<button
							type="button"
							class="btn btn-quiet btn-sm"
							disabled={busy || inProgress || acting !== ''}
							onclick={() => void openPromptEdit()}
						>
							Edit prompt
						</button>
					</div>
				{:else if render.status === 'failed'}
					<button
						type="button"
						class="btn btn-primary btn-block"
						disabled={busy || inProgress || acting !== ''}
						onclick={() => run('rerender')}
					>
						{#if acting === 'rerender'}<Spinner size={13} /> Rendering…{:else if saved && !remaining}Retry assembly{:else if saved}Retry {remaining} missing {remaining === 1 ? 'panel' : 'panels'}{:else}Rerender{/if}
					</button>
				{:else}
					<p class="py-2 text-center text-xs text-faint">Hold on — this branch is still rendering.</p>
				{/if}
			</div>
		{/if}
	</div>
</article>

<style>
	.render-card {
		transition:
			border-color 160ms ease,
			box-shadow 160ms ease;
	}
	.render-card[data-render-status='done']:has(button:hover) {
		border-color: var(--accent, var(--color-ember));
	}
	@media (pointer: coarse) {
		.btn {
			min-height: 2.75rem;
		}
		.btn-sm {
			min-height: 2.75rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.render-card {
			transition: none;
		}
	}
</style>
