<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import type { ModelOption, ModelsResponse, SettingsPatch, SettingsResponse, SecretStatus } from '@hardlypanels/shared';
	import { page } from '$app/state';
	import { api, errorMessage } from '#lib';
	import {
		fetchSettingsCached,
		getCachedModels,
		getCachedSettings,
		putCachedModels,
		putCachedSettings
	} from '#lib/cache.js';
	import ModelPicker from '#lib/components/ModelPicker.svelte';
	import Spinner from '#lib/components/Spinner.svelte';

	type Source = 'openrouter' | 'local' | 'mock';

	const projectId = $derived(page.url.searchParams.get('project') ?? '');
	type KeyWhich = 'openrouter' | 'local-text' | 'local-image';

	const initialSettings = getCachedSettings();
	let settings = $state<SettingsResponse | null>(initialSettings);
	let loaded = $state(initialSettings !== null);
	let loadError = $state('');

	let openrouterInput = $state('');
	let textModel = $state('');
	let ideasModel = $state('');
	let imageModel = $state('');
	let localTextModel = $state('');
	let localTextBaseUrl = $state('http://127.0.0.1:1234/v1');
	let localTextKeyInput = $state('');
	let localImageModel = $state('');
	let localImageBaseUrl = $state('http://127.0.0.1:8080/v1');
	let localImageKeyInput = $state('');
	let localOpen = $state(false);
	let saving = $state(false);
	let clearing = $state<KeyWhich | ''>('');
	let error = $state('');
	let notice = $state('');
	let noticeEl: HTMLDivElement | undefined = $state();

	let openrouterCatalog = $state<ModelsResponse | null>(getCachedModels('openrouter'));
	let ideasCatalog = $state<ModelsResponse | null>(getCachedModels('openrouter-ideas'));
	let imageCatalog = $state<ModelsResponse | null>(getCachedModels('openrouter-image'));
	let localTextCatalog = $state<ModelsResponse | null>(getCachedModels('local-text'));
	let localImageCatalog = $state<ModelsResponse | null>(getCachedModels('local-image'));
	let modelsLoading = $state(
		!getCachedModels('openrouter') ||
			!getCachedModels('openrouter-ideas') ||
			!getCachedModels('openrouter-image') ||
			!getCachedModels('local-text') ||
			!getCachedModels('local-image')
	);

	let autoTimer: ReturnType<typeof setTimeout> | undefined;
	let initialized = false;

	const sources: readonly (readonly [Source, string])[] = [
		['openrouter', 'OpenRouter API'],
		['local', 'Local model'],
		['mock', 'Placeholder']
	];

	const textSource = $derived<Source>(settings?.textSource ?? 'mock');
	const imageSource = $derived<Source>(settings?.imageSource ?? 'mock');
	const textLive = $derived(!!settings && settings.providers.text !== 'mock');
	const imageLive = $derived(!!settings && settings.providers.image !== 'mock');
	const keySet = $derived(!!settings && settings.openrouterApiKey.set);

	const statusLabel = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) return 'Live AI';
		if (!textLive && !imageLive) return 'Demo mode';
		return 'Partly live';
	});

	const textPlace = $derived.by(() => {
		if (!settings) return 'placeholder';
		if (settings.providers.text === 'openrouter') return `OpenRouter · ${settings.providers.ideasModel}`;
		if (settings.providers.text === 'local') return `local · ${settings.providers.ideasModel}`;
		return 'placeholder';
	});
	const imagePlace = $derived.by(() => {
		if (!settings) return 'placeholder';
		if (settings.providers.image === 'openrouter') return `OpenRouter · ${settings.providers.imageModel}`;
		if (settings.providers.image === 'local') return `local · ${settings.providers.imageModel}`;
		return 'placeholder';
	});

	const statusText = $derived.by(() => {
		if (!settings) return '';
		if (textLive && imageLive) {
			return `Vision reads each panel once (${settings.providers.textModel}), ideas come from ${settings.providers.ideasModel}, and renders via ${imagePlace}. Swap either source or model at any time — changes take effect on the next request, no restart needed.`;
		}
		if (!textLive && !imageLive) {
			const wantsOpenRouter = textSource === 'openrouter' || imageSource === 'openrouter';
			if (!keySet) {
				if (textSource === 'local' || imageSource === 'local') {
					return wantsOpenRouter
						? 'Demo mode — placeholders are standing in. Save one OpenRouter API key above for the halves set to OpenRouter, or start the local server you picked under Local servers.'
						: 'Demo mode — placeholders are standing in until your local server is running. Check the Local servers section below (LM Studio on port 1234 by default).';
				}
				return 'Demo mode — both halves use built-in placeholders. Save one OpenRouter API key above to make ideas and renders live; the same key powers both.';
			}
			return 'Your OpenRouter key is saved, but both sources are set to Placeholder. Pick OpenRouter API for ideas, renders, or both to go live.';
		}
		if (textLive) {
			return `Ideas are live via ${textPlace}. Renders still use built-in placeholders — point renders at OpenRouter (your saved key works there too) or a local image server below.`;
		}
		return `Renders are live via ${imagePlace}. Ideas still use built-in placeholders — point ideas at OpenRouter (same key) or a local model below.`;
	});

	const textOptions = $derived<ModelOption[]>(
		openrouterCatalog?.models?.length
			? openrouterCatalog.models
			: settings
				? [{ id: settings.defaults.textModel, name: settings.defaults.textModel }]
				: []
	);
	const ideasOptions = $derived<ModelOption[]>(
		ideasCatalog?.models?.length
			? ideasCatalog.models
			: settings
				? [{ id: settings.defaults.ideasModel, name: settings.defaults.ideasModel }]
				: []
	);
	const localTextOptions = $derived<ModelOption[]>(localTextCatalog?.models ?? []);
	const imageOptions = $derived<ModelOption[]>(
		imageCatalog?.models?.length
			? imageCatalog.models
			: settings
				? [{ id: settings.defaults.imageModel, name: settings.defaults.imageModel }]
				: []
	);
	const localImageOptions = $derived<ModelOption[]>(localImageCatalog?.models ?? []);

	function apply(next: SettingsResponse): void {
		settings = next;
		putCachedSettings(next);
		textModel = next.textModel;
		ideasModel = next.ideasModel;
		imageModel = next.imageModel;
		localTextModel = next.localTextModel;
		localTextBaseUrl = next.localTextBaseUrl;
		localImageModel = next.localImageModel;
		localImageBaseUrl = next.localImageBaseUrl;
		if (!initialized) {
			initialized = true;
			localOpen = next.textSource === 'local' || next.imageSource === 'local';
		}
	}

	async function load(): Promise<void> {
		const cached = getCachedSettings();
		if (cached) {
			settings = cached;
			apply(cached);
			loaded = true;
		} else {
			loaded = false;
		}
		loadError = '';
		try {
			apply(await fetchSettingsCached());
		} catch (err) {
			if (!cached) loadError = errorMessage(err);
		} finally {
			loaded = true;
		}
	}

	async function loadModels(): Promise<void> {
		const kinds = ['openrouter', 'openrouter-ideas', 'openrouter-image', 'local-text', 'local-image'] as const;
		const cached = kinds.map((kind) => getCachedModels(kind));
		if (cached.some((value) => !value)) modelsLoading = true;
		try {
			const [openrouter, ideas, image, localText, localImage] = await Promise.all([
				api.getModels('openrouter'),
				api.getModels('openrouter-ideas'),
				api.getModels('openrouter-image'),
				api.getModels('local-text'),
				api.getModels('local-image')
			]);
			putCachedModels('openrouter', openrouter);
			putCachedModels('openrouter-ideas', ideas);
			putCachedModels('openrouter-image', image);
			putCachedModels('local-text', localText);
			putCachedModels('local-image', localImage);
			openrouterCatalog = openrouter;
			ideasCatalog = ideas;
			imageCatalog = image;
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

	function setNotice(message: string): void {
		notice = message;
		error = '';
		void tick().then(() => noticeEl?.scrollIntoView({ block: 'nearest' }));
	}

	function setError(message: string): void {
		error = message;
		notice = '';
		void tick().then(() => noticeEl?.scrollIntoView({ block: 'nearest' }));
	}

	function clearAutoTimer(): void {
		if (autoTimer) {
			clearTimeout(autoTimer);
			autoTimer = undefined;
		}
	}

	function scheduleAutoSave(delay = 300): void {
		clearAutoTimer();
		autoTimer = setTimeout(() => {
			autoTimer = undefined;
			void autoSaveOpenRouterKey();
		}, delay);
	}

	async function autoSaveOpenRouterKey(): Promise<void> {
		clearAutoTimer();
		if (clearing || !settings) return;
		const raw = openrouterInput.trim();
		if (!raw) return;
		if (saving) {
			// A save is already in flight; retry once it is done if the field still holds a new key.
			scheduleAutoSave(350);
			return;
		}
		error = '';
		notice = '';
		saving = true;
		try {
			const next = await api.updateSettings({ openrouterApiKey: raw });
			apply(next);
			openrouterInput = '';
			const bothLive = next.providers.text !== 'mock' && next.providers.image !== 'mock';
			setNotice(
				bothLive
					? 'OpenRouter key saved — ideas and renders now run live. No restart needed.'
					: 'OpenRouter key saved. Any half set to OpenRouter activates immediately — no restart needed.'
			);
		} catch (err) {
			setError(errorMessage(err));
		} finally {
			saving = false;
		}
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		clearAutoTimer();
		if (saving || clearing || !settings) return;
		error = '';
		notice = '';
		const patch: SettingsPatch = {};
		if (openrouterInput.trim()) patch.openrouterApiKey = openrouterInput.trim();
		if (localTextKeyInput.trim()) patch.localTextApiKey = localTextKeyInput.trim();
		if (localImageKeyInput.trim()) patch.localImageApiKey = localImageKeyInput.trim();
		const desiredText = textModel.trim();
		const desiredIdeas = ideasModel.trim();
		const desiredImage = imageModel.trim();
		if (desiredText !== settings.textModel) patch.textModel = desiredText;
		if (desiredIdeas !== settings.ideasModel) patch.ideasModel = desiredIdeas;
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
			setNotice('Nothing changed.');
			return;
		}
		saving = true;
		try {
			apply(await api.updateSettings(patch));
			openrouterInput = '';
			localTextKeyInput = '';
			localImageKeyInput = '';
			setNotice('Settings saved. New requests use them immediately — no restart needed.');
		} catch (err) {
			setError(errorMessage(err));
		} finally {
			saving = false;
		}
	}

	async function clearKey(which: KeyWhich): Promise<void> {
		if (clearing || saving || !settings) return;
		error = '';
		notice = '';
		clearing = which;
		try {
			const patch: SettingsPatch =
				which === 'openrouter'
					? { clearOpenRouterApiKey: true }
					: which === 'local-text'
						? { clearLocalTextApiKey: true }
						: { clearLocalImageApiKey: true };
			const next = await api.updateSettings(patch);
			apply(next);
			if (which === 'openrouter') {
				const fallingBack = next.providers.text === 'mock' || next.providers.image === 'mock';
				setNotice(
					fallingBack
						? 'OpenRouter key removed from settings. Anything set to OpenRouter falls back to placeholders until a key is saved again.'
						: 'OpenRouter key removed from settings.'
				);
			} else if (which === 'local-text') {
				setNotice('Local ideas server key removed from settings.');
			} else {
				setNotice('Local image server key removed from settings.');
			}
		} catch (err) {
			setError(errorMessage(err));
		} finally {
			clearing = '';
		}
	}

	async function setTextProvider(next: Source): Promise<void> {
		if (!settings || saving || clearing || settings.textSource === next) return;
		error = '';
		notice = '';
		saving = true;
		try {
			const updated = await api.updateSettings({ textProvider: next });
			apply(updated);
			const hasKey = updated.openrouterApiKey.set;
			if (next === 'local') localOpen = true;
			setNotice(
				next === 'local'
					? 'Ideas now use the local model server. Takes effect on the next request.'
					: next === 'openrouter'
						? hasKey
							? 'Ideas now use OpenRouter. Takes effect on the next request.'
							: 'Ideas source set to OpenRouter. Save an API key above to activate it — until then ideas use placeholders.'
						: 'Ideas use built-in placeholders until you switch back.'
			);
			if (next === 'local') void loadModels();
		} catch (err) {
			setError(errorMessage(err));
		} finally {
			saving = false;
		}
	}

	async function setImageProvider(next: Source): Promise<void> {
		if (!settings || saving || clearing || settings.imageSource === next) return;
		error = '';
		notice = '';
		saving = true;
		try {
			const updated = await api.updateSettings({ imageProvider: next });
			apply(updated);
			const hasKey = updated.openrouterApiKey.set;
			if (next === 'local') localOpen = true;
			setNotice(
				next === 'local'
					? 'Renders now use the local image server. Takes effect on the next request.'
					: next === 'openrouter'
						? hasKey
							? 'Renders now use OpenRouter. Takes effect on the next request.'
							: 'Renders source set to OpenRouter. Save an API key above to activate it — until then renders use placeholders.'
						: 'Renders use built-in placeholders until you switch back.'
			);
			if (next === 'local') void loadModels();
		} catch (err) {
			setError(errorMessage(err));
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Settings · HardlyPanels</title>
</svelte:head>

<div>
	<main id="main" class="mx-auto w-full max-w-5xl px-4 pb-safe pt-6 sm:px-6">
		{#if !loaded}
			<div class="flex flex-col gap-5" role="status" aria-label="Loading settings">
				<div class="card p-5">
					<div class="shimmer h-3 w-24 rounded"></div>
					<div class="shimmer mt-3 h-6 w-52 rounded"></div>
					<div class="shimmer mt-4 h-11 w-full rounded-xl"></div>
				</div>
				<div class="card p-5">
					<div class="shimmer h-3 w-32 rounded"></div>
					<div class="shimmer mt-3 h-4 w-3/4 rounded"></div>
				</div>
				<span class="sr-only">Loading settings…</span>
			</div>
		{:else if loadError}
			<div class="card flex max-w-md flex-col items-start gap-3 p-5" role="alert">
				<p class="text-sm font-semibold text-cream">Could not load settings.</p>
				<p class="text-sm text-danger">{loadError}</p>
				<button class="btn btn-primary" onclick={load}>Try again</button>
			</div>
		{:else if settings}
			<div class="mb-6">
				<p class="eyebrow">AI connection</p>
				<h1 class="display mt-1 text-5xl">Settings</h1>
				<p class="mt-2 max-w-xl text-sm leading-relaxed text-muted">
					One OpenRouter API key powers vision, ideas and renders. Prefer local? Point either half at a local model
					server, or leave it on placeholders. Keys stay on this machine in local SQLite and are never shown back in full.
				</p>
			</div>

			<form class="flex flex-col gap-5" onsubmit={save}>
				<section class="card card-key p-4 sm:p-5" aria-labelledby="openrouter-key-heading">
					<div class="flex flex-wrap items-start justify-between gap-3">
						<div class="min-w-0">
							<p class="eyebrow">One key, both halves</p>
							<h2 id="openrouter-key-heading" class="mt-1 text-base font-semibold text-cream">OpenRouter API key</h2>
							<p class="mt-1 max-w-lg text-xs leading-relaxed text-muted">
								A vision model reads each panel once, an ideas model writes the branch options, and image models render the
								next panels. The same key powers all of them — save it here once.
							</p>
						</div>
						<span class="chip {keySet ? 'chip-ok' : 'chip-ember'}">{keySet ? 'Key saved' : 'Not set'}</span>
					</div>

					<label class="mt-4 block text-xs font-semibold text-muted" for="openrouter-key">OpenRouter API key</label>
					<div class="mt-1.5 flex flex-col gap-2 sm:flex-row">
						<input
							id="openrouter-key"
							type="password"
							class="field min-w-0 flex-1"
							autocomplete="off"
							spellcheck="false"
							placeholder={settings.openrouterApiKey.set ? settings.openrouterApiKey.masked : 'sk-or-v1-…'}
							bind:value={openrouterInput}
							disabled={saving || clearing !== ''}
							onpaste={() => scheduleAutoSave(250)}
							onblur={() => {
								if (openrouterInput.trim()) void autoSaveOpenRouterKey();
							}}
							onkeydown={(event) => {
								if (event.key === 'Enter') {
									event.preventDefault();
									void autoSaveOpenRouterKey();
								}
							}}
						/>
						<button
							type="button"
							class="btn btn-primary shrink-0"
							disabled={saving || clearing !== '' || !openrouterInput.trim()}
							onclick={() => void autoSaveOpenRouterKey()}
						>
							{#if saving}<Spinner /> Saving…{:else}Save key{/if}
						</button>
					</div>
					<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
						<span class="text-xs {settings.openrouterApiKey.set ? 'text-natural' : 'text-faint'}">
							{sourceLabel(settings.openrouterApiKey)}
						</span>
						{#if settings.openrouterApiKey.source === 'settings'}
							<button
								type="button"
								class="btn btn-quiet ml-auto"
								disabled={saving || clearing !== ''}
								onclick={() => void clearKey('openrouter')}
							>
								{clearing === 'openrouter' ? 'Removing…' : 'Remove saved key'}
							</button>
						{/if}
					</div>
					<p class="mt-2 text-xs leading-relaxed text-faint">
						{#if keySet}
							Auto-saves when you leave the field or press Enter. Paste a new key to replace the saved one.
						{:else}
							Paste a key and leave the field (or press Enter) to auto-save — no restart needed. One key unlocks both ideas
							and renders.
						{/if}
					</p>
				</section>

				<section class="card p-4 sm:p-5" aria-label="Current provider status">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-sm font-semibold text-cream">Right now</h2>
						<span class="chip {statusLabel === 'Live AI' ? 'chip-ok' : statusLabel === 'Partly live' ? 'chip-ember' : ''}">
							{statusLabel}
						</span>
						<span class="chip {textLive ? 'chip-ok' : ''}">Ideas: {textLive ? textPlace : 'placeholder'}</span>
						<span class="chip {imageLive ? 'chip-ok' : ''}">Renders: {imageLive ? imagePlace : 'placeholder'}</span>
					</div>
					<p class="mt-2 text-xs leading-relaxed text-muted">{statusText}</p>
				</section>

				{#if error || notice}
					<div class="flex flex-col gap-3" bind:this={noticeEl}>
						{#if error}
							<div class="notice notice-error" role="alert">
								<span class="min-w-0 flex-1">{error}</span>
								<button type="button" class="notice-action" onclick={() => (error = '')}>Dismiss</button>
							</div>
						{/if}
						{#if notice}
							<div class="notice notice-ok" role="status" aria-live="polite">
								<span class="min-w-0 flex-1">{notice}</span>
								<button type="button" class="notice-action" onclick={() => (notice = '')}>Dismiss</button>
							</div>
						{/if}
					</div>
				{/if}

				<div class="grid gap-5 md:grid-cols-2">
					<section class="card flex flex-col p-4 sm:p-5" aria-labelledby="ideas-source-heading">
						<div class="flex flex-wrap items-center gap-2">
							<h2 id="ideas-source-heading" class="text-sm font-semibold text-cream">Ideas &amp; vision</h2>
							<span class="chip {textLive ? 'chip-ok' : ''} ml-auto">
								{textLive ? (settings.providers.text === 'local' ? 'Local' : 'OpenRouter') : 'Placeholder'}
							</span>
						</div>
						<p class="mt-1 text-xs leading-relaxed text-faint">
							Reads your panel once (characters, setting, mood), then writes varied branch options — natural, drama, twist, action, mystery or comedy — from that cached read.
						</p>
						<div class="seg mt-3 self-start" role="group" aria-label="Ideas source">
							{#each sources as [value, label] (value)}
								<button
									type="button"
									class="seg-btn"
									aria-pressed={textSource === value}
									disabled={saving || clearing !== '' || settings.envLocked.text}
									onclick={() => void setTextProvider(value)}
								>
									{label}
								</button>
							{/each}
						</div>

						{#if settings.envLocked.text}
							<p class="notice notice-error mt-3 text-xs" role="note">
								TEXT_PROVIDER=mock is set in the server environment, so ideas stay on placeholders.
							</p>
						{:else if textSource === 'openrouter'}
							<div class="mt-4 flex flex-col gap-4">
								<ModelPicker
									id="text-model"
									label="Vision model (OpenRouter)"
									bind:value={textModel}
									defaultModel={settings.defaults.textModel}
									models={textOptions}
									loading={modelsLoading}
									source={openrouterCatalog?.source}
									warning={openrouterCatalog?.warning}
									disabled={saving}
								/>
								<ModelPicker
									id="ideas-model"
									label="Ideas model (OpenRouter)"
									bind:value={ideasModel}
									defaultModel={settings.defaults.ideasModel}
									models={ideasOptions}
									loading={modelsLoading}
									source={ideasCatalog?.source}
									warning={ideasCatalog?.warning}
									disabled={saving}
								/>
							</div>
							{#if !settings.openrouterApiKey.set}
								<p class="mt-2 text-xs leading-relaxed text-faint">
									No key yet — ideas stay on placeholders until you save one above. The key activates this source
									automatically.
								</p>
							{/if}
						{:else if textSource === 'local'}
							<p class="mt-3 text-xs leading-relaxed text-faint">
								Using your local server{localTextModel ? ` · model ${localTextModel}` : ' · automatic first loaded chat model'}.
								Base URL, optional key and model live in
								<button
									type="button"
									class="font-semibold text-ember underline underline-offset-2"
									onclick={() => (localOpen = true)}
								>
									Local servers
								</button>.
							</p>
						{:else}
							<p class="mt-3 text-xs leading-relaxed text-faint">
								Ideas use the built-in placeholder generator. Switch to OpenRouter API or Local model whenever you want real
								vision analysis.
							</p>
						{/if}
					</section>

					<section class="card flex flex-col p-4 sm:p-5" aria-labelledby="renders-source-heading">
						<div class="flex flex-wrap items-center gap-2">
							<h2 id="renders-source-heading" class="text-sm font-semibold text-cream">Renders</h2>
							<span class="chip {imageLive ? 'chip-ok' : ''} ml-auto">
								{imageLive ? (settings.providers.image === 'local' ? 'Local' : 'OpenRouter') : 'Placeholder'}
							</span>
						</div>
						<p class="mt-1 text-xs leading-relaxed text-faint">
							Draws the next comic panel from your chosen branch — square panels or tall webtoon strips.
						</p>
						<div class="seg mt-3 self-start" role="group" aria-label="Renders source">
							{#each sources as [value, label] (value)}
								<button
									type="button"
									class="seg-btn"
									aria-pressed={imageSource === value}
									disabled={saving || clearing !== '' || settings.envLocked.image}
									onclick={() => void setImageProvider(value)}
								>
									{label}
								</button>
							{/each}
						</div>

						{#if settings.envLocked.image}
							<p class="notice notice-error mt-3 text-xs" role="note">
								IMAGE_PROVIDER=mock is set in the server environment, so renders stay on placeholders.
							</p>
						{:else if imageSource === 'openrouter'}
							<div class="mt-4">
								<ModelPicker
									id="image-model"
									label="Render model (OpenRouter)"
									bind:value={imageModel}
									defaultModel={settings.defaults.imageModel}
									models={imageOptions}
									loading={modelsLoading}
									source={imageCatalog?.source}
									warning={imageCatalog?.warning}
									disabled={saving}
								/>
							</div>
							{#if !settings.openrouterApiKey.set}
								<p class="mt-2 text-xs leading-relaxed text-faint">
									No key yet — renders stay on placeholders until you save one above. The same key activates this source
									automatically.
								</p>
							{/if}
						{:else if imageSource === 'local'}
							<p class="mt-3 text-xs leading-relaxed text-faint">
								Using your local image server{localImageModel ? ` · model ${localImageModel}` : ' · server default model'}.
								Base URL, optional key and model live in
								<button
									type="button"
									class="font-semibold text-ember underline underline-offset-2"
									onclick={() => (localOpen = true)}
								>
									Local servers
								</button>.
							</p>
						{:else}
							<p class="mt-3 text-xs leading-relaxed text-faint">
								Renders use built-in storyboard placeholders. Switch to OpenRouter API or Local model whenever you want real
								panel renders.
							</p>
						{/if}
					</section>
				</div>

				<details class="card overflow-hidden" bind:open={localOpen}>
					<summary class="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
						<span
							class="inline-block text-xs text-faint transition-transform duration-150 {localOpen ? 'rotate-90' : ''}"
							aria-hidden="true"
						>
							▸
						</span>
						<span class="text-sm font-semibold text-cream">Local servers</span>
						<span class="chip">
							{textSource === 'local' || imageSource === 'local' ? 'In use' : 'Optional'}
						</span>
						<span class="ml-auto text-xs text-faint">{localOpen ? 'Hide' : 'LM Studio &amp; local image servers'}</span>
					</summary>
					<div class="border-t border-line-soft px-4 pb-4 pt-4 sm:px-5">
						<p class="text-xs leading-relaxed text-faint">
							Point either half at an OpenAI-compatible server on this machine. Leave the optional API key empty for LM Studio
							and most local servers. Type to filter the model list, or type any custom id and choose “Use custom model id”.
						</p>
						<div class="mt-4 grid gap-6 md:grid-cols-2">
							<div class="min-w-0" role="group" aria-labelledby="local-text-heading">
								<h3 id="local-text-heading" class="eyebrow text-muted">Ideas server</h3>
								<label class="mt-3 block text-xs font-semibold text-muted" for="local-text-url">
									Base URL (OpenAI-compatible)
								</label>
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
									placeholder={settings.localTextApiKey.set
										? settings.localTextApiKey.masked
										: 'leave empty for LM Studio'}
									bind:value={localTextKeyInput}
									disabled={saving}
								/>
								<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
									<span class="text-xs {settings.localTextApiKey.set ? 'text-natural' : 'text-faint'}">
										{sourceLabel(settings.localTextApiKey)}
									</span>
									{#if settings.localTextApiKey.source === 'settings'}
										<button
											type="button"
											class="btn btn-quiet ml-auto"
											disabled={saving || clearing !== ''}
											onclick={() => void clearKey('local-text')}
										>
											{clearing === 'local-text' ? 'Removing…' : 'Remove saved key'}
										</button>
									{/if}
								</div>
								<div class="mt-3">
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
								</div>
								<p class="mt-2 text-xs leading-relaxed text-faint">
									Needs a vision-capable chat model loaded in LM Studio with its local server on (default port 1234). Leave
									the model on automatic to use the first loaded chat model.
								</p>
							</div>

							<div class="min-w-0 border-t border-line-soft pt-4 md:border-l md:border-t-0 md:pl-6 md:pt-0" role="group" aria-labelledby="local-image-heading">
								<h3 id="local-image-heading" class="eyebrow text-muted">Renders server</h3>
								<label class="mt-3 block text-xs font-semibold text-muted" for="local-image-url">
									Base URL (OpenAI-compatible)
								</label>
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
									placeholder={settings.localImageApiKey.set
										? settings.localImageApiKey.masked
										: 'leave empty if no key'}
									bind:value={localImageKeyInput}
									disabled={saving}
								/>
								<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
									<span class="text-xs {settings.localImageApiKey.set ? 'text-natural' : 'text-faint'}">
										{sourceLabel(settings.localImageApiKey)}
									</span>
									{#if settings.localImageApiKey.source === 'settings'}
										<button
											type="button"
											class="btn btn-quiet ml-auto"
											disabled={saving || clearing !== ''}
											onclick={() => void clearKey('local-image')}
										>
											{clearing === 'local-image' ? 'Removing…' : 'Remove saved key'}
										</button>
									{/if}
								</div>
								<div class="mt-3">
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
								</div>
								<p class="mt-2 text-xs leading-relaxed text-faint">
									Calls <code>/images/edits</code> with the source panel as an image upload — works with any OpenAI-compatible
									local image server (LocalAI and similar, or a proxy in front of ComfyUI/A1111). Models are read from
									<code>/models</code> when the server exposes it; a typed custom id still works.
								</p>
							</div>
						</div>
					</div>
				</details>

				<div class="flex flex-wrap items-center gap-3">
					<button type="submit" class="btn btn-primary btn-lg" disabled={saving || clearing !== ''}>
						{#if saving}<Spinner /> Saving…{:else}Save settings{/if}
					</button>
					<a href="/" class="btn btn-quiet">Back to stories</a>
					<span class="ml-auto text-xs text-faint">Changes apply on the next request.</span>
				</div>
			</form>
		{/if}
	</main>
</div>
