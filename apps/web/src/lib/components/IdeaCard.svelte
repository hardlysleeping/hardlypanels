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
		rerolling?: boolean;
		onToggle: (id: string) => void;
		onReroll: (id: string) => void | Promise<void>;
		onVersion: (id: string, index: number) => void | Promise<void>;
		onSave: (id: string, patch: { title: string; description: string }) => Promise<void>;
		onPreview?: (idea: BranchIdea) => void;
	}

	let { idea, selected, disabled, rerolling = false, onToggle, onReroll, onVersion, onSave, onPreview }: Props = $props();

	const meta = $derived(
		idea.branchType in BRANCH_META
			? BRANCH_META[idea.branchType as CoreBranchType]
			: { label: 'Custom', blurb: 'Your direction' }
	);
	const isBefore = $derived(idea.direction === 'before');
	const totalVersions = $derived(Math.max(1, idea.versions?.length ?? 1));
	const versionIndex = $derived(Math.min(Math.max(idea.versionIndex ?? 0, 0), totalVersions - 1));
	const canGoBack = $derived(versionIndex > 0);
	const canGoForward = $derived(versionIndex < totalVersions - 1);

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
		<div class="flex shrink-0 items-center justify-end gap-1">
			<span class="chip">{directionLabel(idea.direction)}</span>
			<div
				class="history-controls"
				role="group"
				aria-label={`Reroll and version history for ${meta.label} idea`}
			>
				<button
					type="button"
					class="icon-btn"
					disabled={disabled || rerolling || !canGoBack}
					onclick={() => void onVersion(idea.id, versionIndex - 1)}
					aria-label="Previous version"
					title="Previous version"
				>
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.25 5.25 8 10 12.75" /></svg>
				</button>
				<button
					type="button"
					class="icon-btn dice-btn"
					disabled={disabled || editing || rerolling}
					onclick={() => void onReroll(idea.id)}
					aria-label={rerolling ? 'Rerolling idea' : 'Reroll idea'}
					title="Reroll this idea"
				>
					{#if rerolling}
						<Spinner size={14} />
					{:else}
						<svg viewBox="0 0 20 20" aria-hidden="true" class="dice-icon">
							<rect x="3" y="3" width="14" height="14" rx="3" />
							<circle cx="7" cy="7" r="1.15" />
							<circle cx="13" cy="7" r="1.15" />
							<circle cx="10" cy="10" r="1.15" />
							<circle cx="7" cy="13" r="1.15" />
							<circle cx="13" cy="13" r="1.15" />
						</svg>
					{/if}
				</button>
				<button
					type="button"
					class="icon-btn"
					disabled={disabled || rerolling || !canGoForward}
					onclick={() => void onVersion(idea.id, versionIndex + 1)}
					aria-label="Next version"
					title="Next version"
				>
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.25 10.75 8 6 12.75" /></svg>
				</button>
				{#if totalVersions > 1}
					<span class="version-count" aria-label={`Version ${versionIndex + 1} of ${totalVersions}`}>
						{versionIndex + 1}/{totalVersions}
					</span>
				{/if}
			</div>
			{#if !editing}
				<button
					type="button"
					class="btn btn-quiet btn-sm -mr-1.5 shrink-0"
					disabled={disabled || rerolling}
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
	.history-controls {
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
	}
	.icon-btn {
		display: grid;
		height: 1.85rem;
		width: 1.85rem;
		place-items: center;
		border-radius: 999px;
		border: 1px solid transparent;
		color: #b9b0c6;
		background: transparent;
		transition:
			color 140ms ease,
			border-color 140ms ease,
			background-color 140ms ease;
	}
	.icon-btn svg:not(.dice-icon) {
		width: 0.95rem;
		height: 0.95rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.7;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.icon-btn:hover:not(:disabled) {
		color: #fff4e8;
		border-color: color-mix(in srgb, var(--color-accent, #ff9a5c) 50%, transparent);
	}
	.icon-btn:focus-visible {
		outline: 2px solid var(--color-accent, #ff9a5c);
		outline-offset: 2px;
	}
	.icon-btn:disabled {
		cursor: default;
		opacity: 0.35;
	}
	.dice-btn {
		color: var(--color-accent, #ff9a5c);
		background: color-mix(in srgb, var(--color-accent, #ff9a5c) 10%, transparent);
		border-color: color-mix(in srgb, var(--color-accent, #ff9a5c) 28%, transparent);
	}
	.dice-icon {
		width: 1.1rem;
		height: 1.1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.35;
	}
	.dice-icon circle {
		fill: currentColor;
		stroke: none;
	}
	.version-count {
		margin-left: 0.15rem;
		font-size: 0.68rem;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		color: #8c8398;
	}
	@media (pointer: coarse) {
		.icon-btn {
			height: 2.5rem;
			width: 2.5rem;
		}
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
