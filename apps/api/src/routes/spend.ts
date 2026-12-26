import type { Hono } from 'hono';
import type { AppContext } from '../context.js';

export function registerSpendRoutes(app: Hono, ctx: AppContext): void {
	app.get('/api/spend/summary', async (c) => {
		return c.json(await ctx.spend.summary());
	});
	app.get('/api/spend', async (c) => {
		return c.json(await ctx.spend.report());
	});
}
