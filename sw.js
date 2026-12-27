// Lets the ride start with no signal once it has been opened one time.
// Every file is answered from the saved copy straight away and refreshed in the background,
// so an update shows up the next time the app is opened.
const CACHE = 'infinite-slide-v1';
const CORE = ['./', 'index.html', 'shader.js', 'audio.js', 'main.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-512.png', 'a2hs/add-to-homescreen.min.css', 'a2hs/add-to-homescreen.min.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const saved = await cache.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; });
    if (saved) { fresh.catch(() => {}); return saved; }
    return fresh;
  }));
});
