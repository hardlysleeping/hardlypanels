<script lang="ts">
	import { panelLabel, type TreePanel } from '@hardlypanels/shared';
	import { flattenTree } from '#lib';

	interface Props {
		roots: TreePanel[];
		currentPanelId: string | null;
		disabled?: boolean;
		onFocus: (panelId: string) => void;
	}

	let { roots, currentPanelId, disabled = false, onFocus }: Props = $props();

	const rows = $derived(
		flattenTree(roots).map((row, index) => ({
			...row,
			index,
			active: row.node.id === currentPanelId
		}))
	);
</script>

{#if rows.length === 0}
	<p class="rounded-xl border border-dashed border-line bg-ink-2/50 px-4 py-5 text-center text-sm text-faint">
		No panels in the story list yet.
	</p>
{:else}
	<div class="flex flex-col gap-2" role="tree" aria-label="Branch history">
		{#each rows as row (row.node.id)}
			<button
				type="button"
				role="treeitem"
				aria-selected={row.active ? 'true' : 'false'}
				aria-current={row.active ? 'true' : undefined}
				aria-level={row.depth + 1}
				disabled={disabled || row.active}
				onclick={() => onFocus(row.node.id)}
				class="branch-tree-row flex items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition {row.active
					? 'border-ember/70 bg-surface-2'
					: 'border-line-soft bg-surface enabled:hover:border-line'}"
				style={`margin-left: ${Math.min(row.depth, 6) * 14}px`}
			>
				<span class="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-line bg-ink-2">
					<img src={row.node.imageUrl} alt="" class="h-full w-full object-cover" loading="lazy" />
					{#if row.active}
						<span class="absolute inset-x-0 bottom-0 h-1 bg-ember" aria-hidden="true"></span>
					{/if}
				</span>
				<span class="min-w-0 flex-1">
					<span class="flex items-center gap-1.5">
						{#if row.depth > 0}<span class="shrink-0 text-xs text-faint" aria-hidden="true">↳</span>{/if}
						<span class="truncate text-sm font-semibold text-cream">{panelLabel(row.node, row.index)}</span>
						{#if row.active}<span class="chip chip-ember ml-auto shrink-0">Viewing</span>{/if}
					</span>
					<span class="mt-0.5 block truncate text-xs text-faint">
						{row.node.sourceType === 'upload' ? 'Uploaded panel' : 'Generated branch'}{#if row.node.children.length > 0}
							· {row.node.children.length} continuation{row.node.children.length === 1 ? '' : 's'}{/if}
						{#if row.node.renders.length > 0}· {row.node.renders.length} render{row.node.renders.length === 1 ? '' : 's'}{/if}
					</span>
				</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.branch-tree-row:disabled {
		cursor: default;
	}
	.branch-tree-row:enabled:hover {
		transform: translateX(1px);
	}
	@media (pointer: coarse) {
		.branch-tree-row {
			min-height: 3.5rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.branch-tree-row {
			transition: none !important;
		}
		.branch-tree-row:enabled:hover {
			transform: none;
		}
	}
</style>
