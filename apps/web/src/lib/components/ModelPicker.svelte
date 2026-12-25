<script lang="ts">
	import { tick } from 'svelte';
	import type { ModelOption } from '@hardlypanels/shared';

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

	const filtered = $derived.by(() => {
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		const matched = tokens.length
			? ordered.filter((model) => {
					const haystack = `${model.id} ${model.name}`.toLowerCase();
					return tokens.every((token) => haystack.includes(token));
				})
			: ordered;
		return matched.slice(0, 80);
	});
	const totalMatches = $derived.by(() => {
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (!tokens.length) return ordered.length;
		return ordered.filter((model) => {
			const haystack = `${model.id} ${model.name}`.toLowerCase();
			return tokens.every((token) => haystack.includes(token));
		}).length;
	});
	const hasExact = $derived(models.some((model) => model.id === query.trim()));
	const canUseCustom = $derived(query.trim().length > 0 && !hasExact);

	function choose(modelId: string): void {
		value = modelId;
		open = false;
		query = '';
		active = 0;
	}

	async function onFocus(): Promise<void> {
		if (disabled) return;
		open = true;
		query = '';
		active = 0;
		await tick();
		inputEl?.select();
	}

	function onBlur(event: FocusEvent): void {
		const next = event.relatedTarget as Node | null;
		if (root && next && root.contains(next)) return;
		open = false;
		query = '';
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) open = true;
			if (filtered.length > 0) active = Math.min(filtered.length - 1, active + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (filtered.length > 0) active = Math.max(0, active - 1);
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
			open = false;
			query = '';
		}
	}

	function reset(): void {
		choose(defaultModel);
	}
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
					: `Search ${models.length} models…`
				: defaultModel || placeholder}
			disabled={disabled}
			spellcheck="false"
			autocomplete="off"
			role="combobox"
			aria-expanded={open}
			aria-controls={`${id}-list`}
			aria-autocomplete="list"
			oninput={(event) => {
				query = event.currentTarget.value;
				active = 0;
				if (!open) open = true;
			}}
			onfocus={() => void onFocus()}
			onblur={onBlur}
			onkeydown={onKeydown}
		/>
		<span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-faint" aria-hidden="true">▾</span>
	</div>

	<div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-faint">
		{#if value !== defaultModel}
			<span class="min-w-0 truncate">
				Selected: <span class="font-medium text-muted">{selected?.name ?? value}</span>
				<span class="text-faint">({value})</span>
			</span>
			<button type="button" class="shrink-0 font-semibold text-ember underline underline-offset-2" onclick={reset} disabled={disabled}>
				{resetLabel}
			</button>
		{:else if selected && selected.name !== selected.id}
			<span class="truncate">Recommended: <span class="text-muted">{selected.name}</span></span>
		{/if}
		{#if loading}
			<span>Loading models…</span>
		{:else if source === 'live' && models.length > 0}
			<span class="ml-auto">{models.length} models · live list</span>
		{:else if models.length > 0}
			<span class="ml-auto">{models.length} built-in models</span>
		{/if}
	</div>
	{#if warning}
		<p class="mt-1 text-[11px] leading-relaxed text-faint">{warning}</p>
	{/if}

	{#if open}
		<div class="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface-2 shadow-2xl">
			<div
				id={`${id}-list`}
				class="max-h-64 overflow-y-auto overscroll-contain py-1"
				role="listbox"
				aria-label={`${label} options`}
				tabindex="-1"
			>
				{#if filtered.length === 0 && !canUseCustom}
					<p class="px-3 py-3 text-xs text-faint">No models match “{query}”.</p>
				{/if}
				{#each filtered as model, index (model.id)}
					<button
						type="button"
						id={`${id}-option-${index}`}
						role="option"
						aria-selected={model.id === value}
						class="flex w-full items-center gap-2 px-3 py-2 text-left transition {index === active
							? 'bg-ink-2'
							: 'hover:bg-ink-2'} {model.id === value ? 'text-ember' : 'text-cream'}"
						onmousedown={(event) => event.preventDefault()}
						onmouseenter={() => (active = index)}
						onclick={() => choose(model.id)}
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-[0.82rem] font-semibold leading-snug">{model.name}</span>
							<span class="block truncate text-[11px] text-faint">{model.id}</span>
						</span>
						{#if model.id === defaultModel}
							<span class="chip chip-ember shrink-0">Recommended</span>
						{/if}
						{#if model.id === value}
							<span class="shrink-0 text-xs text-ember" aria-label="Currently selected">✓</span>
						{/if}
					</button>
				{/each}
				{#if canUseCustom}
					<button
						type="button"
						class="flex w-full flex-col items-start gap-0.5 border-t border-line px-3 py-2 text-left transition hover:bg-ink-2"
						onmousedown={(event) => event.preventDefault()}
						onclick={() => choose(query.trim())}
					>
						<span class="text-[0.82rem] font-semibold text-cream">Use custom model id</span>
						<span class="truncate text-[11px] text-faint">{query.trim()}</span>
					</button>
				{/if}
			</div>
			{#if filtered.length > 0 && totalMatches > filtered.length}
				<p class="border-t border-line px-3 py-1.5 text-[11px] text-faint">
					Showing {filtered.length} of {totalMatches} — keep typing to narrow the list.
				</p>
			{/if}
		</div>
	{/if}
</div>
