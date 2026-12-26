import { isLayout } from '@hardlypanels/shared';
import { HttpError, safeErrorMessage } from '../utils/errors.js';
import { Hono } from 'hono';
import type { IdeasResponse, PanelDetail } from '@hardlypanels/shared';
import { badRequest, notFound } from '../utils/errors.js';
import type { AppContext } from '../context.js';

export function registerPanelRoutes(app: Hono, ctx: AppContext): void {
	app.get('/api/panels/:id', (c) => {
		const panel = ctx.repo.getPanel(c.req.param('id'));
		if (!panel) throw notFound('Panel not found');
		const detail: PanelDetail = {
			panel,
			ideas: ctx.repo.listIdeasForPanel(panel.id),
			renders: ctx.repo.listRendersForPanel(panel.id)
		};
		return c.json(detail);
	});

	app.patch('/api/panels/:id/layout', async (c) => {
		const panel = ctx.repo.getPanel(c.req.param('id'));
		if (!panel) throw notFound('Panel not found');
		const layout = await c.req.json().catch(() => null);
		if (!isLayout(layout)) throw badRequest('Invalid panel layout');
		ctx.repo.saveLayout(panel, layout);
		return c.json(ctx.repo.getPanel(panel.id)!);
	});

	// Explicit opt-in for old artwork whose cached read predates lettering.
	app.post('/api/panels/:id/placement', async (c) => {
		const panel = ctx.repo.getPanel(c.req.param('id'));
		if (!panel) throw notFound('Panel not found');
		if (!panel.sceneSummary?.placement) {
			if (ctx.text.name === 'mock' || panel.imageUrl.endsWith('.svg')) {
				throw badRequest('Automatic placement requires a vision model and a raster panel. Add text manually instead.');
			}
			try {
				await ctx.analysis.refresh(panel);
			} catch (err) {
				throw new HttpError(502, 'text_provider_error', safeErrorMessage(err));
			}
		}
		return c.json(ctx.repo.getPanel(panel.id)!);
	});

	app.post('/api/panels/:id/ideas', async (c) => {
		const panelId = c.req.param('id');
		let body: Record<string, unknown> = {};
		try {
			const parsed = await c.req.json();
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
		} catch {
			body = {};
		}
		if (body.instruction !== undefined && typeof body.instruction !== 'string') {
			throw badRequest('instruction must be text');
		}
		if (
			body.direction !== undefined &&
			body.direction !== 'after' &&
			body.direction !== 'before'
		) {
			throw badRequest('direction must be after or before');
		}
		if (body.append !== undefined && typeof body.append !== 'boolean') {
			throw badRequest('append must be true or false');
		}
		const instruction = typeof body.instruction === 'string' ? body.instruction : undefined;
		const direction = body.direction === 'before' ? 'before' : 'after';
		const append = body.append === true;
		const result: IdeasResponse = await ctx.ideas.generate(panelId, instruction, direction, append);
		return c.json(result);
	});

	app.post('/api/panels/:id/render', async (c) => {
		let body: Record<string, unknown> = {};
		try {
			const parsed = await c.req.json();
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
		} catch {
			throw badRequest('Expected a JSON body with ideaIds');
		}
		const ideaIds = body.ideaIds;
		if (!Array.isArray(ideaIds) || !ideaIds.every((id) => typeof id === 'string')) {
			throw badRequest('ideaIds must be a list of idea ids');
		}
		if (body.prompt !== undefined && typeof body.prompt !== 'string') throw badRequest('prompt must be text');
		if (body.panelCount !== undefined && typeof body.panelCount !== 'number') throw badRequest('Invalid panel count');
		if (body.layoutTemplate !== undefined && typeof body.layoutTemplate !== 'string') throw badRequest('Invalid page layout');
		const renders = ctx.renders.requestRenders(c.req.param('id'), {
			ideaIds: ideaIds as string[],
			panelCount: body.panelCount,
			layoutTemplate: body.layoutTemplate,
			prompt: typeof body.prompt === 'string' ? body.prompt : undefined
		});
		return c.json({ renders }, 202);
	});
}
