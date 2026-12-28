// What happens when things go wrong: impatient taps, a GPU that goes away, full
// storage, a connection that stalls. No photo may get lost without a word.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { boot, sample } from './boot.mjs';

const app = await boot();
const only = process.argv[2];      // part of a name: run just those
const tests = [];
const test = (name, run) => { if (!only || name.includes(only)) tests.push([name, run]); };
const camera = (page) => page.waitForFunction(() => window.digi.views.camera.active && window.digi.views.camera.scene, null, { timeout: 20000 });
const shots = (page, n, ms = 30000) => page.waitForFunction((n) => window.digi.roll.photos.length === n && !window.digi.views.camera.busy, n, { timeout: ms });
const toastText = (page) => page.textContent('#toast');

// Mean brightness of a photo in the roll: a black one is a lost one.
const brightness = (page, i = 0) => page.evaluate(async (i) => {
  const bmp = await createImageBitmap(window.digi.roll.photos[i].blob), c = new OffscreenCanvas(32, 32), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, 32, 32); const d = g.getImageData(0, 0, 32, 32).data;
  let s = 0; for (let k = 0; k < d.length; k += 4) s += (d[k] + d[k + 1] + d[k + 2]) / 3; return s / (d.length / 4);
}, i);

// Remember every camera track that was ever handed out, and open slowly.
const watchCamera = (page) => page.addInitScript(() => {
  window.tracks = [];
  const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    await new Promise((r) => setTimeout(r, window.slow || 0));
    const s = await open(c); s.asked = c.video?.facingMode; window.tracks.push(...s.getTracks()); window.last = s; return s;
  };
});
const live = (page) => page.evaluate(() => window.tracks.filter((t) => t.readyState === 'live').length);

// What browsers do after half a minute without requests.
const stopWorker = async (page) => {
  const c = await app.browser.newBrowserCDPSession(), { targetInfos } = await c.send('Target.getTargets');
  for (const t of targetInfos) if (t.type === 'service_worker') await c.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
  await c.detach(); await page.waitForTimeout(400);
};

test('the shutter stays where it is while a photo is taken', async () => {
  const { page, ctx } = await app.open(); await camera(page);
  const at = () => page.locator('#camShutter').evaluate((b) => { const r = b.getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round); });
  const before = await at();
  const during = await page.evaluate(() => { document.querySelector('#camShutter').click(); const r = document.querySelector('#camShutter').getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round); });
  assert.deepEqual(during, before);
  await shots(page, 1);
  await ctx.close();
});

test('flipping again while the camera opens', async () => {
  const { page, ctx } = await app.open({ before: watchCamera }); await camera(page);
  await page.evaluate(() => { window.slow = 300; });
  for (let i = 0; i < 2; i++) { await page.click('#camFlip'); await page.waitForTimeout(60); }
  await page.waitForTimeout(900); await camera(page);
  const [facing, asked] = await page.evaluate(() => [window.digi.views.camera.facing, window.last.asked]);
  assert.equal(facing, 'environment'); assert.equal(asked, facing, 'the camera that is open should be the one that was asked for');
  assert.equal(await live(page), 1, 'one camera should be on');
  await ctx.close();
});

