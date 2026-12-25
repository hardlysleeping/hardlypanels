import { Hono } from 'hono';
import {
	MAX_UPLOAD_BYTES,
	UPLOAD_MIME_TYPES,
	type Panel,
	type ProjectDetail,
	type ProjectsResponse,
	type SceneSummary,
	type UploadPanelResponse
} from '@hardlypanels/shared';
import { badRequest, notFound, safeErrorMessage } from '../utils/errors.js';
import { newId, nowIso } from '../utils/id.js';
import type { AppContext } from '../context.js';

const EXT_BY_MIME: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

interface UploadedLike {
	size: number;
	type: string;
	arrayBuffer(): Promise<ArrayBuffer>;
}

function isUploadedFile(value: unknown): value is UploadedLike {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as UploadedLike).arrayBuffer === 'function' &&
		typeof (value as UploadedLike).size === 'number'
	);
}

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
	try {
		const body = await c.req.json();
		return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

export function registerProjectRoutes(app: Hono, ctx: AppContext): void {
	app.post('/api/projects', async (c) => {
		const body = await readJson(c);
		const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
		const title = (rawTitle || 'Untitled story').slice(0, 80);
		const now = nowIso();
		const project = ctx.repo.createProject({ id: newId('project'), title, createdAt: now, updatedAt: now });
		const detail: ProjectDetail = { project, currentPanel: null, currentPanelId: null };
		return c.json(detail, 201);
	});

	app.get('/api/projects', (c) => {
		const response: ProjectsResponse = { projects: ctx.repo.listProjects() };
		return c.json(response);
	});

	app.get('/api/projects/:id', (c) => {
		const project = ctx.repo.getProject(c.req.param('id'));
		if (!project) throw notFound('Project not found');
		const currentPanelId = ctx.repo.getCurrentPanelId(project.id);
		const currentPanel = currentPanelId ? ctx.repo.getPanel(currentPanelId) : null;
		const detail: ProjectDetail = { project, currentPanel, currentPanelId };
		return c.json(detail);
	});

	app.post('/api/projects/:id/current', async (c) => {
		const project = ctx.repo.getProject(c.req.param('id'));
		if (!project) throw notFound('Project not found');
		const body = await readJson(c);
		if (typeof body.panelId !== 'string' || !body.panelId) throw badRequest('panelId is required');
		const currentPanelId = ctx.renders.setCurrentPanel(project.id, body.panelId);
		const currentPanel = ctx.repo.getPanel(currentPanelId);
		return c.json({ currentPanelId, currentPanel });
	});

	app.get('/api/projects/:id/tree', (c) => {
		const tree = ctx.tree.buildTree(c.req.param('id'));
		if (!tree) throw notFound('Project not found');
		return c.json(tree);
	});

	app.post('/api/projects/:id/panels/upload', async (c) => {
		const project = ctx.repo.getProject(c.req.param('id'));
		if (!project) throw notFound('Project not found');

		const form = await c.req.parseBody();
		const rawImage = form.image;
		if (!isUploadedFile(rawImage)) throw badRequest('Attach the panel image in the "image" field');
		const mime = rawImage.type.toLowerCase();
		if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(mime)) {
			throw badRequest('Unsupported image type — use PNG, JPEG, WebP or GIF');
		}
		if (rawImage.size <= 0) throw badRequest('The image is empty');
		if (rawImage.size > MAX_UPLOAD_BYTES) throw badRequest('Image is too large (12 MB max)');

		const noteRaw = typeof form.note === 'string' ? form.note.trim().slice(0, 280) : '';
		const note = noteRaw || null;
		const buffer = Buffer.from(await rawImage.arrayBuffer());

		const panelId = newId('panel');
		const saved = await ctx.storage.save(buffer, 'uploads', panelId, EXT_BY_MIME[mime] ?? 'png');

		let summary: SceneSummary | null = null;
		let analysisError: string | undefined;
		try {
			summary = await ctx.analysis.analyzeImage(saved.url, note ?? undefined);
		} catch (err) {
			analysisError = safeErrorMessage(err);
		}

		const createdAt = nowIso();
		const panel: Panel = {
			id: panelId,
			projectId: project.id,
			parentPanelId: null,
			parentRenderId: null,
			imageUrl: saved.url,
			sourceType: 'upload',
			sceneSummary: summary,
			userNote: note,
			selectedBranchLabel: null,
			createdAt
		};
		ctx.repo.insertPanel(panel);
		if (!ctx.repo.getCurrentPanelId(project.id)) ctx.repo.setCurrentPanel(project.id, panel.id);
		ctx.repo.touchProject(project.id, createdAt);

		const response: UploadPanelResponse = analysisError ? { panel, analysisError } : { panel };
		return c.json(response, 201);
	});
}
