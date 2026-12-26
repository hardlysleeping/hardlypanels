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

test('PATCH project validates and persists title, format, stylePrompt and cast', async () => {
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Bible story' })
	});
	assert.equal(res.status, 201);
	const created = await json<ProjectDetail>(res);
	const projectId = created.project.id;
	assert.equal(created.project.format, 'panel');
	assert.equal(created.project.stylePrompt, '');
	assert.deepEqual(created.project.cast, []);

	res = await app.request(`/api/projects/${projectId}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			title: '  Rooftop Bible  ',
			format: 'webtoon',
			stylePrompt: '  bold inked noir, warm rim light  ',
			cast: ['  Mara, late 20s, silver bob, trench coat  ', 'The courier, wiry, hooded']
		})
	});
	assert.equal(res.status, 200);
	let patched = await json<ProjectDetail>(res);
	assert.equal(patched.project.title, 'Rooftop Bible');
	assert.equal(patched.project.format, 'webtoon');
	assert.equal(patched.project.stylePrompt, 'bold inked noir, warm rim light');
	assert.deepEqual(patched.project.cast, ['Mara, late 20s, silver bob, trench coat', 'The courier, wiry, hooded']);

	res = await app.request(`/api/projects/${projectId}`);
	patched = await json<ProjectDetail>(res);
	assert.equal(patched.project.format, 'webtoon');
	assert.equal(patched.project.stylePrompt, 'bold inked noir, warm rim light');
	assert.deepEqual(patched.project.cast, ['Mara, late 20s, silver bob, trench coat', 'The courier, wiry, hooded']);

	const badBodies: Array<Record<string, unknown>> = [
		{ title: 42 },
		{ title: '   ' },
		{ title: 'x'.repeat(81) },
		{ format: 'manga' },
		{ stylePrompt: 12 },
		{ stylePrompt: 'x'.repeat(1201) },
		{ cast: 'Mara' },
		{ cast: [''] },
		{ cast: ['   '] },
		{ cast: ['x'.repeat(241)] },
		{ cast: Array.from({ length: 13 }, (_, i) => `member ${i}`) }
	];
	for (const body of badBodies) {
		res = await app.request(`/api/projects/${projectId}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
		const error = (await res.json()) as { error: { code: string } };
		assert.equal(error.error.code, 'bad_request');
	}

	res = await app.request('/api/projects/project_missing', {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Nope' })
	});
	assert.equal(res.status, 404);
});

