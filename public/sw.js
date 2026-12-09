// Minimal service worker: makes Dramadar installable (PWA + share target) and
// serves the app shell offline. API calls are never cached here.
const CACHE = 'dramadar-v8';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/i18n.js', '/flags.js', '/ocr.js', '/logo.svg', '/manifest.webmanifest',
  '/core/pipeline.mjs', '/core/extract.mjs', '/core/search.mjs', '/core/lang.mjs', '/core/text.mjs', '/core/platform.mjs', '/core/alternates.mjs'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first (fresh deploys), cache fallback (offline).
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(url.pathname, copy));
        }
        return res;
      })
      .catch(() => caches.match(url.pathname === '/' || url.search ? '/' : url.pathname).then((r) => r || caches.match('/'))),
  );
});