test('leaving while the camera opens, and coming back', async () => {
  const { page, ctx } = await app.open({ before: watchCamera }); await camera(page);
  await page.evaluate(() => { window.slow = 300; });
  await page.click('#camFlip'); await page.click('[data-tab=roll]');
  await page.waitForTimeout(700);
  assert.equal(await live(page), 0, 'no camera should be on behind the roll');
  await page.click('[data-tab=camera]'); await page.waitForTimeout(100); await page.click('[data-tab=roll]'); await page.waitForTimeout(50); await page.click('[data-tab=camera]');
  await page.waitForTimeout(500); await camera(page);
  assert.equal(await live(page), 1);
  // The same with the whole page: another app comes to the front.
  const away = (on) => page.evaluate((on) => { Object.defineProperty(document, 'hidden', { get: () => on, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, on);
  await page.click('#camFlip'); await away(true); await page.waitForTimeout(700);
  assert.equal(await live(page), 0, 'no camera should be on in the background');
  await away(false); await page.waitForTimeout(400); await camera(page);
  assert.equal(await live(page), 1);
  await ctx.close();
});

test('leaving right after the shutter keeps the shot', async () => {
  const { page, ctx, errors } = await app.open({ before: watchCamera }); await camera(page);
  await page.click('#camShutter'); await page.click('[data-tab=convert]');
  await shots(page, 1);
  assert.ok(await brightness(page) > 10, 'the shot should not be black');
  assert.equal(await live(page), 0, 'the camera should be off afterwards');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a camera that is taken away says so', async () => {
  const { page, ctx } = await app.open({ before: watchCamera }); await camera(page);
  await page.evaluate(() => { const [t] = window.tracks; t.stop(); t.dispatchEvent(new Event('ended')); });
  await page.waitForSelector('#camNotice:not([hidden])');
  await page.click('#camRetry'); await camera(page);
  assert.ok(await page.isHidden('#camNotice'));
  await ctx.close();
});

// The GPU goes away in the middle of a save and comes back a moment later.
const loseGpu = (page, back) => page.evaluate((back) => {
  const e = window.digi.engine, x = e.gl.getExtension('WEBGL_lose_context'), upload = e.setSource;
  e.setSource = function (...a) { e.setSource = upload; upload.apply(e, a); x.loseContext(); if (back) setTimeout(() => x.restoreContext(), back); };
}, back);

test('a GPU that goes away does not give a black photo', async () => {
  const { page, ctx } = await app.open(); await camera(page);
  await page.click('[data-tab=convert]');
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene && window.digi.engine.source, null, { timeout: 30000 });
  await loseGpu(page, 600);
  await page.click('#edSave'); await shots(page, 1);
  assert.ok(await brightness(page) > 20, 'the photo should be there');
  await page.waitForFunction(() => window.digi.engine.source === window.digi.views.convert.item.preview, null, { timeout: 5000 });
  await loseGpu(page, 0);
  await page.click('#edSave');
  await page.waitForFunction(() => /went wrong/.test(document.querySelector('#toast').textContent), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.digi.roll.photos.length), 1, 'nothing should be stored without a GPU');
  await ctx.close();
});

test('the preview survives a save that runs behind it', async () => {
  const { page, ctx } = await app.open(); await camera(page);
  await page.click('[data-tab=convert]');
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 30000 });
  await page.click('[data-tab=camera]'); await camera(page);
  await page.click('#camShutter'); await page.click('[data-tab=convert]');
  await shots(page, 1);
  await page.click('#edLooks button:text-is("Night")'); await page.waitForTimeout(400);
  const mean = await page.evaluate(() => { const c = document.querySelector('#edCanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); });
  assert.ok(mean > 10, 'the preview should not turn black');
  await ctx.close();
});

test('one bad photo does not stop the others', async () => {
  const { page, ctx } = await app.open({ path: '#convert' });
  const file = await sample(page);
  await page.setInputFiles('#edFile', [0, 1, 2].map((i) => ({ ...file, name: `${i}.jpg` })));
  await page.waitForFunction(() => window.digi.views.convert.items.length === 3 && window.digi.views.convert.items.every((it) => it.scene), null, { timeout: 40000 });
  await page.evaluate(() => { const it = window.digi.views.convert.items[1]; window.good = it.file; it.file = new Blob(['not a photo']); });
  await page.click('#edSave'); await shots(page, 2); await page.waitForSelector('#busy', { state: 'hidden' });
  assert.match(await toastText(page), /2 photos saved.*1 photo couldn't be developed/);
  await page.evaluate(() => { window.digi.views.convert.items[1].file = window.good; });
  await page.click('#edSave'); await shots(page, 3); await page.waitForSelector('#busy', { state: 'hidden' });
  assert.equal(await page.evaluate(() => window.digi.roll.photos.length), 3, 'only the missing one should be saved again');
  // Edited after saving: new photos join these instead of replacing them.
  await page.click('#edStamp'); await page.setInputFiles('#edFile', [file]);
  await page.waitForFunction(() => window.digi.views.convert.items.length === 4, null, { timeout: 10000 });
  await ctx.close();
});

test('files dropped during a save are turned down', async () => {
  const { page, ctx } = await app.open({ path: '#convert' });
  const file = await sample(page);
  await page.setInputFiles('#edFile', [file]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 30000 });
  await page.evaluate(() => { const v = window.digi.views.convert; v.save(); v.addFiles([v.item.file]); });
  assert.match(await toastText(page), /Still saving/);
  await shots(page, 1);
  assert.equal(await page.evaluate(() => window.digi.views.convert.items.length), 1);
  await page.evaluate(() => window.digi.views.convert.addFiles([new File(['x'], 'notes.txt', { type: 'text/plain' })]));
  assert.match(await toastText(page), /aren't photos/);
  await page.evaluate(() => window.digi.views.convert.addFiles([new File(['x'], 'IMG_1.HEIC', { type: 'image/heic' })]));
  assert.match(await toastText(page), /HEIC/);
  await ctx.close();
});

test('storage that closes is opened again, and full storage is reported', async () => {
  const { page, ctx } = await app.open(); await camera(page);
  await page.evaluate(() => window.digi.roll.store.db.close());
  await page.click('#camShutter'); await shots(page, 1);
  assert.equal(await page.evaluate(() => typeof window.digi.roll.photos[0].id), 'number', 'the photo should be in the database');
  await page.evaluate(() => { window.digi.roll.store.tx = () => Promise.reject(new DOMException('full', 'QuotaExceededError')); });
  await page.click('#camShutter'); await shots(page, 2);
  assert.match(await toastText(page), /Storage is full/);
  assert.equal(await page.evaluate(() => window.digi.roll.photos[0].temp), 'full');
  await page.click('[data-tab=roll]'); await page.click('#rollGrid button.temp');
  assert.match(await page.textContent('#viewerInfo'), /NOT STORED/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'viewerClose', 'the keyboard should be in the viewer');
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(() => document.activeElement.matches('#rollGrid button') && !document.querySelector('#app').inert), 'and back in the roll afterwards');
  await ctx.close();
});

test('a download that stalls does not hold up the photo', async () => {
  let go; const wait = new Promise((r) => { go = r; });
  const { page, ctx } = await app.open({ before: (page, ctx) => ctx.route('**/model/people.bin', async (route) => { await wait; await route.continue().catch(() => {}); }) });
  await page.waitForFunction(() => window.digi.views.camera.active);
  await page.click('#camShutter'); await shots(page, 1);
  assert.match(await toastText(page), /Still loading/);
  await page.click('[data-tab=convert]');
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.digi.views.convert.item.scene.people), false);
  go();
  await page.waitForFunction(() => window.digi.views.convert.item.scene.people, null, { timeout: 20000 });      // read again, now with people
  await ctx.close();
});