test('ideas, custom ideas and renders carry direction; mock SVG labels previous panels', async () => {
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Direction story' })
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
		body: JSON.stringify({ direction: 'before', instruction: 'a tense lead-in' })
	});
	assert.equal(res.status, 200);
	const beforeIdeas = await json<IdeasResponse>(res);
	assert.equal(beforeIdeas.ideas.length, 3);
	assert.deepEqual(beforeIdeas.ideas.map((idea) => idea.branchType), ['natural', 'drama', 'twist']);
	assert.ok(beforeIdeas.ideas.every((idea) => idea.direction === 'before'));

	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ direction: 'sideways' })
	});
	assert.equal(res.status, 400);

	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	assert.equal(res.status, 200);
	const afterIdeas = await json<IdeasResponse>(res);
	assert.equal(afterIdeas.ideas.length, 3);
	assert.ok(afterIdeas.ideas.every((idea) => idea.direction === 'after'));

	// Custom ideas accept direction in JSON and multipart form data.
	res = await app.request(`/api/panels/${panelId}/ideas/custom`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt: 'A shadow moves first', direction: 'before' })
	});
	assert.equal(res.status, 201);
	const customJson = (await json<CustomIdeaResponse>(res)).idea;
	assert.equal(customJson.direction, 'before');

	const form = new FormData();
	form.set('prompt', 'A quiet lead-in from a reference');
	form.set('direction', 'before');
	form.set('reference', new File([PNG_1X1], 'ref.png', { type: 'image/png' }));
	res = await app.request(`/api/panels/${panelId}/ideas/custom`, { method: 'POST', body: form });
	assert.equal(res.status, 201);
	const customForm = (await json<CustomIdeaResponse>(res)).idea;
	assert.equal(customForm.direction, 'before');

	// Both directions and both custom branches survive a regeneration of one direction.
	res = await app.request(`/api/panels/${panelId}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ direction: 'after' })
	});
	assert.equal(res.status, 200);
	res = await app.request(`/api/panels/${panelId}`);
	const detail = await json<PanelDetail>(res);
	assert.equal(detail.ideas.filter((idea) => idea.direction === 'before' && idea.branchType !== 'custom').length, 3);
	assert.equal(detail.ideas.filter((idea) => idea.direction === 'after' && idea.branchType !== 'custom').length, 3);
	assert.equal(detail.ideas.filter((idea) => idea.branchType === 'custom').length, 2);

	// Render a before idea; the render carries the idea direction and the mock SVG says PREVIOUS.
	const beforeIdea = beforeIdeas.ideas[0];
	res = await app.request(`/api/panels/${panelId}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [beforeIdea.id] })
	});
	assert.equal(res.status, 202);
	await ctx.renders.settle();
	res = await app.request(`/api/panels/${panelId}`);
	const withRender = await json<PanelDetail>(res);
	const render = withRender.renders.find((item) => item.branchIdeaId === beforeIdea.id);
	assert.ok(render);
	assert.equal(render!.idea?.direction, 'before');
	assert.match(render!.promptUsed, /immediately BEFORE/i);
	const svgRes = await app.request(render!.imageUrl!);
	assert.equal(svgRes.status, 200);
	const svg = await svgRes.text();
	assert.match(svg, /PREVIOUS PANEL/);
});

test('webtoon project renders a tall SVG and carries format and story bible in the prompt', async () => {
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Vertical strip' })
	});
	const projectId = (await json<ProjectDetail>(res)).project.id;
	res = await app.request(`/api/projects/${projectId}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			format: 'webtoon',
			stylePrompt: 'inked noir with amber rim light',
			cast: ['Mara, silver bob, long dark trench coat']
		})
	});
	assert.equal(res.status, 200);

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
	const idea = (await json<IdeasResponse>(res)).ideas[0];
	res = await app.request(`/api/panels/${panelId}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [idea.id] })
	});
	assert.equal(res.status, 202);
	await ctx.renders.settle();
	res = await app.request(`/api/panels/${panelId}`);
	const detail = await json<PanelDetail>(res);
	const render = detail.renders.find((item) => item.branchIdeaId === idea.id);
	assert.ok(render && render.status === 'done');
	assert.match(render!.promptUsed, /vertical webtoon panel/i);
	assert.match(render!.promptUsed, /tall portrait composition/i);
	assert.match(render!.promptUsed, /STORY BIBLE/i);
	assert.match(render!.promptUsed, /inked noir with amber rim light/);
	assert.match(render!.promptUsed, /Mara, silver bob, long dark trench coat/);

	const svgRes = await app.request(render!.imageUrl!);
	assert.equal(svgRes.status, 200);
	const svg = await svgRes.text();
	assert.match(svg, /<svg[^>]*width="720"[^>]*height="1280"/);
	assert.match(svg, /NEXT PANEL/);
	assert.match(svg, /source panel preserved/i);
});

