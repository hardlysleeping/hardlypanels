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

<div class="flex flex-col gap-2" role="tree" aria-label="Branch history">
	{#each rows as { node, index, depth, active } (node.id)}
		<button
			type="button"
			role="treeitem"
			aria-selected={active ? 'true' : 'false'}
			aria-current={active ? 'true' : undefined}
			aria-level={depth + 1}
			disabled={disabled || active}
			onclick={() => onFocus(node.id)}
			class="flex items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition {active
				? 'border-ember/70 bg-surface-2'
				: 'border-line-soft bg-surface hover:border-line'}"
			style={`margin-left: ${Math.min(depth, 6) * 14}px`}
		>
			<span class="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-line bg-ink-2">
				<img src={node.imageUrl} alt="" class="h-full w-full object-cover" loading="lazy" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="flex items-center gap-1.5">
					{#if depth > 0}<span class="text-xs text-faint" aria-hidden="true">↳</span>{/if}
					<span class="truncate text-sm font-semibold text-cream">{panelLabel(node, index)}</span>
					{#if active}<span class="chip chip-ember ml-auto">Viewing</span>{/if}
				</span>
				<span class="mt-0.5 block truncate text-xs text-faint">
					{node.sourceType === 'upload' ? 'Uploaded panel' : 'Generated branch'}{#if node.children.length > 0}
						· {node.children.length} continuation{node.children.length === 1 ? '' : 's'}{/if}
					{#if node.renders.length > 0}· {node.renders.length} render{node.renders.length === 1 ? '' : 's'}{/if}
				</span>
			</span>
		</button>
	{/each}
</div>
