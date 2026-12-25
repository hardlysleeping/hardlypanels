import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { resolveConfig } from '../src/env.js';
import { createContext, type AppContext } from '../src/context.js';
import { createApp } from '../src/app.js';
import { ModelCatalogService } from '../src/services/modelCatalogService.js';
import { createTextProvider } from '../src/ai/text.js';
import { createImageProvider } from '../src/ai/image.js';
import type {
	BranchIdea,
	CustomIdeaResponse,
	HealthResponse,
	IdeasResponse,
	ModelsResponse,
	PanelDetail,
	ProjectDetail,
	ProjectTree,
	ProjectsResponse,
	SelectRenderResponse,
	SettingsResponse,
	UploadPanelResponse
} from '@hardlypanels/shared';

// 1x1 transparent PNG.
const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
);

let dataDir = '';
let ctx: AppContext;
let app: Hono;

before(async () => {
	dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-test-'));
	ctx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dataDir,
			TEXT_PROVIDER: 'mock',
			IMAGE_PROVIDER: 'mock'
		})
	);
	app = createApp(ctx);
});

after(async () => {
	await ctx.renders.settle();
	ctx.db.close();
	await fs.rm(dataDir, { recursive: true, force: true });
});

async function json<T>(res: Response): Promise<T> {
	const body = (await res.json()) as T;
	return body;
}

function uploadForm(bytes: Buffer, type = 'image/png', name = 'panel.png', note?: string): FormData {
	const form = new FormData();
	form.set('image', new File([bytes], name, { type }));
	if (note) form.set('note', note);
	return form;
}

test('health reports demo providers when using mocks', async () => {
	const res = await app.request('/api/health');
	assert.equal(res.status, 200);
	const body = await json<HealthResponse>(res);
	assert.equal(body.ok, true);
	assert.deepEqual(body.providers, { text: 'mock', image: 'mock', textModel: 'mock', imageModel: 'mock', demo: true });
	assert.equal(body.version, '0.1.0');
});

