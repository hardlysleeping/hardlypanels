import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

export const DEFAULT_TEXT_MODEL = 'google/gemini-2.5-flash-lite';
export const DEFAULT_IDEAS_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
export const DEFAULT_IMAGE_MODEL = 'google/gemini-3.1-flash-lite-image';
export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai';
export const DEFAULT_LOCAL_TEXT_BASE_URL = 'http://127.0.0.1:1234/v1';
export const DEFAULT_LOCAL_IMAGE_BASE_URL = 'http://127.0.0.1:8080/v1';

export interface AppConfig {
	dataDir: string;
	webDir: string;
	host: string;
	port: number;
	textProvider: 'openrouter' | 'local' | 'mock';
	imageProvider: 'openrouter' | 'local' | 'mock';
	/** Explicit env override, kept so in-app settings can re-resolve providers without env losing its pin. */
	textProviderOverride: 'openrouter' | 'local' | 'mock' | null;
	imageProviderOverride: 'openrouter' | 'local' | 'mock' | null;
	textModel: string;
	ideasModel: string;
	imageModel: string;
	defaultTextModel: string;
	defaultIdeasModel: string;
	defaultImageModel: string;
	localTextBaseUrl: string;
	localTextModel: string;
	localTextApiKey: string;
	localImageBaseUrl: string;
	localImageModel: string;
	localImageApiKey: string;
	openrouterApiKey: string;
	openrouterBaseUrl: string;
	publicBaseUrl: string;
}

/** Full OpenRouter API prefix; accepts either the origin or a legacy base URL already ending in /api/v1. */
export function openrouterApiBase(config: Pick<AppConfig, 'openrouterBaseUrl'>): string {
	const root = config.openrouterBaseUrl.replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
	return `${root}/api/v1`;
}

type Env = Record<string, string | undefined>;

function pick(value: string | undefined): string {
	return typeof value === 'string' ? value.trim() : '';
}

export function resolveConfig(env: Env = process.env): AppConfig {
	const openrouterApiKey = pick(env.OPENROUTER_API_KEY);

	let textProviderOverride: AppConfig['textProviderOverride'] = null;
	let textProvider: AppConfig['textProvider'];
	if (pick(env.TEXT_PROVIDER) === 'mock') {
		textProviderOverride = 'mock';
		textProvider = 'mock';
	} else if (pick(env.TEXT_PROVIDER) === 'local') {
		textProviderOverride = 'local';
		textProvider = 'local';
	} else if (pick(env.TEXT_PROVIDER) === 'openrouter') {
		if (!openrouterApiKey) throw new Error('TEXT_PROVIDER=openrouter requires OPENROUTER_API_KEY');
		textProviderOverride = 'openrouter';
		textProvider = 'openrouter';
	} else {
		textProvider = openrouterApiKey ? 'openrouter' : 'mock';
	}

	const requestedImageProvider = pick(env.IMAGE_PROVIDER);
	let imageProviderOverride: AppConfig['imageProviderOverride'] = null;
	let imageProvider: AppConfig['imageProvider'];
	if (requestedImageProvider === 'mock') {
		imageProviderOverride = 'mock';
		imageProvider = 'mock';
	} else if (requestedImageProvider === 'local') {
		imageProviderOverride = 'local';
		imageProvider = 'local';
	} else if (requestedImageProvider === 'openrouter' || requestedImageProvider === 'fal') {
		// Legacy IMAGE_PROVIDER=fal maps to OpenRouter; no FAL_KEY is read or required.
		imageProviderOverride = 'openrouter';
		imageProvider = openrouterApiKey ? 'openrouter' : 'mock';
	} else {
		imageProvider = openrouterApiKey ? 'openrouter' : 'mock';
	}

	const port = Number.parseInt(pick(env.PORT) || '8897', 10);

	return {
		dataDir: pick(env.HARDLYPANELS_DATA_DIR) || path.join(ROOT_DIR, 'data'),
		webDir: path.join(ROOT_DIR, 'apps', 'web', 'build'),
		host: pick(env.HOST) || '127.0.0.1',
		port: Number.isFinite(port) && port > 0 ? port : 8897,
		textProvider,
		imageProvider,
		textProviderOverride,
		imageProviderOverride,
		textModel: pick(env.TEXT_MODEL) || DEFAULT_TEXT_MODEL,
		ideasModel: pick(env.IDEAS_MODEL) || DEFAULT_IDEAS_MODEL,
		imageModel: pick(env.IMAGE_MODEL) || DEFAULT_IMAGE_MODEL,
		defaultTextModel: DEFAULT_TEXT_MODEL,
		defaultIdeasModel: DEFAULT_IDEAS_MODEL,
		defaultImageModel: DEFAULT_IMAGE_MODEL,
		localTextBaseUrl: (pick(env.LOCAL_TEXT_BASE_URL) || DEFAULT_LOCAL_TEXT_BASE_URL).replace(/\/+$/, ''),
		localTextModel: pick(env.LOCAL_TEXT_MODEL),
		localTextApiKey: pick(env.LOCAL_TEXT_API_KEY),
		localImageBaseUrl: (pick(env.LOCAL_IMAGE_BASE_URL) || DEFAULT_LOCAL_IMAGE_BASE_URL).replace(/\/+$/, ''),
		localImageModel: pick(env.LOCAL_IMAGE_MODEL),
		localImageApiKey: pick(env.LOCAL_IMAGE_API_KEY),
		openrouterApiKey,
		openrouterBaseUrl: (pick(env.OPENROUTER_BASE_URL) || DEFAULT_OPENROUTER_BASE_URL).replace(/\/+$/, ''),
		publicBaseUrl: (pick(env.PUBLIC_BASE_URL) || `http://${pick(env.HOST) || '127.0.0.1'}:${Number.isFinite(port) && port > 0 ? port : 8897}`).replace(/\/+$/, '')
	};
}
