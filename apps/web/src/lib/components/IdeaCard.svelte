<script lang="ts">
	import { tick } from 'svelte';
	import { BRANCH_META, type BranchIdea, type CoreBranchType } from '@hardlypanels/shared';
	import { errorMessage } from '#lib';
	import { directionLabel } from '#lib/story.js';
	import Spinner from './Spinner.svelte';

	interface Props {
		idea: BranchIdea;
		selected: boolean;
		disabled: boolean;
		onToggle: (id: string) => void;
		onSave: (id: string, patch: { title: string; description: string }) => Promise<void>;
		onPreview?: (idea: BranchIdea) => void;
	}

	let { idea, selected, disabled, onToggle, onSave, onPreview }: Props = $props();

	const meta = $derived(
		idea.branchType in BRANCH_META
			? BRANCH_META[idea.branchType as CoreBranchType]
			: { label: 'Custom', blurb: 'Your direction' }
	);
	const isBefore = $derived(idea.direction === 'before');

	let editing = $state(false);
	let draftTitle = $state('');
	let draftDescription = $state('');
	let saving = $state(false);
	let saveError = $state('');
	let titleInputEl = $state<HTMLInputElement | undefined>(undefined);

	async function startEdit(): Promise<void> {
		draftTitle = idea.title;
		draftDescription = idea.description;
		saveError = '';
		editing = true;
		await tick();
		titleInputEl?.focus();
		titleInputEl?.select();
	}

	function cancel(): void {
		if (saving) return;
		editing = false;
		saveError = '';
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;
		const title = draftTitle.trim();
		const description = draftDescription.trim();
		if (!description) {
			saveError = isBefore ? 'Describe what happens in the previous panel first.' : 'Describe what happens in the next panel first.';
			return;
		}
		saving = true;
		saveError = '';
		try {
			await onSave(idea.id, { title: title || idea.title, description });
			editing = false;
		} catch (err) {
			saveError = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	function onFormKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			cancel();
		}
	}
</script>

<article
	id={`idea-${idea.id}`}
	class="branch-card idea-card fade-in"
	data-branch={idea.branchType}
	data-selected={selected ? 'true' : 'false'}
	aria-busy={saving ? 'true' : undefined}
>
	<div class="flex items-start justify-between gap-2 px-4 pt-4">
		<div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
			<span class="branch-tag shrink-0 text-[11px] font-bold uppercase tracking-[0.12em]">{meta.label}</span>
			<span class="min-w-0 truncate text-[11px] text-faint"
				>{idea.branchType in BRANCH_META ? (isBefore ? 'What came before' : meta.blurb) : meta.blurb}</span
			>
		</div>
		<div class="flex shrink-0 items-center gap-1">
			<span class="chip">{directionLabel(idea.direction)}</span>
			{#if !editing}
				<button
					type="button"
					class="btn btn-quiet btn-sm -mr-1.5 shrink-0"
					disabled={disabled}
					onclick={() => void startEdit()}
					aria-label={`Edit ${meta.label} idea`}
				>
					Edit
				</button>
			{/if}
		</div>
	</div>

	{#if editing}
		<form class="flex flex-col gap-2 px-4 pb-4 pt-3" onsubmit={save}>
			<label class="text-xs font-semibold text-muted" for={`idea-title-${idea.id}`}>Title</label>
			<input
				bind:this={titleInputEl}
				id={`idea-title-${idea.id}`}
				class="field !py-2.5 text-[0.95rem]"
				bind:value={draftTitle} onkeydown={onFormKeydown}
				maxlength="80"
				disabled={saving}
			/>
			<label class="text-xs font-semibold text-muted" for={`idea-desc-${idea.id}`}>
				{isBefore ? 'What happens in the previous panel' : 'What happens in the next panel'}
			</label>
			<textarea
				id={`idea-desc-${idea.id}`}
				class="field !py-2.5 text-[0.95rem]"
				bind:value={draftDescription} onkeydown={onFormKeydown}
				maxlength="600"
				disabled={saving}
				rows="4"
			></textarea>
			{#if saveError}
				<p class="text-xs text-danger" role="alert">{saveError}</p>
			{/if}
			<div class="flex justify-end gap-2 pt-1">
				<button type="button" class="btn btn-quiet btn-sm" onclick={cancel} onkeydown={onFormKeydown} disabled={saving}>Cancel</button>
				<button type="submit" onkeydown={onFormKeydown} class="btn btn-primary btn-sm" disabled={saving || !draftDescription.trim()}>
					{#if saving}<Spinner size={12} /> Saving…{:else}Save idea{/if}
				</button>
			</div>
		</form>
	{:else}
		<div class="flex flex-1 flex-col gap-2 px-4 pb-4 pt-2">
			<h3 class="text-[1.05rem] font-semibold leading-snug text-cream">{idea.title}</h3>
			<p class="text-[0.92rem] leading-relaxed text-muted">{idea.description}</p>
			{#if idea.referenceImageUrl}
				<button
					type="button"
					class="relative block w-full overflow-hidden rounded-xl border border-line bg-ink-2 transition hover:border-ember/50"
					onclick={() => onPreview?.(idea)}
					aria-label="Preview custom branch reference image"
				>
					<img
						src={idea.referenceImageUrl}
						alt="Custom branch reference"
						class="max-h-40 w-full object-contain"
						loading="lazy"
					/>
					<span class="chip absolute left-2 top-2 bg-ink/70">Reference</span>
					<span
						class="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-ink/80 text-[11px] text-cream"
						aria-hidden="true">⤢</span
					>
				</button>
			{/if}
			{#if idea.tone || idea.shotSuggestion}
				<div class="mt-auto flex flex-wrap gap-1.5 pt-2">
					{#if idea.tone}<span class="chip">{idea.tone}</span>{/if}
					{#if idea.shotSuggestion}<span class="chip">{idea.shotSuggestion}</span>{/if}
				</div>
			{/if}
		</div>
	{/if}

	<div class="border-t border-line-soft {selected ? 'bg-ember/[0.06]' : ''} px-4 py-3">
		<button
			type="button"
			class="btn btn-sm btn-block {selected ? 'btn-primary' : ''}"
			aria-pressed={selected}
			disabled={disabled || editing}
			onclick={() => onToggle(idea.id)}
		>
			{#if selected}
				<span aria-hidden="true">✓</span> Selected for render
			{:else}
				Select for render
			{/if}
		</button>
	</div>
</article>

<style>
	.idea-card {
		transition:
			border-color 160ms ease,
			background-color 160ms ease,
			box-shadow 160ms ease,
			transform 160ms ease;
	}
	.idea-card[data-selected='true'] {
		box-shadow:
			0 0 0 1px var(--accent, var(--color-ember)),
			0 16px 36px -26px var(--accent, var(--color-ember));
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
		.idea-card {
			transition: none;
		}
	}
</style>
