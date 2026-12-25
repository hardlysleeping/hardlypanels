<script lang="ts">
	import '@fontsource-variable/instrument-sans';
	import '@fontsource/bebas-neue';
	import '../app.css';
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => {
		if (import.meta.env.PROD && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {
				/* PWA install is optional; ignore registration failures */
			});
		}
	});
</script>

{@render children()}