test('a download that fails is tried again, and the photo on the screen gets its flash', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/people.bin', (route) => (n++ < 3 ? route.abort() : route.continue())) });
  await page.waitForFunction(() => window.digi.reader.state === 'failed');
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.digi.views.convert.item.scene.people), false);
  for (let i = 0; i < 150 && n < 3; i++) await page.waitForTimeout(100);
  assert.equal(n, 3, 'once at the start, once for the photo, and once by itself');
  await page.waitForFunction(() => window.digi.reader.state === 'failed');
  await page.evaluate(() => dispatchEvent(new Event('online')));      // back on the net: no need to wait for the next try
  await page.waitForFunction(() => window.digi.views.convert.item.scene.people, null, { timeout: 12000 });
  await ctx.close();
});

test('a file that is still on its way is not downloaded twice', async () => {
  let n = 0, big = 0, go; const wait = new Promise((r) => { go = r; });
  const { page, ctx } = await app.open({ path: '#convert', before: async (page, ctx) => {
    await ctx.route('**/model/find.bin', (route) => { if (n++) { go(); route.continue(); } else route.abort(); });
    await ctx.route('**/model/people.bin', async (route) => { big++; await wait; await page.waitForTimeout(1000); await route.continue(); });
  } });
  await page.waitForFunction(() => window.digi.reader.state === 'failed');
  await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 20000 });
  assert.deepEqual([n, big], [2, 1], 'only the file that failed is asked for again');
  await ctx.close();
});

