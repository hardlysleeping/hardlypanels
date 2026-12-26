<script lang="ts">
	import '@fontsource-variable/instrument-sans';
	import '@fontsource/bebas-neue';
	import '../app.css';
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';
	import AppHeader from '#lib/components/AppHeader.svelte';

	let { children }: LayoutProps = $props();

	onMount(() => {
		if (import.meta.env.PROD && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {
				/* PWA install is optional; ignore registration failures */
			});
		}
	});

	function skipToContent(event: MouseEvent): void {
		const main = document.querySelector('main');
		if (!main) return;
		event.preventDefault();
		if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
		main.focus({ preventScroll: true });
		main.scrollIntoView({ block: 'start' });
	}
</script>

<a class="skip-link" href="#main" onclick={skipToContent}>Skip to content</a>

<div class="flex min-h-dvh flex-col">
	<AppHeader />
	<div class="flex min-h-0 flex-1 flex-col">
		{@render children()}
	</div>
</div>
