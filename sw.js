// Lets the ride start with no signal once it has been opened one time.
// Every file is answered from the saved copy. A new version is downloaded as one complete set, beside
// the old one, and only then takes over, so old and new files never mix. It shows the next time the
// app is opened. build.py writes the version below from the files' contents; do not edit it by hand.
const CACHE = 'infinite-slide-bd21d4408b';
const CORE = ['./', 'index.html', 'shader.js', 'audio.js', 'main.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-512.png', 'a2hs/add-to-homescreen.min.css', 'a2hs/add-to-homescreen.min.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('infinite-slide-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const saved = await cache.match(req, { ignoreSearch: true });
    if (saved) return saved;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  }));
});
