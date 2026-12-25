<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { ModelOption, ModelsResponse, SettingsPatch, SettingsResponse, SecretStatus } from '@hardlypanels/shared';
	import { api, errorMessage } from '#lib';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import ModelPicker from '#lib/components/ModelPicker.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	let settings = $state<SettingsResponse | null>(null);
	let loaded = $state(false);
	let loadError = $state('');

	let openrouterInput = $state('');
	let falInput = $state('');
	let textModel = $state('');
	let imageModel = $state('');
	let saving = $state(false);
	let clearing = $state<'openrouter' | 'fal' | ''>('');
	let error = $state('');
	let notice = $state('');

	let openrouterCatalog = $state<ModelsResponse | null>(null);
	let falCatalog = $state<ModelsResponse | null>(null);
	let modelsLoading = $state(true);

	let autoTimer: ReturnType<typeof setTimeout> | undefined;

	const textLive = $derived(settings?.providers.text === 'openrouter');
	const imageLive = $derived(settings?.providers.image === 'fal');
	const statusLabel = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) return 'Live AI';
		if (!textLive && !imageLive) return 'Demo mode';
		return 'Partly live';
	});
	const statusText = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) return 'Both halves are live. Saving changes takes effect on the next request without restarting the server.';
		if (!textLive && !imageLive) {
			return 'No keys yet — analysis, ideas and renders use built-in placeholders. Paste a key above; it saves automatically and switches that half to live without a restart.';
		}
		if (textLive) return 'Ideas are live with OpenRouter; renders still use built-in placeholders. Add a fal key to enable real panel renders.';
		return 'Renders are live with fal; ideas still use built-in placeholders. Add an OpenRouter key to enable real analysis and branch ideas.';
	});
	const textOptions = $derived<ModelOption[]>(
		openrouterCatalog?.models ?? (settings ? [{ id: settings.defaults.textModel, name: settings.defaults.textModel }] : [])
	);
	const imageOptions = $derived<ModelOption[]>(
		falCatalog?.models ?? (settings ? [{ id: settings.defaults.imageModel, name: settings.defaults.imageModel }] : [])
	);

	function apply(next: SettingsResponse): void {
		settings = next;
		textModel = next.textModel;
		imageModel = next.imageModel;
	}

	async function load(): Promise<void> {
		loaded = false;
		loadError = '';
		try {
			apply(await api.getSettings());
		} catch (err) {
			loadError = errorMessage(err);
		} finally {
			loaded = true;
		}
	}

	async function loadModels(): Promise<void> {
		modelsLoading = true;
		try {
			const [openrouter, fal] = await Promise.all([api.getModels('openrouter'), api.getModels('fal')]);
			openrouterCatalog = openrouter;
			falCatalog = fal;
		} catch {
			/* pickers still work with the default model and a typed custom id */
		} finally {
			modelsLoading = false;
		}
	}

	$effect(() => {
		void load();
		void loadModels();
	});

	onDestroy(() => {
		if (autoTimer) clearTimeout(autoTimer);
	});

	function sourceLabel(status: SecretStatus): string {
		if (!status.set) return 'Not set';
		return status.source === 'env' ? `From env · ${status.masked}` : `Saved · ${status.masked}`;
	}

	function scheduleAutoSave(which: 'openrouter' | 'fal', delay = 300): void {
		if (autoTimer) clearTimeout(autoTimer);
		autoTimer = setTimeout(() => {
			autoTimer = undefined;
			void autoSaveKey(which);
		}, delay);
	}

	async function autoSaveKey(which: 'openrouter' | 'fal'): Promise<void> {
		if (saving || clearing || !settings) return;
		const raw = (which === 'openrouter' ? openrouterInput : falInput).trim();
		if (!raw) return;
		error = '';
		notice = '';
		saving = true;
		try {
			const next = await api.updateSettings(
				which === 'openrouter' ? { openrouterApiKey: raw } : { falKey: raw }
			);
			apply(next);
			if (which === 'openrouter') openrouterInput = '';
			else falInput = '';
			notice =
				which === 'openrouter'
					? 'OpenRouter key saved — ideas are live now, no restart needed.'
					: 'fal key saved — renders are live now, no restart needed.';
		} catch (err) {
			error = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (autoTimer) {
			clearTimeout(autoTimer);
			autoTimer = undefined;
		}
		if (saving || !settings) return;
		error = '';
		notice = '';
		const patch: SettingsPatch = {};
		if (openrouterInput.trim()) patch.openrouterApiKey = openrouterInput.trim();
		if (falInput.trim()) patch.falKey = falInput.trim();
		const desiredText = textModel.trim();
		const desiredImage = imageModel.trim();
		if (desiredText !== settings.textModel) patch.textModel = desiredText;
		if (desiredImage !== settings.imageModel) patch.imageModel = desiredImage;

		if (Object.keys(patch).length === 0) {
			notice = 'Nothing changed.';
			return;
		}
		saving = true;
		try {
			apply(await api.updateSettings(patch));
			openrouterInput = '';
			falInput = '';
			notice = 'Settings saved. New requests use them immediately — no restart needed.';
		} catch (err) {
			error = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	async function clearKey(which: 'openrouter' | 'fal'): Promise<void> {
		if (clearing || saving) return;
		error = '';
		notice = '';
		clearing = which;
		try {
			apply(await api.updateSettings(which === 'openrouter' ? { clearOpenRouterApiKey: true } : { clearFalKey: true }));
			notice = which === 'openrouter' ? 'OpenRouter key removed from settings.' : 'fal key removed from settings.';
		} catch (err) {
			error = errorMessage(err);
		} finally {
			clearing = '';
		}
	}
</script>

<svelte:head>
	<title>Settings · HardlyPanels</title>
</svelte:head>

<div class="min-h-dvh">
	<header class="sticky top-0 z-20 border-b border-line-soft/80 bg-ink/85 backdrop-blur-md">
		<div class="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
			<a href="/" class="flex items-center gap-2 text-cream transition hover:text-ember" aria-label="HardlyPanels home">
				<BrandMark size={26} />
				<span class="display text-[1.35rem] leading-none">HardlyPanels</span>
			</a>
			<span class="ml-auto text-sm font-semibold text-muted">Settings</span>
		</div>
	</header>

	<main class="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6">
		{#if !loaded}
			<div class="flex flex-col items-center gap-3 py-20 text-muted" role="status">
				<Spinner size={22} />
				<span class="text-sm">Loading settings…</span>
			</div>
		{:else if loadError}
			<div class="card flex max-w-md flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not load settings.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<button class="btn btn-sm btn-primary" onclick={load}>Try again</button>
			</div>
		{:else if settings}
			<div class="mb-6">
				<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-ember">AI connection</p>
				<h1 class="display mt-1 text-5xl">Settings</h1>
				<p class="mt-2 max-w-xl text-sm leading-relaxed text-muted">
					Add your own API keys here. They stay on this machine, are stored in the local SQLite database, and are never shown back in full.
				</p>
			</div>

			<section class="card p-4" aria-label="Current provider status">
				<div class="flex flex-wrap items-center gap-2">
					<span class="chip {statusLabel === 'Live AI' ? 'chip-ok' : statusLabel === 'Partly live' ? 'chip-ember' : ''}">{statusLabel}</span>
					<span class="chip {textLive ? 'chip-ok' : ''}">
						Ideas: {textLive ? `live · ${settings.providers.textModel}` : 'placeholder'}
					</span>
					<span class="chip {imageLive ? 'chip-ok' : ''}">
						Renders: {imageLive ? `live · ${settings.providers.imageModel}` : 'placeholder'}
					</span>
				</div>
				<p class="mt-2 text-xs leading-relaxed text-faint">{statusText}</p>
			</section>

			<form class="mt-5 flex flex-col gap-5" onsubmit={save}>
				<section class="card p-4">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold text-cream">OpenRouter — reads panels &amp; writes branch ideas</h2>
						<span class="chip {textLive ? 'chip-ok' : ''} ml-auto">{textLive ? 'Live' : 'Placeholder'}</span>
					</div>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Text/vision model in JSON mode. Paste your key and it saves automatically when you leave the field (or keep going and press Save settings).
					</p>
					<label class="mt-3 block text-xs font-semibold text-muted" for="openrouter-key">OpenRouter API key</label>
					<input
						id="openrouter-key"
						type="password"
						class="field mt-1.5"
						autocomplete="off"
						spellcheck="false"
						placeholder={settings.openrouterApiKey.set ? settings.openrouterApiKey.masked : 'sk-or-v1-…'}
						bind:value={openrouterInput}
						disabled={saving || settings.envLocked.text}
						onchange={() => scheduleAutoSave('openrouter')}
						onpaste={() => scheduleAutoSave('openrouter', 250)}
					/>
					<div class="mt-2 flex flex-wrap items-center gap-2">
						<span class="text-xs {settings.openrouterApiKey.set ? 'text-natural' : 'text-faint'}">{sourceLabel(settings.openrouterApiKey)}</span>
						{#if settings.openrouterApiKey.source === 'settings'}
							<button
								type="button"
								class="btn btn-quiet btn-sm ml-auto"
								disabled={saving || clearing !== ''}
								onclick={() => clearKey('openrouter')}
							>
								{clearing === 'openrouter' ? 'Removing…' : 'Remove saved key'}
							</button>
						{/if}
					</div>
					{#if settings.envLocked.text}
						<p class="mt-2 text-xs text-danger">TEXT_PROVIDER=mock is set in the server environment, so the saved key will not activate live ideas.</p>
					{/if}
				</section>

				<section class="card p-4">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold text-cream">fal — renders the next comic panels</h2>
						<span class="chip {imageLive ? 'chip-ok' : ''} ml-auto">{imageLive ? 'Live' : 'Placeholder'}</span>
					</div>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Image edit model. Paste your key and it saves automatically when you leave the field (or keep going and press Save settings).
					</p>
					<label class="mt-3 block text-xs font-semibold text-muted" for="fal-key">fal API key</label>
					<input
						id="fal-key"
						type="password"
						class="field mt-1.5"
						autocomplete="off"
						spellcheck="false"
						placeholder={settings.falKey.set ? settings.falKey.masked : 'key id:secret'}
						bind:value={falInput}
						disabled={saving || settings.envLocked.image}
						onchange={() => scheduleAutoSave('fal')}
						onpaste={() => scheduleAutoSave('fal', 250)}
					/>
					<div class="mt-2 flex flex-wrap items-center gap-2">
						<span class="text-xs {settings.falKey.set ? 'text-natural' : 'text-faint'}">{sourceLabel(settings.falKey)}</span>
						{#if settings.falKey.source === 'settings'}
							<button
								type="button"
								class="btn btn-quiet btn-sm ml-auto"
								disabled={saving || clearing !== ''}
								onclick={() => clearKey('fal')}
							>
								{clearing === 'fal' ? 'Removing…' : 'Remove saved key'}
							</button>
						{/if}
					</div>
					{#if settings.envLocked.image}
						<p class="mt-2 text-xs text-danger">IMAGE_PROVIDER=mock is set in the server environment, so the saved key will not activate live renders.</p>
					{/if}
				</section>

				<section class="card p-4">
					<h2 class="text-sm font-semibold text-cream">Models</h2>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Type to filter the provider's model list by name or id, then pick one. The recommended default is at the top — no need to remember model ids. You can also type any custom id and choose "Use custom model id".
					</p>
					<div class="mt-4 grid gap-5 sm:grid-cols-2">
						<ModelPicker
							id="text-model"
							label="Text / vision model (OpenRouter)"
							bind:value={textModel}
							defaultModel={settings.defaults.textModel}
							models={textOptions}
							loading={modelsLoading}
							source={openrouterCatalog?.source}
							warning={openrouterCatalog?.warning}
							disabled={saving}
						/>
						<ModelPicker
							id="image-model"
							label="Image edit model (fal)"
							bind:value={imageModel}
							defaultModel={settings.defaults.imageModel}
							models={imageOptions}
							loading={modelsLoading}
							source={falCatalog?.source}
							warning={falCatalog?.warning}
							disabled={saving}
						/>
					</div>
				</section>

				{#if error}
					<div class="flex items-start justify-between gap-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
						<span class="min-w-0 flex-1">{error}</span>
						<button type="button" class="shrink-0 font-semibold underline underline-offset-2" onclick={() => (error = '')}>Dismiss</button>
					</div>
				{/if}
				{#if notice}
					<div class="flex items-start justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-muted" role="status">
						<span class="min-w-0 flex-1">{notice}</span>
						<button type="button" class="shrink-0 font-semibold underline underline-offset-2" onclick={() => (notice = '')}>Dismiss</button>
					</div>
				{/if}

				<div class="flex flex-wrap items-center gap-3">
					<button type="submit" class="btn btn-primary btn-lg" disabled={saving || clearing !== ''}>
						{#if saving}<Spinner /> Saving…{:else}Save settings{/if}
					</button>
					<a href="/" class="btn btn-quiet btn-sm">Back to stories</a>
				</div>
			</form>
		{/if}
	</main>
</div>
