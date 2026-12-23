// Network first, so a new deployment shows up at once; the cache is for offline use.
const CACHE = 'cosine-shell-v1';
const SHELL = ['/', '/app.css', '/manifest.webmanifest', '/icons/192.png', '/icons/icon.svg',
  '/js/main.js', '/js/views.js', '/js/dig.js', '/js/deck.js', '/js/ui.js', '/js/api.js', '/js/store.js', '/js/player.js', '/js/export.js', '/js/util.js', '/js/icons.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : url.pathname;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)));
    }
    return res;
  }).catch(async () => (await caches.match(key)) ?? Response.error()));
});