// Sends a file bit by bit, over about the given time. Returns its address.
const slowly = async (file, ms, bytes = 0) => {
  const data = bytes ? Buffer.alloc(bytes) : await readFile(new URL(`../${file}`, import.meta.url)), part = Math.ceil(data.length / 10);
  const server = createServer(async (req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length }); for (let i = 0; i < data.length && !res.destroyed; i += part) { res.write(data.subarray(i, i + part)); await new Promise((r) => setTimeout(r, ms / 10)); } res.end(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); server.unref();
  return `http://127.0.0.1:${server.address().port}/`;
};

test('a photo waits for a second download when data is coming in', async () => {
  let n = 0; const url = await slowly('model/people.bin', 4000);
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/people.bin', (route) => (n++ ? route.continue({ url }) : route.abort())) });
  await page.waitForFunction(() => window.digi.reader.state === 'failed');
  assert.equal(await page.evaluate(() => window.digi.reader.soon()), true, 'the flash is worth some seconds');
  await ctx.close();
});

test('a file of the wrong size is not downloaded to find out', async () => {
  let at = 0; const url = await slowly('', 6000, 5e6);
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/people.bin', (route) => { at ||= Date.now(); route.continue({ url }); }) });
  await page.waitForFunction(() => window.digi.reader.state === 'failed'); const took = Date.now() - at;
  assert.ok(took < 4000, `it took ${took} ms to notice`);
  await ctx.close();
});

test('when the connection is back, earlier failures do not count', async () => {
  await Promise.all(['js/worker.js', 'model/people.bin'].map(async (file) => {
    let back = false, n = 0;
    const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route(`**/${file}`, (route) => (back && n++ > 0 ? route.continue() : route.abort())) });
    await page.waitForFunction(() => window.digi.reader.state === 'failed');
    await page.setInputFiles('#edFile', [await sample(page)]);
    await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 15000 });
    await page.evaluate(() => { const r = window.digi.reader; clearTimeout(r.timer); r.timer = 0; r.missed = r.tries = 4; });      // some minutes later: it has given up
    back = true; await page.evaluate(() => dispatchEvent(new Event('online')));      // and the first download after that breaks off as well
    await page.waitForFunction(() => window.digi.views.convert.item.scene.people, null, { timeout: 15000 }).catch(() => assert.fail(`${file}: no flash although the connection is back`));
    await ctx.close();
  }));
});

test('a worker that does not load is tried again', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/js/worker.js', (route) => (n++ < 1 ? route.abort() : route.continue())) });
  await page.waitForFunction(() => window.digi.reader.state === 'failed', null, { timeout: 10000 });
  await page.evaluate(() => { const r = window.digi.reader; clearTimeout(r.timer); r.timer = 0; r.missed = 4; r.tries = 3; });      // it no longer tries by itself: a new photo is a reason to
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene?.people, null, { timeout: 30000 });
  await ctx.close();
});

test('a worker that hangs while it loads holds up neither the viewfinder nor a photo', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ before: (page, ctx) => ctx.route('**/js/worker.js', (route) => (n++ ? route.continue() : null)) });
  await camera(page);
  const read = await page.evaluate(async () => {      // the editor empties old previews to save memory, also while this waits
    const c = Object.assign(document.createElement('canvas'), { width: 600, height: 400 }), wait = window.digi.reader.read(c, 600, 400).then((s) => s.w > 0, (e) => e.message);
    c.width = c.height = 0; return wait;
  });
  assert.equal(read, true, 'a picture that is emptied while the worker hangs is still read');
  await page.click('#camShutter'); await shots(page, 1);
  assert.ok(await brightness(page) > 5, 'the photo is not black');
  await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 40000 });      // given up and started again
  await ctx.close();
});

