// Renders pictures whose result can be told in advance: no light, no change; no
// steps, no blots, no jumps. Uses the app's own engine in a browser.
import assert from 'node:assert/strict';
import { boot } from './boot.mjs';

const app = await boot();
let failed = false;
try {
  const { page, errors } = await app.open({ path: '#convert' });
  await page.evaluate(async () => {
    const [{ analyse, CLASSES }, { lookParams }, { Engine }, { correction }] = await Promise.all(['scene', 'looks', 'engine', 'blend'].map((f) => import(`/js/${f}.js`)));
    const engine = new Engine();
    // draw(x, y) in 0..1 gives a colour; classes(x, y) says what is there: 0 background, 1 hair, 2 body, 3 face, 4 clothes, or a mixture [[class, share], ...].
    window.shoot = async (draw, classes, look, over = {}, { w = 300, h = 400, place = null, known = false, change = null, helper = null, again = false } = {}) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'), im = g.createImageData(w, h), data = new Uint8Array(w * h * CLASSES);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, u = (x + 0.5) / w, v = (y + 0.5) / h; draw(u, v).forEach((k, j) => { im.data[i * 4 + j] = Math.round(k); }); im.data[i * 4 + 3] = 255;
        const k = classes(u, v); for (const [n, share] of Array.isArray(k) ? k : [[k, 1]]) data[i * CLASSES + n] = 255 * share;
      }
      g.putImageData(im, 0, 0);
      const box = { x: 0, y: 0, w: 1, h: 1 }, read = (form) => analyse(im.data, w, h, { seg: { w, h, data, box }, place, form }), scene = read(null);
      if (again) {      // the second look: people are flat, face the camera, and have a sky far behind them
        const N = 160, m = Float32Array.from({ length: N * N }, (_, i) => (classes((i % N + 0.5) / N, (Math.floor(i / N) + 0.5) / N) ? 1 : 0)), form = [{ w: N, h: N, box, n: Float32Array.from({ length: N * N * 3 }, (_, i) => (i % 3 === 2 ? 1 : 0)), m, d: m.map((x) => 1.5 - 1.5 * x), s: m.map((x) => 1 - x) }];
        helper = { more: 1, second: async () => read(form), calm: async (job) => correction(job) };
      }
      if (known) scene.face = Uint8Array.from({ length: w * h * 4 }, (_, i) => [128, data[(i >> 2) * CLASSES + 3], 128, 0][i % 4]);      // as if the shape of the face were known
      change?.(scene, w); engine.helper = helper; scene.id = `${look} ${Math.random()}`;
      const out = await engine.develop(c, w, h, scene, { ...lookParams(look), ...over, seed: 1 }, w, h, {});
      return { before: im.data, after: out.getContext('2d').getImageData(0, 0, w, h).data, w, h, lift: engine.plan.lift };
    };
    const face = (u, v) => ((u - 0.5) / 0.16) ** 2 + ((v - 0.34) / 0.17) ** 2 < 1;
    window.person = (u, v) => (face(u, v) ? 3 : ((u - 0.5) / 0.21) ** 2 + ((v - 0.29) / 0.20) ** 2 < 1 ? 1 : v > 0.52 && Math.abs(u - 0.5) < 0.3 ? 4 : 0);
    window.lum = (d, i) => (d[i * 4] * 0.25 + d[i * 4 + 1] * 0.65 + d[i * 4 + 2] * 0.10);
    window.colour = (d, i) => {      // OKLab: lightness, how much colour, and its hue in degrees
      const [r, g, b] = [0, 1, 2].map((j) => { const v = d[i * 4 + j] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      const x = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, y = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
      return { light: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, x, y, much: Math.hypot(x, y), hue: Math.atan2(y, x) * 180 / Math.PI };
    };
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

  // By day a blue sky gets a richer blue, and the clouds in it stay white and bright: otherwise it looks like bad weather.
  // On the right no way leads from the top edge into the sky (leaves). The second look knows better: it gets the same edit.
  const sunny = await page.evaluate(async () => {
    const body = (u, v) => person(u, v) || (v > 0.4 && Math.abs(u - 0.5) < 0.2 ? 4 : 0), cloud = (v) => Math.min(Math.max((0.045 - Math.abs(v - 0.19)) / 0.03, (0.045 - Math.abs(v - 0.35)) / 0.03, 0), 1), res = [];
    for (const again of [false, true]) {
      const r = await shoot((u, v) => { const c = body(u, v); return c === 3 ? [200, 150, 125] : c ? [70, 74, 88] : v > 0.75 ? [150, 140, 120] : v < 0.1 && u > 0.3 ? [30, 44, 26] : [120, 165, 225].map((x, i) => x + ([180, 205, 240][i] - x) * cloud(v)); }, body, 'g7x', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 }, again });
      const at = (d, x0, x1, y0, y1) => { const s = { light: 0, much: 0 }; let n = 0; for (let y = Math.round(y0 * r.h); y < y1 * r.h; y++) for (let x = Math.round(x0 * r.w); x < x1 * r.w; x++, n++) { const c = colour(d, y * r.w + x); s.light += c.light; s.much += c.much; } return [100 * s.light / n, 100 * s.much / n]; };
      const both = (...box) => [at(r.before, ...box), at(r.after, ...box)]; res.push({ again, blue: both(0.03, 0.17, 0.26, 0.28), cloud: both(0.03, 0.17, 0.18, 0.20), right: both(0.83, 0.97, 0.26, 0.28) });
    }
    return res;
  });
  const say = (o) => ['blue', 'cloud', 'right'].map((k) => `${k} ${o[k].map((c) => c.map((x) => x.toFixed(1)).join('/')).join(' > ')}`).join(', ');
  for (const o of sunny) {
    assert.ok(o.blue[1][1] / o.blue[1][0] > 1.08 * o.blue[0][1] / o.blue[0][0], `a blue sky gets richer (lightness/colour): ${say(o)}`);
    assert.ok(o.cloud[1][0] > o.cloud[0][0] - 2 && o.cloud[1][1] < (o.again ? 1.1 : 1.25) * o.cloud[0][1], `clouds stay white (lightness/colour): ${say(o)}`);
  }
  assert.ok(Math.hypot(...sunny[1].blue[1].map((x, i) => x - sunny[1].right[1][i])) < 1.5, `the sky behind leaves is the same sky (lightness/colour): ${say(sunny[1])}`);

  // Haze that only gets darker towards the ground has no border: nothing gets brighter on the way down.
  const haze = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 70] : [200, 204, 210].map((x) => x * (1 - 0.86 * v)); }, person, 'g7x', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
    const line = []; for (let y = 10; y < 390; y++) { let s = 0; for (let x = 5; x < 45; x++) s += lum(r.after, y * r.w + x); line.push(s / 40); }
    return Math.max(...line.slice(8).map((v, i) => v - line[i]));
  });
  assert.ok(haze < 1, `haze that gets darker towards the ground gets brighter by ${haze.toFixed(1)} somewhere`);

  // Strong colours, more than the screen can show once they get light: where blue
  // light on a wall or a blue dress gets brighter, no line in it gets darker.
  const edges = await page.evaluate(async () => {
    const res = [];
    for (const [name, c] of [['blue', [0, 0, 1]], ['purple', [0.5, 0, 1]], ['orange', [1, 0.4, 0]]]) for (const [on, part, from, to] of [['wall', 0, 4, 44], ['clothes', 4, 110, 190]]) for (const look of ['g7x', 'night']) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === part ? c.map((x) => 230 * x * (part ? 2 * v - 1 : v)) : k === 3 ? [200, 150, 125] : [60, 60, 70]; }, person, look, {}, { h: 600 });
      const line = []; for (let y = part ? 330 : 10; y < 590; y++) { const s = [0, 0, 0]; for (let x = from; x < to; x++) for (let j = 0; j < 3; j++) s[j] += r.after[(y * r.w + x) * 4 + j] / (to - from); line.push(s); }
      res.push({ what: `${name} ${on}, ${look}`, fall: Math.max(...line.slice(3).map((s, i) => Math.max(...s.map((v, j) => line[i][j] - v)))) });
    }
    return res;
  });
  for (const o of edges) assert.ok(o.fall < 2.5, `${o.what}: a line that should be brighter is darker by ${o.fall.toFixed(1)}`);

  // More light on a red dress or an orange helmet does not make it pale or pink.
  const dress = await page.evaluate(async () => {
    const res = [];
    for (const [name, c] of [['red', [214, 40, 40]], ['orange', [236, 84, 26]], ['pink', [226, 60, 110]]]) for (const look of ['g7x', 'sunset', 'clean']) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 4 ? c : k === 3 ? [96, 66, 54] : [70, 66, 62]; }, person, look), i = 320 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i);
      res.push({ what: `${name}, ${look}`, turned: Math.abs(b.hue - a.hue), left: b.much / a.much });
    }
    return res;
  });
  for (const o of dress) assert.ok(o.turned < 8 && o.left > 0.85, `${o.what} clothes: ${o.turned.toFixed(0)} degrees off, ${(100 * o.left).toFixed(0)}% of the colour left`);

  // And where the colour or the brightness of such cloth changes slowly, it has no
  // border in it and no fold is turned inside out, however much light it gets.
  const cloth = await page.evaluate(async () => {
    const res = [];
    for (const [name, a, b] of [['red', [150, 0, 1], [150, 30, 32]], ['green', [5, 110, 8], [40, 110, 42]], ['teal', [2, 100, 98], [40, 104, 100]], ['magenta', [140, 2, 110], [140, 40, 118]], ['blue', [6, 8, 150], [40, 44, 152]], ['folds of red', [90, 2, 3], [170, 4, 6]], ['folds of green', [4, 80, 6], [8, 160, 12]]]) for (const flash of [1, 1.6]) {
      const r = await shoot((u, v) => { const k = person(u, v), t = (u - 0.2) / 0.6; return k === 4 ? a.map((x, j) => x + (b[j] - x) * t) : k === 3 ? [70, 46, 36] : k === 1 ? [20, 16, 14] : [60, 58, 56]; }, person, 'g7x', { flash });
      const line = []; for (let x = 84; x < 216; x++) { const m = [0, 0, 0]; for (let y = 320; y < 380; y++) for (let j = 0; j < 3; j++) m[j] += r.after[(y * r.w + x) * 4 + j] / 60; line.push(colour(m, 0)); }
      const most = (f) => 100 * Math.max(...line.slice(4).map((c, i) => f(c, line[i])));
      res.push({ what: `${name}, light ${r.lift.toFixed(1)}`, step: most((c, d) => Math.hypot(c.light - d.light, c.x - d.x, c.y - d.y)), back: name.startsWith('folds') ? most((c, d) => d.light - c.light) : 0 });
    }
    return res;
  });
  for (const o of cloth) assert.ok(o.step < 2 && o.back < 0.5, `${o.what}: the cloth changes by ${o.step.toFixed(1)} within 4 pixels, and gets darker again by ${o.back.toFixed(1)}`);

  // The dark side of an arm in a dark room: the slope of the mask says how the two
  // sides of an outline differ. Where no outline is near, it must not change the light.
  const arm = await page.evaluate(async () => {
    const half = (x) => { const [b] = new Uint32Array(Float32Array.of(x).buffer), e = ((b >>> 23) & 255) - 112; return e <= 0 ? 0 : ((b >>> 16) & 0x8000) | (e << 10) | ((b >>> 13) & 1023); };
    const light = async (slope) => {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [190, 88, 30] : k === 4 ? [31, 8, 2] : k ? [16, 11, 8] : [38, 20, 9]; }, (u, v) => (person(u, v) === 4 ? 2 : person(u, v)), 'g7x', { sharp: 0, clarity: 0 },
        { change: (scene, w) => { for (let y = 270; y < 340; y++) for (let x = 110; x < 190; x++) [0, slope, 0, 0.95 - slope * 8 / 255].forEach((c, j) => { scene.person[(y * w + x) * 4 + j] = half(c); }); } });
      let sum = 0; for (let y = 290; y < 320; y++) for (let x = 130; x < 170; x++) sum += lum(r.after, y * r.w + x) / 1200; return sum;
    };
    return [await light(0), await light(-1.5), await light(1.5)];
  });
  assert.ok(Math.max(...arm) - Math.min(...arm) < 1, `the dark side of an arm is lit differently: ${arm.map((v) => v.toFixed(1))}`);

  // White clothes turn white, the stripes on them do not, however narrow.
  const stripes = await page.evaluate(async () => {
    const res = [], wide = 600;
    for (const [name, c] of [['blue', [150, 205, 245]], ['mint', [160, 235, 190]], ['pink', [255, 170, 190]]]) for (const px of [5, 14]) {
      const on = (x) => Math.floor(x / px) % 3 === 0, r = await shoot((u, v) => { const k = person(u, v); return k === 4 ? (on(u * wide) ? c : [240, 240, 240]) : k === 3 ? [200, 150, 125] : k === 1 ? [30, 24, 22] : [96, 90, 86]; }, person, 'g7x', {}, { w: wide, h: 800 });
      let a = 0, b = 0; for (let x = 200; x < 400; x++) if (on(x) && on(x - 2) && on(x + 2)) { a += colour(r.before, 660 * r.w + x).much; b += colour(r.after, 660 * r.w + x).much; } res.push({ what: `${name}, ${px} pixels`, left: b / a });
    }
    return res;
  });
  for (const o of stripes) assert.ok(o.left > 0.8, `${o.what}: stripes on a white shirt keep ${(100 * o.left).toFixed(0)}% of their colour`);

  // A clown's nose is not skin: it stays red, also on reddish skin.
  const nose = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (Math.hypot((u - 0.5) * 3, (v - 0.36) * 4) < 0.15 ? [240, 52, 60] : [182, 122, 112]) : k === 4 ? [225, 225, 228] : [40, 36, 34]; }, person, 'g7x', {}, { known: true });
    const i = 144 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i); return { turned: Math.abs(b.hue - a.hue), left: b.much / a.much };
  });
  assert.ok(nose.turned < 5 && nose.left > 0.85, `a red nose: ${nose.turned.toFixed(0)} degrees off, ${(100 * nose.left).toFixed(0)}% of the colour left`);

  // Shine is white light, so the brightest places on a face are pale. But only
  // those: on a face lit from the side, colour that is weaker between the shade and
  // the bright side than on either of them would be a grey smear.
  const shine = await page.evaluate(async () => {
    const soft = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    const across = async (light) => {      // how rich the colour is from left to right, and how bright
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [212, 156, 128].map((c) => c * light(u)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x', {},
        { known: true, change: (scene) => { for (let i = 3; i < scene.face.length; i += 4) scene.face[i] = 255; } });
      return Array.from({ length: 80 }, (_, i) => { const c = colour(r.after, 136 * r.w + 110 + i); return { light: c.light, rich: c.much / c.light }; });
    };
    const side = (await across((u) => 0.35 + 0.65 * soft((u - 0.42) / 0.12))).filter((c) => c.light > 0.5), spot = await across((u) => 0.8 + 0.2 * soft(1 - Math.abs(u - 0.5) / 0.05));
    let low = 9, dip = 0; for (const c of side) { low = Math.min(low, c.rich); dip = Math.max(dip, 1 - low / c.rich); }
    return { dip, pale: spot[40].rich / spot[8].rich };
  });
  assert.ok(shine.dip < 0.06, `between the shade and the bright side of a face the colour is ${(100 * shine.dip).toFixed(0)}% weaker than further on`);
  assert.ok(shine.pale > 0.4 && shine.pale < 0.9, `a bright spot on a face has ${(100 * shine.pale).toFixed(0)}% of the colour next to it`);

  // A soft shine on a face stays soft: it does not turn into a flat patch with an edge.
  const gleam = await page.evaluate(async () => {
    const res = [];
    for (const [what, base, wide] of [['in good light', 1, 0.09], ['in the dark', 0.45, 0.05]]) {
      const light = (u, v) => base * (0.9 + 0.1 * Math.cos(Math.PI * Math.min(1, Math.hypot((u - 0.5) / wide, (v - 0.27) / (0.75 * wide)))));
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [212, 156, 128].map((c) => c * light(u, v)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x', {}, { known: true, w: 600, h: 800, change: (scene) => { for (let i = 3; i < scene.face.length; i += 4) scene.face[i] = 255; } });
      const line = (d) => Array.from({ length: 150 }, (_, i) => { let t = 0; for (let y = 214; y < 219; y++) t += colour(d, y * r.w + 225 + i).light / 5; return t; }), bend = (l) => Math.max(...l.slice(12).map((v, i) => Math.abs(v - 2 * l[i + 6] + l[i])));
      res.push({ what, much: bend(line(r.after)) / bend(line(r.before)) });
    }
    return res;
  });
  assert.ok(gleam[0].much < 1.2 && gleam[1].much < 2.2, `the light on a face bends ${gleam.map((o) => `${o.much.toFixed(2)} times as much as in the photo ${o.what}`).join(', ')}`);

  // Dark dots on skin (pores, dust) fade, a mole does not, nor does what is much darker.
  const marks = await page.evaluate(async () => {
    const spots = [[264, 240, 0.9], [336, 240, 0.9], [270, 336, 0.9], [330, 336, 0.9], [300, 304, 4]], res = [];
    for (const depth of [0.92, 0.7]) {
      const r = await shoot((u, v) => { const k = person(u, v), s = spots.some(([x, y, q]) => Math.hypot(u * 600 - 0.5 - x, v * 800 - 0.5 - y) < q); return k === 3 ? [200, 150, 125].map((c) => c * (s ? depth : 1)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x', {}, { known: true, w: 600, h: 800 });
      const mark = (d, [x, y]) => { let t = 0; for (const [a, b] of [[14, 0], [-14, 0], [0, 14], [0, -14]]) t += colour(d, (y + b) * r.w + x + a).light / 4; return Math.log(t / colour(d, y * r.w + x).light); };
      const [...left] = spots.map((s) => mark(r.after, s) / mark(r.before, s)), mole = left.pop(); res.push({ dots: Math.max(...left), mole });
    }
    return res;
  });
  assert.ok(marks[0].dots < 0.75 && marks[0].mole > 0.75 && marks[1].dots > 0.9, `faint dots on skin keep ${(100 * marks[0].dots).toFixed(0)}%, strong ones ${(100 * marks[1].dots).toFixed(0)}%, a mole ${(100 * marks[0].mole).toFixed(0)}%`);

  // Nor is a flag or a mark painted on a face: with more light it gets brighter, not pink.
  const paint = await page.evaluate(async () => {
    const res = [];
    for (const [what, mark] of [['red', [214, 30, 45]], ['blue', [40, 80, 190]]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (Math.hypot((u - 0.5) * 3, (v - 0.32) * 4) < 0.07 ? mark : [140, 92, 68]) : k === 1 ? [30, 24, 22] : k === 4 ? [120, 120, 130] : [70, 64, 60]; }, person, 'g7x', { flash: 1.4 }, { known: true });
      const i = 128 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i); res.push({ what, turned: Math.abs(b.hue - a.hue), left: b.much / a.much, lift: r.lift });
    }
    return res;
  });
  for (const o of paint) assert.ok(o.turned < 8 && o.left > 0.85, `${o.what} paint on a face: ${o.turned.toFixed(0)} degrees off, ${(100 * o.left).toFixed(0)}% of the colour left`);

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

  // Leaves stay green in every look, also where they are half yellow.
  const leaves = await page.evaluate(async () => {
    const res = [];
    for (const look of ['g7x', 'night', 'sunset', 'day', 'soft', 'clean']) for (const [leaf, place] of [[[118, 122, 46], 'golden'], [[118, 122, 46], 'day'], [[96, 124, 58], 'golden']]) {
      const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 80] : leaf; }, person, look, {}, { place: { indoors: 0, night: 0, golden: 0, day: 0, [place]: 1 } });
      const i = 200 * r.w + 12; res.push({ look, place, leaf: leaf.join(' '), from: colour(r.before, i).hue, to: colour(r.after, i).hue });
    }
    return res;
  });
  for (const o of leaves) assert.ok(o.from - o.to < 9, `${o.look}, ${o.place}: leaves of ${o.leaf} turn from ${o.from.toFixed(0)} to ${o.to.toFixed(0)} degrees, towards orange`);

  // A piece of wall that was taken for skin or hair gets light, and has a border. calm.js takes that away. The outline of the person and the light on the face stay.
  const borders = await page.evaluate(async () => {
    const { correction } = await import('/js/blend.js'), calm = { more: 1, second: async () => null, calm: async (job) => correction(job) }, res = [];
    for (const [look, what] of [['g7x', 1], ['g7x', 2], ['night', 1]]) {
      const wrong = (u, v) => (Math.abs(u - 0.90) < 0.07 && Math.abs(v - 0.30) < 0.12 ? what : person(u, v));
      const [without, now] = [await one(null), await one(calm)]; res.push({ look, what, without, now });
      async function one(helper) {
        const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [150, 105, 85] : c ? [60, 60, 80] : [118, 112, 108]; }, wrong, look, {}, { helper }), at = (x, y) => lum(r.after, y * r.w + x);
        return { wall: Math.max(Math.abs(at(270, 120) - at(270, 200)), Math.abs(at(262, 120) - at(236, 120))), outline: at(252, 330) - at(230, 330), face: at(150, 136) };
      }
    }
    return res;
  });
  for (const { look, what, without, now } of borders) {
    assert.ok(without.wall > 20 && now.wall < 0.15 * without.wall, `${look}, wall taken for ${what === 1 ? 'hair' : 'skin'}: its border goes from ${without.wall.toFixed(0)} to ${now.wall.toFixed(1)}`);
    assert.ok(Math.abs(now.outline - without.outline) < 8 && Math.abs(now.face - without.face) < 8, `${look}: outline ${without.outline.toFixed(0)} to ${now.outline.toFixed(0)}, face ${without.face.toFixed(0)} to ${now.face.toFixed(0)}`);
  }

  // A dark person in front of an evening sky, with a soft outline that the map puts a little outside or inside: no pale and no orange line around them.
  const lines = await page.evaluate(async () => {
    const res = [], w = 600, h = 800;
    for (const wider of [0.985, 1, 1.015]) {
      const body = (u, v) => { const c = person(u, v); return c === 4 ? 2 : c; }, soft = (u, v) => [-1.5, -0.5, 0.5, 1.5].map((d) => { const c = body(u + d / w, v); return c === 1 ? [26, 20, 20] : c ? [74, 48, 44] : [236, 168, 96]; }).reduce((a, b) => a.map((x, i) => x + b[i] / 4), [0, 0, 0]);
      const r = await shoot(soft, (u, v) => body(0.5 + (u - 0.5) / wider, v), 'g7x', {}, { w, h, again: true }), at = (x) => colour(r.after, 600 * w + x), sides = [at(90), at(160)];
      let bright = 0, loud = 0; for (let x = 108; x < 134; x++) { const c = at(x); bright = Math.max(bright, c.light - Math.max(...sides.map((q) => q.light))); loud = Math.max(loud, c.much - Math.max(...sides.map((q) => q.much))); }
      res.push({ wider, bright, loud, lift: sides[1].light });
    }
    return res;
  });
  for (const { wider, bright, loud, lift } of lines) assert.ok(lift > 0.4 && bright < 0.028 && loud < 0.02, `a map ${wider} times as wide: the outline is ${bright.toFixed(3)} brighter and ${loud.toFixed(3)} more colourful than what is beside it (skin ${lift.toFixed(2)})`);

  // Leaves are detail, not noise. Noise on top of them is noise.
  const noise = await page.evaluate(async () => {
    const { noiseOf } = await import('/js/engine.js'), w = 960, h = 720; let state = 7;
    const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647, measure = (sd) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = 'rgb(60 80 40)'; g.fillRect(0, 0, w, h);
      for (let k = 0; k < 9000; k++) { g.fillStyle = `rgb(${40 + 150 * rnd()} ${70 + 150 * rnd()} ${20 + 80 * rnd()})`; g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 6 + 14 * rnd(), 5 + 5 * rnd(), rnd() * 3.14, 0, 7); g.fill(); }
      const im = g.getImageData(0, 0, w, h); if (sd) for (let i = 0; i < w * h; i++) { const z = 255 * sd * (rnd() + rnd() + rnd() + rnd() - 2) * 1.73; for (let j = 0; j < 3; j++) im.data[i * 4 + j] += z; }
      g.putImageData(im, 0, 0); return noiseOf(c, w, h)[0];
    };
    return { clean: measure(0), noisy: measure(0.015) };
  });
  assert.ok(noise.clean < 0.006 && noise.noisy > 0.010 && noise.noisy < 0.022, `noise in a picture of leaves: ${noise.clean.toFixed(4)}, with noise of 0.015 added: ${noise.noisy.toFixed(4)}`);

  assert.deepEqual(errors, [], 'no console errors');
  console.log(`render test passed (outline: ${Math.max(...lines.map((o) => o.bright)).toFixed(3)} ${Math.max(...lines.map((o) => o.loud)).toFixed(3)}, borders: ${borders.map((b) => `${b.without.wall.toFixed(0)} to ${b.now.wall.toFixed(0)}`).join(', ')}, shine: ${(100 * shine.dip).toFixed(0)}% ${(100 * shine.pale).toFixed(0)}%, soft shine: ${gleam.map((o) => o.much.toFixed(2)).join(' ')}, dots: ${(100 * marks[0].dots).toFixed(0)}%, mole: ${(100 * marks[0].mole).toFixed(0)}%, strength 0: ${still.toFixed(2)}, blots: ${blots.toFixed(1)}, steps: ${steps.most.toFixed(2)} / ${steps.mean.toFixed(2)}, haze: ${haze.toFixed(1)}, paint: ${paint.map((o) => `${o.turned.toFixed(0)} degrees ${(100 * o.left).toFixed(0)}%`).join(', ')}, nose: ${nose.turned.toFixed(0)} degrees, ${(100 * nose.left).toFixed(0)}%, cloth: ${Math.max(...cloth.map((o) => o.step)).toFixed(1)} / ${Math.max(...cloth.map((o) => o.back)).toFixed(1)}, stripes: ${(100 * Math.min(...stripes.map((o) => o.left))).toFixed(0)}%, strong colours: ${Math.max(...edges.map((o) => o.fall)).toFixed(1)}, clothes: ${Math.max(...dress.map((o) => o.turned)).toFixed(0)} degrees, ${(100 * Math.min(...dress.map((o) => o.left))).toFixed(0)}%, dots: ${(100 * dots).toFixed(2)}%, street: ${street.map((o) => o.now.toFixed(0)).join(' ')}, leaves: ${Math.max(...leaves.map((o) => o.from - o.to)).toFixed(1)} degrees, noise: ${noise.clean.toFixed(4)} / ${noise.noisy.toFixed(4)})`);
} catch (e) { failed = true; console.error(e); } finally { await app.close(); }
process.exit(failed ? 1 : 0);
