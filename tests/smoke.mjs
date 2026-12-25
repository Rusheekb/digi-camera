// End-to-end smoke test: boots the app in headless Chromium with a fake
// camera, takes a photo, converts a photo, and checks the roll.
//   npm test                      (screenshots land in tests/out/)
//   SAMPLE=/path/to/photo.jpg npm test   to convert a real photo instead of the synthetic one
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'out');
const port = 5300 + Math.floor(Math.random() * 400);
const url = `http://localhost:${port}/`;
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, [join(root, 'server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
if (process.env.FAKE_VIDEO) args.push(`--use-file-for-fake-video-capture=${process.env.FAKE_VIDEO}`);
const browser = await chromium.launch({ args });
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: Number(process.env.DPR || 1), hasTouch: false, acceptDownloads: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.DEBUG) page.on('console', (m) => console.log('[page]', m.type(), m.text()));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);

  // Mean brightness and spread of a canvas, to tell "rendered" from "blank".
  const stats = (sel) => page.evaluate((sel) => {
    const c = document.querySelector(sel), w = c.width, h = c.height;
    const d = c.getContext('2d').getImageData(0, 0, w, h).data;
    let sum = 0, sq = 0, n = 0;
    for (let i = 0; i < d.length; i += 4 * 37) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += v; sq += v * v; n++; }
    const mean = sum / n;
    return { w, h, mean, sd: Math.sqrt(sq / n - mean * mean) };
  }, sel);
  const rollCount = () => page.evaluate(() => window.digi.roll.photos.length);

  // ── camera
  await page.waitForFunction(() => window.digi?.views.camera.active, null, { timeout: 15000 });
  await page.waitForTimeout(900);
  const cam = await stats('#camCanvas');
  assert.ok(cam.w > 100 && cam.sd > 2, `viewfinder should show a picture (${JSON.stringify(cam)})`);
  await page.screenshot({ path: join(out, '1-camera.png') });
  await page.click('#camShutter');
  await page.waitForFunction(() => window.digi.roll.photos.length === 1, null, { timeout: 20000 });
  const shot = await page.evaluate(() => { const p = window.digi.roll.photos[0]; return { w: p.w, h: p.h, size: p.blob.size, type: p.blob.type, name: p.name }; });
  assert.equal(shot.type, 'image/jpeg');
  assert.ok(shot.size > 5000 && shot.w > 300, `captured photo looks wrong: ${JSON.stringify(shot)}`);
  for (const look of ['Coast', 'Y2K']) { await page.click(`#camLooks button:text-is("${look}")`); await page.waitForTimeout(250); }
  await page.click('#camAspect'); await page.click('#camZooms button:nth-child(2)'); await page.click('#camStamp');
  await page.waitForTimeout(400);
  await page.click('#camShutter');
  await page.waitForFunction(() => window.digi.roll.photos.length === 2, null, { timeout: 20000 });
  await page.screenshot({ path: join(out, '2-camera-y2k.png') });

  // ── convert
  await page.click('.tabs button[data-tab="convert"]');
  await page.screenshot({ path: join(out, '3-convert-empty.png') });
  let file;
  if (process.env.SAMPLE) {
    file = { name: 'sample.jpg', mimeType: 'image/jpeg', buffer: await readFile(process.env.SAMPLE) };
  } else {
    const b64 = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
      const g = c.getContext('2d');
      const sky = g.createLinearGradient(0, 0, 0, 1600); sky.addColorStop(0, '#4d6fa8'); sky.addColorStop(1, '#2b2b33');
      g.fillStyle = sky; g.fillRect(0, 0, 1200, 1600);
      g.fillStyle = '#c98e6f'; g.beginPath(); g.ellipse(600, 640, 230, 300, 0, 0, 7); g.fill();
      g.fillStyle = '#31466b'; g.fillRect(300, 980, 600, 620);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(980, 220, 40, 0, 7); g.fill();
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    });
    file = { name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
  }
  await page.setInputFiles('#edFile', [file]);
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(500);
  const flashLook = await stats('#edCanvas');
  assert.ok(flashLook.sd > 2, 'editor preview should show the photo');
  await page.screenshot({ path: join(out, '4-convert-flash.png') });

  // "Strength" at zero must change the picture (i.e. the look really is applied).
  await page.$eval('#edRange', (r) => { r.value = 0; r.dispatchEvent(new Event('input')); });
  await page.waitForTimeout(250);
  const plain = await stats('#edCanvas');
  assert.ok(Math.abs(plain.mean - flashLook.mean) > 0.5 || Math.abs(plain.sd - flashLook.sd) > 0.5, 'the look should visibly change the photo');
  await page.click('#edReset');
  for (const look of ['Sun', 'Coast', 'Golden', 'Dream', 'Night']) {
    await page.click(`#edLooks button:text-is("${look}")`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, `5-convert-${look.toLowerCase()}.png`) });
  }
  await page.click('#edLooks button:text-is("Flash")');
  await page.click('#edAspect');   // 4:3
  await page.waitForTimeout(250);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#edSave')]);
  assert.match(dl.suggestedFilename(), /^IMG_\d{4}\.JPG$/);
  await dl.saveAs(join(out, 'converted.jpg'));
  assert.equal(await rollCount(), 3);
  const conv = await page.evaluate(() => { const p = window.digi.roll.photos[0]; return { w: p.w, h: p.h, from: p.from }; });
  assert.equal(conv.from, 'convert');
  const ratio = Math.max(conv.w, conv.h) / Math.min(conv.w, conv.h);
  assert.ok(Math.abs(ratio - 4 / 3) < 0.01, `4:3 crop expected, got ${conv.w}x${conv.h}`);

  // ── roll
  await page.click('.tabs button[data-tab="roll"]');
  await page.waitForSelector('#rollGrid button');
  assert.equal(await page.locator('#rollGrid button').count(), 3);
  await page.screenshot({ path: join(out, '6-roll.png') });
  await page.click('#rollGrid button:first-child');
  await page.waitForSelector('#viewer:not([hidden])');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, '7-viewer.png') });
  page.once('dialog', (d) => d.accept());
  await page.click('#viewerDelete');
  await page.waitForFunction(() => window.digi.roll.photos.length === 2);

  // Photos survive a reload (IndexedDB).
  await page.reload();
  await page.waitForFunction(() => window.digi?.roll.photos.length === 2, null, { timeout: 15000 });

  assert.deepEqual(errors, [], 'no console errors');
  console.log('smoke test passed');
} catch (e) {
  failed = true;
  console.error(e);
  const page = browser.contexts()[0]?.pages()[0];
  if (page) {
    await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
    console.error('page state:', await page.evaluate(() => ({ notice: document.querySelector('#camNoticeTitle')?.textContent, tab: window.digi?.tab, body: document.body.innerText.slice(0, 200) })).catch(() => null));
  }
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
