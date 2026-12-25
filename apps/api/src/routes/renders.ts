import { Hono } from 'hono';
import type { SelectRenderResponse } from '@hardlypanels/shared';
import { badRequest } from '../utils/errors.js';
import type { AppContext } from '../context.js';

export function registerRenderRoutes(app: Hono, ctx: AppContext): void {
	app.post('/api/renders/:id/select', (c) => {
		const result: SelectRenderResponse = ctx.renders.selectRender(c.req.param('id'));
		return c.json(result);
	});

	app.post('/api/renders/:id/rerender', async (c) => {
		let body: Record<string, unknown> = {};
		const raw = await c.req.text();
		if (raw.trim()) {
			try {
				const parsed = JSON.parse(raw);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
			} catch {
				throw badRequest('Expected a JSON body');
			}
		}
		if (body.prompt !== undefined && typeof body.prompt !== 'string') throw badRequest('prompt must be text');
		const render = ctx.renders.rerender(c.req.param('id'), typeof body.prompt === 'string' ? body.prompt : undefined);
		return c.json({ render }, 202);
	});
}
