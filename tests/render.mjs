// Renders pictures whose result can be told in advance: no light, no change; no
// steps, no blots, no jumps. Uses the app's own engine in a browser.
import assert from 'node:assert/strict';
import { boot } from './boot.mjs';

const app = await boot();
let failed = false;
try {
  const { page, errors } = await app.open({ path: '#convert' });
  await page.evaluate(async () => {
    const [{ analyse, CLASSES }, { lookParams }, { Engine }] = await Promise.all(['scene', 'looks', 'engine'].map((f) => import(`/js/${f}.js`)));
    const engine = new Engine();
    // draw(x, y) in 0..1 gives a colour; classes(x, y) says what is there: 0 background, 1 hair, 2 body, 3 face, 4 clothes, or a mixture [[class, share], ...].
    window.shoot = async (draw, classes, look, over = {}, { w = 300, h = 400, place = null } = {}) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'), im = g.createImageData(w, h), data = new Uint8Array(w * h * CLASSES);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, u = (x + 0.5) / w, v = (y + 0.5) / h; draw(u, v).forEach((k, j) => { im.data[i * 4 + j] = Math.round(k); }); im.data[i * 4 + 3] = 255;
        const k = classes(u, v); for (const [n, share] of Array.isArray(k) ? k : [[k, 1]]) data[i * CLASSES + n] = 255 * share;
      }
      g.putImageData(im, 0, 0);
      const scene = analyse(im.data, w, h, { seg: { w, h, data, box: { x: 0, y: 0, w: 1, h: 1 } }, place });
      const out = await engine.develop(c, w, h, scene, { ...lookParams(look), ...over, seed: 1 }, w, h, {});
      return { before: im.data, after: out.getContext('2d').getImageData(0, 0, w, h).data, w, h, lift: engine.plan.lift };
    };
    const face = (u, v) => ((u - 0.5) / 0.16) ** 2 + ((v - 0.34) / 0.17) ** 2 < 1;
    window.person = (u, v) => (face(u, v) ? 3 : ((u - 0.5) / 0.21) ** 2 + ((v - 0.29) / 0.20) ** 2 < 1 ? 1 : v > 0.52 && Math.abs(u - 0.5) < 0.3 ? 4 : 0);
    window.lum = (d, i) => (d[i * 4] * 0.25 + d[i * 4 + 1] * 0.65 + d[i * 4 + 2] * 0.10);
  });

  // Strength 0 is the photo itself.
  const still = await page.evaluate(async () => {
    const colours = [[90, 110, 150], [40, 30, 28], [190, 140, 115], [190, 140, 115], [235, 235, 235]];
    let worst = 0;
    for (const look of ['g7x', 'night', 'sunset', 'day', 'soft', 'clean']) {
      const r = await shoot((u, v) => colours[person(u, v)].map((c) => c * (0.7 + 0.3 * u)), person, look, { strength: 0 }); let sum = 0;
      for (let i = 0; i < r.after.length; i++) if (i % 4 < 3) sum += Math.abs(r.after[i] - r.before[i]);
      worst = Math.max(worst, sum / (r.w * r.h * 3));
    }
    return worst;
  });
  assert.ok(still < 1.2, `at strength 0 the photo changes by ${still.toFixed(2)} of 255`);

  // Dark hair in much light: a strand that was brighter than its neighbour stays
  // brighter. Every 24 pixels the hair goes from black to brown.
  const order = await page.evaluate(async () => {
    const res = [];
    for (const [look, flash] of [['g7x', 0.6], ['g7x', 1], ['g7x', 1.6], ['night', 1.6], ['clean', 1.6]]) for (const tint of [[1, 1, 1], [1.1, 0.95, 0.8]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 1 ? tint.map((c) => c * (8 + 92 * ((u * 300) % 24) / 23)) : k === 3 ? [70, 46, 36] : k ? [30, 30, 34] : [20, 22, 26]; }, person, look, { flash, sharp: 0, clarity: 0, smooth: 0, clean: 0 });
      let back = 0; const row = Array(24).fill(0);
      for (let x = 120; x < 168; x++) for (let y = 48; y < 60; y++) row[x % 24] += lum(r.after, y * r.w + x) / 24;
      for (let i = 2; i < 23; i++) back = Math.max(back, row[i - 1] - row[i]);
      res.push({ look, flash, back, lift: r.lift, row: row.map((v) => v.toFixed(0)).join(' ') });
    }
    return res;
  });
  for (const o of order) assert.ok(o.back < 0.8, `${o.look}, light ${o.lift.toFixed(1)}, strands from black to brown: ${o.row}`);
  assert.ok(Math.max(...order.map((o) => o.lift)) > 2, 'the test should use much light');

  // A black sweater the network sees with holes in it is still one black sweater.
  const blots = await page.evaluate(async () => {
    const hole = (u, v) => Math.sin(u * 70) * Math.sin(v * 55) > 0.55, k = (u, v) => { const c = person(u, v); return c === 4 && hole(u, v) ? 0 : c; };
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [44, 45, 48] : [96, 84, 78]; }, k, 'night');
    let lo = 255, hi = 0; for (let y = 0.6; y < 0.95; y += 0.01) for (let x = 0.3; x < 0.7; x += 0.01) { const v = lum(r.after, Math.round(y * r.h) * r.w + Math.round(x * r.w)); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return hi - lo;
  });
  assert.ok(blots < 8, `the sweater varies by ${blots.toFixed(1)} of 255`);

  // A sky that gets darker does not break up into steps.
  const steps = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 70] : [238, 232, 226].map((x) => x - 14 * v); }, person, 'night', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
    // Mean of every line of the sky on the left. Steps are lines that do not change, followed by one that jumps.
    const line = []; for (let y = 20; y < 300; y++) { let s = 0; for (let x = 5; x < 45; x++) s += lum(r.after, y * r.w + x); line.push(s / 40); }
    const move = line.slice(3).map((v, i) => Math.abs(v - line[i])), mean = move.reduce((a, b) => a + b) / move.length;
    return { most: Math.max(...move), mean };
  });
  assert.ok(steps.most < 1.6, `the sky should move by ${steps.mean.toFixed(2)} at a time, but moves by ${steps.most.toFixed(2)} at once`);

  // A burnt-out sky stays white right up to the person: no dark dots in it.
  const dots = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [190, 140, 115] : c === 1 ? [40, 30, 28] : c ? [60, 60, 80] : [255, 255, 255]; }, person, 'night', {}, { w: 600, h: 800 });
    const strip = []; for (let y = 430; y < 760; y++) for (let x = 60; x < 112; x++) strip.push(lum(r.after, y * r.w + x));      // beside the clothes, which start at 120
    const mid = [...strip].sort((a, b) => a - b)[strip.length >> 1]; return strip.filter((v) => Math.abs(v - mid) > 30).length / strip.length;
  });
  assert.ok(dots < 0.001, `${(100 * dots).toFixed(1)}% of a white sky has turned dark`);

  // What stands before a burnt-out sky gets a little darker, not black.
  const street = await page.evaluate(async () => {
    const res = [];
    for (const look of ['g7x', 'night', 'sunset', 'day', 'soft']) {
      const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 80] : v > 0.8 ? [150, 150, 150] : [255, 255, 255]; }, person, look, {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
      let s = 0; for (let y = 340; y < 390; y++) for (let x = 8; x < 40; x++) s += lum(r.after, y * r.w + x); res.push({ look, now: s / (50 * 32) });
    }
    return res;
  });
  for (const o of street) assert.ok(o.now > 75, `${o.look}: a grey street of 150 under a white sky turns into ${o.now.toFixed(0)}`);

  assert.deepEqual(errors, [], 'no console errors');
  console.log(`render test passed (strength 0: ${still.toFixed(2)}, blots: ${blots.toFixed(1)}, steps: ${steps.most.toFixed(2)} / ${steps.mean.toFixed(2)}, dots: ${(100 * dots).toFixed(2)}%, street: ${street.map((o) => o.now.toFixed(0)).join(' ')})`);
} catch (e) { failed = true; console.error(e); } finally { await app.close(); }
process.exit(failed ? 1 : 0);
