<script lang="ts">
	import { tick } from 'svelte';
	import type { ModelOption } from '@hardlypanels/shared';
	import Spinner from './Spinner.svelte';

	interface Props {
		id: string;
		label: string;
		value: string;
		defaultModel: string;
		models: ModelOption[];
		loading?: boolean;
		source?: 'live' | 'fallback';
		warning?: string;
		disabled?: boolean;
		placeholder?: string;
		resetLabel?: string;
	}

	let {
		id,
		label,
		value = $bindable(''),
		defaultModel,
		models,
		loading = false,
		source = 'fallback',
		warning = '',
		disabled = false,
		placeholder = '',
		resetLabel = 'Reset to recommended'
	}: Props = $props();

	let open = $state(false);
	let query = $state('');
	let active = $state(0);
	let root: HTMLDivElement | undefined = $state();
	let inputEl: HTMLInputElement | undefined = $state();

	const ordered = $derived.by(() => {
		const def = models.find((model) => model.id === defaultModel);
		const rest = models.filter((model) => model.id !== defaultModel);
		return def ? [def, ...rest] : models;
	});
	const selected = $derived(models.find((model) => model.id === value));
	const isDefault = $derived(value === defaultModel);

	const normalizedQuery = $derived(query.trim().toLowerCase());
	const tokens = $derived(normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []);

	const matches = $derived.by(() => {
		if (!tokens.length) return ordered;
		return ordered.filter((model) => {
			const haystack = `${model.id} ${model.name}`.toLowerCase();
			return tokens.every((token) => haystack.includes(token));
		});
	});
	const filtered = $derived(matches.slice(0, 80));
	const totalMatches = $derived(matches.length);
	const hasExact = $derived(models.some((model) => model.id === query.trim()));
	const canUseCustom = $derived(query.trim().length > 0 && !hasExact);
	const activeId = $derived(
		open && filtered.length > 0 ? `${id}-option-${Math.min(active, filtered.length - 1)}` : undefined
	);
	const selectedSummary = $derived(selected?.name ?? value);

	function close(): void {
		open = false;
		query = '';
		active = 0;
	}

	function choose(modelId: string): void {
		value = modelId;
		close();
	}

	async function onFocus(): Promise<void> {
		if (disabled || open) return;
		open = true;
		query = '';
		active = 0;
		await tick();
		inputEl?.select();
	}

	function onBlur(event: FocusEvent): void {
		const next = event.relatedTarget as Node | null;
		if (root && next && root.contains(next)) return;
		close();
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) {
				open = true;
				query = '';
				active = 0;
				return;
			}
			if (filtered.length > 0) active = Math.min(filtered.length - 1, active + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (!open) {
				open = true;
				query = '';
				active = 0;
				return;
			}
			if (filtered.length > 0) active = Math.max(0, active - 1);
		} else if (event.key === 'Home' && open && filtered.length > 0) {
			event.preventDefault();
			active = 0;
		} else if (event.key === 'End' && open && filtered.length > 0) {
			event.preventDefault();
			active = filtered.length - 1;
		} else if (event.key === 'Enter' && open) {
			event.preventDefault();
			const pick = filtered[Math.min(active, Math.max(0, filtered.length - 1))];
			if (pick) {
				choose(pick.id);
			} else if (canUseCustom) {
				choose(query.trim());
			}
		} else if (event.key === 'Escape' && open) {
			event.preventDefault();
			close();
		}
	}

	function reset(): void {
		choose(defaultModel);
	}

	$effect(() => {
		if (!open || !activeId || typeof document === 'undefined') return;
		document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<div class="relative" bind:this={root}>
	<label class="block text-xs font-semibold text-muted" for={id}>{label}</label>
	<div class="relative mt-1.5">
		<input
			bind:this={inputEl}
			{id}
			type="text"
			class="field pr-9"
			value={open ? query : value}
			placeholder={open
				? loading
					? 'Loading models…'
					: models.length > 0
						? `Search ${models.length} models…`
						: 'Type a model id…'
				: defaultModel || placeholder}
			{disabled}
			spellcheck="false"
			autocomplete="off"
			role="combobox"
			aria-expanded={open}
			aria-controls={`${id}-list`}
			aria-autocomplete="list"
			aria-haspopup="listbox"
			aria-activedescendant={activeId}
			aria-describedby={`${id}-hint`}
			oninput={(event) => {
				query = event.currentTarget.value;
				active = 0;
				if (!open) open = true;
			}}
			onfocus={() => void onFocus()}
			onblur={onBlur}
			onkeydown={onKeydown}
		/>
		<span
			class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-faint transition-transform duration-150 {open
				? 'rotate-180'
				: ''}"
			aria-hidden="true"
		>
			▾
		</span>
	</div>

	<div id={`${id}-hint`} class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] leading-snug text-faint">
		{#if value}
			<span class="inline-flex min-w-0 items-center gap-1.5">
				<span class="chip chip-ember shrink-0">Selected</span>
				<span class="min-w-0 truncate text-xs font-medium text-cream">{selectedSummary}</span>
				{#if !selected || selected.name !== selected.id}
					<span class="hidden min-w-0 truncate text-[11px] text-faint sm:inline">{value}</span>
				{/if}
			</span>
			{#if isDefault}
				<span class="chip shrink-0">Recommended</span>
			{/if}
			{#if !isDefault}
				<button type="button" class="btn btn-quiet picker-reset ml-auto shrink-0" onclick={reset} {disabled}>
					{resetLabel}
				</button>
			{/if}
		{:else if placeholder || defaultModel}
			<span class="min-w-0 truncate">
				Automatic: <span class="font-medium text-muted">{placeholder || defaultModel}</span>
			</span>
		{:else}
			<span class="min-w-0">No model picked yet.</span>
		{/if}

		{#if loading}
			<span class="inline-flex items-center gap-1.5 {value ? 'w-full' : 'ml-auto'}">
				<Spinner size={11} /> Loading models…
			</span>
		{:else if source === 'live' && models.length > 0}
			<span class={value ? 'w-full' : 'ml-auto'}>{models.length} models · live list</span>
		{:else if models.length > 0}
			<span class={value ? 'w-full' : 'ml-auto'}>{models.length} built-in models</span>
		{/if}
	</div>
	{#if warning}
		<p class="mt-1.5 text-[11px] leading-relaxed text-faint">{warning}</p>
	{/if}

	{#if open}
		<div class="fade-in absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-2xl border border-line bg-surface-2 shadow-2xl">
			<div
				id={`${id}-list`}
				class="max-h-72 overflow-y-auto overscroll-contain py-1"
				role="listbox"
				aria-label={`${label} options`}
				tabindex="-1"
			>
				{#if loading && models.length === 0}
					{#each [1, 2, 3] as row (row)}
						<div class="flex items-center gap-3 px-3.5 py-2.5" aria-hidden="true">
							<span class="shimmer h-3 w-1/2 rounded"></span>
							<span class="shimmer ml-auto h-3 w-12 rounded"></span>
						</div>
					{/each}
				{:else if filtered.length === 0 && !canUseCustom}
					<p class="px-3.5 py-4 text-xs leading-relaxed text-faint">
						{#if query.trim()}
							No models match “{query.trim()}”. Try fewer words or a different id.
						{:else}
							No models are listed for this provider yet.
						{/if}
					</p>
				{/if}
				{#each filtered as model, index (model.id)}
					<button
						type="button"
						id={`${id}-option-${index}`}
						role="option"
						aria-selected={model.id === value}
						class="model-option"
						data-active={index === active}
						data-selected={model.id === value}
						onmousedown={(event) => event.preventDefault()}
						onmouseenter={() => (active = index)}
						onclick={() => choose(model.id)}
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-[0.82rem] font-semibold leading-snug">{model.name}</span>
							<span class="block truncate text-[11px] leading-snug text-faint">{model.id}</span>
						</span>
						{#if model.id === defaultModel}
							<span class="chip chip-ember shrink-0">Recommended</span>
						{/if}
						{#if model.id === value}
							<svg class="shrink-0 text-ember" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
								<path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
							</svg>
						{/if}
					</button>
				{/each}
				{#if canUseCustom}
					<button
						type="button"
						class="flex min-h-11 w-full items-center gap-2 border-t border-line px-3.5 py-2.5 text-left transition-colors hover:bg-ink-2"
						onmousedown={(event) => event.preventDefault()}
						onclick={() => choose(query.trim())}
					>
						<span class="min-w-0 flex-1">
							<span class="block text-[0.82rem] font-semibold leading-snug text-cream">Use custom model id</span>
							<span class="block truncate text-[11px] leading-snug text-faint">{query.trim()}</span>
						</span>
						<span class="chip chip-ember shrink-0">Custom</span>
					</button>
				{/if}
			</div>
			{#if filtered.length > 0 && totalMatches > filtered.length}
				<p class="border-t border-line px-3.5 py-1.5 text-[11px] text-faint">
					Showing {filtered.length} of {totalMatches} — keep typing to narrow the list.
				</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.picker-reset {
		min-height: 2.75rem;
		padding-block: 0.35rem;
	}

	.model-option {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.6rem;
		min-height: 2.75rem;
		padding: 0.55rem 0.85rem;
		border: 0;
		border-left: 3px solid transparent;
		background: transparent;
		color: var(--color-cream);
		text-align: left;
		transition:
			background-color 120ms ease,
			border-color 120ms ease,
			color 120ms ease;
	}

	.model-option[data-active='true'] {
		background: var(--color-ink-2);
	}

	.model-option[data-selected='true'] {
		border-left-color: var(--color-ember);
		background: color-mix(in srgb, var(--color-ember) 10%, transparent);
		color: var(--color-ember);
	}

	.model-option[data-selected='true'][data-active='true'] {
		background: color-mix(in srgb, var(--color-ember) 16%, var(--color-ink-2));
	}

	.model-option:focus-visible {
		outline-offset: -2px;
	}
</style>
