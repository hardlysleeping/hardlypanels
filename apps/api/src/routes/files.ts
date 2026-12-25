import path from 'node:path';
import type { Hono } from 'hono';
import { HttpError, notFound } from '../utils/errors.js';
import { mimeForExt } from '../storage/local.js';
import type { AppContext } from '../context.js';

export function registerFileRoutes(app: Hono, ctx: AppContext): void {
	app.get('/files/*', async (c) => {
		const rel = c.req.path.replace(/^\/files\//, '');
		if (!rel || rel.includes('\u0000')) throw notFound('File not found');
		let buffer: Buffer;
		try {
			buffer = await ctx.storage.read(rel);
		} catch (err) {
			if (err instanceof HttpError) throw err;
			throw notFound('File not found');
		}
		const ext = path.extname(rel).slice(1).toLowerCase();
		return new Response(buffer as unknown as BodyInit, {
			status: 200,
			headers: {
				'content-type': mimeForExt(ext),
				'content-length': String(buffer.length),
				'cache-control': 'private, max-age=31536000, immutable',
				'x-content-type-options': 'nosniff',
				'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'"
			}
		});
	});
}
