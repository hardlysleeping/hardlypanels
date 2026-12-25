import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Single-page app output: the Hono API serves apps/web/build in production.
			adapter: adapter({ fallback: 'index.html' })
		})
	],
	server: {
		port: 5183,
		proxy: {
			'/api': 'http://127.0.0.1:8787',
			'/files': 'http://127.0.0.1:8787'
		}
	}
});
