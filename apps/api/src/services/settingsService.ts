import type { ProviderInfo, SecretStatus, SettingsPatch, SettingsResponse } from '@hardlypanels/shared';
import type { AppConfig } from '../env.js';
import type { Repo } from '../db/repo.js';
import { badRequest } from '../utils/errors.js';
import { nowIso } from '../utils/id.js';

const K_OPENROUTER = 'openrouter_api_key';
const K_TEXT_MODEL = 'text_model';
const K_IDEAS_MODEL = 'ideas_model';
const K_IMAGE_MODEL = 'image_model';
const K_TEXT_PROVIDER = 'text_provider';
const K_LOCAL_TEXT_URL = 'local_text_url';
const K_LOCAL_TEXT_MODEL = 'local_text_model';
const K_LOCAL_TEXT_KEY = 'local_text_api_key';
const K_IMAGE_PROVIDER = 'image_provider';
const K_LOCAL_IMAGE_URL = 'local_image_url';
const K_LOCAL_IMAGE_MODEL = 'local_image_model';
const K_LOCAL_IMAGE_KEY = 'local_image_api_key';

const MAX_KEY_LENGTH = 500;
const MAX_MODEL_LENGTH = 200;
const MAX_URL_LENGTH = 400;

export function maskSecret(secret: string): string {
	if (!secret) return '';
	if (secret.length <= 10) return '••••••';
	return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

export function providerInfoFor(config: AppConfig): ProviderInfo {
	return {
		text: config.textProvider,
		image: config.imageProvider,
		textModel:
			config.textProvider === 'openrouter'
				? config.textModel
				: config.textProvider === 'local'
					? config.localTextModel || 'auto'
					: 'mock',
		ideasModel:
			config.textProvider === 'openrouter'
				? config.ideasModel
				: config.textProvider === 'local'
					? config.localTextModel || 'auto'
					: 'mock',
		imageModel:
			config.imageProvider === 'openrouter'
				? config.imageModel
				: config.imageProvider === 'local'
					? config.localImageModel || 'auto'
					: 'mock',
		demo: config.textProvider === 'mock' || config.imageProvider === 'mock'
	};
}

/**
 * In-app settings stored in SQLite (API keys, model ids) layered over the environment.
 * Keys saved from the UI take precedence over env vars unless the env explicitly pins a provider to mock.
 */
export class SettingsService {
	constructor(
		private readonly repo: Repo,
		private readonly base: AppConfig
	) {}

	private selectedTextSource(stored: Record<string, string>): AppConfig['textProvider'] {
		const chosen = stored[K_TEXT_PROVIDER];
		if (this.base.textProviderOverride === 'mock') return 'mock';
		if (chosen === 'openrouter' || chosen === 'local' || chosen === 'mock') return chosen;
		if (this.base.textProvider === 'local') return 'local';
		const key = (stored[K_OPENROUTER] ?? '') || this.base.openrouterApiKey;
		return key ? 'openrouter' : 'mock';
	}

	private selectedImageSource(stored: Record<string, string>): AppConfig['imageProvider'] {
		const rawChosen = stored[K_IMAGE_PROVIDER];
		const chosen = rawChosen === 'fal' ? 'openrouter' : rawChosen;
		if (this.base.imageProviderOverride === 'mock') return 'mock';
		if (chosen === 'openrouter' || chosen === 'local' || chosen === 'mock') return chosen;
		if (this.base.imageProvider === 'local') return 'local';
		const key = (stored[K_OPENROUTER] ?? '') || this.base.openrouterApiKey;
		return key ? 'openrouter' : 'mock';
	}

	effectiveConfig(): AppConfig {
		const stored = this.repo.getSettings();
		const openrouterApiKey = (stored[K_OPENROUTER] ?? '') || this.base.openrouterApiKey;
		const textModel = (stored[K_TEXT_MODEL] ?? '') || this.base.textModel;
		const ideasModel = (stored[K_IDEAS_MODEL] ?? '') || this.base.ideasModel;
		const imageModel = (stored[K_IMAGE_MODEL] ?? '') || this.base.imageModel;
		const localTextApiKey = (stored[K_LOCAL_TEXT_KEY] ?? '') || this.base.localTextApiKey;
		const localTextBaseUrl = ((stored[K_LOCAL_TEXT_URL] ?? '') || this.base.localTextBaseUrl).replace(/\/+$/, '');
		const localTextModel = (stored[K_LOCAL_TEXT_MODEL] ?? '') || this.base.localTextModel;
		const localImageApiKey = (stored[K_LOCAL_IMAGE_KEY] ?? '') || this.base.localImageApiKey;
		const localImageBaseUrl = ((stored[K_LOCAL_IMAGE_URL] ?? '') || this.base.localImageBaseUrl).replace(/\/+$/, '');
		const localImageModel = (stored[K_LOCAL_IMAGE_MODEL] ?? '') || this.base.localImageModel;
		const storedTextProvider = stored[K_TEXT_PROVIDER] ?? '';
		const rawStoredImageProvider = stored[K_IMAGE_PROVIDER] ?? '';
		const storedImageProvider = rawStoredImageProvider === 'fal' ? 'openrouter' : rawStoredImageProvider;

		let textProvider: AppConfig['textProvider'];
		if (this.base.textProviderOverride === 'mock' || storedTextProvider === 'mock') {
			textProvider = 'mock';
		} else if (storedTextProvider === 'local') {
			textProvider = 'local';
		} else if (storedTextProvider === 'openrouter') {
			textProvider = openrouterApiKey ? 'openrouter' : 'mock';
		} else if (this.base.textProvider === 'local') {
			textProvider = 'local';
		} else {
			textProvider = openrouterApiKey ? 'openrouter' : 'mock';
		}
		let imageProvider: AppConfig['imageProvider'];
		if (this.base.imageProviderOverride === 'mock' || storedImageProvider === 'mock') {
			imageProvider = 'mock';
		} else if (storedImageProvider === 'local') {
			imageProvider = 'local';
		} else if (storedImageProvider === 'openrouter') {
			imageProvider = openrouterApiKey ? 'openrouter' : 'mock';
		} else if (this.base.imageProvider === 'local') {
			imageProvider = 'local';
		} else {
			// One OpenRouter key drives both halves: renders go live as soon as the key exists.
			imageProvider = openrouterApiKey ? 'openrouter' : 'mock';
		}

		return {
			...this.base,
			openrouterApiKey,
			textModel,
			ideasModel,
			imageModel,
			localTextBaseUrl,
			localTextModel,
			localTextApiKey,
			localImageBaseUrl,
			localImageModel,
			localImageApiKey,
			textProvider,
			imageProvider
		};
	}

	view(): SettingsResponse {
		const stored = this.repo.getSettings();
		const config = this.effectiveConfig();

		const secretStatus = (storedKey: string, envKey: string): SecretStatus => {
			const effective = storedKey || envKey;
			return {
				set: effective.length > 0,
				masked: maskSecret(effective),
				source: storedKey ? 'settings' : envKey ? 'env' : 'none'
			};
		};

		return {
			providers: providerInfoFor(config),
			openrouterApiKey: secretStatus(stored[K_OPENROUTER] ?? '', this.base.openrouterApiKey),
			textModel: config.textModel,
			ideasModel: config.ideasModel,
			imageModel: config.imageModel,
			textSource: this.selectedTextSource(stored),
			localTextBaseUrl: config.localTextBaseUrl,
			localTextModel: config.localTextModel,
			localTextApiKey: secretStatus(stored[K_LOCAL_TEXT_KEY] ?? '', this.base.localTextApiKey),
			imageSource: this.selectedImageSource(stored),
			localImageBaseUrl: config.localImageBaseUrl,
			localImageModel: config.localImageModel,
			localImageApiKey: secretStatus(stored[K_LOCAL_IMAGE_KEY] ?? '', this.base.localImageApiKey),
			defaults: {
				textModel: this.base.defaultTextModel,
				ideasModel: this.base.defaultIdeasModel,
				imageModel: this.base.defaultImageModel
			},
			envLocked: {
				text: this.base.textProviderOverride === 'mock',
				image: this.base.imageProviderOverride === 'mock'
			}
		};
	}

	update(patch: SettingsPatch): SettingsResponse {
		const now = nowIso();

		const saveSecret = (key: string, value: string | undefined, clear: boolean | undefined, label: string): void => {
			if (clear) {
				this.repo.deleteSetting(key);
				return;
			}
			if (value === undefined) return;
			if (typeof value !== 'string') throw badRequest(`${label} must be text`);
			const clean = value.trim();
			if (!clean) return;
			if (clean.length > MAX_KEY_LENGTH) throw badRequest(`${label} is too long`);
			this.repo.setSetting(key, clean, now);
		};

		saveSecret(K_OPENROUTER, patch.openrouterApiKey, patch.clearOpenRouterApiKey, 'OpenRouter API key');
		saveSecret(K_LOCAL_IMAGE_KEY, patch.localImageApiKey, patch.clearLocalImageApiKey, 'Local image API key');

		const saveModel = (key: string, value: string | undefined, label: string): void => {
			if (value === undefined) return;
			if (typeof value !== 'string') throw badRequest(`${label} must be text`);
			const clean = value.trim();
			if (!clean) {
				this.repo.deleteSetting(key);
				return;
			}
			if (clean.length > MAX_MODEL_LENGTH) throw badRequest(`${label} is too long`);
			this.repo.setSetting(key, clean, now);
		};

		saveModel(K_TEXT_MODEL, patch.textModel, 'Text model');
		saveModel(K_IDEAS_MODEL, patch.ideasModel, 'Ideas model');
		saveModel(K_IMAGE_MODEL, patch.imageModel, 'Image model');
		saveModel(K_LOCAL_TEXT_MODEL, patch.localTextModel, 'Local text model');
		saveModel(K_LOCAL_IMAGE_MODEL, patch.localImageModel, 'Local image model');
		saveSecret(K_LOCAL_TEXT_KEY, patch.localTextApiKey, patch.clearLocalTextApiKey, 'Local text API key');

		if (patch.textProvider !== undefined) {
			if (patch.textProvider !== 'openrouter' && patch.textProvider !== 'local' && patch.textProvider !== 'mock') {
				throw badRequest("textProvider must be 'openrouter', 'local' or 'mock'");
			}
			this.repo.setSetting(K_TEXT_PROVIDER, patch.textProvider, now);
		}

		if (patch.localTextBaseUrl !== undefined) {
			if (typeof patch.localTextBaseUrl !== 'string') throw badRequest('Local text base URL must be text');
			const clean = patch.localTextBaseUrl.trim().replace(/\/+$/, '');
			if (!clean) {
				this.repo.deleteSetting(K_LOCAL_TEXT_URL);
			} else {
				if (clean.length > MAX_URL_LENGTH) throw badRequest('Local text base URL is too long');
				if (!/^https?:\/\//i.test(clean)) throw badRequest('Local text base URL must start with http:// or https://');
				this.repo.setSetting(K_LOCAL_TEXT_URL, clean, now);
			}
		}

		if (patch.imageProvider !== undefined) {
			const requested = (patch.imageProvider as string) === 'fal' ? 'openrouter' : patch.imageProvider;
			if (requested !== 'openrouter' && requested !== 'local' && requested !== 'mock') {
				throw badRequest("imageProvider must be 'openrouter', 'local' or 'mock'");
			}
			this.repo.setSetting(K_IMAGE_PROVIDER, requested, now);
		}

		if (patch.localImageBaseUrl !== undefined) {
			if (typeof patch.localImageBaseUrl !== 'string') throw badRequest('Local image base URL must be text');
			const clean = patch.localImageBaseUrl.trim().replace(/\/+$/, '');
			if (!clean) {
				this.repo.deleteSetting(K_LOCAL_IMAGE_URL);
			} else {
				if (clean.length > MAX_URL_LENGTH) throw badRequest('Local image base URL is too long');
				if (!/^https?:\/\//i.test(clean)) throw badRequest('Local image base URL must start with http:// or https://');
				this.repo.setSetting(K_LOCAL_IMAGE_URL, clean, now);
			}
		}

		return this.view();
	}
}
