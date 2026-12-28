import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiErrorBody, HealthResponse } from '@hardlypanels/shared';
import { badRequest, HttpError, notFound, safeErrorMessage } from './utils/errors.js';
import { mimeForExt } from './storage/local.js';
import type { AppContext } from './context.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerPanelRoutes } from './routes/panels.js';
import { registerIdeaRoutes } from './routes/ideas.js';
import { registerRenderRoutes } from './routes/renders.js';
import { registerFileRoutes } from './routes/files.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerSpendRoutes } from './routes/spend.js';
import { providerInfoFor } from './services/settingsService.js';

const APP_VERSION = '0.1.1';

export function createApp(ctx: AppContext): Hono {
	const app = new Hono();

	app.onError((err, c) => {
		if (err instanceof HttpError) {
			const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
			return c.json(body, err.status as ContentfulStatusCode);
		}
		console.error('[hardlypanels] unhandled error:', safeErrorMessage(err));
		const body: ApiErrorBody = { error: { code: 'internal_error', message: 'Something went wrong on the server.' } };
		return c.json(body, 500);
	});

	app.notFound((c) => {
		const p = c.req.path;
		if (p.startsWith('/api/') || p.startsWith('/files/') || p === '/api') {
			const body: ApiErrorBody = { error: { code: 'not_found', message: 'Not found' } };
			return c.json(body, 404);
		}
		return c.text('Not found', 404);
	});

	app.get('/api/health', (c) => {
		const providers = providerInfoFor(ctx.settings.effectiveConfig());
		const info: HealthResponse = {
			ok: true,
			version: APP_VERSION,
			providers,
			imageEstimate: providers.image === 'openrouter' ? ctx.repo.imageEstimate(providers.imageModel) : null
		};
		return c.json(info);
	});

	registerProjectRoutes(app, ctx);
	registerPanelRoutes(app, ctx);
	registerIdeaRoutes(app, ctx);
	registerRenderRoutes(app, ctx);
	registerFileRoutes(app, ctx);
	registerSettingsRoutes(app, ctx);
	registerSpendRoutes(app, ctx);

	// Production static serving of the built SvelteKit app (SPA fallback to index.html).
	const webRoot = path.resolve(ctx.config.webDir);
	app.get('*', async (c) => {
		const urlPath = decodeURIComponent(c.req.path);
		if (urlPath === '/api' || urlPath.startsWith('/api/')) throw notFound('Not found');
		if (urlPath.includes('..') || urlPath.includes('\u0000')) throw badRequest('Bad path');
		const abs = path.resolve(webRoot, `.${urlPath}`);
		if (abs !== webRoot && !abs.startsWith(webRoot + path.sep)) throw badRequest('Bad path');

		try {
			if (urlPath !== '/') {
				const data = await fs.readFile(abs);
				const ext = path.extname(abs).slice(1).toLowerCase();
				const headers: Record<string, string> = {
					'content-type': mimeForExt(ext),
					'x-content-type-options': 'nosniff'
				};
				if (abs.includes(`${path.sep}_app${path.sep}immutable${path.sep}`)) {
					headers['cache-control'] = 'public, max-age=31536000, immutable';
				}
				return new Response(data as unknown as BodyInit, { status: 200, headers });
			}
		} catch {
			/* fall through to SPA index or 404 */
		}

		if (path.extname(urlPath)) throw notFound('Not found');
		try {
			const index = await fs.readFile(path.join(webRoot, 'index.html'));
			return new Response(index as unknown as BodyInit, {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8' }
			});
		} catch {
			const body: ApiErrorBody = {
				error: {
					code: 'web_not_built',
					message: 'The web app is not built yet. Run `npm run build` or use `npm run dev`.'
				}
			};
			return c.json(body, 503);
		}
	});

	return app;
}
