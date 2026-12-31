// Offline support and updates. The app is always served from this device, as one
// complete version, because files of two versions do not fit together. Whenever
// it opens, a newer version is looked for in the background. Once all of it has
// arrived, it is used from the next start on. Nothing needs a version number for
// that, but every file the app loads has to be in this list.
const SHELL = ['index.html', 'css/app.css', 'js/main.js', 'js/engine.js', 'js/shaders.js', 'js/looks.js', 'js/edit.js', 'js/scene.js', 'js/reader.js',
  'js/worker.js', 'js/segment.js', 'js/faces.js', 'js/maths.js', 'js/nn.js',
  'js/camera.js', 'js/editor.js', 'js/roll.js', 'js/util.js', 'model/nn.wasm',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
const STATE = 'digi-state';      // which of the caches is in use, and which one is next
const MODEL = 'digi-model-2';    // filled and checked by js/segment.js

let state = null, reading = null;
async function load() {      // one reading for all who ask at the same time: a second one would put an old state back
  if (!state) await (reading ||= caches.open(STATE).then((c) => c.match('state')).then((r) => r?.json()).then((s) => { state = s || {}; }).finally(() => { reading = null; }));
  return state;
}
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
  const name = `digi-app-${Date.now()}`, as = state.now ? 'next' : 'now', old = state.next;
  // "no-cache" here means: always ask this service worker. Otherwise browsers
  // take scripts of the previous version from their memory after an update.
  try {
    const cache = await caches.open(name);
    await Promise.all(files.map((f) => cache.put(f.url, new Response(f.body, { headers: { 'content-type': f.type, 'cache-control': 'no-cache' } }))));
    state[as] = name;
    await save();
  } catch (e) {      // storage is full: leave nothing behind
    if (state[as] === name) delete state[as];
    if (old && old !== state.now) state.next = old;
    await caches.delete(name);
    throw e;
  }
  if (old && old !== state.now) await caches.delete(old);
  if (state.next) for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage('new version');
}

self.addEventListener('install', (e) => e.waitUntil(look().then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const { now, next } = await load();      // other apps on this address have caches too: leave them alone
  for (const k of await caches.keys()) if (k.startsWith('digi-') && ![STATE, MODEL, now, next].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

async function answer(req, page) {
  await load();
  if (page && state.next) {      // only here, so that a page and all its parts have the same version
    const was = state; state = { now: was.next };
    try { await save(); await caches.delete(was.now); } catch { state = was; }      // storage is full: the version that works goes on
  }
  const hit = state.now && (await (await caches.open(state.now)).match(page ? 'index.html' : req, { ignoreSearch: true }));
  return hit || fetch(req);
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url), home = new URL('./', location).pathname, path = url.pathname.slice(home.length);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(home)) return;
  const page = req.mode === 'navigate';
  if (page ? path !== '' && path !== 'index.html' : !SHELL.includes(path) && !path.startsWith('js/')) return;      // js: an earlier version may still be in use, with files that this one no longer has
  e.respondWith(answer(req, page));
  if (page) e.waitUntil(look().catch(() => {}));      // no connection: next time
});
