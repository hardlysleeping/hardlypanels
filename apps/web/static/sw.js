/* HardlyPanels service worker: caches the app shell so the PWA opens offline.
   API calls and generated files always go to the network. */
const CACHE = 'hardlypanels-shell-v4';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg'];

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(SHELL))
			.catch(() => undefined)
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/')) return;

	event.respondWith(
		caches.match(req).then((hit) => {
			if (hit) return hit;
			return fetch(req)
				.then((res) => {
					if (res.ok && (url.pathname.startsWith('/_app/') || url.pathname === '/' || url.pathname === '/manifest.webmanifest')) {
						const copy = res.clone();
						void caches.open(CACHE).then((cache) => cache.put(req, copy));
					}
					return res;
				})
				.catch(() => (req.mode === 'navigate' ? caches.match('/') : undefined));
		})
	);
});
