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
	<div class="flex flex-col gap-3">
		<ol class="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0" aria-label="Decision timeline">
			{#each indexed as { step, index, current } (step.panel.id)}
				<li class="w-[11.5rem] shrink-0" data-branch={step.branch}>
					<div
						class="branch-card h-full {current ? 'border-ember/70' : ''}"
						data-selected={current ? 'true' : 'false'}
					>
						<button
							type="button"
							class="relative block aspect-[4/3] w-full overflow-hidden bg-ink-2"
							onclick={() => onPreview(index)}
							aria-label={`Preview panel ${index + 1}: ${step.title}`}
						>
							<img src={step.panel.imageUrl} alt={`Panel ${index + 1}: ${step.title}`} class="h-full w-full object-cover" loading="lazy" />
							<span class="absolute left-2 top-2 rounded-full bg-ink/80 px-2 py-0.5 text-[11px] font-bold tabular-nums text-cream">{index + 1}</span>
							{#if current}
								<span class="chip chip-ember absolute right-2 top-2">Viewing</span>
							{/if}
							<span class="absolute bottom-2 right-2 grid h-7 w-7 place-items-center rounded-full bg-ink/80 text-xs text-cream" aria-hidden="true">⤢</span>
						</button>
						<div class="flex flex-1 flex-col gap-1.5 px-3 pb-3 pt-2.5">
							<div class="flex items-center gap-1.5">
								<span class="branch-tag text-[10px] font-bold uppercase tracking-[0.12em]">{branchLabel(step.branch)}</span>
								{#if step.direction === 'before'}<span class="chip shrink-0">Before</span>{/if}
								{#if step.onPath && !current}<span class="chip chip-ok ml-auto">In story</span>{/if}
							</div>
							<p class="line-clamp-2 text-[0.84rem] font-semibold leading-snug text-cream">{step.title}</p>
							{#if step.description}
								<p class="line-clamp-2 text-[0.76rem] leading-relaxed text-faint">{step.description}</p>
							{/if}
							{#if !current}
								<button
									type="button"
									class="btn btn-quiet btn-sm mt-auto self-start px-0"
									disabled={disabled}
									onclick={() => onJump(step.panel.id)}
								>
									Jump to panel
								</button>
							{/if}
						</div>
					</div>
				</li>
			{/each}
		</ol>
	</div>
{/if}