test('before-select splices a new panel between the old parent and the source panel', async () => {
	let res = await app.request('/api/projects', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title: 'Splice story' })
	});
	const projectId = (await json<ProjectDetail>(res)).project.id;

	res = await app.request(`/api/projects/${projectId}/panels/upload`, {
		method: 'POST',
		body: uploadForm(PNG_1X1, 'image/png', 'a.png')
	});
	const panelA = (await json<UploadPanelResponse>(res)).panel;

	// A → P via a normal after-select.
	res = await app.request(`/api/panels/${panelA.id}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}'
	});
	const afterIdea = (await json<IdeasResponse>(res)).ideas[0];
	res = await app.request(`/api/panels/${panelA.id}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [afterIdea.id] })
	});
	await ctx.renders.settle();
	res = await app.request(`/api/panels/${panelA.id}`);
	const panelARender = (await json<PanelDetail>(res)).renders.find((r) => r.branchIdeaId === afterIdea.id)!;
	res = await app.request(`/api/renders/${panelARender.id}/select`, { method: 'POST' });
	const panelP = (await json<SelectRenderResponse>(res)).panel;
	assert.equal(panelP.parentPanelId, panelA.id);

	// Insert B immediately before P: A → B → P, old A → P becomes canonical=false.
	res = await app.request(`/api/panels/${panelP.id}/ideas`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ direction: 'before', instruction: 'the setup right before' })
	});
	assert.equal(res.status, 200);
	const beforeIdeas = await json<IdeasResponse>(res);
	const beforeIdea = beforeIdeas.ideas[0];
	res = await app.request(`/api/panels/${panelP.id}/render`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ideaIds: [beforeIdea.id] })
	});
	assert.equal(res.status, 202);
	await ctx.renders.settle();
	res = await app.request(`/api/panels/${panelP.id}`);
	const panelPRender = (await json<PanelDetail>(res)).renders.find((r) => r.branchIdeaId === beforeIdea.id)!;
	res = await app.request(`/api/renders/${panelPRender.id}/select`, { method: 'POST' });
	assert.equal(res.status, 200);
	const selected = await json<SelectRenderResponse>(res);
	const panelB = selected.panel;
	assert.notEqual(panelB.id, panelP.id);
	assert.equal(panelB.parentPanelId, panelA.id);
	assert.equal(panelB.parentRenderId, panelPRender.id);
	assert.equal(selected.currentPanelId, panelB.id);

	// P now follows B.
	res = await app.request(`/api/panels/${panelP.id}`);
	assert.equal((await json<PanelDetail>(res)).panel.parentPanelId, panelB.id);

	// Idempotent select returns the same B and does not duplicate links.
	res = await app.request(`/api/renders/${panelPRender.id}/select`, { method: 'POST' });
	const again = await json<SelectRenderResponse>(res);
	assert.equal(again.panel.id, panelB.id);
	assert.equal(again.currentPanelId, panelB.id);

	res = await app.request(`/api/projects/${projectId}/tree`);
	const tree = await json<ProjectTree>(res);
	assert.equal(tree.roots.length, 1);
	assert.equal(tree.roots[0].id, panelA.id);
	assert.ok(tree.roots[0].children.some((child) => child.id === panelB.id));
	assert.ok(tree.roots[0].children.every((child) => child.id !== panelP.id));
	const nodeB = tree.roots[0].children.find((child) => child.id === panelB.id)!;
	assert.ok(nodeB.children.some((child) => child.id === panelP.id));
	assert.deepEqual(tree.breadcrumb.map((crumb) => crumb.id), [panelA.id, panelB.id]);

	const linkAP = tree.links.find((link) => link.fromPanelId === panelA.id && link.toPanelId === panelP.id);
	const linkAB = tree.links.find((link) => link.fromPanelId === panelA.id && link.toPanelId === panelB.id);
	const linkBP = tree.links.find((link) => link.fromPanelId === panelB.id && link.toPanelId === panelP.id);
	assert.ok(linkAP, 'old A → P edge is kept as an alternate fork');
	assert.equal(linkAP!.canonical, false);
	assert.ok(linkAB && linkAB.canonical === true);
	assert.ok(linkBP && linkBP.canonical === true);
	assert.equal(new Set(tree.links.map((link) => `${link.fromPanelId}->${link.toPanelId}`)).size, tree.links.length);

	// No duplicate panel nodes in the tree hierarchy.
	const visited: string[] = [];
	const collect = (node: ProjectTree['roots'][number]) => {
		visited.push(node.id);
		for (const child of node.children) collect(child);
	};
	for (const root of tree.roots) collect(root);
	assert.equal(new Set(visited).size, visited.length);
	assert.deepEqual(new Set(visited), new Set([panelA.id, panelB.id, panelP.id]));
});

