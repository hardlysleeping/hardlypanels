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

	// Create: shared navigation, canvas preview above the timeline, then lettering persistence.
	await page.goto(`${baseUrl}/p/${projectId}`);
	const navLabels = () =>
		page
			.locator('header nav[aria-label="Main navigation"] a')
			.evaluateAll((links) => links.map((link) => link.textContent?.trim()));
	const expectedNav = ['Stories', 'Create', 'Canvas', 'Reader', 'Spend', 'Settings'];
	assert.deepEqual(await navLabels(), expectedNav, 'every project page should expose the shared tabs');
	await page.locator('#story-canvas .branch-canvas [data-node-id]').first().waitFor();
	await page.locator('.timeline-scroll').waitFor();
	assert.ok((await page.locator('.timeline-item').count()) >= 2, 'timeline should list decision steps');
	const layout = await page.evaluate(() => ({
		canvas: document.getElementById('story-canvas')?.getBoundingClientRect().top ?? -1,
		timeline: document.querySelector('.timeline-scroll')?.getBoundingClientRect().top ?? -1
	}));
	assert.ok(
		layout.canvas >= 0 && layout.timeline > layout.canvas,
		`canvas preview should sit above the timeline (${JSON.stringify(layout)})`
	);

	await button('Lettering & layout').click();
	await page.getByRole('button', { name: /^\+ speech$/i }).click();
	const feedback = page.locator('dialog .studio [role="status"]');
	await page.locator('dialog textarea').fill('   ');
	assert.match(await feedback.innerText(), /Line 1 is empty/);
	assert.ok(await button('Save layout').isDisabled());
	await page.locator('dialog textarea').fill('Do not miss the last train!');
	assert.doesNotMatch(await feedback.innerText(), /is empty/);
	assert.ok(await button('Save layout').isEnabled());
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

	// Canvas: shared navigation, siblings, compare preview without moving canon, and restore pan/zoom.
	await page.goto(`${baseUrl}/p/${projectId}/canvas`);
	await page.locator('[data-node-id]').first().waitFor();
	assert.deepEqual(await navLabels(), expectedNav);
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

	// Reader: shared navigation, click-to-turn, path picker, three reading modes, export, and PNG rendering.
	await page.goto(`${baseUrl}/p/${projectId}/read`);
	await page.locator('.reader-page-turn').waitFor();
	assert.deepEqual(await navLabels(), expectedNav);
	const readCounter = page.locator('.reader-toolbar span[aria-live="polite"]');
	assert.match((await readCounter.textContent()) ?? '', /Page\s+1\s+of\s+2/);
	await page.locator('.reader-page-turn').click();
	await page.getByText(/Page\s+2\s+of\s+2/).waitFor();
	await page.locator('img.overlay').first().waitFor({ state: 'visible' });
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

	assert.equal(await page.locator('[data-path-id] input[type="radio"]').count(), 2, 'reader should offer both branch paths');
	const initialPathId = await page
		.locator('[data-path-id][data-path-selected="true"]')
		.getAttribute('data-path-id');
	const alternatePath = page.locator('[data-path-id][data-path-selected="false"]').first();
	await alternatePath.locator('input[type="radio"]').check();
	const selectedPathId = await page
		.locator('[data-path-id][data-path-selected="true"]')
		.getAttribute('data-path-id');
	assert.ok(selectedPathId && selectedPathId !== initialPathId, 'picking the alternate path should change the active path');
	await button('Vertical strip').click();
	await page.locator('.strip-stack').waitFor();
	assert.equal(await page.locator('.strip-panel').count(), 2, 'vertical mode should stack every panel');
	const stripGap = await page.locator('.strip-panel').evaluateAll((panels) =>
		panels.slice(1).reduce((maxGap, panel, index) => {
			const prev = panels[index].getBoundingClientRect();
			const next = panel.getBoundingClientRect();
			return Math.max(maxGap, Math.abs(next.top - prev.bottom));
		}, 0)
	);
	assert.ok(stripGap <= 1, `vertical strip panels should be stitched without a gap (got ${stripGap}px)`);
	await button('Two-page spread').click();
	await page.locator('.spread-pages').waitFor();
	assert.equal(await page.locator('.spread-page').count(), 2, 'spread mode should show two pages');
	await button('Single page').click();
	await page.locator('.reader-page-wrap').waitFor();

	// Narrow screen: canvas and lettering dialog must not overflow horizontally.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${baseUrl}/p/${projectId}/canvas`);
	await page.locator('[data-node-id]').first().waitFor();
	assert.equal(
		await page.locator('[data-path-id][data-path-selected="true"]').getAttribute('data-path-id'),
		selectedPathId,
		'canvas should stay on the path picked in the reader'
	);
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
	await page.getByRole('button', { name: /^\+ speech$/i }).click();
	await button('1 · speech').click();
	await page.locator('dialog').getByRole('button', { name: 'Preview', exact: true }).click();
	await button('Edit line 2').click();
	assert.equal(await chosen.getAttribute('aria-label'), 'Move line 2');
	assert.ok(await chosen.isVisible());
	assert.ok(await page.locator('dialog textarea').evaluate((el) => document.activeElement === el));
	await page.locator('dialog textarea').fill('On my way.');
	assert.doesNotMatch(await feedback.innerText(), /is empty/);
	assert.ok(await button('Save layout').isEnabled());
	await page.locator('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
	await page.locator('dialog').waitFor({ state: 'hidden' });
	await page.setViewportSize({ width: 1240, height: 900 });

	// Supply price history to the UI only. The actual image provider remains a mock.
	await page.route('**/api/health', async (route) => {
		const response = await route.fetch();
		const info = await response.json();
		info.providers.image = 'openrouter';
		info.imageEstimate = { meanUsd: 0.25, samples: 4 };
		await route.fulfill({ response, json: info });
	});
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
	const count = page.getByRole('slider', { name: /Panels per branch/ });
	await count.press('ArrowRight');
	await count.press('ArrowRight');
	await button('Tall left, two right').click();
	await page.getByText('1 branch × 3 panels · 3 images to generate').waitFor();
	await page.getByText('About $0.750 for images · Based on 4 recent charges for this model', { exact: true }).waitFor();
	const mockEdit = ctx.image.edit.bind(ctx.image);
	const generatedCells = [];
	let failSecond;
	const blocked = new Promise((resolve) => { failSecond = resolve; });
	ctx.image.edit = async (input) => {
		generatedCells.push(input.cell.number);
		if (generatedCells.length === 2) {
			await blocked;
			throw new Error('Simulated interruption');
		}
		return { ...await mockEdit(input), costUsd: 0.25 };
	};
	try {
		await button('Render 1 selected branch').click();
		await page.getByText('Rendering panel 2 of 3').waitFor();
		assert.equal(await page.locator('#renders progress').getAttribute('value'), '1');
	} finally {
		failSecond();
	}
	await page.getByText('1 of 3 panels saved').waitFor();
	const failed = page.locator('[data-render-status="failed"]');
	await failed.getByText('$0.250 reported for this attempt').waitFor();
	await failed.getByText(/Rerender · About \$0\.500/).waitFor();
	await button('Retry 2 missing panels').click();
	await button('Choose as previous').waitFor({ timeout: 20000 });
	assert.deepEqual(generatedCells, [1, 2, 2, 3]);
	await page.getByText('$0.500 reported for this attempt').waitFor();
	ctx.image.edit = mockEdit;
	await page.unroute('**/api/health');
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

	assert.equal((await call(`panels/${insertedId}`)).panel.layoutTemplate, 'tall-left-two');
	await button('Lettering & layout').click();
	await page.getByRole('button', { name: /^\+ speech$/i }).click();
	await page.locator('dialog textarea').fill('The last train leaves at dawn.');
	const bounds = await page.locator('dialog .handle.chosen').evaluate((el) => ({
		x: parseFloat(el.style.left), width: parseFloat(el.style.width)
	}));
	assert.ok(bounds.x + bounds.width < 48.5, 'lettering must stay inside the left panel');
	await button('Move to panel 3').click();
	assert.ok(await chosen.evaluate((el) => parseFloat(el.style.left) > 51 && parseFloat(el.style.top) > 51));
	await page.locator('dialog').getByRole('button', { name: 'Preview', exact: true }).click();
	assert.equal(await chosen.isVisible(), false);
	await button('Save layout').click();
	await page.locator('dialog').waitFor({ state: 'hidden' });

	// Phone Reader: the first speaker points at the next balloon's requested center.
	// Use an optional local JPEG for visual checks without committing private artwork.
	await page.setViewportSize({ width: 390, height: 844 });
	const { project: scene } = await call('projects', { title: 'Two speakers' });
	const art = process.env.LETTERING_JPEG;
	const imageUrl = art
		? (await ctx.storage.save(fs.readFileSync(art), 'renders', 'render_scene', 'jpg')).url
		: rootPanel.imageUrl;
	const letters = [
		{ kind: 'speech', speaker: 'Visitor', text: 'Who sent you?', size: 4, x: 24, y: 12, tx: 45, ty: 34 },
		{ kind: 'speech', speaker: 'Guard', text: 'Nobody. I came here on my own.', size: 4, x: 45, y: 34, tx: 66, ty: 49 }
	];
	const sceneLayout = { version: 1, style: 'webtoon', letters };
	const panel = ctx.repo.insertPanel({
		...rootPanel, id: 'panel_scene', projectId: scene.id, imageUrl, sourceType: 'generated',
		sceneSummary: { ...ctx.repo.getPanel(rootPanel.id).sceneSummary,
			placement: { ...sceneLayout, existing: false, avoid: [{ x: 61, y: 44, w: 12, h: 16 }] } }
	});
	ctx.repo.setCurrentPanel(scene.id, panel.id);
	await page.goto(`${baseUrl}/p/${scene.id}/read`);
	const overlay = page.locator('img.overlay').first();
	await overlay.waitFor();
	const svgUrl = await overlay.getAttribute('src');
	const boxes = await overlay.evaluate((img) => {
		const svg = new DOMParser().parseFromString(decodeURIComponent(img.src.split(',')[1]), 'image/svg+xml');
		const height = svg.documentElement.viewBox.baseVal.height;
		return Array.from(svg.querySelectorAll('rect'), (r) => ({
			x: +r.getAttribute('x') / 10, y: +r.getAttribute('y') * 100 / height,
			w: +r.getAttribute('width') / 10, h: +r.getAttribute('height') * 100 / height
		}));
	});
	assert.equal(boxes.length, 2);
	for (const box of boxes) {
		for (const { tx, ty } of letters) {
			assert.ok(tx < box.x || tx > box.x + box.w || ty < box.y || ty > box.y + box.h, 'covered speaker');
		}
	}
	// A visible tip alone is insufficient if the next balloon covers the tail.
	for (const [i, box] of boxes.entries()) {
		const other = boxes[1 - i];
		for (let step = 1; step < 20; step++) {
			const t = step / 20;
			const x = (box.x + box.w / 2) * (1 - t) + letters[i].tx * t;
			const y = (box.y + box.h / 2) * (1 - t) + letters[i].ty * t;
			assert.ok(x < other.x || x > other.x + other.w || y < other.y || y > other.y + other.h, 'tail crosses balloon');
		}
	}
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
	const [sceneDownload] = await Promise.all([page.waitForEvent('download'), button('Download comic (.png)').click()]);
	await sceneDownload.saveAs(downloadedStrip);
	const scenePng = 'data:image/png;base64,' + fs.readFileSync(downloadedStrip).toString('base64');
	const matches = await page.evaluate(async ([svg, png]) => {
		const pixels = async (url, width, height) => {
			const img = new Image();
			img.src = url;
			await img.decode();
			const canvas = document.createElement('canvas');
			canvas.width = width ?? img.naturalWidth;
			canvas.height = height ?? img.naturalHeight;
			const context = canvas.getContext('2d');
			context.drawImage(img, 0, 0, canvas.width, canvas.height);
			return context.getImageData(0, 0, canvas.width, canvas.height);
		};
		const actual = await pixels(png);
		const expected = await pixels(svg, actual.width, actual.height);
		let opaque = 0, same = 0;
		for (let i = 0; i < expected.data.length; i += 4) {
			if (expected.data[i + 3] !== 255) continue;
			opaque++;
			if ([0, 1, 2].every((c) => actual.data[i+c] === expected.data[i+c])) same++;
		}
		return same / opaque;
	}, [svgUrl, scenePng]);
	assert.ok(matches > 0.99, `Reader and export disagree on lettering pixels: ${matches}`);
	if (process.env.LETTERING_SCREENSHOT) {
		await page.locator('.reader-page-turn').screenshot({ path: process.env.LETTERING_SCREENSHOT });
	}

	// Manual edits stay fixed and must warn even if the obstructing line is drawn later.
	await call(`panels/${panel.id}/layout`, sceneLayout, 'PATCH');
	await page.reload();
	await page.getByText(/Line 1's speaker tail points into line 2/).first().waitFor({ state: 'attached' });
	await call(`panels/${panel.id}/layout`, { ...sceneLayout, letters: [] }, 'PATCH');
	await page.reload();
	await page.locator('.reader-page-turn').waitFor();
	assert.equal(await page.locator('img.overlay').count(), 0, 'silent edit must override vision');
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
