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
</script>

{#if steps.length > 0}
	<div class="flex flex-col gap-2">
		<div class="no-scrollbar -mx-4 snap-x snap-mandatory overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
			<ol class="flex w-max gap-3" aria-label="Decision timeline">
				{#each indexed as item (item.step.panel.id)}
					<li class="w-[12rem] shrink-0 snap-start sm:w-[13rem]" data-branch={item.step.branch}>
						<div
							class="branch-card h-full {item.current ? 'border-ember/70' : ''}"
							data-selected={item.current ? 'true' : 'false'}
						>
							<button
								type="button"
								class="relative block aspect-[4/3] w-full overflow-hidden bg-ink-2"
								onclick={() => onPreview(item.index)}
								aria-label={`Preview panel ${item.index + 1}: ${item.step.title}`}
							>
								<img
									src={item.step.panel.imageUrl}
									alt={`Panel ${item.index + 1}: ${item.step.title}`}
									class="h-full w-full object-cover transition duration-200 hover:scale-[1.03]"
									loading="lazy"
								/>
								<span class="absolute left-2 top-2 rounded-full bg-ink/85 px-2 py-0.5 text-[11px] font-bold tabular-nums text-cream">
									{item.index + 1}
								</span>
								{#if item.current}
									<span class="chip chip-ember absolute right-2 top-2">Viewing</span>
								{/if}
								<span
									class="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-ink/80 text-xs text-cream"
									aria-hidden="true">⤢</span
								>
							</button>
							<div class="flex flex-1 flex-col gap-1.5 px-3 pb-3 pt-2.5">
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="branch-tag text-[10px] font-bold uppercase tracking-[0.12em]"
										>{branchLabel(item.step.branch)}</span
									>
									{#if item.step.direction === 'before'}<span class="chip shrink-0">Before</span>{/if}
									{#if item.step.onPath && !item.current}<span class="chip chip-ok ml-auto">In story</span>{/if}
								</div>
								<p class="line-clamp-2 text-[0.84rem] font-semibold leading-snug text-cream">{item.step.title}</p>
								{#if item.step.description}
									<p class="line-clamp-2 text-[0.76rem] leading-relaxed text-faint">{item.step.description}</p>
								{/if}
								{#if !item.current}
									<button
										type="button"
										class="btn btn-quiet btn-sm mt-auto self-start px-2.5 -ml-2.5"
										disabled={disabled}
										onclick={() => onJump(item.step.panel.id)}
									>
										Jump to panel
									</button>
								{:else}
									<span class="mt-auto pt-1 text-[11px] font-semibold text-ember">Current panel</span>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ol>
		</div>
	</div>
{/if}

<style>
	@media (pointer: coarse) {
		.btn,
		.btn-sm {
			min-height: 2.75rem;
		}
	}
</style>
