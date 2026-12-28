<script lang="ts">
	import { tick } from 'svelte';
	import { findTemplate, kinds, styles, type Layout, type Panel, type Letter } from '@hardlypanels/shared';
	import { api, errorMessage } from '#lib';
	import { cellFor, compose, layoutFor } from '#lib/composition.js';
	let { panel, saved, live }: { panel: Panel; saved: () => Promise<void>; live: boolean } = $props();
	let dialog: HTMLDialogElement;
	let stage: HTMLDivElement;
	let draft = $state<Layout>({ version: 1, style: 'webtoon', letters: [] });
	let placement = $state<NonNullable<Panel['sceneSummary']>['placement']>();
	let index = $state(0);
	let ratio = $state(0);
	let pending = $state(false);
	let message = $state('');
	let auto = $state(false);
	let cleanPreview = $state(false);
	const cells = $derived(findTemplate(panel.layoutTemplate)?.cells ?? []);
	const active = $derived(draft.letters[index]);
	const preview = $derived(ratio ? compose(draft, ratio, placement?.avoid, auto, panel.layoutTemplate) : null);

	const emptyLine = $derived(draft.letters.findIndex((line) => !line.text.trim()));
	const priority = $derived(
		preview?.issues.find((issue) => issue.blocking) ??
		preview?.issues.find((issue) => issue.lineIndex === index) ??
		preview?.issues[0]
	);
	const targetLine = $derived(emptyLine >= 0 ? emptyLine : priority?.lineIndex);
	const feedback = $derived.by(() => {
		if (!preview) return 'Loading artwork…';
		if (emptyLine >= 0) return `Line ${emptyLine + 1} is empty. Add text or remove it to save.`;
		if (!draft.letters.length) return 'Silent panel · Artwork only';
		return priority?.message ?? 'No lettering warnings';
	});

	async function editLine(i: number | null | undefined) {
		if (i == null) return;
		index = i;
		cleanPreview = false;
		await tick();
		const text = dialog.querySelector('textarea');
		text?.focus({ preventScroll: true });
		text?.scrollIntoView({ block: 'end', inline: 'nearest' });
	}

	function open() {
		draft = structuredClone($state.snapshot(layoutFor(panel)));
		placement = panel.sceneSummary?.placement ?? placement;
		index = 0;
		cleanPreview = false;
		auto = !panel.layout;
		message = '';
		dialog.showModal();
	}

	// Freeze suggested centers before manual changes so dragging one balloon never moves the others.
	function freeze() {
		if (!auto || !preview) return;
		const boxes = preview.boxes;
		auto = false;
		draft.letters.forEach((l, i) => {
			l.x = boxes[i].x + boxes[i].w / 2;
			l.y = Math.min(100, boxes[i].y + boxes[i].h / 2);
		});
	}
	function moveToCell(i: number) {
		freeze();
		const cell = cells[i];
		if (!cell || !active) return;
		active.x = cell.x + cell.w * 0.5;
		active.y = cell.y + cell.h * 0.25;
		active.tx = cell.x + cell.w * 0.65;
		active.ty = cell.y + cell.h * 0.72;
	}
	function add(kind: Letter['kind']) {
		freeze();
		index = draft.letters.length;
		draft.letters.push({
			kind,
			speaker: '',
			text: '',
			x: index % 2 ? 70 : 30,
			y: 15 + (index % 4) * 19,
			tx: 50,
			ty: 52,
			size: cells.length > 1 ? 3 : 4
		});
		if (cells.length > 1) moveToCell(index % cells.length);
		cleanPreview = false;
	}
	async function suggest() {
		message = '';
		pending = true;
		try {
			if (!placement) placement = (await api.placement(panel.id)).sceneSummary?.placement;
			if (placement && !panel.layout) draft.style = placement.style;
			if (!placement?.letters.length) {
				message = placement?.existing
					? 'The artwork already has lettering. You can still add your own.'
					: 'No lines suggested for this beat. Leave it silent or add your own.';
				return;
			}
			draft.letters = structuredClone($state.snapshot(placement.letters));
			auto = true;
			index = 0;
		} catch (err) {
			message = errorMessage(err);
		} finally {
			pending = false;
		}
	}
	async function save() {
		freeze();
		pending = true;
		try {
			await api.saveLayout(panel.id, draft);
			await saved();
			dialog.close();
		} catch (err) {
			message = errorMessage(err);
		} finally {
			pending = false;
		}
	}
	let drag: { x: number; y: number; tx: number; ty: number; tail: boolean } | null = null;
	function start(e: PointerEvent, i: number, tail = false) {
		index = i;
		freeze();
		const l = draft.letters[i];
		drag = { x: e.clientX, y: e.clientY, tx: tail ? l.tx : l.x, ty: tail ? l.ty : l.y, tail };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!drag || !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
		const rect = stage.getBoundingClientRect();
		const x = Math.max(0, Math.min(100, drag.tx + ((e.clientX - drag.x) * 100) / rect.width));
		const y = Math.max(0, Math.min(100, drag.ty + ((e.clientY - drag.y) * 100) / rect.height));
		if (drag.tail) {
			active.tx = x;
			active.ty = y;
		} else {
			active.x = x;
			active.y = y;
		}
	}
