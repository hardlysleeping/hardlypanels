<script lang="ts">
	import { branchMeta, type GenerationDirection, type Render } from '@hardlypanels/shared';
	import { errorMessage } from '#lib';
	import { directionLabel } from '#lib/story.js';
	import ProgressStrip from './ProgressStrip.svelte';
	import Spinner from './Spinner.svelte';

	interface Props {
		render: Render;
		busy: boolean;
		onChoose: (render: Render) => Promise<void>;
		onBranch: (render: Render) => Promise<void>;
		onRerender: (render: Render, prompt?: string) => Promise<void>;
		onPreview?: (render: Render) => void;
	}

	let { render, busy, onChoose, onBranch, onRerender, onPreview }: Props = $props();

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

	$effect(() => {
		// Reset local editing state when the render itself changes (e.g. new rerender row).
		void render.id;
		editingPrompt = false;
		actionError = '';
	});

	function openPromptEdit(): void {
		draft = render.promptUsed || idea?.description || '';
		actionError = '';
		editingPrompt = true;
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
</script>

<article class="branch-card fade-in" data-branch={branchType} data-render-status={render.status}>
	{#if render.status === 'pending'}
		<div class="shimmer flex aspect-square w-full flex-col items-center justify-center gap-3 px-8 text-muted">
			<Spinner size={22} />
			<span class="text-sm font-semibold">Rendering {sideLabel} panel…</span>
			<span class="text-xs text-faint">Usually 10–30 seconds</span>
			<ProgressStrip label="Rendering {sideLabel} panel" thin />
		</div>
	{:else if render.status === 'failed'}
		<div class="flex aspect-square w-full flex-col items-center justify-center gap-2 px-6 text-center">
			<span class="chip chip-danger">Render failed</span>
			<p class="text-sm leading-relaxed text-muted">{render.error || 'The image model did not return a panel.'}</p>
		</div>
	{:else if render.imageUrl}
		<div class="relative">
			<button
				type="button"
				class="block w-full cursor-zoom-in"
				onclick={() => onPreview?.(render)}
				aria-label={`Preview ${meta.label} branch render${idea?.title ? `: ${idea.title}` : ''} full size`}
			>
				<img
					src={render.imageUrl}
					alt={`${meta.label} branch render${idea?.title ? `: ${idea.title}` : ''}`}
					class="aspect-square w-full object-cover"
					loading="lazy"
				/>
				<span class="absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full bg-ink/80 text-sm text-cream" aria-hidden="true">⤢</span>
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
		{#if idea?.description}
			<p class="text-[0.88rem] leading-relaxed text-muted line-clamp-2">{idea.description}</p>
		{/if}

		{#if actionError}
			<p class="text-xs text-danger">{actionError}</p>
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
				<textarea id={`prompt-${render.id}`} class="field !py-2.5 text-[0.88rem]" bind:value={draft} rows="6" disabled={acting !== ''}></textarea>
				<div class="flex justify-end gap-2">
					<button type="button" class="btn btn-quiet btn-sm" onclick={() => (editingPrompt = false)} disabled={acting !== ''}>Cancel</button>
					<button type="submit" class="btn btn-primary btn-sm" disabled={acting !== '' || !draft.trim()}>
						{acting === 'prompt' ? 'Rendering…' : 'Rerender with prompt'}
					</button>
				</div>
			</form>
		{:else}
			<div class="mt-auto flex flex-col gap-2 pt-1.5">
				{#if render.status === 'done'}
					<button
						class="btn btn-primary btn-block"
						disabled={busy || acting !== ''}
						onclick={() => run('choose')}
						title={isBefore
							? 'Place this panel immediately before the current one and lead the story into it'
							: 'Make this the current panel and get the next options'}
					>
						{acting === 'choose' ? 'Making it canon…' : isBefore ? 'Choose as previous' : 'Choose as next'}
					</button>
					<div class="flex flex-wrap items-center justify-between gap-1">
						<button class="btn btn-quiet btn-sm" disabled={busy || acting !== ''} onclick={() => run('branch')} title="Make this the current panel without generating ideas yet">
							{acting === 'branch' ? 'Opening…' : 'Branch from this'}
						</button>
						<button class="btn btn-quiet btn-sm" disabled={busy || acting !== ''} onclick={() => run('rerender')}>
							{acting === 'rerender' ? 'Rendering…' : 'Rerender'}
						</button>
						<button class="btn btn-quiet btn-sm" disabled={busy || acting !== ''} onclick={openPromptEdit}>Edit prompt</button>
					</div>
				{:else if render.status === 'failed'}
					<button class="btn btn-primary btn-block" disabled={busy || acting !== ''} onclick={() => run('rerender')}>
						{acting === 'rerender' ? 'Rendering…' : 'Rerender'}
					</button>
				{:else}
					<p class="py-2 text-center text-xs text-faint">Hold on — this branch is still rendering.</p>
				{/if}
			</div>
		{/if}
	</div>
</article>
