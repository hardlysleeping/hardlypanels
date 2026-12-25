import type { ProviderInfo, SecretStatus, SettingsPatch, SettingsResponse } from '@hardlypanels/shared';
import type { AppConfig } from '../env.js';
import type { Repo } from '../db/repo.js';
import { badRequest } from '../utils/errors.js';
import { nowIso } from '../utils/id.js';

const K_OPENROUTER = 'openrouter_api_key';
const K_FAL = 'fal_key';
const K_TEXT_MODEL = 'text_model';
const K_IMAGE_MODEL = 'image_model';

const MAX_KEY_LENGTH = 500;
const MAX_MODEL_LENGTH = 120;

export function maskSecret(secret: string): string {
	if (!secret) return '';
	if (secret.length <= 10) return '••••••';
	return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

export function providerInfoFor(config: AppConfig): ProviderInfo {
	return {
		text: config.textProvider,
		image: config.imageProvider,
		textModel: config.textProvider === 'openrouter' ? config.textModel : 'mock',
		imageModel: config.imageProvider === 'fal' ? config.imageModel : 'mock',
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

	effectiveConfig(): AppConfig {
		const stored = this.repo.getSettings();
		const openrouterApiKey = (stored[K_OPENROUTER] ?? '') || this.base.openrouterApiKey;
		const falKey = (stored[K_FAL] ?? '') || this.base.falKey;
		const textModel = (stored[K_TEXT_MODEL] ?? '') || this.base.textModel;
		const imageModel = (stored[K_IMAGE_MODEL] ?? '') || this.base.imageModel;

		const textProvider: AppConfig['textProvider'] =
			this.base.textProviderOverride === 'mock' ? 'mock' : openrouterApiKey ? 'openrouter' : 'mock';
		const imageProvider: AppConfig['imageProvider'] =
			this.base.imageProviderOverride === 'mock' ? 'mock' : falKey ? 'fal' : 'mock';

		return {
			...this.base,
			openrouterApiKey,
			falKey,
			textModel,
			imageModel,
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
			falKey: secretStatus(stored[K_FAL] ?? '', this.base.falKey),
			textModel: (stored[K_TEXT_MODEL] ?? '') || this.base.textModel,
			imageModel: (stored[K_IMAGE_MODEL] ?? '') || this.base.imageModel,
			defaults: {
				textModel: this.base.defaultTextModel,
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
		saveSecret(K_FAL, patch.falKey, patch.clearFalKey, 'fal API key');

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
		saveModel(K_IMAGE_MODEL, patch.imageModel, 'Image model');

		return this.view();
	}
}
