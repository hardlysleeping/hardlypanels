<script lang="ts">
	import type { SceneSummary } from '@hardlypanels/shared';

	let { summary }: { summary: SceneSummary } = $props();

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

<details class="group">
	<summary
		class="inline-flex list-none items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted transition hover:border-line hover:text-cream [&::-webkit-details-marker]:hidden"
	>
		<span class="transition group-open:rotate-90">›</span>
		Scene read
	</summary>
	<dl class="mt-3 grid gap-x-4 gap-y-2 rounded-2xl border border-line-soft bg-surface p-4 text-sm sm:grid-cols-[9rem_1fr]">
		{#each rows as [label, value]}
			<div class="contents">
				<dt class="text-[11px] font-bold uppercase tracking-[0.1em] text-faint sm:pt-0.5">{label}</dt>
				<dd class="leading-relaxed text-muted">{value || '—'}</dd>
			</div>
		{/each}
	</dl>
</details>