test('strict idea validation rejects incomplete live model output with a 502', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-strict-'));
	const originalFetch = globalThis.fetch;
	const completionCalls: Array<Record<string, unknown>> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/chat/completions')) {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			const messages = body.messages as Array<{ role: string; content: unknown }>;
			const system = String(messages[0]?.content ?? '');
			completionCalls.push(body);
			const content = /comic editor/i.test(system)
				? JSON.stringify({
						characters: ['Mara'],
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
							{ type: 'drama', title: 'Footsteps', description: 'Someone is coming.', tone: 'tense', shot: 'wide' }
						]
					});
			return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;
	const localCtx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			TEXT_PROVIDER: 'local',
			LOCAL_TEXT_MODEL: 'vision-test'
		})
	);
	try {
		const localApp = createApp(localCtx);
		let res = await localApp.request('/api/projects', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title: 'Strict story' })
		});
		const projectId = (await json<ProjectDetail>(res)).project.id;
		res = await localApp.request(`/api/projects/${projectId}/panels/upload`, {
			method: 'POST',
			body: uploadForm(PNG_1X1)
		});
		assert.equal(res.status, 201);
		const panel = (await json<UploadPanelResponse>(res)).panel;

		res = await localApp.request(`/api/panels/${panel.id}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ direction: 'before' })
		});
		assert.equal(res.status, 502);
		const error = (await res.json()) as { error: { code: string; message: string } };
		assert.equal(error.error.code, 'text_provider_error');
		assert.match(error.error.message, /incomplete|all three ideas/i);

		// The live branch call was grounded in the actual panel image (text first, image second).
		const ideaCall = completionCalls.find((body) => {
			const messages = body.messages as Array<{ role: string; content: unknown }>;
			return /story breaker/i.test(String(messages[0]?.content ?? ''));
		});
		assert.ok(ideaCall, 'expected a branch suggestion model call');
		const ideaMessages = ideaCall!.messages as Array<{ content: unknown }>;
		assert.ok(/BEFORE/i.test(String(ideaMessages[0].content)));
		const parts = ideaMessages[1].content as Array<{ type: string; image_url?: { url: string } }>;
		assert.equal(parts[0].type, 'text');
		assert.equal(parts[1].type, 'image_url');
		assert.match(parts[1].image_url!.url, /^data:image\/png;base64,/);
	} finally {
		globalThis.fetch = originalFetch;
		await localCtx.renders.settle();
		localCtx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('summary provenance: mock summaries are re-analyzed by a live provider; SVG summaries stay derived', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-provenance-'));
	const originalFetch = globalThis.fetch;
	let analysisCalls = 0;
	let ideaCalls = 0;
	const ideaRequests: Array<Record<string, unknown>> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('/chat/completions')) {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			const messages = body.messages as Array<{ role: string; content: unknown }>;
			const system = String(messages[0]?.content ?? '');
			if (/comic editor/i.test(system)) {
				analysisCalls++;
				const content = JSON.stringify({
					characters: ['Inspector Mara, 30s, silver bob, trench coat'],
					setting: 'live rainy rooftop',
					visible_actions: 'holds a lantern over the case',
					emotional_state: 'wary',
					style: 'live ink noir palette',
					camera: 'wide shot',
					continuity_notes: 'same trench coat and case',
					likely_story_context: 'the handoff'
				});
				return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}
			ideaCalls++;
			ideaRequests.push(body);
			const content = JSON.stringify({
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
	const localCtx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir }));
	const localApp = createApp(localCtx);
	try {
		let res = await localApp.request('/api/projects', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title: 'Provenance story' })
		});
		const projectId = (await json<ProjectDetail>(res)).project.id;
		// Uploaded while the provider is mock: stored summary is a mock placeholder.
		res = await localApp.request(`/api/projects/${projectId}/panels/upload`, {
			method: 'POST',
			body: uploadForm(PNG_1X1)
		});
		const panel = (await json<UploadPanelResponse>(res)).panel;
		assert.equal(localCtx.repo.getSummarySource(panel.id), 'mock');
		assert.equal(analysisCalls, 0);
		assert.equal((await json<ProjectDetail>(await localApp.request(`/api/projects/${projectId}`))).project.stylePrompt, '');

		// Switch the text provider live (local OpenAI-compatible stub).
		res = await localApp.request('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ textProvider: 'local', localTextModel: 'vision-live' })
		});
		assert.equal(res.status, 200);

		res = await localApp.request(`/api/panels/${panel.id}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		assert.equal(res.status, 200);
		const generated = await json<IdeasResponse>(res);
		assert.equal(generated.ideas.length, 3);
		assert.equal(generated.sceneSummary.setting, 'live rainy rooftop');
		assert.equal(analysisCalls, 1);
		assert.equal(ideaCalls, 1);

		// The stale mock summary was replaced by a fresh live read and saved with provenance.
		const panelDetail = await json<PanelDetail>(await localApp.request(`/api/panels/${panel.id}`));
		assert.equal(panelDetail.panel.sceneSummary?.setting, 'live rainy rooftop');
		assert.equal(localCtx.repo.getSummarySource(panel.id), 'live:local:vision-live');

		// The branch call attached the actual panel image after the text part.
		const branchMessages = ideaRequests[0].messages as Array<{ content: unknown }>;
		const parts = branchMessages[1].content as Array<{ type: string; image_url?: { url: string } }>;
		assert.equal(parts[0].type, 'text');
		assert.equal(parts[1].type, 'image_url');
		assert.match(parts[1].image_url!.url, /^data:image\/png;base64,/);

		// First live read auto-filled the untouched story bible.
		const afterBible = await json<ProjectDetail>(await localApp.request(`/api/projects/${projectId}`));
		assert.equal(afterBible.project.stylePrompt, 'live ink noir palette');
		assert.deepEqual(afterBible.project.cast, ['Inspector Mara, 30s, silver bob, trench coat']);

		// A second idea call reuses the fresh live summary instead of calling vision again.
		res = await localApp.request(`/api/panels/${panel.id}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		assert.equal(res.status, 200);
		const regenerated = await json<IdeasResponse>(res);
		assert.equal(analysisCalls, 1);
		assert.equal(ideaCalls, 2);

		// PATCH edits win after auto-fill.
		res = await localApp.request(`/api/projects/${projectId}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ stylePrompt: 'user locked style', cast: ['User cast member'] })
		});
		assert.equal(res.status, 200);
		const editedBible = await json<ProjectDetail>(res);
		assert.equal(editedBible.project.stylePrompt, 'user locked style');
		assert.deepEqual(editedBible.project.cast, ['User cast member']);

		// A generated SVG panel derives its summary from the parent/idea and never reaches vision.
		const idea = regenerated.ideas[0];
		res = await localApp.request(`/api/panels/${panel.id}/render`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ideaIds: [idea.id] })
		});
		assert.equal(res.status, 202);
		await localCtx.renders.settle();
		const render = (await json<PanelDetail>(await localApp.request(`/api/panels/${panel.id}`))).renders.find(
			(item) => item.branchIdeaId === idea.id
		)!;
		res = await localApp.request(`/api/renders/${render.id}/select`, { method: 'POST' });
		const child = (await json<SelectRenderResponse>(res)).panel;
		const callsBefore = analysisCalls;
		res = await localApp.request(`/api/panels/${child.id}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		assert.equal(res.status, 200);
		assert.equal(analysisCalls, callsBefore, 'generated SVG must not be sent to the vision model');
		assert.equal(localCtx.repo.getSummarySource(child.id), 'derived');
	} finally {
		globalThis.fetch = originalFetch;
		await localCtx.renders.settle();
		localCtx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
