<script lang="ts">
	import type { SceneSummary } from '@hardlypanels/shared';

	let { summary }: { summary: SceneSummary } = $props();

	let open = $state(false);

	const rows = $derived([
		['Characters', summary.characters.length ? summary.characters.join(', ') : '—'],
		['Setting', summary.setting],
		['Visible action', summary.visible_actions],
		['Emotional state', summary.emotional_state],
		['Art style', summary.style],
		['Camera', summary.camera],
		['Continuity', summary.continuity_notes],
		['Story so far', summary.likely_story_context]
	] as const);
</script>

<details class="scene-read" bind:open={open}>
	<summary
		class="inline-flex min-h-9 list-none items-center gap-1.5 rounded-full border border-line bg-ink-2/70 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-ember/50 hover:text-cream [&::-webkit-details-marker]:hidden"
	>
		<span
			class="scene-chevron inline-block text-[0.95rem] leading-none {open ? 'scene-chevron-open' : ''}"
			aria-hidden="true">›</span
		>
		<span>Scene read</span>
		<span class="text-[0.62rem] font-bold uppercase tracking-[0.09em] text-faint">vision</span>
	</summary>
	<dl class="mt-3 divide-y divide-line-soft/70 overflow-hidden rounded-2xl border border-line-soft bg-surface text-sm">
		{#each rows as [label, value] (label)}
			<div class="grid gap-x-5 gap-y-0.5 px-3.5 py-2.5 sm:grid-cols-[9rem_1fr]">
				<dt class="text-[10.5px] font-bold uppercase tracking-[0.11em] text-faint sm:pt-px">{label}</dt>
				<dd class="leading-relaxed text-muted">{value || '—'}</dd>
			</div>
		{/each}
	</dl>
</details>

<style>
	.scene-chevron {
		transition: transform 150ms ease;
	}
	.scene-chevron-open {
		transform: rotate(90deg);
	}
	@media (pointer: coarse) {
		summary {
			min-height: 2.75rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scene-chevron {
			transition: none;
		}
	}
</style>
