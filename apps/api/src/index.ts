import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { resolveConfig } from './env.js';
import { createContext } from './context.js';
import { createApp } from './app.js';
import { safeErrorMessage } from './utils/errors.js';

// Load .env files from the repo root or apps/api (Node's built-in loader, no dotenv dependency).
const ROOT_DIR = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
for (const envPath of [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, 'apps', 'api', '.env')]) {
	if (!fs.existsSync(envPath)) continue;
	try {
		process.loadEnvFile(envPath);
	} catch (err) {
		console.warn(`[hardlypanels] could not read ${envPath}: ${safeErrorMessage(err)}`);
	}
}

const config = resolveConfig(process.env);
const ctx = createContext(config);
const orphaned = ctx.renders.reconcilePending();
if (orphaned) console.warn(`[hardlypanels] marked ${orphaned} interrupted render${orphaned === 1 ? '' : 's'} as failed`);
const app = createApp(ctx);

const server = serve(
	{ fetch: app.fetch, port: config.port, hostname: config.host },
	(info) => {
		const url = `http://${config.host}:${info.port}`;
		console.log(`HardlyPanels API listening on ${url}`);
		console.log(`  web app:   ${url}`);
		console.log(`  data dir:  ${config.dataDir}`);
		console.log(`  providers: text=${config.textProvider} image=${config.imageProvider}`);
		if (config.textProvider === 'mock' || config.imageProvider === 'mock') {
			console.log('  (demo mode: unset providers use built-in mock analysis / storyboard renders)');
		}
	}
);

let shuttingDown = false;
function shutdown(signal: string): void {
	if (shuttingDown) return;
	shuttingDown = true;
	console.log(`\n${signal} received, shutting down`);
	void ctx.renders
		.settle()
		.catch(() => undefined)
		.finally(() => {
			server.close(() => {
				try {
					ctx.db.close();
				} catch {
					/* already closed */
				}
				process.exit(0);
			});
		});
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
	console.error('[hardlypanels] unhandled rejection:', safeErrorMessage(reason));
});
