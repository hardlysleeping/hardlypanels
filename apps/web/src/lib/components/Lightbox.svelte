<script lang="ts">
	import PanelArt from "./PanelArt.svelte";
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
	const titleId = `lightbox-caption-${Math.random().toString(36).slice(2, 9)}`;

	let zoom = $state(1);
	let dialogEl = $state<HTMLDivElement | null>(null);
	let previousIndex: number | undefined;

	function setZoom(next: number): void {
		zoom = Math.min(3, Math.max(1, next));
	}

	function toggleZoom(): void {
		zoom = zoom === 1 ? 2 : 1;
	}

	// Reset zoom whenever the shown image changes.
	$effect(() => {
		if (previousIndex !== undefined && index !== previousIndex) zoom = 1;
		previousIndex = index;
	});

	// Lock page scroll while open, move focus into the dialog, and restore both on close.
	$effect(() => {
		const previousFocus = document.activeElement as HTMLElement | null;
		const previousOverflow = document.documentElement.style.overflow;
		document.documentElement.style.overflow = 'hidden';
		dialogEl?.focus();
		return () => {
			document.documentElement.style.overflow = previousOverflow;
			previousFocus?.focus?.();
		};
	});

	function go(delta: number): void {
		if (!hasMany) return;
		onIndex((index + delta + items.length) % items.length);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			go(-1);
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			go(1);
		} else if (event.key === '+' || event.key === '=') {
			event.preventDefault();
			setZoom(zoom + 0.5);
		} else if (event.key === '-') {
			event.preventDefault();
			setZoom(zoom - 0.5);
		} else if (event.key === '0') {
			event.preventDefault();
			setZoom(1);
		}
	}

	function trapFocus(event: KeyboardEvent): void {
		if (event.key !== 'Tab' || !dialogEl) return;
		const focusables = Array.from(
			dialogEl.querySelectorAll<HTMLElement>(
				'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
			)
		).filter((element) => element.offsetParent !== null);
		if (focusables.length === 0) return;
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		const active = document.activeElement;
		if (event.shiftKey && (active === first || active === dialogEl)) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && active === last) {
			event.preventDefault();
			first.focus();
		}
	}

	function backdrop(event: MouseEvent): void {
		const target = event.target as HTMLElement | null;
		if (event.target === event.currentTarget || target?.hasAttribute('data-backdrop')) onClose();
	}

	// Simple horizontal swipe between images on touch devices while at fit zoom.
	let swipeStart: { x: number; y: number; id: number } | null = null;
	function onSwipeStart(event: PointerEvent): void {
		if (event.pointerType !== 'touch' || zoom !== 1) {
			swipeStart = null;
			return;
		}
		swipeStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
	}
	function onSwipeEnd(event: PointerEvent): void {
		if (!swipeStart || swipeStart.id !== event.pointerId) return;
		const dx = event.clientX - swipeStart.x;
		const dy = event.clientY - swipeStart.y;
		swipeStart = null;
		if (hasMany && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) go(dx < 0 ? 1 : -1);
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	bind:this={dialogEl}
	class="fade-in fixed inset-0 z-50 flex flex-col bg-ink/95 backdrop-blur-md"
	role="dialog"
	tabindex="-1"
	aria-modal="true"
	aria-labelledby={titleId}
	onclick={backdrop}
	onkeydown={trapFocus}
>
	<header class="flex shrink-0 items-center gap-2 border-b border-line-soft/70 px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
		<div class="flex min-w-0 flex-1 items-center gap-2.5">
			{#if item?.branch && item.branch !== 'upload'}
				<span class="chip branch-tag shrink-0" data-branch={item.branch}>{branchLabel(item.branch)}</span>
			{:else if item?.branch === 'upload'}
				<span class="chip shrink-0">Starting panel</span>
			{/if}
			<div class="min-w-0">
				<p id={titleId} class="truncate text-sm font-semibold text-cream">{item?.sub ?? item?.label ?? 'Image preview'}</p>
				{#if item?.sub}<p class="truncate text-xs text-faint">{item.label}</p>{/if}
			</div>
		</div>
		<div class="flex shrink-0 items-center gap-0.5 sm:gap-1">
			<button
				type="button"
				class="lightbox-tool"
				onclick={() => setZoom(zoom - 0.5)}
				disabled={zoom <= 1}
				aria-label="Zoom out">−</button
			>
			<button
				type="button"
				class="lightbox-tool min-w-[3.2rem] tabular-nums"
				onclick={toggleZoom}
				title="Toggle fit / zoom"
				aria-label={`Current zoom ${Math.round(zoom * 100)} percent — toggle fit or zoom`}
			>
				{Math.round(zoom * 100)}%
			</button>
			<button
				type="button"
				class="lightbox-tool"
				onclick={() => setZoom(zoom + 0.5)}
				disabled={zoom >= 3}
				aria-label="Zoom in">+</button
			>
			<button type="button" class="btn btn-sm ml-1 min-h-11 shrink-0" onclick={onClose} aria-label="Close preview">
				Close <span aria-hidden="true">✕</span>
			</button>
		</div>
	</header>

	<div class="relative min-h-0 flex-1">
		{#if item}
			{#if zoom === 1}
				<div
					class="flex h-full w-full items-center justify-center p-3 touch-pan-y sm:p-6"
					role="group" aria-label="Swipe through panels"
					data-backdrop
					onpointerdown={onSwipeStart}
					onpointerup={onSwipeEnd}
					onpointercancel={() => (swipeStart = null)}
				>
					{#if item.panel}<PanelArt panel={item.panel} alt={item.alt} limit="72dvh" />{:else}<img
						src={item.src}
						alt={item.alt}
						class="max-h-full max-w-full select-none object-contain drop-shadow-2xl"
						draggable="false"
					/>{/if}
				</div>
			{:else}
				<div class="h-full w-full overflow-auto overscroll-contain bg-ink/60">
					<div class="flex min-h-full min-w-full items-center justify-center p-3 sm:p-6" data-backdrop>
						{#if item.panel}<div class="shrink-0" style:width={zoom*100+"%"}><PanelArt panel={item.panel} alt={item.alt}/></div>{:else}<img
							src={item.src}
							alt={item.alt}
							class="h-auto max-w-none select-none"
							style={`width: ${zoom * 100}%;`}
							draggable="false"
						/>{/if}
					</div>
				</div>
			{/if}
		{/if}

		{#if hasMany}
			<button
				type="button"
				class="btn absolute left-2 top-1/2 min-h-11 min-w-11 -translate-y-1/2 !rounded-full !px-3 !py-2 sm:left-4"
				onclick={() => go(-1)}
				aria-label="Previous image">‹</button
			>
			<button
				type="button"
				class="btn absolute right-2 top-1/2 min-h-11 min-w-11 -translate-y-1/2 !rounded-full !px-3 !py-2 sm:right-4"
				onclick={() => go(1)}
				aria-label="Next image">›</button
			>
		{/if}
	</div>

	{#if hasMany}
		<footer
			class="flex shrink-0 items-center justify-center gap-1.5 border-t border-line-soft/70 px-4 py-2.5"
			aria-label="Images in this set"
		>
			<div class="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
				{#each items as thumb, i (i)}
					<button
						type="button"
						class="h-11 w-11 shrink-0 overflow-hidden rounded-lg border transition {i === index
							? 'border-ember ring-1 ring-ember'
							: 'border-line opacity-60 hover:opacity-100'}"
						onclick={() => onIndex(i)}
						aria-label={`Show image ${i + 1}`}
						aria-current={i === index ? 'true' : undefined}
					>
						<img src={thumb.src} alt="" class="h-full w-full object-cover" />
					</button>
				{/each}
			</div>
			<span class="ml-1 shrink-0 text-xs tabular-nums text-faint" aria-live="polite"
				>{index + 1} / {items.length}</span
			>
		</footer>
	{/if}
</div>

<style>
	.lightbox-tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 2.25rem;
		height: 2.25rem;
		padding: 0 0.45rem;
		border: 1px solid transparent;
		border-radius: 999px;
		background: transparent;
		color: var(--color-cream);
		font-size: 0.82rem;
		font-weight: 650;
		line-height: 1;
	}
	.lightbox-tool:hover:not(:disabled) {
		border-color: rgba(255, 138, 76, 0.55);
		color: var(--color-ember);
	}
	.lightbox-tool:disabled {
		opacity: 0.36;
	}
	@media (pointer: coarse) {
		.lightbox-tool {
			min-width: 2.75rem;
			height: 2.75rem;
		}
	}
</style>
