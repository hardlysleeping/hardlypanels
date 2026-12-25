import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

export const DEFAULT_TEXT_MODEL = 'google/gemini-2.5-flash-lite';
export const DEFAULT_IMAGE_MODEL = 'blackforestlabs/flux-3/klein/edit-image';
export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export interface AppConfig {
	dataDir: string;
	webDir: string;
	host: string;
	port: number;
	textProvider: 'openrouter' | 'mock';
	imageProvider: 'fal' | 'mock';
	/** Explicit env override, kept so in-app settings can re-resolve providers without env losing its pin. */
	textProviderOverride: 'openrouter' | 'mock' | null;
	imageProviderOverride: 'fal' | 'mock' | null;
	textModel: string;
	imageModel: string;
	defaultTextModel: string;
	defaultImageModel: string;
	openrouterApiKey: string;
	openrouterBaseUrl: string;
	falKey: string;
	publicBaseUrl: string;
}

type Env = Record<string, string | undefined>;

function pick(value: string | undefined): string {
	return typeof value === 'string' ? value.trim() : '';
}

export function resolveConfig(env: Env = process.env): AppConfig {
	const openrouterApiKey = pick(env.OPENROUTER_API_KEY);
	const falKey = pick(env.FAL_KEY);

	let textProviderOverride: AppConfig['textProviderOverride'] = null;
	let textProvider: AppConfig['textProvider'];
	if (pick(env.TEXT_PROVIDER) === 'mock') {
		textProviderOverride = 'mock';
		textProvider = 'mock';
	} else if (pick(env.TEXT_PROVIDER) === 'openrouter') {
		if (!openrouterApiKey) throw new Error('TEXT_PROVIDER=openrouter requires OPENROUTER_API_KEY');
		textProviderOverride = 'openrouter';
		textProvider = 'openrouter';
	} else {
		textProvider = openrouterApiKey ? 'openrouter' : 'mock';
	}

	let imageProviderOverride: AppConfig['imageProviderOverride'] = null;
	let imageProvider: AppConfig['imageProvider'];
	if (pick(env.IMAGE_PROVIDER) === 'mock') {
		imageProviderOverride = 'mock';
		imageProvider = 'mock';
	} else if (pick(env.IMAGE_PROVIDER) === 'fal') {
		if (!falKey) throw new Error('IMAGE_PROVIDER=fal requires FAL_KEY');
		imageProviderOverride = 'fal';
		imageProvider = 'fal';
	} else {
		imageProvider = falKey ? 'fal' : 'mock';
	}

	const port = Number.parseInt(pick(env.PORT) || '8787', 10);

	return {
		dataDir: pick(env.HARDLYPANELS_DATA_DIR) || path.join(ROOT_DIR, 'data'),
		webDir: path.join(ROOT_DIR, 'apps', 'web', 'build'),
		host: pick(env.HOST) || '127.0.0.1',
		port: Number.isFinite(port) && port > 0 ? port : 8787,
		textProvider,
		imageProvider,
		textProviderOverride,
		imageProviderOverride,
		textModel: pick(env.TEXT_MODEL) || DEFAULT_TEXT_MODEL,
		imageModel: pick(env.IMAGE_MODEL) || DEFAULT_IMAGE_MODEL,
		defaultTextModel: DEFAULT_TEXT_MODEL,
		defaultImageModel: DEFAULT_IMAGE_MODEL,
		openrouterApiKey,
		openrouterBaseUrl: (pick(env.OPENROUTER_BASE_URL) || DEFAULT_OPENROUTER_BASE_URL).replace(/\/+$/, ''),
		falKey,
		publicBaseUrl: (pick(env.PUBLIC_BASE_URL) || `http://${pick(env.HOST) || '127.0.0.1'}:${Number.isFinite(port) && port > 0 ? port : 8787}`).replace(/\/+$/, '')
	};
}
