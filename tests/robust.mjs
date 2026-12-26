// What happens when things go wrong: impatient taps, a GPU that goes away, full
// storage, a connection that stalls. No photo may get lost without a word.
import assert from 'node:assert/strict';
import { boot, sample } from './boot.mjs';

const app = await boot();
const only = process.argv[2];      // part of a name: run just those
const tests = [];
const test = (name, run) => { if (!only || name.includes(only)) tests.push([name, run]); };
const camera = (page) => page.waitForFunction(() => window.digi.views.camera.active && window.digi.views.camera.scene, null, { timeout: 20000 });
const shots = (page, n) => page.waitForFunction((n) => window.digi.roll.photos.length === n && !window.digi.views.camera.busy, n, { timeout: 30000 });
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

test('a worker that does not load is tried again', async () => {
  let n = 0;
  const { page, ctx } = await app.open({ path: '#convert', before: (page, ctx) => ctx.route('**/js/worker.js', (route) => (n++ < 1 ? route.abort() : route.continue())) });
  await page.waitForFunction(() => window.digi.reader.state === 'failed', null, { timeout: 10000 });
  await page.setInputFiles('#edFile', [await sample(page)]);
  await page.waitForFunction(() => window.digi.views.convert.item?.scene?.people, null, { timeout: 30000 });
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

test('works offline and on a connection that hangs, next to other apps', async () => {
  const { page, ctx } = await app.open({ path: '#roll' });
  await page.evaluate(() => caches.open('someone-elses'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await (await caches.open((await caches.keys()).find((k) => /^digi-v/.test(k)))).keys()).length > 15, null, { timeout: 15000 });
  await page.waitForFunction(() => window.digi.reader.state === 'ready', null, { timeout: 20000 });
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
  await page.waitForFunction(() => window.digi?.reader.state === 'ready', null, { timeout: 20000 });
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
