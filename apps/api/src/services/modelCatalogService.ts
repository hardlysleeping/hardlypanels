import type { ModelOption, ModelProvider, ModelsResponse } from '@hardlypanels/shared';
import { openrouterApiBase, type AppConfig } from '../env.js';

const FALLBACK_OPENROUTER: ModelOption[] = [
	{ id: 'google/gemini-2.5-flash-lite', name: 'Google: Gemini 2.5 Flash Lite' },
	{ id: 'openai/gpt-4.1-nano', name: 'OpenAI: GPT-4.1 Nano' },
	{ id: 'openai/gpt-5-nano', name: 'OpenAI: GPT-5 Nano' },
	{ id: 'google/gemma-4-31b-it', name: 'Google: Gemma 4 31B' },
	{ id: 'mistralai/mistral-5-flash', name: 'Mistral: Mistral 5 Flash' },
	{ id: 'qwen/qwen3.7-flash', name: 'Qwen: Qwen3.7 Flash' },
	{ id: 'meta-llama/llama-4-maverick', name: 'Meta: Llama 4 Maverick' }
];

const FALLBACK_OPENROUTER_IDEAS: ModelOption[] = [
	{ id: 'deepseek/deepseek-v4.1-flash-1214', name: 'DeepSeek: DeepSeek V4.1 Flash (1214)' },
	{ id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek: DeepSeek V4.1 Flash' }
];

const FALLBACK_OPENROUTER_IMAGE: ModelOption[] = [
	{ id: 'google/gemini-3.1-flash-lite-image', name: 'Google: Gemini 3.1 Flash Lite Image' },
	{ id: 'google/gemini-3.1-flash-image', name: 'Google: Gemini 3.1 Flash Image' },
	{ id: 'google/gemini-2.5-flash-image', name: 'Google: Gemini 2.5 Flash Image' },
	{ id: 'black-forest-labs/flux-3-image-klein', name: 'Black Forest Labs: FLUX 3 Image Klein' },
	{ id: 'bytedance-seed/seedream-5-0-flash', name: 'ByteDance Seed: Seedream 5.0 Flash' }
];

const LIVE_TTL_MS = 30 * 60 * 1000;
const FALLBACK_TTL_MS = 2 * 60 * 1000;

function dedupe(options: ModelOption[]): ModelOption[] {
	const seen = new Set<string>();
	const out: ModelOption[] = [];
	for (const option of options) {
		const id = option.id.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push({ id, name: option.name.trim() || id });
	}
	return out;
}

function withDefault(options: ModelOption[], defaultModel: string): ModelOption[] {
	const list = dedupe(options);
	if (defaultModel && !list.some((option) => option.id === defaultModel)) {
		list.unshift({ id: defaultModel, name: defaultModel });
	}
	return list;
}

function parseLocal(data: unknown): ModelOption[] {
	const rows = (data as { data?: unknown })?.data;
	if (!Array.isArray(rows)) return [];
	const options: ModelOption[] = [];
	for (const row of rows) {
		if (!row || typeof row !== 'object') continue;
		const item = row as { id?: unknown; name?: unknown };
		if (typeof item.id !== 'string' || !item.id.trim()) continue;
		if (/embed|whisper|tts/i.test(item.id)) continue;
		options.push({
			id: item.id,
			name: typeof item.name === 'string' && item.name.trim() ? item.name : item.id
		});
	}
	return options;
}

function parseOpenRouter(data: unknown): ModelOption[] {
	const rows = (data as { data?: unknown })?.data;
	if (!Array.isArray(rows)) return [];
	const options: ModelOption[] = [];
	for (const row of rows) {
		if (!row || typeof row !== 'object') continue;
		const item = row as {
			id?: unknown;
			name?: unknown;
			architecture?: { input_modalities?: unknown; output_modalities?: unknown };
		};
		if (typeof item.id !== 'string') continue;
		const inputs = Array.isArray(item.architecture?.input_modalities) ? item.architecture!.input_modalities : [];
		const outputs = Array.isArray(item.architecture?.output_modalities) ? item.architecture!.output_modalities : [];
		// Panel analysis needs a model that can see images and reply with text/JSON.
		if (!inputs.includes('image') || !outputs.includes('text')) continue;
		options.push({ id: item.id, name: typeof item.name === 'string' && item.name.trim() ? item.name : item.id });
	}
	return options;
}

function parseOpenRouterIdeas(data: unknown): ModelOption[] {
	const rows = (data as { data?: unknown })?.data;
	if (!Array.isArray(rows)) return [];
	const options: ModelOption[] = [];
	for (const row of rows) {
		if (!row || typeof row !== 'object') continue;
		const item = row as {
			id?: unknown;
			name?: unknown;
			architecture?: { output_modalities?: unknown };
		};
		if (typeof item.id !== 'string' || !item.id.trim()) continue;
		const outputs = Array.isArray(item.architecture?.output_modalities)
			? item.architecture!.output_modalities
			: [];
		// Branch ideas only need the panel summary, so any text-output model qualifies.
		if (!outputs.includes('text')) continue;
		options.push({ id: item.id, name: typeof item.name === 'string' && item.name.trim() ? item.name : item.id });
	}
	return options;
}

function inputReferenceMax(value: unknown): number {
	if (value === true) return 1;
	if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
	if (Array.isArray(value)) return value.length;
	if (value && typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		for (const key of ['max', 'max_items', 'maxItems', 'limit', 'max_count']) {
			const num = Number(obj[key]);
			if (obj[key] !== undefined && Number.isFinite(num)) return num;
		}
		if (obj.supported === true) return 1;
	}
	return 0;
}

function parseOpenRouterImage(data: unknown): ModelOption[] {
	const rows = (data as { data?: unknown })?.data;
	if (!Array.isArray(rows)) return [];
	const options: ModelOption[] = [];
	for (const row of rows) {
		if (!row || typeof row !== 'object') continue;
		const item = row as {
			id?: unknown;
			name?: unknown;
			architecture?: { output_modalities?: unknown };
			output_modalities?: unknown;
			supported_parameters?: unknown;
		};
		if (typeof item.id !== 'string' || !item.id.trim()) continue;
		const outputs = Array.isArray(item.architecture?.output_modalities)
			? item.architecture!.output_modalities
			: Array.isArray(item.output_modalities)
				? item.output_modalities
				: [];
		if (!outputs.includes('image')) continue;
		const supported = item.supported_parameters;
		let references = 0;
		if (supported && typeof supported === 'object' && !Array.isArray(supported)) {
			references = inputReferenceMax((supported as Record<string, unknown>).input_references);
		} else if (Array.isArray(supported)) {
			for (const entry of supported) {
				if (typeof entry === 'string' && entry === 'input_references') references = Math.max(references, 1);
				else if (entry && typeof entry === 'object' && (entry as Record<string, unknown>).name === 'input_references') {
					references = Math.max(references, inputReferenceMax(entry));
				}
			}
		}
		if (references < 1) continue;
		options.push({ id: item.id, name: typeof item.name === 'string' && item.name.trim() ? item.name : item.id });
	}
	return options;
}

/**
 * Fetches each provider's public model catalog (no key required) so the settings page
 * can offer a searchable picker instead of asking for a model id from memory.
 */
export class ModelCatalogService {
	private cache = new Map<string, { at: number; data: ModelsResponse }>();

	constructor(
		private readonly base: AppConfig,
		private readonly fetchImpl: typeof fetch = fetch,
		private readonly getConfig: () => AppConfig = () => base
	) {}

	async get(provider: ModelProvider): Promise<ModelsResponse> {
		const now = Date.now();
		const config = this.getConfig();
		const cacheKey =
			provider === 'local-text'
				? `local-text:${config.localTextBaseUrl}`
				: provider === 'local-image'
					? `local-image:${config.localImageBaseUrl}`
					: `${provider}:${config.openrouterBaseUrl}`;
		const cached = this.cache.get(cacheKey);
		if (cached && now - cached.at < (cached.data.source === 'live' ? LIVE_TTL_MS : FALLBACK_TTL_MS)) {
			return cached.data;
		}

		const defaultModel =
			provider === 'openrouter'
				? config.defaultTextModel
				: provider === 'openrouter-ideas'
					? config.defaultIdeasModel
					: provider === 'openrouter-image'
						? config.defaultImageModel
						: provider === 'local-text'
							? config.localTextModel
							: config.localImageModel;
		const fallbackModels =
			provider === 'openrouter'
				? FALLBACK_OPENROUTER
				: provider === 'openrouter-ideas'
					? FALLBACK_OPENROUTER_IDEAS
					: provider === 'openrouter-image'
						? FALLBACK_OPENROUTER_IMAGE
						: []; /* local list comes from the running server only */
		const fallback: ModelsResponse = {
			provider,
			models: withDefault(fallbackModels, defaultModel),
			source: 'fallback',
			defaultModel
		};

		try {
			const live = await this.fetchLive(provider, config, defaultModel);
			if (live.models.length > 0) {
				this.cache.set(cacheKey, { at: now, data: live });
				return live;
			}
			const data: ModelsResponse = {
				...fallback,
				warning: emptyCatalogWarning(provider, config)
			};
			this.cache.set(cacheKey, { at: now, data });
			return data;
		} catch {
			const data: ModelsResponse = {
				...fallback,
				warning: unreachableCatalogWarning(provider, config)
			};
			this.cache.set(cacheKey, { at: now, data });
			return data;
		}
	}

	private async fetchLive(
		provider: ModelProvider,
		config: AppConfig,
		defaultModel: string
	): Promise<ModelsResponse> {
		const headers: Record<string, string> = { accept: 'application/json' };
		let url: string;
		if (provider === 'openrouter' || provider === 'openrouter-ideas') {
			url = `${openrouterApiBase(config)}/models`;
		} else if (provider === 'openrouter-image') {
			url = `${openrouterApiBase(config)}/images/models`;
		} else if (provider === 'local-text') {
			url = `${config.localTextBaseUrl.replace(/\/+$/, '')}/models`;
			if (config.localTextApiKey) headers.authorization = `Bearer ${config.localTextApiKey}`;
		} else {
			url = `${config.localImageBaseUrl.replace(/\/+$/, '')}/models`;
			if (config.localImageApiKey) headers.authorization = `Bearer ${config.localImageApiKey}`;
		}
		const res = await this.fetchImpl(url, {
			headers,
			signal: AbortSignal.timeout(8000)
		});
		if (!res.ok) throw new Error(`Model catalog request failed (${res.status})`);
		const parsed = await res.json();
		const raw =
			provider === 'openrouter'
				? parseOpenRouter(parsed)
				: provider === 'openrouter-ideas'
					? parseOpenRouterIdeas(parsed)
					: provider === 'openrouter-image'
						? parseOpenRouterImage(parsed)
						: parseLocal(parsed);
		const models = withDefault(raw, defaultModel);
		return {
			provider,
			models,
			source: raw.length > 0 ? 'live' : 'fallback',
			defaultModel,
			...(raw.length > 0 ? {} : { warning: emptyCatalogWarning(provider, config) })
		};
	}
}

function emptyCatalogWarning(provider: ModelProvider, config: AppConfig): string {
	if (provider === 'local-text') {
		return `The local model server at ${config.localTextBaseUrl} returned no chat models.`;
	}
	if (provider === 'local-image') {
		return `The local image server at ${config.localImageBaseUrl} returned no models. You can still type an image model id.`;
	}
	if (provider === 'openrouter-image') {
		return 'OpenRouter returned no image models that accept references; showing the built-in list.';
	}
	return 'The provider returned no models; showing the built-in list.';
}

function unreachableCatalogWarning(provider: ModelProvider, config: AppConfig): string {
	if (provider === 'local-text') {
		return `Could not reach the local model server at ${config.localTextBaseUrl}. Is LM Studio (or your server) running?`;
	}
	if (provider === 'local-image') {
		return `Could not reach the local image server at ${config.localImageBaseUrl}. Is it running and does it expose /models and /images/edits?`;
	}
	if (provider === 'openrouter-image') {
		return 'Could not reach the OpenRouter image catalog; showing the built-in list.';
	}
	return 'Could not reach the provider model catalog; showing the built-in list.';
}
