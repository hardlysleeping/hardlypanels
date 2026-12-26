import { Hono } from 'hono';
import {
	MAX_UPLOAD_BYTES,
	STORY_FORMATS,
	UPLOAD_MIME_TYPES,
	type Panel,
	type ProjectDetail,
	type ProjectPatch,
	type ProjectsResponse,
	type SceneSummary,
	type StoryFormat,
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
		const project = ctx.repo.createProject({
			id: newId('project'),
			title,
			createdAt: now,
			updatedAt: now,
			format: 'panel',
			stylePrompt: '',
			cast: []
		});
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

	app.patch('/api/projects/:id', async (c) => {
		const projectId = c.req.param('id');
		const existing = ctx.repo.getProject(projectId);
		if (!existing) throw notFound('Project not found');
		const body = await readJson(c);
		const patch: ProjectPatch = {};

		if (body.title !== undefined) {
			if (typeof body.title !== 'string') throw badRequest('title must be text');
			const title = body.title.trim();
			if (!title) throw badRequest('title cannot be empty');
			if (title.length > 80) throw badRequest('title is limited to 80 characters');
			patch.title = title;
		}
		if (body.format !== undefined) {
			if (typeof body.format !== 'string' || !(STORY_FORMATS as readonly string[]).includes(body.format)) {
				throw badRequest('format must be panel or webtoon');
			}
			patch.format = body.format as StoryFormat;
		}
		if (body.stylePrompt !== undefined) {
			if (typeof body.stylePrompt !== 'string') throw badRequest('stylePrompt must be text');
			const stylePrompt = body.stylePrompt.trim();
			if (stylePrompt.length > 1200) throw badRequest('stylePrompt is limited to 1200 characters');
			patch.stylePrompt = stylePrompt;
		}
		if (body.cast !== undefined) {
			if (!Array.isArray(body.cast)) throw badRequest('cast must be a list of strings');
			if (body.cast.length > 12) throw badRequest('cast is limited to 12 entries');
			const cast: string[] = [];
			for (const entry of body.cast) {
				if (typeof entry !== 'string') throw badRequest('cast entries must be text');
				const trimmed = entry.trim();
				if (!trimmed) throw badRequest('cast entries cannot be empty');
				if (trimmed.length > 240) throw badRequest('each cast entry is limited to 240 characters');
				cast.push(trimmed);
			}
			patch.cast = cast;
		}

		const project =
			patch.title !== undefined ||
			patch.format !== undefined ||
			patch.stylePrompt !== undefined ||
			patch.cast !== undefined
				? ctx.repo.updateProject(projectId, patch, nowIso())
				: existing;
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
		let summarySource: string | null = null;
		let analysisError: string | undefined;
		try {
			const analyzed = await ctx.analysis.analyzeImage(saved.url, note ?? undefined);
			summary = analyzed.summary;
			summarySource = analyzed.source;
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
		ctx.repo.insertPanel(panel, summary ? summarySource : null);
		if (summary && summarySource) ctx.analysis.autoFillBible(project.id, summary, summarySource);
		if (!ctx.repo.getCurrentPanelId(project.id)) ctx.repo.setCurrentPanel(project.id, panel.id);
		ctx.repo.touchProject(project.id, createdAt);

		const response: UploadPanelResponse = analysisError ? { panel, analysisError } : { panel };
		return c.json(response, 201);
	});
}
