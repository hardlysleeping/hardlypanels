<script lang="ts">
	import type { ProjectTree } from '@hardlypanels/shared';
	import { enumerateStoryPaths, resolveStoryPath } from '#lib';
	import {
		clearStoryPath,
		deletePathPreset,
		pathState,
		projectPathPresets,
		savePathPreset,
		selectStoryPath
	} from '#lib/pathState.svelte.js';

	interface Props {
		projectId: string;
		tree: ProjectTree;
		compact?: boolean;
	}

	let { projectId, tree, compact = false }: Props = $props();

	const paths = $derived(enumerateStoryPaths(tree));
	const storedIds = $derived(pathState.selected[projectId] ?? null);
	const activePath = $derived(resolveStoryPath(tree, storedIds));
	const checkedId = $derived.by(() => {
		if (!activePath) return '';
		const exact = paths.find((path) => path.id === activePath.id);
		if (exact) return exact.id;
		return '';
	});
	const presets = $derived(pathState.presets[projectId] ?? []);
	const hasStoredSelection = $derived(!!storedIds && storedIds.length > 0);

	function isChecked(pathId: string): boolean {
		return checkedId === pathId;
	}

	function isPresetActive(panelIds: string[], selection: string[] | null): boolean {
		if (!selection || panelIds.length === 0 || selection.length === 0) return false;
		return panelIds.length === selection.length && panelIds.every((id, index) => id === selection[index]);
	}

	let presetName = $state('');
	let savedNotice = $state('');

	function choose(panelIds: string[]): void {
		savedNotice = '';
		selectStoryPath(projectId, panelIds);
	}

	function savePreset(): void {
		const path = activePath;
		if (!path) return;
		const saved = savePathPreset(projectId, presetName, path.panelIds);
		if (!saved) return;
		savedNotice = `Saved “${saved.name}”.`;
		presetName = '';
	}

	function removePreset(presetId: string, name: string): void {
		deletePathPreset(projectId, presetId);
		if (savedNotice.includes(name)) savedNotice = '';
	}
</script>

<section
	class={compact
		? 'flex flex-col gap-3'
		: 'card flex flex-col gap-3 p-4 sm:p-5'}
	aria-label="Story branch path"
>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div>
			<p class="eyebrow">Story path</p>
			<p class="mt-0.5 text-xs text-muted">Pick a branch route for Reader, Canvas and the timeline.</p>
		</div>
		{#if hasStoredSelection}
			<button
				type="button"
				class="btn btn-quiet btn-sm min-h-9"
				onclick={() => {
					savedNotice = '';
					clearStoryPath(projectId);
				}}
			>
				Use current panel path
			</button>
		{/if}
	</div>

	{#if paths.length === 0}
		<p class="text-xs text-faint">Upload a panel to start a path.</p>
	{:else}
		<fieldset class="min-w-0">
			<legend class="sr-only">Choose a story path</legend>
			<div class={compact ? 'flex flex-col gap-2' : 'grid gap-2 sm:grid-cols-2'}>
				{#each paths as path, index (path.id)}
					<label
						class="path-card"
						data-path-id={path.id}
						data-path-selected={isChecked(path.id) ? 'true' : 'false'}
					>
						<input
							type="radio"
							name={`story-path-${projectId}`}
							value={path.id}
							checked={isChecked(path.id)}
							onchange={() => choose(path.panelIds)}
						/>
						<span class="min-w-0 flex-1">
							<span class="flex flex-wrap items-center gap-1.5">
								<span class="text-xs font-bold uppercase tracking-[0.1em] text-cream">
									Path {index + 1}
								</span>
								<span class="chip">{path.steps.length} {path.steps.length === 1 ? 'panel' : 'panels'}</span>
								{#if isChecked(path.id)}<span class="chip chip-ember">Selected</span>{/if}
							</span>
							<span class="mt-2 flex gap-1 overflow-hidden">
								{#each path.steps as step, stepIndex (step.panel.id)}
									<img
										src={step.panel.imageUrl}
										alt=""
										class="h-12 w-12 shrink-0 rounded-md border border-line object-cover"
										loading="lazy"
									/>
									{#if stepIndex < path.steps.length - 1}
										<span class="self-center text-[0.65rem] text-faint" aria-hidden="true">›</span>
									{/if}
								{/each}
							</span>
							<span class="mt-1.5 block truncate text-[0.68rem] text-faint" title={path.steps.map((step) => step.title).join(' → ')}>
								{path.steps.map((step) => step.title).join(' → ')}
							</span>
						</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="flex flex-wrap items-center gap-2">
			<label class="sr-only" for={`preset-name-${projectId}`}>Story preset name</label>
			<input
				id={`preset-name-${projectId}`}
				class="field min-h-11 min-w-[10rem] flex-1 !py-2 text-sm"
				placeholder="Preset name (optional)"
				maxlength="60"
				bind:value={presetName}
				disabled={!activePath}
			/>
			<button
				type="button"
				class="btn btn-sm min-h-11"
				disabled={!activePath}
				onclick={savePreset}
			>
				Save story preset
			</button>
		</div>
		{#if savedNotice}
			<p class="text-xs text-natural" role="status" aria-live="polite">{savedNotice}</p>
		{/if}

		{#if presets.length > 0}
			<div>
				<p class="text-[0.68rem] font-bold uppercase tracking-[0.12em] text-faint">Saved presets</p>
				<ul class="mt-1.5 flex flex-col gap-1.5">
					{#each presets as preset (preset.id)}
						<li class="flex items-center gap-2 rounded-xl border border-line-soft bg-ink-2/60 px-2.5 py-1.5">
							<button
								type="button"
								class="min-w-0 flex-1 truncate text-left text-xs font-semibold text-cream hover:text-ember"
								onclick={() => choose(preset.panelIds)}
								title={preset.name}
							>
								{preset.name}
								<span class="block text-[0.65rem] font-normal text-faint">
									{preset.panelIds.length} {preset.panelIds.length === 1 ? 'panel' : 'panels'}{#if isPresetActive(preset.panelIds, storedIds)} · active{/if}
								</span>
							</button>
							<button
								type="button"
								class="btn btn-quiet btn-sm min-h-9 px-2"
								onclick={() => removePreset(preset.id, preset.name)}
								aria-label={`Delete preset ${preset.name}`}
							>
								Delete
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</section>

<style>
	.path-card {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		border-radius: 0.9rem;
		border: 1px solid var(--color-line-soft);
		background: var(--color-ink-2);
		padding: 0.6rem 0.7rem;
		cursor: pointer;
		transition:
			border-color 140ms ease,
			background-color 140ms ease;
	}
	.path-card:hover {
		border-color: var(--color-line);
	}
	.path-card[data-path-selected='true'] {
		border-color: rgba(255, 138, 76, 0.65);
		background: rgba(255, 138, 76, 0.07);
	}
	.path-card input {
		margin-top: 0.15rem;
		accent-color: var(--color-ember);
	}
	@media (prefers-reduced-motion: reduce) {
		.path-card {
			transition: none;
		}
	}
</style>
