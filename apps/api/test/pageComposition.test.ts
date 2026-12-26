import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { findTemplate } from '@hardlypanels/shared';
import type { ImageEditInput, ImageProvider } from '../src/ai/image.js';
import { renderPage } from '../src/services/pageComposition.js';

test('a four-panel page advances in order, carries the last image and sums provider costs', async () => {
	const original = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'black' } }).png().toBuffer();
	const calls: ImageEditInput[] = [];
	const provider: ImageProvider = {
		name: 'openrouter',
		async edit(input) {
			calls.push(input);
			return { data: original, ext: 'png', costUsd: 0.125 };
		}
	};
	const input = { sourceDataUrl: 'source', prompt: 'A train pulls away.' };
	const result = await renderPage(provider, input, findTemplate('grid')!, original);
	assert.equal(result.costUsd, 0.5);
	assert.equal(calls.length, 4);
	assert.equal(calls[0].referenceDataUrl, undefined);
	for (const [i, call] of calls.entries()) {
		assert.match(call.prompt, new RegExp(`panel ${i + 1} of 4`));
		assert.equal(call.sourceDataUrl, 'source');
		assert.equal(call.aspectRatio, '16:9');
		if (i) assert.match(call.referenceDataUrl!, /^data:image\/png;base64,/);
	}
	const { width, height } = await sharp(result.data).metadata();
	assert.deepEqual([width, height], [2048, 1152]);
});

test('a custom reference stays attached and a failed image stops the sequence', async () => {
	const original = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'black' } }).png().toBuffer();
	let calls = 0;
	const provider: ImageProvider = {
		name: 'local',
		async edit(input) {
			assert.equal(input.referenceDataUrl, 'custom');
			if (++calls === 2) throw new Error('Image server unavailable');
			return { data: original, ext: 'png', costUsd: 0 };
		}
	};
	await assert.rejects(renderPage(provider, {
		sourceDataUrl: 'source', prompt: 'Open the door.', referenceDataUrl: 'custom'
	}, findTemplate('three-rows')!, original), /Image server unavailable/);
	assert.equal(calls, 2);
});
