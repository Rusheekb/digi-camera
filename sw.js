// Offline support. The network comes first, so updates show up at once. The
// cache holds one complete version of the app, stored in one go when this file
// is installed, and answers when the network does not. Raise CACHE with every
// release, so that the new version is stored.
const CACHE = 'digi-v4';
const MODEL = 'digi-model-1';   // filled by js/segment.js: big, and it never changes under the same name
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js', 'js/engine.js', 'js/shaders.js', 'js/looks.js', 'js/scene.js',
  'js/reader.js', 'js/worker.js', 'js/segment.js', 'js/nn.js', 'js/camera.js', 'js/editor.js', 'js/roll.js', 'js/util.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

let offline = 0;      // until then, everything comes from the cache

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {      // other apps on this address have caches too: leave them alone
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('digi-') && k !== CACHE && k !== MODEL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function answer(req, page) {
  const cache = await caches.open(CACHE);
  const hit = (await cache.match(req, { ignoreSearch: true })) || (page && (await cache.match('index.html')));
  if (hit && !page && Date.now() < offline) return hit;
  // Past the browser's own cache, which may hold a mix of old and new files.
  const fresh = fetch(page ? req.url : req, { cache: 'no-cache', redirect: page ? 'manual' : 'follow' });
  if (!hit) return fresh;
  const late = new Promise((done) => setTimeout(done, page ? 3000 : 10000));
  const res = await Promise.race([fresh, late]).catch(() => null);
  if (res && res.status < 500) return res;
  if (page) offline = Date.now() + 30000;      // parts of two versions do not fit together: take the rest from the cache as well
  return hit;
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/model/')) return;
  e.respondWith(answer(req, req.mode === 'navigate'));
});