</script>

<button class="btn btn-sm min-h-11" onclick={open}>Lettering & layout</button>
<dialog
	bind:this={dialog}
	aria-label="Lettering and layout"
	oncancel={(e) => {
		if (pending) e.preventDefault();
	}}
>
	<header class="flex items-center justify-between gap-2 p-4">
		<h2 class="section-title">Lettering & layout</h2>
		<button class="btn btn-sm ml-auto" aria-pressed={cleanPreview} onclick={() => (cleanPreview = !cleanPreview)}>
			{cleanPreview ? 'Show handles' : 'Preview'}
		</button>
		<button class="btn btn-sm" disabled={pending} onclick={() => dialog.close()}>Cancel</button>
	</header>
	<div class="editor">
		<div class="studio">
			<div
				class={["stage", { clean: cleanPreview }]}
				bind:this={stage}
				style:--mobile-width={ratio ? 38 / ratio + 'dvh' : '100%'}
				style:max-width={ratio ? 65 / ratio + 'vh' : '100%'}
			>
				<img
					src={panel.imageUrl}
					alt="Original panel"
					draggable="false"
					onload={(e) =>
						(ratio =
							(e.currentTarget as HTMLImageElement).naturalHeight /
							(e.currentTarget as HTMLImageElement).naturalWidth)}
				/>
				{#if preview?.url}<img class="layer" src={preview.url} alt="" draggable="false" />{/if}
				{#each preview?.boxes ?? [] as box, i (i)}
					<button
						class={['handle', { chosen: i === index }]}
						aria-label={`Move line ${i + 1}`}
						style:left={box.x + '%'}
						style:top={box.y + '%'}
						style:width={box.w + '%'}
						style:height={box.h + '%'}
						onclick={() => (index = i)}
						onpointerdown={(e) => start(e, i)}
						onpointermove={move}
						onlostpointercapture={() => (drag = null)}
					></button>
				{/each}
				{#if active && ['speech', 'thought'].includes(active.kind)}
					<button
						class="handle tip"
						aria-label="Move speaker anchor"
						style:left={active.tx + '%'}
						style:top={active.ty + '%'}
						onpointerdown={(e) => start(e, index, true)}
						onpointermove={move}
						onlostpointercapture={() => (drag = null)}
					></button>
				{/if}
			</div>
			<div class="mt-2 flex items-center gap-2">
				<p role="status" class={['text-sm', emptyLine >= 0 || priority ? 'text-ember' : 'text-muted']}>
					{feedback}
				</p>
				{#if targetLine != null}
					<button class="btn btn-sm min-h-11 shrink-0" disabled={pending} onclick={() => editLine(targetLine)}>
						Edit line {targetLine + 1}
					</button>
				{/if}
			</div>
		</div>
		<fieldset disabled={pending || !ratio} class="flex min-w-0 flex-col gap-3 p-4">
			<label>
				Panel style
				<select class="field mt-1 capitalize" bind:value={draft.style}>
					{#each styles as style (style)}<option value={style}>
							{style === 'webtoon' ? 'Webtoon · borderless' : style}
						</option>{/each}
				</select>
			</label>
			{#if placement || (live && !panel.imageUrl.endsWith('.svg'))}
				<button class="btn" onclick={suggest}>
					{placement ? 'Use suggested lines' : 'Suggest lines · 1 vision read'}
				</button>
				<p class="text-xs text-muted">
					Suggestions replace the draft lines. Cancel to keep the saved version.
				</p>
			{/if}
			{#if draft.letters.length > 0}
				<button
					class="btn btn-sm"
					disabled={pending || !ratio}
					onclick={() => {
						auto = true;
						message = '';
					}}
				>
					Reflow lines
				</button>
				<p class="text-xs text-muted">
					Reflow tries to avoid marked artwork and other lines. It keeps your text.
				</p>
			{/if}
			<div class="flex flex-wrap gap-1">
				{#each kinds as kind (kind)}
					<button
						class="btn btn-sm capitalize"
						disabled={draft.letters.length >= 8}
						onclick={() => add(kind)}
					>
						+ {kind}
					</button>
				{/each}
			</div>
			{#if active}
				<div class="flex flex-wrap gap-1">
					{#each draft.letters as l, i (l)}
						<button class={['btn btn-sm', { 'btn-primary': i === index }]} onclick={() => (index = i)}>
							{i + 1} · {l.kind}
						</button>
					{/each}
				</div>
				{#if cells.length > 1}
					<div class="flex flex-wrap items-center gap-2">
						<span class="text-sm">Move to panel</span>
						{#each cells as cell, i (i)}
							<button
								class={['btn btn-sm', { 'btn-primary': cellFor(active, cells) === cell }]}
								aria-label={`Move to panel ${i + 1}`}
								aria-pressed={cellFor(active, cells) === cell}
								onclick={() => moveToCell(i)}
							>{i + 1}</button>
						{/each}
					</div>
				{/if}
				<label>
					Text<textarea class="field mt-1" rows="3" maxlength="180" bind:value={active.text}></textarea>
				</label>
				{#if ['speech', 'thought'].includes(active.kind)}
					<label>Speaker<input class="field mt-1" maxlength="60" bind:value={active.speaker} /></label>
				{/if}
				<label>Type size <input type="range" min="2" max="8" step=".25" bind:value={active.size} /></label>
				<details>
					<summary class="cursor-pointer">Position</summary>
					{#each ['x', 'y', 'tx', 'ty'] as const as key (key)}
						<label class="flex justify-between">
							{{ x: 'Horizontal', y: 'Vertical', tx: 'Tail X', ty: 'Tail Y' }[key]}
							<input
								type="range"
								min="0"
								max="100"
								value={active[key]}
								oninput={(e) => {
									freeze();
									active[key] = e.currentTarget.valueAsNumber;
								}}
							/>
						</label>
					{/each}
				</details>
				<button
					class="btn btn-quiet"
					onclick={() => {
						draft.letters.splice(index, 1);
						index = Math.max(0, index - 1);
					}}
				>
					Remove line
				</button>
				<p class="text-xs text-muted">Drag a line to move it. Drag the orange dot to point at the speaker.</p>
			{:else}
				<p class="text-sm text-muted">Silent panel. Add a line above or keep just the artwork.</p>
			{/if}
			{#each preview?.issues ?? [] as issue (issue.message)}
				{#if issue.lineIndex != null}
					<button class="min-h-11 text-left text-sm text-ember underline underline-offset-4" onclick={() => editLine(issue.lineIndex)}>
						{issue.message}
					</button>
				{:else}
					<p class="text-sm text-ember">{issue.message}</p>
				{/if}
			{/each}
			{#if message}<p role="status" class="text-sm text-ember">{message}</p>{/if}
			<button
				class="btn btn-primary"
				disabled={emptyLine >= 0 || preview?.overflow}
				onclick={save}
			>
				{pending ? 'Working…' : 'Save layout'}
			</button>
		</fieldset>
	</div>
</dialog>

<style>
	dialog {
		margin: auto;
		width: min(1100px, 96vw);
		max-height: 94dvh;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-cream);
		border-radius: 1rem;
	}
	dialog::backdrop {
		background: #06050bdb;
	}
	.editor {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 330px;
	}
	.studio {
		display: grid;
		place-items: center;
		background: var(--color-ink);
		padding: 1rem;
	}
	.stage {
		position: relative;
		width: 100%;
	}
	img {
		width: 100%;
		display: block;
	}
	.layer,
	.handle {
		position: absolute;
		inset: 0;
		touch-action: none;
	}
	.handle {
		cursor: move;
		border-radius: 0.5rem;
	}
	.clean .handle { display: none; }
	.chosen {
		outline: 2px dashed var(--color-ember);
		outline-offset: 2px;
	}
	.tip {
		width: 24px;
		height: 24px;
		transform: translate(-50%, -50%);
		background: var(--color-ember);
		border-radius: 50%;
		border: 3px solid white;
	}
	label,
	summary {
		font-size: 0.83rem;
	}
	@media (max-width: 740px) {
		.editor {
			display: block;
		}
		.studio {
			position: sticky;
			top: 0;
			z-index: 1;
		}
		.stage {
			max-height: 38dvh;
		}
		.stage img {
			max-height: 38dvh;
		}
		.stage {
			width: min(100%, var(--mobile-width, 100%));
		}
	}
</style>
