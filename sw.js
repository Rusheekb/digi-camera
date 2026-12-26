// Offline support and updates. The app is always served from this device, as one
// complete version, because files of two versions do not fit together. Whenever
// it opens, a newer version is looked for in the background. Once all of it has
// arrived, it is used from the next start on. Nothing needs a version number for
// that, but every file the app loads has to be in this list.
const SHELL = ['index.html', 'css/app.css', 'js/main.js', 'js/engine.js', 'js/shaders.js', 'js/looks.js', 'js/scene.js', 'js/reader.js',
  'js/worker.js', 'js/segment.js', 'js/faces.js', 'js/nn.js', 'js/camera.js', 'js/editor.js', 'js/roll.js', 'js/util.js', 'model/nn.wasm',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
const STATE = 'digi-state';      // which of the caches is in use, and which one is next
const MODEL = 'digi-model-2';    // filled by js/segment.js

let state = null;
async function load() { return (state ||= (await (await (await caches.open(STATE)).match('state'))?.json()) || {}); }
async function save() { await (await caches.open(STATE)).put('state', new Response(JSON.stringify(state))); }

async function get(url) {
  const res = await fetch(url, { cache: 'no-cache' });      // asks the server, but downloads only what has changed
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return { url, type: res.headers.get('content-type') || '', body: new Uint8Array(await res.arrayBuffer()) };
}
const same = (a, b) => !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

let looking = null;
const look = () => (looking ||= lookOnce().finally(() => { looking = null; }));
async function lookOnce() {
  const { now, next } = await load(), files = await Promise.all(SHELL.map(get));
  if (now) {
    const have = await caches.open(next || now), old = await Promise.all(files.map(async (f) => (await have.match(f.url))?.arrayBuffer()));
    if (files.every((f, i) => same(f.body, old[i] && new Uint8Array(old[i])))) return;
    await pause(1500);      // the server may be in the middle of an update: wait until nothing changes any more
    const again = await Promise.all(SHELL.map(get));
    if (!files.every((f, i) => same(f.body, again[i].body))) return;
  }
  const name = `digi-app-${Date.now()}`, cache = await caches.open(name);
  // "no-cache" here means: always ask this service worker. Otherwise browsers
  // take scripts of the previous version from their memory after an update.
  await Promise.all(files.map((f) => cache.put(f.url, new Response(f.body, { headers: { 'content-type': f.type, 'cache-control': 'no-cache' } }))));
  const old = state.next;
  state[state.now ? 'next' : 'now'] = name;
  await save();
  if (old) await caches.delete(old);
  if (state.next) for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage('new version');
}

self.addEventListener('install', (e) => e.waitUntil(look().then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const { now, next } = await load();      // other apps on this address have caches too: leave them alone
  for (const k of await caches.keys()) if (k.startsWith('digi-') && ![STATE, MODEL, now, next].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

async function answer(req, page) {
  const s = await load();
  if (page && s.next) {      // only here, so that a page and all its parts have the same version
    const old = s.now; s.now = s.next; delete s.next;
    await save(); await caches.delete(old);
  }
  const hit = s.now && (await (await caches.open(s.now)).match(page ? 'index.html' : req, { ignoreSearch: true }));
  return hit || fetch(req);
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url), home = new URL('./', location).pathname, path = url.pathname.slice(home.length);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(home)) return;
  const page = req.mode === 'navigate';
  if (page ? path !== '' && path !== 'index.html' : !SHELL.includes(path)) return;
  e.respondWith(answer(req, page));
  if (page) e.waitUntil(look().catch(() => {}));      // no connection: next time
});
