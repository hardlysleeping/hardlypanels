import { Hono } from 'hono';
import type { ModelProvider, ModelsResponse, SettingsPatch, SettingsResponse } from '@hardlypanels/shared';
import { badRequest } from '../utils/errors.js';
import type { AppContext } from '../context.js';

export function registerSettingsRoutes(app: Hono, ctx: AppContext): void {
	app.get('/api/settings', (c) => {
		const body: SettingsResponse = ctx.settings.view();
		return c.json(body);
	});

	app.put('/api/settings', async (c) => {
		const raw = await c.req.text();
		let parsed: unknown = {};
		if (raw.trim()) {
			try {
				parsed = JSON.parse(raw);
			} catch {
				throw badRequest('Expected a JSON body');
			}
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw badRequest('Expected a JSON object');
		}
		const body = parsed as Record<string, unknown>;
		const patch: SettingsPatch = {};

		const stringFields = [
			'openrouterApiKey',
			'textModel',
			'ideasModel',
			'imageModel',
			'textProvider',
			'localTextBaseUrl',
			'localTextModel',
			'localTextApiKey',
			'imageProvider',
			'localImageBaseUrl',
			'localImageModel',
			'localImageApiKey'
		] as const;
		for (const key of stringFields) {
			if (body[key] !== undefined) {
				if (typeof body[key] !== 'string') throw badRequest(`${key} must be text`);
				(patch as Record<string, unknown>)[key] = body[key];
			}
		}
		for (const key of ['clearOpenRouterApiKey', 'clearLocalTextApiKey', 'clearLocalImageApiKey'] as const) {
			if (body[key] !== undefined) {
				if (typeof body[key] !== 'boolean') throw badRequest(`${key} must be true or false`);
				patch[key] = body[key] as boolean;
			}
		}
		const legacyOnly =
			body.falKey !== undefined || body.clearFalKey !== undefined;
		if (Object.keys(patch).length === 0 && !legacyOnly) throw badRequest('Nothing to update');

		const updated: SettingsResponse = ctx.settings.update(patch);
		return c.json(updated);
	});

	app.get('/api/models', async (c) => {
		const provider = c.req.query('provider');
		if (
			provider !== 'openrouter' &&
			provider !== 'openrouter-ideas' &&
			provider !== 'openrouter-image' &&
			provider !== 'local-text' &&
			provider !== 'local-image'
		) {
			throw badRequest("provider must be 'openrouter', 'openrouter-ideas', 'openrouter-image', 'local-text' or 'local-image'");
		}
		const body: ModelsResponse = await ctx.models.get(provider as ModelProvider);
		return c.json(body);
	});
}
