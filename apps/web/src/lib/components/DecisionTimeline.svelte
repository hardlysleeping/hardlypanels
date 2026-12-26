<script lang="ts">
	import { branchLabel, type StoryStep } from '#lib/story.js';

	interface Props {
		steps: StoryStep[];
		currentPanelId: string | null;
		disabled?: boolean;
		onJump: (panelId: string) => void;
		onPreview: (index: number) => void;
	}

	let { steps, currentPanelId, disabled = false, onJump, onPreview }: Props = $props();

	const indexed = $derived(
		steps.map((step, index) => ({ step, index, current: step.panel.id === currentPanelId }))
	);

	let scrollEl = $state<HTMLDivElement | null>(null);
	let centeredKey = '';

	// Keep the current decision in view without moving the page vertically.
	$effect(() => {
		const id = currentPanelId;
		const count = indexed.length;
		if (!id || count === 0 || !scrollEl) return;
		const key = `${id}:${count}`;
		if (key === centeredKey) return;
		centeredKey = key;
		const frame = requestAnimationFrame(() => {
			if (!scrollEl) return;
			const target = Array.from(
				scrollEl.querySelectorAll<HTMLElement>('[data-panel-id]')
			).find((item) => item.dataset.panelId === id);
			if (!target) return;
			const left = target.offsetLeft - (scrollEl.clientWidth - target.offsetWidth) / 2;
			const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			scrollEl.scrollTo({ left: Math.max(0, left), behavior: reduce ? 'auto' : 'smooth' });
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

{#if steps.length > 0}
	<div class="timeline-scroll no-scrollbar" bind:this={scrollEl} role="region" aria-label="Decision timeline">
		<ol class="timeline-track">
			{#each indexed as item (item.step.panel.id)}
				<li
					class="timeline-item"
					data-panel-id={item.step.panel.id}
					data-branch={item.step.branch}
					data-current={item.current ? 'true' : 'false'}
				>
					<div class="timeline-rail" aria-hidden="true">
						<span class="timeline-line"></span>
						<span class="timeline-dot"></span>
					</div>
					<button
						type="button"
						class="timeline-frame"
						onclick={() => onPreview(item.index)}
						aria-label={`Preview panel ${item.index + 1}: ${item.step.title}`}
						title={`Preview panel ${item.index + 1}: ${item.step.title}`}
					>
						<img
							src={item.step.panel.imageUrl}
							alt={`Panel ${item.index + 1}: ${item.step.title}`}
							class="timeline-image"
							loading="lazy"
						/>
						<span class="timeline-number">{String(item.index + 1).padStart(2, '0')}</span>
						{#if item.current}
							<span class="timeline-viewing">Viewing</span>
						{/if}
					</button>
					<div class="timeline-copy">
						<div class="flex flex-wrap items-center gap-1.5">
							<span class="branch-tag text-[10px] font-bold uppercase tracking-[0.12em]"
								>{branchLabel(item.step.branch)}</span
							>
							{#if item.step.direction === 'before'}<span class="chip shrink-0">Before</span>{/if}
							{#if item.step.onPath && !item.current}<span class="chip chip-ok">In story</span>{/if}
						</div>
						<p class="timeline-title" title={item.step.title}>{item.step.title}</p>
						{#if item.step.description}
							<p class="timeline-desc" title={item.step.description}>{item.step.description}</p>
						{/if}
						{#if !item.current}
							<button
								type="button"
								class="btn btn-quiet btn-sm timeline-jump"
								disabled={disabled}
								onclick={() => onJump(item.step.panel.id)}
							>
								Jump here
							</button>
						{:else}
							<span class="timeline-current">Current panel</span>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	</div>
{/if}

<style>
	.timeline-scroll {
		position: relative;
		overflow-x: auto;
		overflow-y: hidden;
		scroll-snap-type: x proximity;
		-webkit-overflow-scrolling: touch;
		padding: 0.25rem 0 0.35rem;
	}

	.timeline-track {
		display: flex;
		width: max-content;
		min-width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.timeline-item {
		display: flex;
		flex-direction: column;
		width: 10.4rem;
		flex-shrink: 0;
		padding: 0 0.4rem;
		scroll-snap-align: center;
	}

	.timeline-rail {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		height: 1.8rem;
	}

	.timeline-line {
		position: absolute;
		left: 50%;
		top: 50%;
		width: calc(100% + 0.8rem);
		height: 2px;
		transform: translateY(-50%);
		background: linear-gradient(
			90deg,
			var(--accent, var(--color-ember)),
			color-mix(in srgb, var(--accent, var(--color-ember)) 35%, var(--color-line))
		);
		opacity: 0.72;
	}

	.timeline-item:last-child .timeline-line {
		display: none;
	}

	.timeline-dot {
		position: relative;
		z-index: 1;
		width: 0.75rem;
		height: 0.75rem;
		border: 2px solid var(--color-ink);
		border-radius: 999px;
		background: var(--accent, var(--color-ember));
		box-shadow: 0 0 0 1px var(--accent, var(--color-ember));
	}

	.timeline-item[data-current='true'] .timeline-dot {
		width: 1rem;
		height: 1rem;
		background: var(--color-ember);
		box-shadow:
			0 0 0 2px var(--color-ink),
			0 0 0 4px rgba(255, 138, 76, 0.5);
	}

	.timeline-frame {
		position: relative;
		display: block;
		width: 100%;
		aspect-ratio: 4 / 3;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: 0.9rem;
		background: var(--color-ink-2);
		transition:
			border-color 140ms ease,
			box-shadow 140ms ease;
	}

	.timeline-frame:hover {
		border-color: var(--accent, var(--color-ember));
	}

	.timeline-frame:focus-visible {
		outline: 2px solid var(--color-ember);
		outline-offset: 3px;
	}

	.timeline-item[data-current='true'] .timeline-frame {
		border-color: var(--color-ember);
		box-shadow: 0 0 0 2px rgba(255, 138, 76, 0.35);
	}

	.timeline-image {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		transition: transform 220ms ease;
	}

	.timeline-frame:hover .timeline-image {
		transform: scale(1.035);
	}

	.timeline-number {
		position: absolute;
		left: 0.42rem;
		top: 0.42rem;
		border-radius: 999px;
		border: 1px solid rgba(244, 239, 230, 0.16);
		background: rgba(12, 10, 19, 0.84);
		padding: 0.08rem 0.38rem;
		font-size: 0.65rem;
		font-weight: 750;
		font-variant-numeric: tabular-nums;
		color: var(--color-cream);
	}

	.timeline-viewing {
		position: absolute;
		right: 0.38rem;
		top: 0.38rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 138, 76, 0.65);
		background: rgba(12, 10, 19, 0.86);
		padding: 0.08rem 0.38rem;
		font-size: 0.56rem;
		font-weight: 800;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--color-ember);
	}

	.timeline-copy {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
		padding: 0.52rem 0.08rem 0;
		min-width: 0;
	}

	.timeline-title {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font-size: 0.81rem;
		font-weight: 650;
		line-height: 1.28;
		color: var(--color-cream);
	}

	.timeline-desc {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font-size: 0.69rem;
		line-height: 1.35;
		color: var(--color-faint);
	}

	.timeline-jump {
		min-height: 2rem;
		margin-top: auto;
		align-self: flex-start;
		padding: 0.25rem 0.5rem;
		font-size: 0.71rem;
	}

	.timeline-current {
		margin-top: auto;
		padding-top: 0.3rem;
		font-size: 0.67rem;
		font-weight: 700;
		color: var(--color-ember);
	}

	@media (max-width: 640px) {
		.timeline-item {
			width: 9.4rem;
		}
	}

	@media (pointer: coarse) {
		.timeline-jump {
			min-height: 2.75rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.timeline-scroll {
			scroll-behavior: auto;
		}
		.timeline-frame,
		.timeline-image {
			transition: none;
		}
		.timeline-frame:hover .timeline-image {
			transform: none;
		}
	}
</style>
