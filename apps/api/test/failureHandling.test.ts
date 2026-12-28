import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { findTemplate } from '@hardlypanels/shared';
import { resolveConfig } from '../src/env.js';
import { createContext } from '../src/context.js';
import { createApp } from '../src/app.js';
import { createOpenRouterImageProvider } from '../src/ai/image.js';
import type { UsageReport } from '../src/ai/usage.js';
import { PageRenderError, renderPage } from '../src/services/pageComposition.js';

const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
);

test('a page render reports the cost already spent on tiles before a later tile fails', async () => {
	const original = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'black' } }).png().toBuffer();
	let calls = 0;
	const provider = {
		name: 'openrouter' as const,
		async edit() {
			calls += 1;
			if (calls === 3) throw new Error('OpenRouter rate-limited the image request (429) — try again in a moment');
			return { data: original, ext: 'png', costUsd: 0.2 };
		}
	};
	await assert.rejects(
		renderPage(provider, { sourceDataUrl: 'source', prompt: 'A chase.' }, findTemplate('three-rows')!, original),
		(err: unknown) => {
			assert.ok(err instanceof PageRenderError);
			assert.equal(err.costUsd, 0.4);
			assert.match(err.message, /429/);
			return true;
		}
	);
	assert.equal(calls, 3);
});

