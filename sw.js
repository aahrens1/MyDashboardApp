// Keeps the app itself available offline. Your notes are stored separately by the app.
const CACHE = 'dashboard-shell';
const FILES = ['./', 'styles.css', 'manifest.webmanifest', 'js/app.js', 'js/sync.js', 'js/md.js', 'js/storage.js', 'js/sample.js',
  'vendor/marked.js', 'vendor/purify.js', 'vendor/diff3.js', 'icons/icon-192.png',
  ...['literata-latin-wght-normal', 'literata-latin-wght-italic', 'literata-latin-ext-wght-normal', 'literata-latin-ext-wght-italic',
    'schibsted-grotesk-latin-wght-normal', 'schibsted-grotesk-latin-ext-wght-normal'].map(f => `fonts/${f}.woff2`)];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(async r => { if (r.ok) await cache.put(e.request, r.clone()); return r; });
    if (!saved) return fresh;
    // On a slow connection, show the saved copy after two seconds.
    return Promise.race([fresh.catch(() => saved), new Promise(r => setTimeout(r, 2000, saved))]);
  })());
});
