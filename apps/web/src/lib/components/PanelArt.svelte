<script lang="ts">
	import type { Panel } from '@hardlypanels/shared';
	import { compose, layoutFor } from '#lib/composition.js';
	let {
		panel,
		alt,
		limit = 'none',
		lazy = false
	}: { panel: Panel; alt: string; limit?: string; lazy?: boolean } = $props();
	let ratio = $state(0);
	const layout = $derived(layoutFor(panel));
	const overlay = $derived(
		ratio ? compose(layout, ratio, panel.sceneSummary?.placement?.avoid, !panel.layout, panel.layoutTemplate).url : ''
	);
	const transcript = $derived(
		layout.letters.map((l) => [l.speaker, l.text].filter(Boolean).join(' — ')).join('. ')
	);
</script>

<span class="art" style:max-height={limit}>
	<img
		src={panel.imageUrl}
		alt={[alt, transcript].filter(Boolean).join('. ')}
		loading={lazy ? 'lazy' : 'eager'}
		draggable="false"
		onload={(e) =>
			(ratio =
				(e.currentTarget as HTMLImageElement).naturalHeight /
				(e.currentTarget as HTMLImageElement).naturalWidth)}
	/>
	{#if overlay}<img class="overlay" src={overlay} alt="" draggable="false" />{/if}
</span>

<style>
	.art {
		display: block;
		position: relative;
		width: 100%;
	}
	img {
		display: block;
		width: 100%;
		max-height: inherit;
		object-fit: contain;
	}
	.overlay {
		position: absolute;
		inset: 0;
		height: 100%;
		pointer-events: none;
	}
</style>
