import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Isolated browser regression check. Requires a prior `npm run build` and a
// local Playwright install (set PLAYWRIGHT_PATH or use the machine fallback).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const rootRequire = createRequire(path.join(root, 'package.json'));
const apiRequire = createRequire(path.join(root, 'apps', 'api', 'package.json'));
let chromium;
for (const candidate of [
	process.env.PLAYWRIGHT_PATH,
	'playwright',
	path.join(root, '..', 'ada-bot', 'node_modules', 'playwright')
].filter(Boolean)) {
	try {
		({ chromium } = rootRequire(candidate));
		break;
	} catch {
		/* try the next candidate */
	}
}
if (!chromium) {
	throw new Error('Playwright is not installed. Install it or set PLAYWRIGHT_PATH to the playwright package.');
}

const { serve } = apiRequire('@hono/node-server');
const { createApp } = await import(pathToFileURL(path.join(root, 'apps/api/dist/app.js')).href);
const { createContext } = await import(pathToFileURL(path.join(root, 'apps/api/dist/context.js')).href);
const { resolveConfig } = await import(pathToFileURL(path.join(root, 'apps/api/dist/env.js')).href);

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'hardlypanels-browser-'));
const ctx = createContext(
	resolveConfig({
		HARDLYPANELS_DATA_DIR: dataDir,
		TEXT_PROVIDER: 'mock',
		IMAGE_PROVIDER: 'mock'
	})
);
const app = createApp(ctx);
const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function call(route, data, method) {
	const res = await fetch(`${baseUrl}/api/${route}`, {
		method: method ?? (data ? 'POST' : 'GET'),
		headers: data && !(data instanceof FormData) ? { 'content-type': 'application/json' } : undefined,
		body: data ? (data instanceof FormData ? data : JSON.stringify(data)) : undefined
	});
	if (!res.ok) throw new Error(`${route} answered ${res.status}: ${await res.text()}`);
	return res.json();
}

function parseTransform(style) {
	const match = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(style ?? '');
	assert.ok(match, `unexpected canvas transform: ${style}`);
	return match.slice(1).map(Number);
}

