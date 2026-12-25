<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { PreviewItem } from '#lib/story.js';
	import { branchLabel } from '#lib/story.js';

	interface Props {
		items: PreviewItem[];
		index: number;
		onClose: () => void;
		onIndex: (index: number) => void;
	}

	let { items, index, onClose, onIndex }: Props = $props();

	const item = $derived(items[index]);
	const hasMany = $derived(items.length > 1);

	let zoom = $state(1);
	let previousIndex: number | undefined;

	// Reset zoom whenever the shown image changes.
	$effect(() => {
		if (previousIndex !== undefined && index !== previousIndex) zoom = 1;
		previousIndex = index;
	});

	// Lock page scroll while the lightbox is open.
	const previousOverflow = document.documentElement.style.overflow;
	document.documentElement.style.overflow = 'hidden';
	onDestroy(() => {
		document.documentElement.style.overflow = previousOverflow;
	});

	function go(delta: number): void {
		if (!hasMany) return;
		onIndex((index + delta + items.length) % items.length);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			onClose();
		} else if (event.key === 'ArrowLeft') {
			go(-1);
		} else if (event.key === 'ArrowRight') {
			go(1);
		} else if (event.key === '+' || event.key === '=') {
			zoom = Math.min(3, zoom + 0.5);
		} else if (event.key === '-') {
			zoom = Math.max(1, zoom - 0.5);
		} else if (event.key === '0') {
			zoom = 1;
		}
	}

	function backdrop(event: MouseEvent): void {
		const target = event.target as HTMLElement | null;
		if (event.target === event.currentTarget || target?.hasAttribute('data-backdrop')) onClose();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="fade-in fixed inset-0 z-50 flex flex-col bg-ink/95 backdrop-blur-md"
	role="dialog"
	tabindex="-1"
	aria-modal="true"
	aria-label="Image preview"
	onclick={backdrop}
	onkeydown={(event) => {
		if (event.key === 'Escape') onClose();
	}}
>
	<header class="flex shrink-0 items-center gap-3 border-b border-line-soft/70 px-4 py-3 sm:px-5">
		<div class="flex min-w-0 flex-1 items-center gap-2.5">
			{#if item?.branch && item.branch !== 'upload'}
				<span class="chip branch-tag" data-branch={item.branch}>{branchLabel(item.branch)}</span>
			{:else if item?.branch === 'upload'}
				<span class="chip">Starting panel</span>
			{/if}
			<div class="min-w-0">
				<p class="truncate text-sm font-semibold text-cream">{item?.sub ?? item?.label ?? ''}</p>
				{#if item?.sub}<p class="truncate text-xs text-faint">{item.label}</p>{/if}
			</div>
		</div>
		<div class="flex shrink-0 items-center gap-1">
			<button type="button" class="btn btn-quiet btn-sm" onclick={() => (zoom = Math.max(1, zoom - 0.5))} disabled={zoom <= 1} aria-label="Zoom out">−</button>
			<button type="button" class="btn btn-quiet btn-sm min-w-[3.4rem] tabular-nums" onclick={() => (zoom = zoom === 1 ? 2 : 1)} title="Toggle fit / zoom">
				{Math.round(zoom * 100)}%
			</button>
			<button type="button" class="btn btn-quiet btn-sm" onclick={() => (zoom = Math.min(3, zoom + 0.5))} disabled={zoom >= 3} aria-label="Zoom in">+</button>
			<button type="button" class="btn btn-sm ml-1" onclick={onClose} aria-label="Close preview">Close ✕</button>
		</div>
	</header>

	<div class="relative min-h-0 flex-1">
		{#if item}
			{#if zoom === 1}
				<div class="flex h-full w-full items-center justify-center p-3 sm:p-6" data-backdrop>
					<img
						src={item.src}
						alt={item.alt}
						class="max-h-full max-w-full select-none object-contain drop-shadow-2xl"
						draggable="false"
					/>
				</div>
			{:else}
				<div class="h-full w-full overflow-auto overscroll-contain bg-ink/60">
					<div class="flex min-h-full min-w-full items-center justify-center p-3 sm:p-6" data-backdrop>
						<img
							src={item.src}
							alt={item.alt}
							class="h-auto max-w-none select-none"
							style={`width: ${zoom * 100}%;`}
							draggable="false"
						/>
					</div>
				</div>
			{/if}
		{/if}

		{#if hasMany}
			<button type="button" class="btn absolute left-2 top-1/2 -translate-y-1/2 !rounded-full !px-3 !py-2 sm:left-4" onclick={() => go(-1)} aria-label="Previous image">
				‹
			</button>
			<button type="button" class="btn absolute right-2 top-1/2 -translate-y-1/2 !rounded-full !px-3 !py-2 sm:right-4" onclick={() => go(1)} aria-label="Next image">
				›
			</button>
		{/if}
	</div>

	{#if hasMany}
		<footer class="flex shrink-0 items-center justify-center gap-1.5 border-t border-line-soft/70 px-4 py-2.5" aria-label="Images in this set">
			{#each items as thumb, i (i)}
				<button
					type="button"
					class="h-10 w-10 overflow-hidden rounded-lg border transition {i === index ? 'border-ember' : 'border-line opacity-60 hover:opacity-100'}"
					onclick={() => onIndex(i)}
					aria-label={`Show image ${i + 1}`}
					aria-current={i === index ? 'true' : undefined}
				>
					<img src={thumb.src} alt="" class="h-full w-full object-cover" />
				</button>
			{/each}
			<span class="ml-2 text-xs tabular-nums text-faint">{index + 1} / {items.length}</span>
		</footer>
	{/if}
</div>
