<script lang="ts">
	let { size = 16 }: { size?: number } = $props();
</script>

<svg class="spin shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
	<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.22" stroke-width="2.8" />
	<path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" />
</svg>