test('quick taps are read once, with the last one', async () => {
  const { page, ctx } = await app.open({ path: '#convert' });
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 30000 });
  const n = await page.evaluate(async () => {
    const v = window.digi.views.convert, it = v.item, r = window.digi.reader, read = r.read.bind(r); let n = 0;
    r.read = (...a) => { n++; return read(...a); };
    for (let i = 0; i < 6; i++) { it.aim = { x: 0.3 + i * 0.05, y: 0.8 }; v.read(it); }
    await it.ready; return n;
  });
  assert.ok(n <= 2, `read ${n} times for 6 taps`);
  await ctx.close();
});

test('a big batch, a tap and a late people finder do not get in each other\'s way', async () => {
  let go; const wait = new Promise((r) => { go = r; });
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/people.bin', async (route) => { await wait; await route.continue().catch(() => {}); }) });
  await page.waitForTimeout(8300);      // longer than the app waits for the people finder
  const file = await sample(page), n = 9;
  await page.setInputFiles('#edFile', Array.from({ length: n }, (_, i) => ({ ...file, name: `${i}.jpg` })));
  await page.waitForFunction((n) => window.digi.views.convert.items.length === n, n);
  await page.click(`#edStrip button:nth-child(${n - 1})`);
  await page.waitForFunction((i) => window.digi.views.convert.items[i].scene, n - 2, { timeout: 20000 });
  go();
  await page.waitForFunction(() => window.digi.views.convert.items.every((it) => it.scene?.people), null, { timeout: 60000 });
  await page.click('#edSave'); await shots(page, n, 150000);
  await page.waitForSelector('#busy', { state: 'hidden' });
  await ctx.close();
});

test('the whole photo fits in the viewer on any screen', async () => {
  const { page, ctx } = await app.open({ path: '#roll' });
  for (const [w, h] of [[1200, 1600], [1600, 1200], [500, 2000]]) await page.evaluate(async ([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').fillRect(0, 0, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg')); await window.digi.roll.add({ blob, thumb: blob, w, h, name: 'IMG_0001.JPG', look: 'g7x', from: 'convert' });
  }, [w, h]);
  for (const [vw, vh] of [[390, 780], [320, 480], [568, 320], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width: vw, height: vh });
    for (let i = 0; i < 3; i++) {
      await page.evaluate((i) => window.digi.roll.open(window.digi.roll.photos[i]), i);
      await page.waitForFunction(() => { const i = document.querySelector('#viewerImg'); return i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().width > 0; });
      const { box, top, bottom, shape, real } = await page.evaluate(() => {
        const img = document.querySelector('#viewerImg'), r = img.getBoundingClientRect(), y = (s) => document.querySelector(s).getBoundingClientRect();
        return { box: [r.left, r.top, r.right, r.bottom], top: y('.viewer-top').bottom, bottom: y('.viewer .actions').top, shape: r.width / r.height, real: img.naturalWidth / img.naturalHeight };
      });
      assert.ok(box[0] >= 0 && box[2] <= vw && box[1] >= top - 1 && box[3] <= bottom + 1, `${vw}x${vh}, photo ${i}: ${box.map(Math.round)} between ${Math.round(top)} and ${Math.round(bottom)}`);
      assert.ok(Math.abs(shape / real - 1) < 0.03, `${vw}x${vh}, photo ${i} is stretched`);
      await page.click('#viewerClose');
    }
  }
  await ctx.close();
});

