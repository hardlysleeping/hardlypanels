import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { PAGE_LAYOUT_TEMPLATES, findTemplate } from '@hardlypanels/shared';
import type { ImageEditInput, ImageProvider } from '../src/ai/image.js';
import { PROVIDER_RATIOS, nearestRatio, renderPage } from '../src/services/pageComposition.js';

const uploads: Array<[string, number]> = [
	['16:9', 16 / 9],
	['1:1', 1],
	['9:16', 9 / 16],
	['4:3', 4 / 3],
	['3:4', 3 / 4]
];

function retention(cellRatio: number, chosenRatio: number): number {
	return Math.min(cellRatio / chosenRatio, chosenRatio / cellRatio);
}

test('every built-in layout keeps at least 65% of a generated standard-ratio upload for typical page shapes', () => {
	for (const [name, uploadRatio] of uploads) {
		for (const template of PAGE_LAYOUT_TEMPLATES.filter((t) => t.count > 1)) {
			for (const cell of template.cells) {
				const cellRatio = (cell.w / cell.h) * uploadRatio;
				const chosen = nearestRatio(cellRatio);
				assert.ok(
					retention(cellRatio, PROVIDER_RATIOS[chosen]) >= 0.65,
					`${name} + ${template.id}: cell ratio ${cellRatio.toFixed(2)} -> ${chosen} keeps only ${(
						retention(cellRatio, PROVIDER_RATIOS[chosen]) * 100
					).toFixed(0)}%`
				);
			}
		}
	}
});

test('a wide strip layout on a landscape upload requests the provider strip ratio instead of 16:9', async () => {
	const original = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'black' } }).png().toBuffer();
	const requested: string[] = [];
	const provider: ImageProvider = {
		name: 'openrouter',
		async edit(input) {
			requested.push(input.aspectRatio ?? '');
			const [rw, rh] = input.aspectRatio!.split(':').map(Number);
			const data = await sharp({
				create: { width: rw * 50, height: rh * 50, channels: 3, background: 'red' }
			}).png().toBuffer();
			return { data, ext: 'png', costUsd: 0 };
		}
	};
	// four-rows on a 16:9 upload makes cells around 7.6:1.
	const result = await renderPage(provider, { sourceDataUrl: 'source', prompt: 'The chase.' }, findTemplate('four-rows')!, original);
	assert.deepEqual(requested, ['8:1', '8:1', '8:1', '8:1']);
	const { width, height } = await sharp(result.data).metadata();
	assert.deepEqual([width, height], [2048, 1152]);
});

test('a generated tile already at the requested cell shape is cropped by at most the ratio gap the prompt anticipates', async () => {
	const original = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'white' } }).png().toBuffer();
	// Draw a horizontal midline in the generated tile: even after cover-cropping a
	// 4:1 strip into the 3.77:1 cell, the centre band must remain visible.
	const provider: ImageProvider = {
		name: 'openrouter',
		async edit(input) {
			const [rw, rh] = input.aspectRatio!.split(':').map(Number);
			const w = rw * 60;
			const h = rh * 60;
			const data = await sharp({ create: { width: w, height: h, channels: 3, background: 'blue' } })
				.composite([{ input: await sharp({ create: { width: w, height: 2, channels: 3, background: 'lime' } }).png().toBuffer(), top: Math.floor(h / 2) - 1, left: 0 }])
				.png().toBuffer();
			return { data, ext: 'png', costUsd: 0 };
		}
	};
	const result = await renderPage(provider, { sourceDataUrl: 'source', prompt: 'Two beats.' }, findTemplate('two-rows')!, original);
	const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
	const row = Math.floor(info.height / 2);
	const at = (x: number, y: number) => {
		const i = (y * info.width + x) * info.channels;
		return [data[i], data[i + 1], data[i + 2]];
	};
	// The centre row of the page is the white gutter between the two cells.
	assert.deepEqual(at(10, row), [255, 255, 255]);
	// The tile's vertical midpoint lands at the middle of the first cell (y≈279) and survives as green.
	assert.ok(at(1024, 279)[1] > at(1024, 279)[2], 'expected the green centre line to survive the crop');
	assert.ok(at(1024, 260)[2] > at(1024, 260)[1], 'expected blue above the centre line');
});

test('a rotated upload (EXIF orientation) keeps its displayed width/height for the composed page', async () => {
	// Stored 160x90 with orientation 6 (rotate 90° CW): displayed as 90x160, so the page is portrait.
	const original = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'black' } })
		.withMetadata({ orientation: 6 })
		.jpeg()
		.toBuffer();
	const tile = await sharp({ create: { width: 60, height: 60, channels: 3, background: 'red' } }).png().toBuffer();
	const provider: ImageProvider = {
		name: 'openrouter',
		async edit() {
			return { data: tile, ext: 'png', costUsd: 0 };
		}
	};
	const result = await renderPage(provider, { sourceDataUrl: 'source', prompt: 'The fall.' }, findTemplate('grid')!, original);
	const { width, height } = await sharp(result.data).metadata();
	assert.deepEqual([width, height], [1152, 2048]);
});

test('before-direction pages render the same original-ratio page as after pages', async () => {
	const original = await sharp({ create: { width: 120, height: 160, channels: 3, background: 'black' } }).png().toBuffer();
	const tile = await sharp({ create: { width: 60, height: 60, channels: 3, background: 'green' } }).png().toBuffer();
	const prompts: string[] = [];
	const provider: ImageProvider = {
		name: 'openrouter',
		async edit(input) {
			prompts.push(input.prompt);
			return { data: tile, ext: 'png', costUsd: 0 };
		}
	};
	const result = await renderPage(
		provider,
		{ sourceDataUrl: 'source', prompt: 'Enter the room.', direction: 'before' },
		findTemplate('wide-top-split')!,
		original
	);
	const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
	// 120x160 scaled to max 2048 gives a 1536x2048 portrait page.
	assert.deepEqual([info.width, info.height], [1536, 2048]);
	assert.equal(prompts.length, 3);
	assert.match(prompts[0], /ends immediately before image one/);
	assert.match(prompts[1], /ends immediately before image one/);
});
