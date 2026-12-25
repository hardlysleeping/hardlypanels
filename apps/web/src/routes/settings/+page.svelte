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
	let localTextModel = $state('');
	let localTextBaseUrl = $state('http://127.0.0.1:1234/v1');
	let localTextKeyInput = $state('');
	let localImageModel = $state('');
	let localImageBaseUrl = $state('http://127.0.0.1:8080/v1');
	let localImageKeyInput = $state('');
	let saving = $state(false);
	let clearing = $state<'openrouter' | 'fal' | 'local-text' | 'local-image' | ''>('');
	let error = $state('');
	let notice = $state('');

	let openrouterCatalog = $state<ModelsResponse | null>(null);
	let falCatalog = $state<ModelsResponse | null>(null);
	let localTextCatalog = $state<ModelsResponse | null>(null);
	let localImageCatalog = $state<ModelsResponse | null>(null);
	let modelsLoading = $state(true);

	let autoTimer: ReturnType<typeof setTimeout> | undefined;

	const textSources = [
		['openrouter', 'OpenRouter API'],
		['local', 'Local model'],
		['mock', 'Placeholder']
	] as const;

	const imageSources = [
		['fal', 'fal API'],
		['local', 'Local model'],
		['mock', 'Placeholder']
	] as const;

	const textSource = $derived<'openrouter' | 'local' | 'mock'>(settings?.textSource ?? 'mock');
	const imageSource = $derived<'fal' | 'local' | 'mock'>(settings?.imageSource ?? 'mock');
	const textLive = $derived(!!settings && settings.providers.text !== 'mock');
	const imageLive = $derived(!!settings && settings.providers.image !== 'mock');
	const statusLabel = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) return 'Live AI';
		if (!textLive && !imageLive) return 'Demo mode';
		return 'Partly live';
	});
	const textPlace = $derived.by(() => {
		if (!settings) return 'placeholder';
		if (settings.providers.text === 'openrouter') return `OpenRouter · ${settings.providers.textModel}`;
		if (settings.providers.text === 'local') return `local · ${settings.providers.textModel}`;
		return 'placeholder';
	});
	const imagePlace = $derived.by(() => {
		if (!settings) return 'placeholder';
		if (settings.providers.image === 'fal') return `fal · ${settings.providers.imageModel}`;
		if (settings.providers.image === 'local') return `local · ${settings.providers.imageModel}`;
		return 'placeholder';
	});
	const statusText = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) return 'Both halves are live. Swap either source or model at any time — changes take effect on the next request without restarting the server.';
		if (!textLive && !imageLive) {
			const wantedText =
				textSource === 'openrouter'
					? ' Paste an OpenRouter key below to activate it.'
					: textSource === 'local'
						? ' Start LM Studio (or your local server) below to activate it.'
						: '';
			const wantedImage =
				imageSource === 'fal'
					? ' Paste a fal key below to activate renders.'
					: imageSource === 'local'
						? ' Start your local image server below to activate renders.'
						: '';
			return `No active providers yet — analysis, ideas and renders use built-in placeholders. Ideas and renders are chosen separately; you can run one or both locally or with an API.${wantedText}${wantedImage}`;
		}
		if (textLive) {
			return `Ideas are live via ${textPlace}; renders still use built-in placeholders. Switch renders to fal or a local image server below — or keep going in placeholder mode.`;
		}
		return `Renders are live via ${imagePlace}; ideas still use built-in placeholders. Pick OpenRouter or a local model above to make analysis and branch ideas real.`;
	});
	const textOptions = $derived<ModelOption[]>(
		openrouterCatalog?.models ?? (settings ? [{ id: settings.defaults.textModel, name: settings.defaults.textModel }] : [])
	);
	const localTextOptions = $derived<ModelOption[]>(localTextCatalog?.models ?? []);
	const imageOptions = $derived<ModelOption[]>(
		falCatalog?.models ?? (settings ? [{ id: settings.defaults.imageModel, name: settings.defaults.imageModel }] : [])
	);
	const localImageOptions = $derived<ModelOption[]>(localImageCatalog?.models ?? []);

	function apply(next: SettingsResponse): void {
		settings = next;
		textModel = next.textModel;
		imageModel = next.imageModel;
		localTextModel = next.localTextModel;
		localTextBaseUrl = next.localTextBaseUrl;
		localImageModel = next.localImageModel;
		localImageBaseUrl = next.localImageBaseUrl;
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
			const [openrouter, fal, localText, localImage] = await Promise.all([
				api.getModels('openrouter'),
				api.getModels('fal'),
				api.getModels('local-text'),
				api.getModels('local-image')
			]);
			openrouterCatalog = openrouter;
			falCatalog = fal;
			localTextCatalog = localText;
			localImageCatalog = localImage;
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
		if (localTextKeyInput.trim()) patch.localTextApiKey = localTextKeyInput.trim();
		if (localImageKeyInput.trim()) patch.localImageApiKey = localImageKeyInput.trim();
		const desiredText = textModel.trim();
		const desiredImage = imageModel.trim();
		if (desiredText !== settings.textModel) patch.textModel = desiredText;
		if (desiredImage !== settings.imageModel) patch.imageModel = desiredImage;
		const desiredLocalText = localTextModel.trim();
		if (desiredLocalText !== settings.localTextModel) patch.localTextModel = desiredLocalText;
		const desiredLocalUrl = localTextBaseUrl.trim().replace(/\/+$/, '');
		if (desiredLocalUrl !== settings.localTextBaseUrl) patch.localTextBaseUrl = desiredLocalUrl;
		const desiredLocalImage = localImageModel.trim();
		if (desiredLocalImage !== settings.localImageModel) patch.localImageModel = desiredLocalImage;
		const desiredLocalImageUrl = localImageBaseUrl.trim().replace(/\/+$/, '');
		if (desiredLocalImageUrl !== settings.localImageBaseUrl) patch.localImageBaseUrl = desiredLocalImageUrl;

		if (Object.keys(patch).length === 0) {
			notice = 'Nothing changed.';
			return;
		}
		saving = true;
		try {
			apply(await api.updateSettings(patch));
			openrouterInput = '';
			falInput = '';
			localTextKeyInput = '';
			localImageKeyInput = '';
			notice = 'Settings saved. New requests use them immediately — no restart needed.';
		} catch (err) {
			error = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	async function clearKey(which: 'openrouter' | 'fal' | 'local-text' | 'local-image'): Promise<void> {
		if (clearing || saving) return;
		error = '';
		notice = '';
		clearing = which;
		try {
			const patch: SettingsPatch =
				which === 'openrouter'
					? { clearOpenRouterApiKey: true }
					: which === 'fal'
						? { clearFalKey: true }
						: which === 'local-text'
							? { clearLocalTextApiKey: true }
							: { clearLocalImageApiKey: true };
			apply(await api.updateSettings(patch));
			notice =
				which === 'openrouter'
					? 'OpenRouter key removed from settings.'
					: which === 'fal'
						? 'fal key removed from settings.'
						: which === 'local-text'
							? 'Local text server key removed from settings.'
							: 'Local image server key removed from settings.';
		} catch (err) {
			error = errorMessage(err);
		} finally {
			clearing = '';
		}
	}

	async function setTextProvider(next: 'openrouter' | 'local' | 'mock'): Promise<void> {
		if (!settings || saving || clearing || settings.textSource === next) return;
		error = '';
		notice = '';
		saving = true;
		try {
			apply(await api.updateSettings({ textProvider: next }));
			notice =
				next === 'local'
					? 'Ideas now use the local model server. No restart needed.'
					: next === 'openrouter'
						? 'Ideas now use OpenRouter. No restart needed.'
						: 'Ideas use built-in placeholders until you switch back.';
			if (next === 'local') void loadModels();
		} catch (err) {
			error = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	async function setImageProvider(next: 'fal' | 'local' | 'mock'): Promise<void> {
		if (!settings || saving || clearing || settings.imageSource === next) return;
		error = '';
		notice = '';
		saving = true;
		try {
			apply(await api.updateSettings({ imageProvider: next }));
			notice =
				next === 'local'
					? 'Renders now use the local image server. No restart needed.'
					: next === 'fal'
						? 'Renders now use fal. No restart needed.'
						: 'Renders use built-in placeholders until you switch back.';
			if (next === 'fal' || next === 'local') void loadModels();
		} catch (err) {
			error = errorMessage(err);
		} finally {
			saving = false;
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
					Each half — chat/ideas and renders — can run through an API, a local model server, or built-in placeholders, independently. Keys stay on this machine in local SQLite and are never shown back in full.
				</p>
			</div>

			<section class="card p-4" aria-label="Current provider status">
				<div class="flex flex-wrap items-center gap-2">
					<span class="chip {statusLabel === 'Live AI' ? 'chip-ok' : statusLabel === 'Partly live' ? 'chip-ember' : ''}">{statusLabel}</span>
					<span class="chip {textLive ? 'chip-ok' : ''}">
						Ideas: {textLive ? textPlace : 'placeholder'}
					</span>
					<span class="chip {imageLive ? 'chip-ok' : ''}">
						Renders: {imageLive ? imagePlace : 'placeholder'}
					</span>
				</div>
				<p class="mt-2 text-xs leading-relaxed text-faint">{statusText}</p>
			</section>

			<form class="mt-5 flex flex-col gap-5" onsubmit={save}>
				<section class="card p-4">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold text-cream">Chat / ideas — reads panels &amp; writes branch ideas</h2>
						<span class="chip {textLive ? 'chip-ok' : ''} ml-auto">
							{textLive ? (settings.providers.text === 'local' ? 'Local' : 'Live') : 'Placeholder'}
						</span>
					</div>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Choose an API, a local OpenAI-compatible server (LM Studio by default), or leave it on placeholders. Switching takes effect on the next request — no restart.
					</p>
					<div class="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Ideas source">
						{#each textSources as [value, label] (value)}
							<button
								type="button"
								class="btn btn-sm {textSource === value ? 'border-ember text-ember' : 'text-muted'}"
								aria-pressed={textSource === value}
								disabled={saving || clearing !== '' || settings.envLocked.text}
								onclick={() => void setTextProvider(value)}
							>
								{label}
							</button>
						{/each}
					</div>

					{#if settings.envLocked.text}
						<p class="mt-3 text-xs text-danger">TEXT_PROVIDER=mock is set in the server environment, so ideas stay on placeholders.</p>
					{:else if textSource === 'openrouter'}
						<label class="mt-4 block text-xs font-semibold text-muted" for="openrouter-key">OpenRouter API key</label>
						<input
							id="openrouter-key"
							type="password"
							class="field mt-1.5"
							autocomplete="off"
							spellcheck="false"
							placeholder={settings.openrouterApiKey.set ? settings.openrouterApiKey.masked : 'sk-or-v1-…'}
							bind:value={openrouterInput}
							disabled={saving}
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
						{#if !settings.openrouterApiKey.set}
							<p class="mt-2 text-xs text-faint">Paste a key and leave the field (or press Save settings) to activate OpenRouter ideas.</p>
						{/if}
					{:else if textSource === 'local'}
						<label class="mt-4 block text-xs font-semibold text-muted" for="local-text-url">Local server base URL (OpenAI-compatible)</label>
						<input
							id="local-text-url"
							type="url"
							class="field mt-1.5"
							spellcheck="false"
							autocomplete="off"
							placeholder="http://127.0.0.1:1234/v1"
							bind:value={localTextBaseUrl}
							disabled={saving}
						/>
						<label class="mt-3 block text-xs font-semibold text-muted" for="local-text-key">
							API key <span class="font-normal text-faint">(optional — LM Studio doesn't need one)</span>
						</label>
						<input
							id="local-text-key"
							type="password"
							class="field mt-1.5"
							autocomplete="off"
							spellcheck="false"
							placeholder={settings.localTextApiKey.set ? settings.localTextApiKey.masked : 'leave empty for LM Studio'}
							bind:value={localTextKeyInput}
							disabled={saving}
						/>
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<span class="text-xs {settings.localTextApiKey.set ? 'text-natural' : 'text-faint'}">{sourceLabel(settings.localTextApiKey)}</span>
							{#if settings.localTextApiKey.source === 'settings'}
								<button
									type="button"
									class="btn btn-quiet btn-sm ml-auto"
									disabled={saving || clearing !== ''}
									onclick={() => clearKey('local-text')}
								>
									{clearing === 'local-text' ? 'Removing…' : 'Remove saved key'}
								</button>
							{/if}
						</div>
						<p class="mt-2 text-xs leading-relaxed text-faint">
							Needs a vision-capable chat model loaded in LM Studio with its local server on (default port 1234). Pick a model below, or leave it on automatic to use the first loaded chat model.
						</p>
					{:else}
						<p class="mt-3 text-xs leading-relaxed text-faint">
							Ideas will use the built-in placeholder generator. Switch to OpenRouter API or Local model whenever you want real analysis.
						</p>
					{/if}
				</section>

				<section class="card p-4">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold text-cream">Renders — draws the next comic panels</h2>
						<span class="chip {imageLive ? 'chip-ok' : ''} ml-auto">
							{imageLive ? (settings.providers.image === 'local' ? 'Local' : 'Live') : 'Placeholder'}
						</span>
					</div>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Choose fal, a local OpenAI-compatible image server, or placeholders. Switching takes effect on the next request — no restart.
					</p>
					<div class="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Render source">
						{#each imageSources as [value, label] (value)}
							<button
								type="button"
								class="btn btn-sm {imageSource === value ? 'border-ember text-ember' : 'text-muted'}"
								aria-pressed={imageSource === value}
								disabled={saving || clearing !== '' || settings.envLocked.image}
								onclick={() => void setImageProvider(value)}
							>
								{label}
							</button>
						{/each}
					</div>

					{#if settings.envLocked.image}
						<p class="mt-3 text-xs text-danger">IMAGE_PROVIDER=mock is set in the server environment, so renders stay on placeholders.</p>
					{:else if imageSource === 'fal'}
						<label class="mt-4 block text-xs font-semibold text-muted" for="fal-key">fal API key</label>
						<input
							id="fal-key"
							type="password"
							class="field mt-1.5"
							autocomplete="off"
							spellcheck="false"
							placeholder={settings.falKey.set ? settings.falKey.masked : 'key id:secret'}
							bind:value={falInput}
							disabled={saving}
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
						{#if !settings.falKey.set}
							<p class="mt-2 text-xs text-faint">Paste a key and leave the field (or press Save settings) to activate fal renders.</p>
						{/if}
					{:else if imageSource === 'local'}
						<label class="mt-4 block text-xs font-semibold text-muted" for="local-image-url">Local server base URL (OpenAI-compatible)</label>
						<input
							id="local-image-url"
							type="url"
							class="field mt-1.5"
							spellcheck="false"
							autocomplete="off"
							placeholder="http://127.0.0.1:8080/v1"
							bind:value={localImageBaseUrl}
							disabled={saving}
						/>
						<label class="mt-3 block text-xs font-semibold text-muted" for="local-image-key">
							API key <span class="font-normal text-faint">(optional — most local servers don't need one)</span>
						</label>
						<input
							id="local-image-key"
							type="password"
							class="field mt-1.5"
							autocomplete="off"
							spellcheck="false"
							placeholder={settings.localImageApiKey.set ? settings.localImageApiKey.masked : 'leave empty if no key'}
							bind:value={localImageKeyInput}
							disabled={saving}
						/>
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<span class="text-xs {settings.localImageApiKey.set ? 'text-natural' : 'text-faint'}">{sourceLabel(settings.localImageApiKey)}</span>
							{#if settings.localImageApiKey.source === 'settings'}
								<button
									type="button"
									class="btn btn-quiet btn-sm ml-auto"
									disabled={saving || clearing !== ''}
									onclick={() => clearKey('local-image')}
								>
									{clearing === 'local-image' ? 'Removing…' : 'Remove saved key'}
								</button>
							{/if}
						</div>
						<p class="mt-2 text-xs leading-relaxed text-faint">
							Calls <code>/images/edits</code> with the source panel as an image upload — works with any OpenAI-compatible local image server (LocalAI and similar, or a proxy in front of ComfyUI/A1111). Models are read from <code>/models</code> when the server exposes it; a typed custom id still works.
						</p>
					{:else}
						<p class="mt-3 text-xs leading-relaxed text-faint">
							Renders will be built-in storyboard placeholders. Switch to fal API or Local model whenever you want real panel renders.
						</p>
					{/if}
				</section>

				<section class="card p-4">
					<h2 class="text-sm font-semibold text-cream">Models</h2>
					<p class="mt-1 text-xs leading-relaxed text-faint">
						Type to filter the provider's model list by name or id, then pick one. The recommended default is at the top — no need to remember model ids. You can also type any custom id and choose "Use custom model id".
					</p>
					<div class="mt-4 grid gap-5 sm:grid-cols-2">
						{#if textSource === 'openrouter'}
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
						{:else if textSource === 'local'}
							<ModelPicker
								id="local-text-model"
								label="Local chat / vision model (LM Studio)"
								bind:value={localTextModel}
								defaultModel=""
								models={localTextOptions}
								loading={modelsLoading}
								source={localTextCatalog?.source}
								warning={localTextCatalog?.warning}
								placeholder="Auto — first loaded chat model"
								resetLabel="Use first loaded model"
								disabled={saving}
							/>
						{:else}
							<div class="rounded-xl border border-line-soft bg-ink-2/50 px-3 py-2.5 text-xs leading-relaxed text-faint">
								Ideas are on placeholders — pick OpenRouter API or Local model above to choose a text/vision model.
							</div>
						{/if}
						{#if imageSource === 'fal'}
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
						{:else if imageSource === 'local'}
							<ModelPicker
								id="local-image-model"
								label="Local image edit model"
								bind:value={localImageModel}
								defaultModel=""
								models={localImageOptions}
								loading={modelsLoading}
								source={localImageCatalog?.source}
								warning={localImageCatalog?.warning}
								placeholder="Auto — server default model"
								resetLabel="Use server default"
								disabled={saving}
							/>
						{:else}
							<div class="rounded-xl border border-line-soft bg-ink-2/50 px-3 py-2.5 text-xs leading-relaxed text-faint">
								Renders are on placeholders — pick fal API or Local model above to choose an image edit model.
							</div>
						{/if}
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
