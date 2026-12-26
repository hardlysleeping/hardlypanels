<script lang="ts">
	import { templatesForCount } from '@hardlypanels/shared';

	let {
		count = $bindable(1),
		template = $bindable('full'),
		branches,
		disabled
	}: { count: number; template: string; branches: number; disabled: boolean } = $props();
	const images = $derived(count * branches);
</script>

<fieldset class="mt-5 rounded-xl border border-line bg-ink-2 p-4" {disabled}>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<label for="panel-count" class="font-semibold">
			Panels per branch <span class="ml-1 text-ember">{count}</span>
		</label>
		<div class="w-full sm:w-56">
			<input
				id="panel-count"
				type="range"
				min="1"
				max="4"
				step="1"
				bind:value={count}
				class="block h-7 w-full cursor-pointer accent-ember"
			/>
			<div aria-hidden="true" class="flex justify-between px-1 text-xs text-muted">
				{#each [1, 2, 3, 4] as n (n)}<span class={{ 'text-ember': count === n }}>{n}</span>{/each}
			</div>
		</div>
	</div>
	{#if count > 1}
		<div class="mt-3 grid grid-cols-3 gap-2">
			{#each templatesForCount(count) as option (option.id)}
				<button
					type="button"
					aria-pressed={template === option.id}
					title={option.blurb}
					class="flex flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface px-1 py-3 text-xs text-muted hover:border-muted aria-pressed:border-ember aria-pressed:bg-ember/10 aria-pressed:text-ember"
					onclick={() => (template = option.id)}
				>
					<svg viewBox="0 0 100 100" class="size-11" aria-hidden="true">
						{#each option.cells as cell, i (i)}
							<rect x={cell.x} y={cell.y} width={cell.w} height={cell.h} rx="3" fill="currentColor" />
						{/each}
					</svg>
					{option.label}
				</button>
			{/each}
		</div>
		<p class="mt-3 text-sm text-muted">Each branch becomes one page in the original upload’s proportions.</p>
	{/if}
	{#if branches}
		<p role="status" class="mt-2 text-sm font-semibold text-cream">
			{branches} {branches === 1 ? 'branch' : 'branches'} × {count} {count === 1 ? 'panel' : 'panels'} ·
			{images} {images === 1 ? 'image' : 'images'} to generate
		</p>
	{/if}
</fieldset>