test('the full branching loop: upload → ideas → edit → render → select → child ideas → tree', async () => {
	// create project
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Rooftop handoff' })
	});
	assert.equal(res.status, 201);
	const created = await json<ProjectDetail>(res);
	assert.equal(created.project.title, 'Rooftop handoff');
	assert.equal(created.currentPanel, null);
	const projectId = created.project.id;

	// upload first panel
	res = await app.request(`/api/projects/${projectId}/panels/upload`, {
		method: 'POST',
		body: uploadForm(PNG_1X1, 'image/png', 'start.png', 'noir rooftop')
	});
	assert.equal(res.status, 201);
	const uploaded = await json<UploadPanelResponse>(res);
	assert.equal(uploaded.analysisError, undefined);
	const rootPanel = uploaded.panel;
	assert.equal(rootPanel.sourceType, 'upload');
	assert.equal(rootPanel.parentPanelId, null);
	assert.ok(rootPanel.sceneSummary);
	assert.equal(rootPanel.sceneSummary!.setting.length > 0, true);

	// project now points at the first panel
	res = await app.request(`/api/projects/${projectId}`);
	const withPanel = await json<ProjectDetail>(res);
	assert.equal(withPanel.currentPanelId, rootPanel.id);
	assert.equal(withPanel.currentPanel?.id, rootPanel.id);

	// files route serves the upload with a locked-down CSP
	res = await app.request(rootPanel.imageUrl);
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('content-type'), 'image/png');
	assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
	assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
	assert.equal((await res.arrayBuffer()).byteLength, PNG_1X1.byteLength);

	// ideas
	res = await app.request(`/api/panels/${rootPanel.id}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ instruction: 'make it suspenseful' })
	});
	assert.equal(res.status, 200);
	const ideasBody = await json<IdeasResponse>(res);
	assert.equal(ideasBody.ideas.length, 3);
	assert.deepEqual(
		ideasBody.ideas.map((i) => i.branchType),
		['natural', 'drama', 'twist']
	);
	const [naturalIdea, dramaIdea, twistIdea] = ideasBody.ideas;

	// editing an idea persists
	res = await app.request(`/api/ideas/${dramaIdea.id}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'The case pops open', description: 'The latch snaps in her hand.' })
	});
	assert.equal(res.status, 200);
	const edited = (await json<{ idea: typeof dramaIdea }>(res)).idea;
	assert.equal(edited.title, 'The case pops open');
	assert.equal(edited.description, 'The latch snaps in her hand.');

	// regenerate replaces unrendered ideas
	res = await app.request(`/api/panels/${rootPanel.id}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	const regenerated = await json<IdeasResponse>(res);
	assert.equal(regenerated.ideas.length, 3);
	assert.ok(!regenerated.ideas.some((i) => i.id === dramaIdea.id), 'unrendered ideas should be replaced');

	// render two of the fresh ideas
	const [pickA, pickB] = regenerated.ideas;
	res = await app.request(`/api/panels/${rootPanel.id}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [pickA.id, pickB.id] })
	});
	assert.equal(res.status, 202);
	const started = (await json<{ renders: Array<{ id: string; status: string; promptUsed: string }> }>(res)).renders;
	assert.equal(started.length, 2);
	assert.ok(started.every((r) => r.status === 'pending'));

	await ctx.renders.settle();

	// renders are done and the mock produced SVG panels
	res = await app.request(`/api/panels/${rootPanel.id}`);
	const detail = await json<PanelDetail>(res);
	assert.equal(detail.renders.length, 2);
	const done = detail.renders.filter((r) => r.id === started[0].id || r.id === started[1].id);
	assert.ok(done.length >= 1);
	for (const render of done) {
		assert.equal(render.status, 'done');
		assert.match(render.imageUrl ?? '', /^\/files\/renders\/.+\.svg$/);
		assert.ok(render.promptUsed.length > 0);
	}
	const firstDone = done[0];

	res = await app.request(firstDone.imageUrl!);
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('content-type'), 'image/svg+xml');
	const svg = await res.text();
	assert.match(svg, /<svg/);

	// rerender with a custom prompt creates a new row that uses the override
	res = await app.request(`/api/renders/${firstDone.id}/rerender`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt: 'Redraw as an extreme close-up on the open case.' })
	});
	assert.equal(res.status, 202);
	const rerender = (await json<{ render: { id: string; status: string; promptUsed: string } }>(res)).render;
	assert.notEqual(rerender.id, firstDone.id);
	assert.equal(rerender.promptUsed, 'Redraw as an extreme close-up on the open case.');
	await ctx.renders.settle();

	// select the rerender → child panel becomes current
	res = await app.request(`/api/renders/${rerender.id}/select`, { method: 'POST' });
	assert.equal(res.status, 200);
	const selected = await json<SelectRenderResponse>(res);
	assert.equal(selected.panel.sourceType, 'generated');
	assert.equal(selected.panel.parentPanelId, rootPanel.id);
	assert.equal(selected.panel.parentRenderId, rerender.id);
	assert.ok(selected.panel.selectedBranchLabel);
	assert.equal(selected.currentPanelId, selected.panel.id);

	// selecting again is idempotent (no duplicate child)
	res = await app.request(`/api/renders/${rerender.id}/select`, { method: 'POST' });
	const again = await json<SelectRenderResponse>(res);
	assert.equal(again.panel.id, selected.panel.id);

	// project state points at the child
	res = await app.request(`/api/projects/${projectId}`);
	const advanced = await json<ProjectDetail>(res);
	assert.equal(advanced.currentPanelId, selected.panel.id);
	assert.equal(advanced.currentPanel?.sourceType, 'generated');

	// the generated mock SVG panel still gets ideas (summary derived from the branch)
	res = await app.request(`/api/panels/${selected.panel.id}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	assert.equal(res.status, 200);
	const childIdeas = await json<IdeasResponse>(res);
	assert.equal(childIdeas.ideas.length, 3);

	// tree shows the branch and the breadcrumb
	res = await app.request(`/api/projects/${projectId}/tree`);
	assert.equal(res.status, 200);
	const tree = await json<ProjectTree>(res);
	assert.equal(tree.roots.length, 1);
	assert.equal(tree.roots[0].id, rootPanel.id);
	assert.ok(tree.roots[0].children.some((c) => c.id === selected.panel.id));
	assert.equal(tree.roots[0].ideas.length > 0, true);
	assert.deepEqual(
		tree.breadcrumb.map((c) => c.id),
		[rootPanel.id, selected.panel.id]
	);

	// jumping back to an earlier panel works
	res = await app.request(`/api/projects/${projectId}/current`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ panelId: rootPanel.id })
	});
	assert.equal(res.status, 200);
	const jumped = await json<{ currentPanelId: string }>(res);
	assert.equal(jumped.currentPanelId, rootPanel.id);
	res = await app.request(`/api/projects/${projectId}/tree`);
	const treeAfterJump = await json<ProjectTree>(res);
	assert.deepEqual(treeAfterJump.breadcrumb.map((c) => c.id), [rootPanel.id]);

	// projects list includes it
	res = await app.request('/api/projects');
	const list = await json<ProjectsResponse>(res);
	const summary = list.projects.find((p) => p.id === projectId);
	assert.ok(summary);
	assert.equal(summary!.panelCount, 2);
	assert.equal(summary!.currentPanel?.id, rootPanel.id);
});

test('validation and not-found errors are structured JSON', async () => {
	// missing project
	let res = await app.request('/api/projects/nope');
	assert.equal(res.status, 404);
	let body = (await res.json()) as { error: { code: string; message: string } };
	assert.equal(body.error.code, 'not_found');

	// bad mime on upload
	res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Error cases' })
	});
	const project = (await json<ProjectDetail>(res)).project;

	res = await app.request(`/api/projects/${project.id}/panels/upload`, {
		method: 'POST',
		body: uploadForm(Buffer.from('hello'), 'text/plain', 'notes.txt')
	});
	assert.equal(res.status, 400);
	body = (await res.json()) as { error: { code: string; message: string } };
	assert.equal(body.error.code, 'bad_request');
	assert.match(body.error.message, /Unsupported image type/);

	// missing image field
	res = await app.request(`/api/projects/${project.id}/panels/upload`, { method: 'POST', body: new FormData() });
	assert.equal(res.status, 400);

	// upload valid panel then bad render requests
	res = await app.request(`/api/projects/${project.id}/panels/upload`, {
		method: 'POST',
		body: uploadForm(PNG_1X1)
	});
	const panel = (await json<UploadPanelResponse>(res)).panel;

	res = await app.request(`/api/panels/${panel.id}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [] })
	});
	assert.equal(res.status, 400);

	res = await app.request(`/api/panels/${panel.id}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: ['idea_missing'] })
	});
	assert.equal(res.status, 400);

	res = await app.request('/api/renders/render_missing/select', { method: 'POST' });
	assert.equal(res.status, 404);

	res = await app.request('/api/renders/render_missing/rerender', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	assert.equal(res.status, 404);

	res = await app.request('/api/ideas/idea_missing', {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'x' })
	});
	assert.equal(res.status, 404);

	res = await app.request('/api/panels/panel_missing');
	assert.equal(res.status, 404);

	res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: '   ' })
	});
	const untitled = await json<ProjectDetail>(res);
	assert.equal(untitled.project.title, 'Untitled story');

	// unknown API route is JSON 404, attempt to escape /files is rejected
	res = await app.request('/api/does-not-exist');
	assert.equal(res.status, 404);
	body = (await res.json()) as { error: { code: string } };
	assert.equal(body.error.code, 'not_found');

	res = await app.request('/files/..%2F..%2Fpackage.json');
	assert.ok(res.status === 404 || res.status === 400);
});

test('selecting a pending render is refused with 409', async () => {
	// A deliberately slow image provider keeps a render pending while we try to select it.
	const { PanelRenderService } = await import('../src/services/panelRenderService.js');
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const slow = new PanelRenderService(
		ctx.repo,
		ctx.storage,
		{
			name: 'slow-mock',
			async edit() {
				await gate;
				return { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), ext: 'svg', costUsd: 0 };
			}
		},
		ctx.analysis
	);

	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Slow story' })
	});
	const projectId = (await json<ProjectDetail>(res)).project.id;
	res = await app.request(`/api/projects/${projectId}/panels/upload`, {
		method: 'POST',
		body: uploadForm(PNG_1X1)
	});
	const panelId = (await json<UploadPanelResponse>(res)).panel.id;
	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	const ideaId = (await json<IdeasResponse>(res)).ideas[0].id;

	const original = ctx.renders;
	ctx.renders = slow;
	try {
		res = await app.request(`/api/panels/${panelId}/render`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ideaIds: [ideaId] })
		});
		assert.equal(res.status, 202);
		const recorded = await json<{ renders: Array<{ id: string; status: string }> }>(res);
		assert.equal(recorded.renders[0].status, 'pending');
		const pendingId = recorded.renders[0].id;

		res = await app.request(`/api/renders/${pendingId}/select`, { method: 'POST' });
		assert.equal(res.status, 409);
		const conflict = (await res.json()) as { error: { code: string; message: string } };
		assert.equal(conflict.error.code, 'render_not_ready');

		release();
		await slow.settle();
	} finally {
		ctx.renders = original;
	}

	// once settled the same render can be chosen
	res = await app.request(`/api/projects/${projectId}/tree`);
	const tree = await json<ProjectTree>(res);
	const renderId = tree.roots[0].renders[0].id;
	res = await app.request(`/api/renders/${renderId}/select`, { method: 'POST' });
	assert.equal(res.status, 200);
});


test('settings: keys are masked, saved to SQLite, and switch providers live without a restart', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-settings-'));
	const localCtx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir }));
	const localApp = createApp(localCtx);
	try {
		let res = await localApp.request('/api/settings');
		assert.equal(res.status, 200);
		let view = await json<SettingsResponse>(res);
		assert.equal(view.providers.demo, true);
		assert.deepEqual(view.openrouterApiKey, { set: false, masked: '', source: 'none' });
		assert.deepEqual(view.falKey, { set: false, masked: '', source: 'none' });
		assert.equal(view.textModel, view.defaults.textModel);
		assert.deepEqual(view.envLocked, { text: false, image: false });

		// env-pinned mock providers are reported as locked and cannot go live
		res = await app.request('/api/settings');
		const pinned = await json<SettingsResponse>(res);
		assert.deepEqual(pinned.envLocked, { text: true, image: true });

		const openrouterKey = 'sk-or-v1-test-secret-1234567890';
		const falKey = 'fal-test-key-abcdef-9876543210';
		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ openrouterApiKey: openrouterKey, falKey, textModel: 'acme/text-model' })
		});
		assert.equal(res.status, 200);
		view = await json<SettingsResponse>(res);
		assert.equal(view.providers.text, 'openrouter');
		assert.equal(view.providers.image, 'fal');
		assert.equal(view.providers.demo, false);
		assert.equal(view.providers.textModel, 'acme/text-model');
		assert.equal(view.textModel, 'acme/text-model');
		assert.equal(view.openrouterApiKey.set, true);
		assert.equal(view.openrouterApiKey.source, 'settings');
		assert.equal(view.falKey.source, 'settings');
		// the full secret never comes back over the API
		assert.ok(view.openrouterApiKey.masked.length > 0);
		assert.ok(!view.openrouterApiKey.masked.includes(openrouterKey));
		assert.ok(!view.falKey.masked.includes(falKey));
		assert.ok(view.openrouterApiKey.masked.startsWith('sk-o'));
		assert.ok(view.openrouterApiKey.masked.endsWith('7890'));

		// health reflects the live providers immediately
		res = await localApp.request('/api/health');
		const health = await json<HealthResponse>(res);
		assert.equal(health.providers.text, 'openrouter');
		assert.equal(health.providers.image, 'fal');
		assert.equal(health.providers.textModel, 'acme/text-model');
		assert.equal(health.providers.demo, false);

		// persisted across a fresh context on the same data dir
		const reopened = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir }));
		try {
			const persisted = reopened.settings.view();
			assert.equal(persisted.providers.text, 'openrouter');
			assert.equal(persisted.openrouterApiKey.source, 'settings');
		} finally {
			reopened.db.close();
		}

		// switching the ideas half to a local OpenAI-compatible server works independently of renders
		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ textProvider: 'local' })
		});
		assert.equal(res.status, 200);
		view = await json<SettingsResponse>(res);
		assert.equal(view.textSource, 'local');
		assert.equal(view.providers.text, 'local');
		assert.equal(view.providers.image, 'fal');
		assert.equal(view.providers.textModel, 'auto');
		assert.equal(view.localTextBaseUrl, 'http://127.0.0.1:1234/v1');
		assert.equal(view.providers.demo, false);

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ localTextBaseUrl: 'ftp://127.0.0.1' })
		});
		assert.equal(res.status, 400);

		// switching renders to a local OpenAI-compatible image server works independently of ideas
		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ imageProvider: 'local', localImageModel: 'local-edit' })
		});
		assert.equal(res.status, 200);
		view = await json<SettingsResponse>(res);
		assert.equal(view.imageSource, 'local');
		assert.equal(view.providers.image, 'local');
		assert.equal(view.providers.imageModel, 'local-edit');
		assert.equal(view.localImageBaseUrl, 'http://127.0.0.1:8080/v1');
		assert.equal(view.providers.demo, false);

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ localImageBaseUrl: 'ftp://127.0.0.1' })
		});
		assert.equal(res.status, 400);

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ imageProvider: 'fal', localImageModel: '' })
		});
		assert.equal(res.status, 200);
		view = await json<SettingsResponse>(res);
		assert.equal(view.providers.image, 'fal');
		assert.equal(view.providers.imageModel, view.defaults.imageModel);
		assert.equal(view.imageSource, 'fal');

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ textProvider: 'openrouter' })
		});
		assert.equal(res.status, 200);

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ clearOpenRouterApiKey: true, textModel: '' })
		});
		assert.equal(res.status, 200);
		view = await json<SettingsResponse>(res);
		assert.equal(view.providers.text, 'mock');
		assert.equal(view.providers.image, 'fal');
		assert.equal(view.providers.demo, true);
		assert.equal(view.textModel, view.defaults.textModel);
		assert.deepEqual(view.openrouterApiKey, { set: false, masked: '', source: 'none' });

		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({})
		});
		assert.equal(res.status, 400);
	} finally {
		localCtx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('custom branch: created from a prompt or a reference image, survives regeneration, renders and becomes canon', async () => {
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Custom branch story' })
	});
	const projectId = (await json<ProjectDetail>(res)).project.id;
	res = await app.request(`/api/projects/${projectId}/panels/upload`, {
		method: 'POST',
		body: uploadForm(PNG_1X1)
	});
	const panelId = (await json<UploadPanelResponse>(res)).panel.id;
	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	const generated = await json<IdeasResponse>(res);
	assert.equal(generated.ideas.length, 3);

	// prompt-only custom idea (JSON)
	res = await app.request(`/api/panels/${panelId}/ideas/custom`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt: 'A glowing map unfolds from the briefcase', title: 'The map' })
	});
	assert.equal(res.status, 201);
	const promptIdea = (await json<CustomIdeaResponse>(res)).idea;
	assert.equal(promptIdea.branchType, 'custom');
	assert.equal(promptIdea.title, 'The map');
	assert.equal(promptIdea.description, 'A glowing map unfolds from the briefcase');
	assert.equal(promptIdea.referenceImageUrl, null);

	// reference-image custom idea (multipart)
	const form = new FormData();
	form.set('prompt', 'Match the mood of this reference');
	form.set('reference', new File([PNG_1X1], 'ref.png', { type: 'image/png' }));
	res = await app.request(`/api/panels/${panelId}/ideas/custom`, { method: 'POST', body: form });
	assert.equal(res.status, 201);
	const refIdea = (await json<CustomIdeaResponse>(res)).idea;
	assert.equal(refIdea.branchType, 'custom');
	assert.ok(refIdea.referenceImageUrl);
	assert.match(refIdea.referenceImageUrl!, /^\/files\/uploads\/ref-/);
	res = await app.request(refIdea.referenceImageUrl!);
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('content-type'), 'image/png');

	// empty custom branch is rejected
	res = await app.request(`/api/panels/${panelId}/ideas/custom`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt: '   ' })
	});
	assert.equal(res.status, 400);

	// the panel now lists 3 core ideas plus both custom branches
	res = await app.request(`/api/panels/${panelId}`);
	let detail = await json<PanelDetail>(res);
	assert.equal(detail.ideas.length, 5);
	assert.deepEqual(
		detail.ideas.map((idea: BranchIdea) => idea.branchType),
		['natural', 'drama', 'twist', 'custom', 'custom']
	);

	// regenerating replaces unused core ideas but keeps the user's custom branches
	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	assert.equal(res.status, 200);
	res = await app.request(`/api/panels/${panelId}`);
	detail = await json<PanelDetail>(res);
	assert.equal(detail.ideas.length, 5);
	assert.equal(detail.ideas.filter((idea) => idea.branchType === 'custom').length, 2);
	assert.ok(detail.ideas.some((idea) => idea.id === refIdea.id));
	assert.ok(detail.ideas.some((idea) => idea.id === promptIdea.id));

	// render the reference-image custom branch, wait for the mock image, then make it canon
	res = await app.request(`/api/panels/${panelId}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [refIdea.id] })
	});
	assert.equal(res.status, 202);
	await ctx.renders.settle();
	res = await app.request(`/api/panels/${panelId}`);
	detail = await json<PanelDetail>(res);
	const customRender = detail.renders.find((render) => render.branchIdeaId === refIdea.id);
	assert.ok(customRender);
	assert.equal(customRender!.status, 'done');
	assert.equal(customRender!.idea?.branchType, 'custom');
	assert.equal(customRender!.idea?.referenceImageUrl, refIdea.referenceImageUrl);
	assert.match(customRender!.promptUsed, /attached second image is the basis/i);
	const svgRes = await app.request(customRender!.imageUrl!);
	assert.equal(svgRes.status, 200);
	const svg = await svgRes.text();
	assert.match(svg, /CUSTOM · NEXT PANEL/);
	assert.match(svg, /REFERENCE/);

	res = await app.request(`/api/renders/${customRender!.id}/select`, { method: 'POST' });
	assert.equal(res.status, 200);
	const chosen = await json<SelectRenderResponse>(res);
	assert.equal(chosen.panel.parentPanelId, panelId);
	assert.equal(chosen.panel.selectedBranchLabel, refIdea.title || 'The map');

	// tree shows the custom child under the source panel
	res = await app.request(`/api/projects/${projectId}/tree`);
	const tree = await json<ProjectTree>(res);
	assert.equal(tree.roots.length, 1);
	assert.equal(tree.roots[0].children.length, 1);
	assert.equal(tree.roots[0].children[0].id, chosen.panel.id);
	assert.equal(tree.breadcrumb.length, 2);
});