test('an update arrives whole or not at all', async () => {
  const { createServer } = await import('node:http'), { readFile } = await import('node:fs/promises'), { join, extname } = await import('node:path'), { root } = await import('./boot.mjs');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.bin': 'application/octet-stream' };
  // The new version renames something that two files share: any mixture breaks.
  let version = 1, broken = null, down = false;
  const change = (path, body) => (version === 1 ? body : path === 'js/util.js' || path === 'js/main.js' || path === 'js/camera.js' || path === 'js/editor.js' || path === 'js/roll.js' ? String(body).replaceAll('toast', 'toastTwo').replaceAll("'#toastTwo'", "'#toast'") : path === 'index.html' ? String(body).replace('<title>', `<title>V${version} `) : body);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname.replace(/^\/app\//, '') || 'index.html';
    if (down || path === broken) { req.socket.destroy(); return; }
    try { const body = await readFile(join(root, path)); res.writeHead(200, { 'content-type': types[extname(path)] || 'text/plain', 'cache-control': 'max-age=600' }); res.end(change(path, body)); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, r)); const url = `http://localhost:${server.address().port}/app/#roll`;
  const ctx = await app.browser.newContext(), page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const start = async (go) => { await go(); await page.waitForFunction(() => window.digi, null, { timeout: 20000 }); return page.title(); };
  const stored = () => page.evaluate(async () => (await (await (await caches.open('digi-state')).match('state'))?.json()) || {});
  const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (f(await stored())) return; await page.waitForTimeout(100); } assert.fail(what); };
  await start(() => page.goto(url)); await until((s) => s.now, 'the app should be stored');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(() => navigator.serviceWorker.controller);
  version = 2; broken = 'js/util.js';      // half of the new version cannot be had
  assert.doesNotMatch(await start(() => page.reload()), /V2/); await page.waitForTimeout(3000);
  assert.ok(!(await stored()).next, 'half a version should not be kept');
  broken = null;
  assert.doesNotMatch(await start(() => page.reload()), /V2/, 'the old version goes on while the new one is fetched');
  await page.keyboard.press('Shift');      // the app is being used: no surprises now
  await until((s) => s.next, 'the new version should be stored'); await page.waitForTimeout(500);
  assert.doesNotMatch(await page.title(), /V2/, 'an app in use should not start again');
  assert.match(await start(() => page.reload()), /V2/);
  version = 3; await start(() => page.reload());      // nothing done yet: the new version starts by itself
  await page.waitForFunction(() => /V3/.test(document.title) && window.digi, null, { timeout: 15000 });
  // A new version waits, the browser has stopped the service worker, and there is no connection.
  await page.keyboard.press('Shift'); version = 4; await start(() => page.reload()); await page.keyboard.press('Shift');
  await until((s) => s.next, 'the fourth version should be stored'); await page.waitForTimeout(500);
  down = true;
  for (let i = 0; i < 2; i++) { await stopWorker(page); assert.match(await start(() => page.reload()), /V4/, 'opens without a connection'); }
  assert.ok(!(await stored()).next); assert.equal((await page.evaluate(() => caches.keys())).filter((k) => /^digi-app/.test(k)).length, 1);
  assert.deepEqual(errors, [], 'no mixture of versions');
  await ctx.close(); server.close();
});

test('full storage locks nobody out, not even with an update waiting', async () => {
  const { page, ctx, errors } = await app.open({ path: '#roll' }), cdp = await ctx.newCDPSession(page);
  const stored = () => page.evaluate(async () => ({ ...(await (await (await caches.open('digi-state')).match('state'))?.json()), all: (await caches.keys()).filter((k) => /^digi-app/.test(k)) }));
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 20000 });
  const { now } = await stored(), next = 'digi-app-1';      // a second version, ready to be used
  await page.evaluate(async ([now, next]) => {
    const from = await caches.open(now), to = await caches.open(next); for (const r of await from.keys()) await to.put(r, await from.match(r));
    await (await caches.open('digi-state')).put('state', new Response(JSON.stringify({ now, next })));
  }, [now, next]);
  const { usage } = await page.evaluate(() => navigator.storage.estimate());
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(app.url).origin, quotaSize: Math.max(1, usage - 1000) });
  for (let i = 0; i < 2; i++) { await stopWorker(page); await page.reload(); await page.waitForFunction(() => window.digi, null, { timeout: 15000 }); }
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(app.url).origin });
  await stopWorker(page); await page.reload(); await page.waitForFunction(() => window.digi, null, { timeout: 15000 });
  assert.equal((await stored()).now, next, 'with room again, the update is used'); assert.deepEqual((await stored()).all, [next]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a network that is damaged or from another version is fetched again', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ path: '#roll', before: (page, ctx) => ctx.route('**/model/find.bin', async (route) => { const res = await route.fetch(), body = await res.body(); await route.fulfill({ response: res, body: n++ ? body : body.subarray(0, body.length - 64) }); }) });
  const sizes = () => page.evaluate(async () => { const c = await caches.open('digi-model-2'), out = {}; for (const r of await c.keys()) out[r.url.split('/').pop()] = (await (await c.match(r)).arrayBuffer()).byteLength; return out; });
  await page.waitForFunction(() => window.digi.reader.more === 1, null, { timeout: 20000 }); await page.waitForTimeout(300);
  const right = await sizes(); assert.equal(right['find.bin'], 222100); assert.equal(Object.keys(right).length, 4);
  await page.evaluate(async () => { const c = await caches.open('digi-model-2'), r = (await c.keys()).find((r) => /people/.test(r.url)); await c.put(r, new Response(new Uint8Array(1000))); });
  await page.reload(); await page.waitForFunction(() => window.digi?.reader.more === 1, null, { timeout: 20000 }); await page.waitForTimeout(300);
  assert.deepEqual(await sizes(), right);
  await ctx.close();
});