let browser;
let page;
const pageErrors = [];
let downloadedStrip = '';
try {
	// Fixture: one root upload with two rendered sibling children.
	const { project } = await call('projects', { title: 'Browser regression story' });
	const projectId = project.id;
	const form = new FormData();
	form.append(
		'image',
		new Blob([fs.readFileSync(path.join(root, 'apps/web/static/icons/icon-512.png'))], {
			type: 'image/png'
		}),
		'start.png'
	);
	const { panel: rootPanel } = await call(`projects/${projectId}/panels/upload`, form);
	const { ideas } = await call(`panels/${rootPanel.id}/ideas`, {});
	assert.ok(ideas.length >= 2, 'mock ideas should include at least two branches');
	const { renders } = await call(`panels/${rootPanel.id}/render`, {
		ideaIds: ideas.slice(0, 2).map((idea) => idea.id)
	});
	await ctx.renders.settle();
	const siblings = [];
	for (const render of renders) {
		const selected = await call(`renders/${render.id}/select`, {});
		siblings.push(selected.panel);
	}
	const firstSibling = siblings[0];
	const currentSibling = siblings[1];
	const tree0 = await call(`projects/${projectId}/tree`);
	assert.equal(tree0.roots.length, 1);
	assert.equal(tree0.roots[0].children.length, 2);
	assert.equal(tree0.currentPanelId, currentSibling.id);

	browser = await chromium.launch({ headless: true });
	page = await browser.newPage({
		viewport: { width: 1240, height: 900 },
		serviceWorkers: 'block'
	});
	page.setDefaultTimeout(8000);
	page.on('pageerror', (error) => pageErrors.push(error.message));

	const button = (name) => page.getByRole('button', { name, exact: true });

	// Create: drag a speech balloon, save, reload, and confirm the manual box survives.
	await page.goto(`${baseUrl}/p/${projectId}`);
	await button('Lettering & layout').click();
	await page.getByRole('button', { name: /^\+ speech$/i }).click();
	await page.locator('dialog textarea').fill('Do not miss the last train!');
	await page.locator('dialog select').selectOption('classic');
	const chosen = page.locator('dialog .handle.chosen');
	await chosen.waitFor({ state: 'visible' });
	const box = await chosen.boundingBox();
	assert.ok(box, 'draggable balloon handle should have a box');
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 55);
	await page.mouse.up();
	const boxBeforeSave = await chosen.evaluate((el) => ({
		left: parseFloat(el.style.left),
		top: parseFloat(el.style.top)
	}));
	await button('Save layout').click();
	await page.locator('dialog').waitFor({ state: 'hidden' });

	const saved = (await call(`panels/${currentSibling.id}`)).panel;
	assert.equal(saved.layout?.style, 'classic');
	assert.equal(saved.layout?.letters.length, 1);
	assert.equal(saved.layout?.letters[0].text, 'Do not miss the last train!');
	assert.ok(saved.layout.letters[0].x > 31, `drag should move the saved line (got x=${saved.layout.letters[0].x})`);

	await page.reload();
	await button('Lettering & layout').click();
	await page.locator('dialog .handle.chosen').waitFor({ state: 'visible' });
	const boxAfterReload = await page
		.locator('dialog .handle.chosen')
		.evaluate((el) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top) }));
	assert.ok(Math.abs(boxAfterReload.left - boxBeforeSave.left) < 0.5, 'manual x survived reload');
	assert.ok(Math.abs(boxAfterReload.top - boxBeforeSave.top) < 0.5, 'manual y survived reload');
	await page.locator('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
	await page.locator('dialog').waitFor({ state: 'hidden' });

	// Canvas: siblings, compare preview without moving canon, and restore pan/zoom.
	await page.goto(`${baseUrl}/p/${projectId}/canvas`);
	await page.locator('[data-node-id]').first().waitFor();
	assert.equal(await page.locator('[data-node-id]').count(), 3);
	assert.ok((await page.locator('.edge-layer path').count()) >= 2, 'canvas should draw the branch edges');

	await button('Pin to compare').click();
	await page.locator(`[data-node-id="${rootPanel.id}"]`).click();
	assert.equal(await page.locator('aside figure').count(), 2);
	assert.equal((await call(`projects/${projectId}`)).currentPanelId, currentSibling.id);

	const initialTransform = await page.locator('.world').getAttribute('style');
	await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
	const zoomedTransform = await page.locator('.world').getAttribute('style');
	assert.notEqual(zoomedTransform, initialTransform, 'zoom should change the canvas transform');

	await button('List').click();
	await button('Map').click();
	await page.locator('.viewport').waitFor();
	const restoredInline = parseTransform(await page.locator('.world').getAttribute('style'));
	assert.deepEqual(restoredInline, parseTransform(zoomedTransform));

	await page.reload();
	await page.locator('.viewport').waitFor();
	const restoredAfterReload = parseTransform(await page.locator('.world').getAttribute('style'));
	assert.deepEqual(restoredAfterReload, parseTransform(zoomedTransform));

	// Reader: export the path and check the PNG dimensions and rendered lettering pixels.
	await page.goto(`${baseUrl}/p/${projectId}/read`);
	await page.locator('img.overlay').first().waitFor();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button('Download comic (.png)').click()
	]);
	downloadedStrip = path.join(dataDir, 'strip.png');
	await download.saveAs(downloadedStrip);
	const pngBase64 = fs.readFileSync(downloadedStrip).toString('base64');
	const png = await page.evaluate(async (url) => {
		const img = new Image();
		img.src = url;
		await img.decode();
		const canvas = document.createElement('canvas');
		canvas.width = img.naturalWidth;
		canvas.height = img.naturalHeight;
		const context = canvas.getContext('2d');
		context.drawImage(img, 0, 0);
		const startY = Math.floor(canvas.height / 2);
		const data = context.getImageData(0, startY, canvas.width, canvas.height - startY).data;
		let white = 0;
		for (let i = 0; i < data.length; i += 4) {
			if (data[i] > 250 && data[i + 1] > 250 && data[i + 2] > 250) white++;
		}
		// Classic-style lettering also paints a white outer frame.
		const frame = context.getImageData(3, startY + Math.floor(canvas.height / 4), 1, 1).data;
		return { width: canvas.width, height: canvas.height, white, frame: [...frame] };
	}, `data:image/png;base64,${pngBase64}`);
	assert.equal(png.width, 1200);
	assert.equal(png.height, 2400);
	assert.ok(png.white > 1000, `expected white lettering pixels in the exported strip (got ${png.white})`);
	assert.ok(
		png.frame[0] > 230 && png.frame[1] > 230 && png.frame[2] > 230,
		`expected the classic white frame in the export (got rgb(${png.frame.slice(0, 3)}))`
	);

	// Narrow screen: canvas and lettering dialog must not overflow horizontally.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${baseUrl}/p/${projectId}/canvas`);
	await page.locator('[data-node-id]').first().waitFor();
	assert.ok(
		(await page.evaluate(() => document.documentElement.scrollWidth)) <= 390,
		'narrow canvas overflows horizontally'
	);
	await page.goto(`${baseUrl}/p/${projectId}`);
	await button('Lettering & layout').click();
	await page.locator('dialog .handle.chosen').waitFor({ state: 'visible' });
	assert.ok(
		(await page.evaluate(() => document.documentElement.scrollWidth)) <= 390,
		'narrow lettering editor overflows horizontally'
	);
	await page.locator('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
	await page.locator('dialog').waitFor({ state: 'hidden' });
	await page.setViewportSize({ width: 1240, height: 900 });

	// Insert before from the canvas: generate, render, choose, and verify the splice.
	await page.goto(`${baseUrl}/p/${projectId}/canvas`);
	await page.locator('[data-node-id]').first().waitFor();
	await page.locator(`[data-node-id="${rootPanel.id}"]`).click();
	await button('Insert before').click();
	await page.waitForURL(/direction=before/);
	await page.getByRole('heading', { name: 'Previous-panel ideas' }).waitFor();
	await button('Generate previous options').click();
	const selectIdea = page.locator('#ideas .idea-card button', { hasText: 'Select for render' }).first();
	await selectIdea.waitFor();
	await selectIdea.click();
	await button('Render 1 selected branch').click();
	await button('Choose as previous').waitFor({ timeout: 20000 });
	await button('Choose as previous').click();
	await page.getByText('Previous panel created and placed before the current one.').waitFor();

	const treeAfter = await call(`projects/${projectId}/tree`);
	const insertedId = treeAfter.currentPanelId;
	assert.ok(insertedId && insertedId !== currentSibling.id && insertedId !== rootPanel.id);
	assert.ok(
		treeAfter.links.some(
			(link) => link.fromPanelId === insertedId && link.toPanelId === rootPanel.id && link.canonical
		),
		'inserted panel should lead canonically into the previous first panel'
	);
	assert.ok(
		treeAfter.links.some(
			(link) =>
				link.fromPanelId === rootPanel.id && link.toPanelId === currentSibling.id && link.canonical
		),
		'the existing canonical chain should remain after the splice'
	);

	assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
	console.log(
		`Browser regression passed: siblings=${firstSibling.id},${currentSibling.id} png=${png.width}x${png.height} white=${png.white}`
	);
} finally {
	await browser?.close();
	server.close();
	ctx.db.close();
	await rm(dataDir, { recursive: true, force: true });
}