test('OpenRouter spend is recorded when a billed image response exists but its URL download fails', async () => {
	const originalFetch = globalThis.fetch;
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-spend-'));
	const reports: UsageReport[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.endsWith('/images')) {
			return new Response(
				JSON.stringify({ data: [{ url: 'https://cdn.example.test/render.png' }], usage: { cost: 0.04 } }),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		}
		return new Response('gone', { status: 500 });
	}) as typeof fetch;
	try {
		const config = resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			OPENROUTER_API_KEY: 'sk-or-v1-test-key',
			IMAGE_PROVIDER: 'openrouter'
		});
		const provider = createOpenRouterImageProvider(config, (report) => {
			reports.push(report);
		});
		await assert.rejects(
			provider.edit({ sourceDataUrl: 'source', prompt: 'Next beat' }),
			/Could not download rendered image \(500\)/
		);
		assert.equal(reports.length, 1);
		assert.equal(reports[0].kind, 'image');
		assert.equal(reports[0].costUsd, 0.04);
	} finally {
		globalThis.fetch = originalFetch;
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('server start fails orphaned pending renders and keeps their row inspectable', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-orphan-'));
	const ctx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir, TEXT_PROVIDER: 'mock', IMAGE_PROVIDER: 'mock' }));
	const app = createApp(ctx);
	try {
		let res = await app.request('/api/projects', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title: 'Restart story' })
		});
		const projectId = (await (res as Response).json()).project.id;
		const form = new FormData();
		form.set('image', new File([PNG_1X1], 'panel.png', { type: 'image/png' }));
		res = await app.request(`/api/projects/${projectId}/panels/upload`, { method: 'POST', body: form });
		const panelId = (await (res as Response).json()).panel.id;
		ctx.repo.insertRender({
			id: 'render_orphaned',
			panelId,
			branchIdeaId: 'idea_orphaned',
			promptUsed: 'next beat',
			createdAt: new Date().toISOString(),
			layoutTemplate: 'two-rows',
			idea: null
		});
		const tile = await ctx.storage.save(PNG_1X1, 'renders', 'partial/render_orphaned-cell-1', 'png');
		ctx.repo.setRenderPartial('render_orphaned', [tile.url], 0.25);
		assert.equal(ctx.renders.reconcilePending(), 1);
		const orphaned = ctx.repo.getRender('render_orphaned');
		assert.equal(orphaned?.status, 'failed');
		assert.match(orphaned?.error ?? '', /restarted before this render finished/);
		assert.equal(orphaned?.costUsd, 0.25);
		assert.deepEqual(ctx.repo.getRenderPartial('render_orphaned'), [tile.url]);
		assert.deepEqual(await ctx.storage.read(tile.relPath), PNG_1X1);
		assert.equal(ctx.renders.reconcilePending(), 0);
	} finally {
		ctx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('a failed multi-panel render records the partial spend on the render row and in the spend log', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-partial-'));
	const tile = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'blue' } }).png().toBuffer();
	let imageCalls = 0;
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => chunks.push(c));
		req.on('end', () => {
			if (!req.url?.endsWith('/images')) {
				res.writeHead(404);
				res.end('not found');
				return;
			}
			imageCalls += 1;
			if (imageCalls === 2) {
				res.writeHead(500, { 'content-type': 'application/json' });
				res.end(JSON.stringify({ error: { message: 'upstream failed' } }));
				return;
			}
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ data: [{ b64_json: tile.toString('base64') }], usage: { cost: 0.2 } }));
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve());
	});
	const address = server.address();
	const stubUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
	const ctx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			OPENROUTER_API_KEY: 'sk-or-v1-test-key',
			OPENROUTER_BASE_URL: stubUrl,
			TEXT_PROVIDER: 'mock',
			IMAGE_PROVIDER: 'openrouter'
		})
	);
	const app = createApp(ctx);
	try {
		let res = await app.request('/api/projects', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title: 'Partial page story' })
		});
		const projectId = (await (res as Response).json()).project.id;
		const form = new FormData();
		form.set('image', new File([PNG_1X1], 'panel.png', { type: 'image/png' }));
		res = await app.request(`/api/projects/${projectId}/panels/upload`, { method: 'POST', body: form });
		const panelId = (await (res as Response).json()).panel.id;
		res = await app.request(`/api/panels/${panelId}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		const idea = (await (res as Response).json()).ideas[0];
		res = await app.request(`/api/panels/${panelId}/render`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ideaIds: [idea.id], panelCount: 2, layoutTemplate: 'two-rows' })
		});
		assert.equal((res as Response).status, 202);
		await ctx.renders.settle();
		assert.equal(imageCalls, 2);
		res = await app.request(`/api/panels/${panelId}`);
		const detail = await (res as Response).json();
		const render = detail.renders.find((item: { branchIdeaId: string }) => item.branchIdeaId === idea.id);
		assert.equal(render.status, 'failed');
		assert.equal(render.costUsd, 0.2);
		assert.match(render.error, /500|upstream failed/);
		const spend = ctx.repo.listRecentSpendEvents(10);
		assert.equal(spend.length, 1);
		assert.equal(spend[0].costUsd, 0.2);
	} finally {
		ctx.db.close();
		server.closeAllConnections?.();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('rerendering a failed multi-panel page reuses succeeded tiles and pays only for the missing cells', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-resume-'));
	const tile = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'green' } }).png().toBuffer();
	let imageCalls = 0;
	let failedOnce = false;
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => chunks.push(c));
		req.on('end', () => {
			if (!req.url?.endsWith('/images')) {
				res.writeHead(404);
				res.end('not found');
				return;
			}
			imageCalls += 1;
			if (!failedOnce && imageCalls === 2) {
				failedOnce = true;
				res.writeHead(500, { 'content-type': 'application/json' });
				res.end(JSON.stringify({ error: { message: 'upstream failed once' } }));
				return;
			}
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ data: [{ b64_json: tile.toString('base64') }], usage: { cost: 0.25 } }));
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve());
	});
	const address = server.address();
	const stubUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
	const ctx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			OPENROUTER_API_KEY: 'sk-or-v1-test-key',
			OPENROUTER_BASE_URL: stubUrl,
			TEXT_PROVIDER: 'mock',
			IMAGE_PROVIDER: 'openrouter'
		})
	);
	const app = createApp(ctx);
	try {
		let res = await app.request('/api/projects', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title: 'Resume page story' })
		});
		const projectId = (await (res as Response).json()).project.id;
		const form = new FormData();
		form.set('image', new File([PNG_1X1], 'panel.png', { type: 'image/png' }));
		res = await app.request(`/api/projects/${projectId}/panels/upload`, { method: 'POST', body: form });
		const panelId = (await (res as Response).json()).panel.id;
		res = await app.request(`/api/panels/${panelId}/ideas`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		const idea = (await (res as Response).json()).ideas[0];
		res = await app.request(`/api/panels/${panelId}/render`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ideaIds: [idea.id], panelCount: 3, layoutTemplate: 'three-rows' })
		});
		assert.equal((res as Response).status, 202);
		await ctx.renders.settle();
		assert.equal(imageCalls, 2);

		res = await app.request(`/api/panels/${panelId}`);
		const first = (await (res as Response).json()).renders.find(
			(item: { branchIdeaId: string }) => item.branchIdeaId === idea.id
		);
		assert.equal(first.status, 'failed');
		assert.equal(first.costUsd, 0.25);
		assert.equal(first.completedPanels, 1);
		const health = await (await app.request('/api/health')).json();
		assert.deepEqual(health.imageEstimate, { meanUsd: 0.25, samples: 1 });
		assert.equal(ctx.repo.imageEstimate('unrelated-model'), null);
		const firstPartial = ctx.repo.getRenderPartial(first.id).filter(Boolean) as string[];
		assert.equal(firstPartial.length, 1);
		assert.match(firstPartial[0], /partial\/.+cell-1\.png$/);

		// Rerender resumes from the saved first tile: only cells 2 and 3 hit the provider.
		res = await app.request(`/api/renders/${first.id}/rerender`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}'
		});
		assert.equal((res as Response).status, 202);
		const retried = (await (res as Response).json()).render;
		assert.equal(ctx.repo.getRenderResumeFrom(retried.id), first.id);
		await ctx.renders.settle();
		assert.equal(imageCalls, 4);
		const done = ctx.repo.getRender(retried.id)!;
		assert.equal(done.status, 'done', done.error ?? '');
		assert.equal(done.costUsd, 0.5);
		assert.equal(done.completedPanels, 3);
		assert.equal(ctx.repo.getRender(first.id)?.completedPanels, 0);
		assert.equal(ctx.repo.getRenderPartial(retried.id).length, 0);
		await assert.rejects(fs.access(path.join(dir, firstPartial[0].slice('/files/'.length))));
		const composed = await sharp(Buffer.from(await (await app.request(done.imageUrl!)).arrayBuffer())).metadata();
		assert.ok((composed.width ?? 0) > 0 && (composed.height ?? 0) > 0);

		// Changing the prompt must not reuse the old tiles.
		res = await app.request(`/api/renders/${first.id}/rerender`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ prompt: 'A different beat entirely.' })
		});
		const changed = (await (res as Response).json()).render;
		assert.equal(ctx.repo.getRenderResumeFrom(changed.id), null);
		await ctx.renders.settle();
		assert.equal(imageCalls, 7);
	} finally {
		ctx.db.close();
		server.closeAllConnections?.();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('a failed final save keeps all paid tiles across retries until the page is durable', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-save-'));
	const ctx = createContext(resolveConfig({ HARDLYPANELS_DATA_DIR: dir, TEXT_PROVIDER: 'mock', IMAGE_PROVIDER: 'mock' }));
	const app = createApp(ctx);
	try {
		const project = await app.request('/api/projects', {
			method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Disk full' })
		});
		const form = new FormData();
		form.set('image', new File([PNG_1X1], 'panel.png', { type: 'image/png' }));
		const upload = await app.request(`/api/projects/${(await project.json()).project.id}/panels/upload`, { method: 'POST', body: form });
		const panelId = (await upload.json()).panel.id;
		const { ideas } = await ctx.ideas.generate(panelId);
		const tile = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'red' } }).png().toBuffer();
		let calls = 0;
		ctx.image.edit = async () => {
			calls++;
			return { data: tile, ext: 'png', costUsd: 0.25 };
		};
		const save = ctx.storage.save.bind(ctx.storage);
		ctx.storage.save = async (data, folder, id, ext) => {
			if (folder === 'renders' && !id.startsWith('partial/')) throw new Error('disk full');
			return save(data, folder, id, ext);
		};
		const [first] = ctx.renders.requestRenders(panelId, { ideaIds: [ideas[0].id], panelCount: 2, layoutTemplate: 'two-rows' });
		await ctx.renders.settle();
		assert.match(ctx.repo.getRender(first.id)?.error ?? '', /disk full/);
		assert.equal(ctx.repo.getRender(first.id)?.costUsd, 0.5);
		const second = ctx.renders.rerender(first.id);
		await ctx.renders.settle();
		assert.equal(ctx.repo.getRender(second.id)?.status, 'failed');
		assert.equal(ctx.repo.getRender(second.id)?.costUsd, 0);
		assert.equal(calls, 2);
		const attempts = [first, second];
		for (const attempt of attempts) assert.equal(ctx.repo.getRenderPartial(attempt.id).length, 2);

		ctx.storage.save = save;
		const last = ctx.renders.rerender(second.id);
		await ctx.renders.settle();
		const done = ctx.repo.getRender(last.id)!;
		assert.equal(done.status, 'done', done.error ?? '');
		assert.equal(done.costUsd, 0);
		assert.equal(calls, 2);
		assert.equal((await app.request(done.imageUrl!)).status, 200);
		for (const attempt of [...attempts, last]) assert.deepEqual(ctx.repo.getRenderPartial(attempt.id), []);
		assert.deepEqual(await fs.readdir(path.join(dir, 'renders', 'partial')), []);
	} finally {
		await ctx.renders.settle();
		ctx.db.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
