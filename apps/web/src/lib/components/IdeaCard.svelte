<script lang="ts">
	import { BRANCH_META, type BranchIdea, type CoreBranchType } from '@hardlypanels/shared';
	import { errorMessage } from '#lib';
	import { directionLabel } from '#lib/story.js';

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

	function startEdit(): void {
		draftTitle = idea.title;
		draftDescription = idea.description;
		saveError = '';
		editing = true;
	}

	function cancel(): void {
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
</script>

<article class="branch-card fade-in" data-branch={idea.branchType} data-selected={selected ? 'true' : 'false'}>
	<div class="flex items-center justify-between gap-2 px-4 pt-4">
		<div class="flex min-w-0 items-baseline gap-2">
			<span class="branch-tag shrink-0 text-[11px] font-bold uppercase tracking-[0.12em]">{meta.label}</span>
			<span class="truncate text-[11px] text-faint">{idea.branchType in BRANCH_META ? (isBefore ? 'What came before' : meta.blurb) : meta.blurb}</span>
		</div>
		<div class="flex shrink-0 items-center gap-1">
			<span class="chip">{directionLabel(idea.direction)}</span>
			{#if !editing}
				<button class="btn btn-quiet btn-sm -mr-1.5 shrink-0" disabled={disabled} onclick={startEdit} aria-label={`Edit ${meta.label} idea`}>
					Edit
				</button>
			{/if}
		</div>
	</div>

	{#if editing}
		<form class="flex flex-col gap-2 px-4 pb-4 pt-3" onsubmit={save}>
			<label class="text-xs font-semibold text-muted" for={`idea-title-${idea.id}`}>Title</label>
			<input
				id={`idea-title-${idea.id}`}
				class="field !py-2.5 text-[0.95rem]"
				bind:value={draftTitle}
				maxlength="80"
				disabled={saving}
			/>
			<label class="text-xs font-semibold text-muted" for={`idea-desc-${idea.id}`}>
				{isBefore ? 'What happens in the previous panel' : 'What happens in the next panel'}
			</label>
			<textarea
				id={`idea-desc-${idea.id}`}
				class="field !py-2.5 text-[0.95rem]"
				bind:value={draftDescription}
				maxlength="600"
				disabled={saving}
			></textarea>
			{#if saveError}
				<p class="text-xs text-danger">{saveError}</p>
			{/if}
			<div class="flex justify-end gap-2 pt-1">
				<button type="button" class="btn btn-quiet btn-sm" onclick={cancel} disabled={saving}>Cancel</button>
				<button type="submit" class="btn btn-primary btn-sm" disabled={saving || !draftDescription.trim()}>
					{saving ? 'Saving…' : 'Save idea'}
				</button>
			</div>
		</form>
	{:else}
		<div class="flex flex-1 flex-col gap-2 px-4 pb-4 pt-1.5">
			<h3 class="text-[1.05rem] font-semibold leading-snug text-cream">{idea.title}</h3>
			<p class="text-[0.92rem] leading-relaxed text-muted">{idea.description}</p>
			{#if idea.referenceImageUrl}
				<button
					type="button"
					class="relative block overflow-hidden rounded-xl border border-line bg-ink-2"
					onclick={() => onPreview?.(idea)}
					aria-label="Preview custom branch reference image"
				>
					<img src={idea.referenceImageUrl} alt="Custom branch reference" class="max-h-40 w-full object-contain" loading="lazy" />
					<span class="chip absolute left-2 top-2">Reference</span>
					<span class="absolute bottom-2 right-2 grid h-6 w-6 place-items-center rounded-full bg-ink/80 text-[11px] text-cream" aria-hidden="true">⤢</span>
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

	<div class="border-t border-line-soft px-4 py-3">
		<button
			class="btn btn-sm btn-block {selected ? 'btn-primary' : ''}"
			aria-pressed={selected}
			disabled={disabled || editing}
			onclick={() => onToggle(idea.id)}
		>
			{selected ? '✓ Selected for render' : 'Select for render'}
		</button>
	</div>
</article>
