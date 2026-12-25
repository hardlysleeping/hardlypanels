<script lang="ts">
	let { size = 32 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
	<rect x="3" y="9" width="19" height="30" rx="4.5" fill="#f4efe6" />
	<rect x="26" y="6" width="19" height="16" rx="4.5" fill="#ff8a4c" />
	<rect x="26" y="26" width="19" height="16" rx="4.5" fill="#b08cff" />
	<path d="M22 24h4" stroke="#0c0a13" stroke-width="3" stroke-linecap="round" />
</svg>
