import { Hono } from 'hono';
import {
	MAX_UPLOAD_BYTES,
	MAX_CUSTOM_PROMPT_CHARS,
	UPLOAD_MIME_TYPES,
	type CustomIdeaResponse,
	type GenerationDirection
} from '@hardlypanels/shared';
import { badRequest } from '../utils/errors.js';
import type { AppContext } from '../context.js';
import type { UpdateIdeaPatch } from '../services/branchIdeaService.js';

const EXT_BY_MIME: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

export function registerIdeaRoutes(app: Hono, ctx: AppContext): void {
	app.patch('/api/ideas/:id', async (c) => {
		let body: Record<string, unknown> = {};
		try {
			const parsed = await c.req.json();
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
		} catch {
			body = {};
		}
		if (Object.keys(body).length === 0) throw badRequest('Nothing to update');
		const patch: UpdateIdeaPatch = {};
		for (const key of ['title', 'description', 'tone', 'shotSuggestion'] as const) {
			if (body[key] !== undefined) {
				if (typeof body[key] !== 'string') throw badRequest(`${key} must be text`);
				patch[key] = body[key] as string;
			}
		}
		const idea = ctx.ideas.update(c.req.param('id'), patch);
		return c.json({ idea });
	});

	// Create a user-authored custom branch from a text prompt, a reference image, or both.
	// Accepts JSON `{ prompt, title? }` or multipart form data with an optional `reference` file.
	app.post('/api/panels/:id/ideas/custom', async (c) => {
		const panelId = c.req.param('id');
		const contentType = c.req.header('content-type') ?? '';
		let prompt: string | undefined;
		let title: string | undefined;
		let direction: GenerationDirection = 'after';
		let reference: { data: Buffer; ext: string } | undefined;

		if (contentType.includes('multipart/form-data')) {
			const body = await c.req.parseBody();
			if (typeof body.prompt === 'string') prompt = body.prompt;
			if (typeof body.title === 'string') title = body.title;
			if (body.direction !== undefined) {
				if (body.direction !== 'after' && body.direction !== 'before') {
					throw badRequest('direction must be after or before');
				}
				direction = body.direction;
			}
			const file = body.reference;
			if (file && typeof file === 'object' && 'arrayBuffer' in file && typeof file.type === 'string') {
				if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
					throw badRequest('Reference image must be a PNG, JPEG, WebP or GIF');
				}
				if (file.size > MAX_UPLOAD_BYTES) throw badRequest('Reference image is too large (max 12 MB)');
				const ext = EXT_BY_MIME[file.type] ?? 'png';
				reference = { data: Buffer.from(await file.arrayBuffer()), ext };
			} else if (typeof file === 'string' && file.length > 0) {
				throw badRequest('Reference must be an image file');
			}
		} else {
			let raw = '';
			try {
				raw = await c.req.text();
			} catch {
				raw = '';
			}
			if (raw.trim()) {
				try {
					const parsed = JSON.parse(raw);
					if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
						const body = parsed as Record<string, unknown>;
						if (body.prompt !== undefined && typeof body.prompt !== 'string') throw badRequest('prompt must be text');
						if (body.title !== undefined && typeof body.title !== 'string') throw badRequest('title must be text');
						if (body.direction !== undefined && body.direction !== 'after' && body.direction !== 'before') {
							throw badRequest('direction must be after or before');
						}
						if (typeof body.prompt === 'string') prompt = body.prompt;
						if (typeof body.title === 'string') title = body.title;
						if (body.direction === 'before') direction = 'before';
					}
				} catch (err) {
					if (err && typeof err === 'object' && 'status' in err) throw err;
					throw badRequest('Expected a JSON body');
				}
			}
		}

		if (typeof prompt === 'string' && prompt.trim().length > MAX_CUSTOM_PROMPT_CHARS) {
			throw badRequest(`Custom prompt is limited to ${MAX_CUSTOM_PROMPT_CHARS} characters`);
		}
		const idea = await ctx.ideas.createCustom(panelId, { prompt, title, reference, direction });
		const response: CustomIdeaResponse = { idea };
		return c.json(response, 201);
	});
}
