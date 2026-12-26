import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/env.js';
import { createContext } from '../src/context.js';
import { createApp } from '../src/app.js';
import type { SpendReport, SpendSummary } from '@hardlypanels/shared';

async function stub(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
	const server = http.createServer(handler);
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve());
	});
	const address = server.address();
	const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
	return {
		url,
		close: async () => {
			server.closeAllConnections?.();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	};
}

test('spend report reads OpenRouter key/credits usage and estimates unpriced tokens from the model catalog', async () => {
	const requests: string[] = [];
	const stubServer = await stub((req, res) => {
		requests.push(`${req.method} ${req.url} auth=${req.headers.authorization ?? ''}`);
		res.setHeader('content-type', 'application/json');
		if (req.url === '/api/v1/key') {
			res.end(
				JSON.stringify({
					data: {
						usage: 12.5,
						usage_daily: 0.42,
						usage_weekly: 3.1,
						usage_monthly: 9.9,
						limit: 50,
						limit_remaining: 37.5
					}
				})
			);
			return;
		}
		if (req.url === '/api/v1/credits') {
			res.end(JSON.stringify({ data: { total_credits: 25, total_usage: 12.5 } }));
			return;
		}
		if (req.url === '/api/v1/models') {
			res.end(
				JSON.stringify({
					data: [
						{ id: 'acme/stub-text', pricing: { prompt: '0.000001', completion: '0.000002' } },
						{ id: 'acme/stub-image', pricing: { image: '0.000001', image_output: '0.000004' } }
					]
				})
			);
			return;
		}
		res.writeHead(404);
		res.end('{}');
	});
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-spend-stub-'));
	const ctx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			OPENROUTER_API_KEY: 'sk-or-v1-stub-key',
			OPENROUTER_BASE_URL: stubServer.url,
			TEXT_PROVIDER: 'mock',
			IMAGE_PROVIDER: 'mock'
		})
	);
	const app = createApp(ctx);
	try {
		const summary = await (await app.request('/api/spend/summary')).json() as SpendSummary;
		assert.equal(summary.source, 'openrouter');
		assert.equal(summary.todayUsd, 0.42);
		assert.equal(summary.keyConfigured, true);

		const report = await (await app.request('/api/spend')).json() as SpendReport;
		assert.equal(report.providerError, undefined);
		assert.deepEqual(report.provider, {
			todayUsd: 0.42,
			weekUsd: 3.1,
			monthUsd: 9.9,
			totalUsd: 12.5,
			limitUsd: 50,
			limitRemainingUsd: 37.5,
			creditsTotalUsd: 25,
			creditsUsedUsd: 12.5
		});
		assert.ok(requests.some((line) => line === 'GET /api/v1/key auth=Bearer sk-or-v1-stub-key'));
		assert.ok(requests.some((line) => line === 'GET /api/v1/credits auth=Bearer sk-or-v1-stub-key'));

		// A provider call that reports no cost but sends tokens is priced from /models.
		await ctx.spend.record({
			kind: 'text',
			operation: 'ideas',
			provider: 'openrouter',
			model: 'acme/stub-text',
			inputTokens: 1000,
			outputTokens: 500
		});
		const after = await (await app.request('/api/spend')).json() as SpendReport;
		assert.equal(after.recent[0].costUsd, 0.002);
		assert.equal(after.recent[0].costSource, 'estimated');
		assert.equal(after.local.todayUsd, 0.002);
		assert.equal(after.local.totalUsd, 0.002);
		assert.equal(after.byModel[0].model, 'acme/stub-text');
	} finally {
		ctx.db.close();
		await stubServer.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('a rejected OpenRouter key falls back to local spend totals and reports the provider error', async () => {
	const stubServer = await stub((req, res) => {
		res.writeHead(req.url === '/api/v1/key' ? 401 : 500, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: { message: 'nope' } }));
	});
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardlypanels-spend-401-'));
	const ctx = createContext(
		resolveConfig({
			HARDLYPANELS_DATA_DIR: dir,
			OPENROUTER_API_KEY: 'sk-or-v1-bad-key',
			OPENROUTER_BASE_URL: stubServer.url,
			TEXT_PROVIDER: 'mock',
			IMAGE_PROVIDER: 'mock'
		})
	);
	const app = createApp(ctx);
	try {
		await ctx.spend.record({
			kind: 'image',
			operation: 'render',
			provider: 'openrouter',
			model: 'acme/image',
			costUsd: 0.25
		});
		const summary = await (await app.request('/api/spend/summary')).json() as SpendSummary;
		assert.equal(summary.source, 'local');
		assert.equal(summary.todayUsd, 0.25);
		assert.equal(summary.keyConfigured, true);

		const report = await (await app.request('/api/spend')).json() as SpendReport;
		assert.equal(report.provider, null);
		assert.equal(report.providerError, 'OpenRouter rejected the API key (401)');
		assert.equal(report.local.todayUsd, 0.25);
		assert.equal(report.recent[0].costSource, 'provider');
	} finally {
		ctx.db.close();
		await stubServer.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