test('models: catalog route validates provider, filters live lists, and falls back when offline', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-models-'));
	const localCtx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir }));
	try {
		const bad = await app.request('/api/models?provider=nope');
		assert.equal(bad.status, 400);

		let localApp = createApp(localCtx);
		let res = await localApp.request('/api/models?provider=nope');
		assert.equal(res.status, 400);

		const fakeFetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('openrouter')) {
				return new Response(
					JSON.stringify({
						data: [
							{ id: 'acme/vision', name: 'Acme Vision', architecture: { input_modalities: ['image', 'text'], output_modalities: ['text'] } },
							{ id: 'acme/text-only', name: 'Acme Text', architecture: { input_modalities: ['text'], output_modalities: ['text'] } }
						]
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (url.includes('api.fal.ai')) {
				return new Response(
					JSON.stringify({
						models: [
							{ endpoint_id: 'acme/edit', metadata: { display_name: 'Acme Edit', category: 'image-to-image', status: 'active' } },
							{ endpoint_id: 'acme/draft', metadata: { display_name: 'Acme Draft', category: 'image-to-image', status: 'deprecated' } }
						]
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			return new Response(
				JSON.stringify({ data: [{ id: 'acme/local-vision' }, { id: 'text-embedding-nomic' }] }),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		}) as typeof fetch;
		localCtx.models = new ModelCatalogService(localCtx.config, fakeFetch);

		res = await localApp.request('/api/models?provider=openrouter');
		assert.equal(res.status, 200);
		let body = await json<ModelsResponse>(res);
		assert.equal(body.provider, 'openrouter');
		assert.equal(body.source, 'live');
		assert.ok(body.models.some((m) => m.id === 'acme/vision'));
		assert.ok(body.models.some((m) => m.id === body.defaultModel));
		assert.ok(!body.models.some((m) => m.id === 'acme/text-only'));

		res = await localApp.request('/api/models?provider=fal');
		assert.equal(res.status, 200);
		body = await json<ModelsResponse>(res);
		assert.equal(body.provider, 'fal');
		assert.equal(body.source, 'live');
		assert.ok(body.models.some((m) => m.id === 'acme/edit' && m.name === 'Acme Edit'));
		assert.ok(body.models.some((m) => m.id === body.defaultModel));
		assert.ok(!body.models.some((m) => m.id === 'acme/draft'));

		res = await localApp.request('/api/models?provider=local-text');
		assert.equal(res.status, 200);
		body = await json<ModelsResponse>(res);
		assert.equal(body.provider, 'local-text');
		assert.equal(body.source, 'live');
		assert.ok(body.models.some((m) => m.id === 'acme/local-vision'));
		assert.ok(!body.models.some((m) => m.id === 'text-embedding-nomic'));

		res = await localApp.request('/api/models?provider=local-image');
		assert.equal(res.status, 200);
		body = await json<ModelsResponse>(res);
		assert.equal(body.provider, 'local-image');
		assert.equal(body.source, 'live');
		assert.ok(body.models.some((m) => m.id === 'acme/local-vision'));
		assert.ok(!body.models.some((m) => m.id === 'text-embedding-nomic'));

		// offline catalog answers with the curated fallback list instead of failing the page
		const offlineCtx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir }));
		try {
			offlineCtx.models = new ModelCatalogService(offlineCtx.config, (async () => {
				throw new Error('offline');
			}) as typeof fetch);
			const offlineApp = createApp(offlineCtx);
			res = await offlineApp.request('/api/models?provider=openrouter');
			assert.equal(res.status, 200);
			body = await json<ModelsResponse>(res);
			assert.equal(body.source, 'fallback');
			assert.ok(typeof body.warning === 'string' && body.warning.length > 0);
			assert.ok(body.models.length > 0);
			assert.ok(body.models.some((m) => m.id === body.defaultModel));
		} finally {
			offlineCtx.db.close();
		}
	} finally {
		localCtx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('local text provider: talks to an OpenAI-compatible server, auto-picks a loaded model, and sends the panel image', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-local-'));
	const originalFetch = globalThis.fetch;
	const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/models')) {
			return new Response(JSON.stringify({ data: [{ id: 'local-vision' }] }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		}
		if (url.endsWith('/chat/completions')) {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			calls.push({ url, body });
			const messages = body.messages as Array<{ content: unknown }>;
			const isAnalysis = Array.isArray(messages[1].content);
			const content = isAnalysis
				? JSON.stringify({
						characters: ['Mira'],
						setting: 'rooftop at dusk',
						visible_actions: 'holds a case',
						emotional_state: 'wary',
						style: 'noir ink',
						camera: 'medium shot',
						continuity_notes: 'same coat',
						likely_story_context: 'handoff'
					})
				: JSON.stringify({
						ideas: [
							{ type: 'natural', title: 'She opens it', description: 'The latch clicks.', tone: 'calm', shot: 'close-up' },
							{ type: 'drama', title: 'Footsteps', description: 'Someone is coming.', tone: 'tense', shot: 'wide' },
							{ type: 'twist', title: 'Empty', description: 'The case is empty.', tone: 'shock', shot: 'insert' }
						]
					});
			return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;
	try {
		const config = resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			TEXT_PROVIDER: 'local',
			LOCAL_TEXT_BASE_URL: 'http://127.0.0.1:1234/v1'
		});
		const provider = createTextProvider(config);
		assert.equal(provider.name, 'local');
		const summary = await provider.analyze({ imageDataUrl: 'data:image/png;base64,AAAA' });
		assert.equal(summary.characters[0], 'Mira');
		assert.equal(calls.length, 1);
		assert.equal(calls[0].body?.model, 'local-vision');
		assert.equal(calls[0].body?.response_format, undefined);
		const messages = calls[0].body?.messages as Array<{ content: unknown }>;
		assert.equal(
			(messages[1].content as Array<{ image_url: { url: string } }>)[1].image_url.url,
			'data:image/png;base64,AAAA'
		);
		const drafts = await provider.suggestBranches({ summary, instruction: 'darker' });
		assert.equal(drafts.length, 3);
		assert.equal(drafts[0].title, 'She opens it');
	} finally {
		globalThis.fetch = originalFetch;
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('local image provider: posts source panel and prompt to an OpenAI-compatible /images/edits endpoint', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-local-image-'));
	const originalFetch = globalThis.fetch;
	const calls: Array<{ url: string; init?: RequestInit }> = [];
	const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({ url: String(input), init });
		return new Response(
			JSON.stringify({ data: [{ b64_json: Buffer.from(pngBytes).toString('base64') }] }),
			{ status: 200, headers: { 'content-type': 'application/json' } }
		);
	}) as typeof fetch;
	try {
		const config = resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			IMAGE_PROVIDER: 'local',
			LOCAL_IMAGE_BASE_URL: 'http://127.0.0.1:8080/v1/',
			LOCAL_IMAGE_MODEL: 'local-edit',
			LOCAL_IMAGE_API_KEY: 'local-secret'
		});
		const provider = createImageProvider(config);
		assert.equal(provider.name, 'local');
		const result = await provider.edit({
			sourceDataUrl: `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`,
			referenceDataUrl: `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`,
			prompt: 'next beat'
		});
		assert.equal(calls.length, 1);
		assert.equal(calls[0].url, 'http://127.0.0.1:8080/v1/images/edits');
		assert.equal(calls[0].init?.method, 'POST');
		const headers = calls[0].init?.headers as Record<string, string>;
		assert.equal(headers.authorization, 'Bearer local-secret');
		const form = calls[0].init?.body as FormData;
		assert.equal(form.get('prompt'), 'next beat');
		assert.equal(form.get('model'), 'local-edit');
		assert.equal(form.get('n'), '1');
		assert.equal(form.getAll('image').length, 2);
		assert.equal(result.ext, 'png');
		assert.deepEqual(new Uint8Array(result.data), pngBytes);
		assert.equal(result.costUsd, 0);
	} finally {
		globalThis.fetch = originalFetch;
		await fs.rm(dir, { recursive: true, force: true });
	}
});