test('the second look comes when it can: nothing waits for it for long, and it is made up for', async () => {
  let go; const wait = new Promise((r) => { go = r; }); let asked = 0;
  const { page, ctx, errors } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/shape.bin', async (route) => { asked++; await wait; await route.continue().catch(() => {}); }) });
  await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 20000 });
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene, null, { timeout: 20000 });
  assert.ok(await page.evaluate(() => { const c = document.querySelector('#edCanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 404) s += d[i]; return s > 0; }), 'the first look is on the screen at once');
  const t = Date.now(); await page.click('#edSave'); await shots(page, 1, 60000);
  assert.ok(Date.now() - t < 35000, `saving took ${Date.now() - t} ms`); assert.ok(await brightness(page) > 5);
  assert.equal(await page.evaluate(() => window.digi.views.convert.item.scene.calm?.who), undefined, 'saved without the second look');
  go(); await page.waitForFunction(() => window.digi.reader.more === 1, null, { timeout: 40000 });
  await page.waitForFunction(() => { const { calm } = window.digi.views.convert.item.scene; return calm?.on && calm.who; }, null, { timeout: 40000 });      // without a tap
  assert.ok(asked <= 2, 'given up when nothing comes, and tried again'); assert.deepEqual(errors, []);
  await ctx.close();
});

test('a download for the second look that fails is tried again, at the latest with the next photo', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/model/shape.bin', (route) => (n++ ? route.continue() : route.abort())) });
  await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 20000 }); await page.waitForTimeout(500);
  assert.equal(n, 1); assert.ok(await page.evaluate(() => window.digi.reader.more < 1));
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene?.calm?.who !== undefined, null, { timeout: 40000 });
  assert.equal(n, 2);
  await ctx.close();
});

// The last one: it stops the server.
test('works offline and on a connection that hangs, next to other apps', async () => {
  const { page, ctx } = await app.open({ path: '#roll' });
  await page.evaluate(() => caches.open('someone-elses'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await (await caches.open((await caches.keys()).find((k) => /^digi-app/.test(k)))).keys()).length > 15, null, { timeout: 15000 });
  await page.waitForFunction(() => window.digi.reader.more === 1, null, { timeout: 20000 });
  await page.waitForTimeout(500);
  assert.ok((await page.evaluate(() => caches.keys())).includes('someone-elses'), 'caches of other apps stay');
  app.server.kill('SIGSTOP');      // accepts connections, never answers
  const t = Date.now();
  await page.reload({ waitUntil: 'commit', timeout: 20000 });
  await page.waitForFunction(() => window.digi?.reader.state === 'ready', null, { timeout: 20000 });
  assert.ok(Date.now() - t < 12000, `took ${Date.now() - t} ms`);
  app.server.kill('SIGKILL');      // no connection at all
  await page.waitForTimeout(300);
  await page.reload({ timeout: 20000 });
  await page.waitForFunction(() => window.digi?.reader.more === 1, null, { timeout: 20000 });
  await ctx.close();
});

let failed = 0;
for (const [name, run] of tests) {
  const t = Date.now();
  try { await run(); console.log(`ok      ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) { failed++; console.log(`FAILED  ${name}\n${e.stack}`); for (const c of app.browser.contexts()) await c.close(); }
}
await app.close();
console.log(failed ? `${failed} of ${tests.length} failed` : 'robustness test passed');
process.exit(failed ? 1 : 0);
