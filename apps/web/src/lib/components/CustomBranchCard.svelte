<script lang="ts">
	import {
		MAX_CUSTOM_PROMPT_CHARS,
		MAX_UPLOAD_BYTES,
		UPLOAD_MIME_TYPES,
		type GenerationDirection
	} from '@hardlypanels/shared';
	import { errorMessage } from '#lib';
	import { directionLabel } from '#lib/story.js';
	import Spinner from './Spinner.svelte';

	interface Props {
		disabled: boolean;
		direction?: GenerationDirection;
		onCreate: (input: {
			prompt: string;
			title: string;
			reference: File | null;
			direction: GenerationDirection;
		}) => Promise<void>;
	}

	let { disabled, direction = 'after', onCreate }: Props = $props();

	let prompt = $state('');
	let title = $state('');
	let reference = $state<File | null>(null);
	let previewUrl = $state('');
	let fileInput = $state<HTMLInputElement | undefined>(undefined);
	let creating = $state(false);
	let localError = $state('');

	const canSubmit = $derived(!disabled && !creating && (prompt.trim().length > 0 || reference !== null));

	function pickReference(): void {
		fileInput?.click();
	}

	function clearReference(): void {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = '';
		reference = null;
		if (fileInput) fileInput.value = '';
	}

	function onFileChange(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		localError = '';
		if (!file) {
			clearReference();
			return;
		}
		if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
			localError = 'Reference must be a PNG, JPEG, WebP or GIF image.';
			input.value = '';
			return;
		}
		if (file.size > MAX_UPLOAD_BYTES) {
			localError = 'That reference image is larger than 12 MB.';
			input.value = '';
			return;
		}
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		reference = file;
		previewUrl = URL.createObjectURL(file);
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!canSubmit) return;
		creating = true;
		localError = '';
		try {
			await onCreate({ prompt: prompt.trim(), title: title.trim(), reference, direction });
			prompt = '';
			title = '';
			clearReference();
		} catch (err) {
			localError = errorMessage(err);
		} finally {
			creating = false;
		}
	}
</script>

<article class="branch-card custom-card fade-in" data-branch="custom" data-selected="false" aria-busy={creating ? 'true' : undefined}>
	<div class="flex items-start justify-between gap-2 px-4 pt-4">
		<div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
			<span class="branch-tag text-[11px] font-bold uppercase tracking-[0.12em]">Custom</span>
			<span class="truncate text-[11px] text-faint"
				>{direction === 'before' ? 'A panel leading into this one' : 'Your prompt or reference image'}</span
			>
		</div>
		<span class="chip shrink-0">{directionLabel(direction)}</span>
	</div>

	<form class="flex flex-1 flex-col gap-2.5 px-4 pb-4 pt-2.5" onsubmit={submit}>
		<label class="text-xs font-semibold text-muted" for="custom-prompt">
			{direction === 'before' ? 'What happens just before?' : 'What happens next?'}
		</label>
		<textarea
			id="custom-prompt"
			class="field !py-2.5 text-[0.92rem]"
			rows="3"
			maxlength={MAX_CUSTOM_PROMPT_CHARS}
			placeholder={direction === 'before'
				? 'e.g. she hides the letter right before he walks in…'
				: 'e.g. she opens the briefcase and a glowing map unfolds…'}
			bind:value={prompt}
			disabled={disabled || creating}
		></textarea>
		<p class="-mt-1 text-right text-[10px] tabular-nums text-faint">{prompt.length} / {MAX_CUSTOM_PROMPT_CHARS}</p>

		<label class="text-xs font-semibold text-muted" for="custom-title">Title (optional)</label>
		<input
			id="custom-title"
			class="field !py-2 text-[0.9rem]"
			maxlength="80"
			placeholder="Custom branch"
			bind:value={title}
			disabled={disabled || creating}
		/>

		<input
			bind:this={fileInput}
			type="file"
			accept={UPLOAD_MIME_TYPES.join(',')}
			class="sr-only"
			onchange={onFileChange}
			aria-label="Choose a reference image for the custom branch"
		/>

		{#if previewUrl && reference}
			<div class="relative overflow-hidden rounded-xl border border-line bg-ink-2">
				<img src={previewUrl} alt="Custom branch reference preview" class="max-h-36 w-full object-contain" />
				<div class="flex items-center justify-between gap-2 border-t border-line-soft px-2.5 py-1.5 text-xs">
					<span class="min-w-0 truncate text-faint">{reference.name}</span>
					<button
						type="button"
						class="inline-flex min-h-11 shrink-0 items-center px-1.5 text-muted underline underline-offset-2 hover:text-cream"
						onclick={clearReference}
						disabled={creating}
					>
						Remove
					</button>
				</div>
			</div>
		{:else}
			<button
				type="button"
				class="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-ink-2/60 px-3 py-2.5 text-xs font-semibold text-muted transition hover:border-ember/60 hover:text-cream"
				onclick={pickReference}
				disabled={disabled || creating}
			>
				<span aria-hidden="true">+</span> Attach reference image (optional)
			</button>
		{/if}

		{#if localError}
			<p class="rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger" role="alert">{localError}</p>
		{/if}

		<div class="mt-auto pt-1">
			<button type="submit" class="btn btn-primary btn-sm btn-block" disabled={!canSubmit}>
				{#if creating}
					<Spinner size={12} /> Adding branch…
				{:else}
					Add custom branch
				{/if}
			</button>
		</div>
	</form>
</article>

<style>
	.custom-card {
		border-style: dashed;
		background: color-mix(in srgb, var(--color-surface) 82%, var(--color-ink));
	}
	.custom-card::before {
		opacity: 0.55;
	}
	@media (pointer: coarse) {
		.btn {
			min-height: 2.75rem;
		}
		.btn-sm {
			min-height: 2.75rem;
		}
	}
</style>
