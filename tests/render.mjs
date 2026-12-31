// Renders pictures whose result can be told in advance: no light, no change; no
// steps, no blots, no jumps. Uses the app's own engine in a browser.
import assert from 'node:assert/strict';
import { boot } from './boot.mjs';

const app = await boot(), tests = [], test = (run) => tests.push(run);

// What the pages need for that.
const prepare = (page) => page.evaluate(async () => {
  const [{ analyse, CLASSES }, { lookParams }, { Engine }] = await Promise.all(['scene', 'looks', 'engine'].map((f) => import(`/js/${f}.js`)));
  const engine = new Engine();
  // draw(x, y) in 0..1 gives a colour; classes(x, y) says what is there: 0 background, 1 hair, 2 body, 3 face, 4 clothes, or a mixture [[class, share], ...].
  window.shoot = async (draw, classes, look, over = {}, { w = 300, h = 400, place = null, change = null } = {}) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), im = g.createImageData(w, h), data = new Uint8Array(w * h * CLASSES);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, u = (x + 0.5) / w, v = (y + 0.5) / h; draw(u, v).forEach((k, j) => { im.data[i * 4 + j] = Math.round(k); }); im.data[i * 4 + 3] = 255;
      const k = classes(u, v); for (const [n, share] of Array.isArray(k) ? k : [[k, 1]]) data[i * CLASSES + n] = 255 * share;
    }
    g.putImageData(im, 0, 0);
    const scene = analyse(im.data, w, h, { seg: { w, h, data, box: { x: 0, y: 0, w: 1, h: 1 } }, place });
    change?.(scene, w);
    const out = await engine.develop(c, w, h, scene, { ...lookParams(look), ...over, seed: 1 }, w, h, {});
    return { before: im.data, after: out.getContext('2d').getImageData(0, 0, w, h).data, w, h, lift: engine.plan.all + engine.plan.people, rest: engine.plan.rest };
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
test(async (page) => {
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
  return `strength 0: ${still.toFixed(2)}`;
});

// Dark hair in much light: a strand that was brighter than its neighbour stays
// brighter. Every 24 pixels the hair goes from black to brown.
test(async (page) => {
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
});

// A black sweater the network sees with holes in it is still one black sweater.
test(async (page) => {
  const blots = await page.evaluate(async () => {
    const hole = (u, v) => Math.sin(u * 70) * Math.sin(v * 55) > 0.55, k = (u, v) => { const c = person(u, v); return c === 4 && hole(u, v) ? 0 : c; };
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [44, 45, 48] : [96, 84, 78]; }, k, 'night');
    let lo = 255, hi = 0; for (let y = 0.6; y < 0.95; y += 0.01) for (let x = 0.3; x < 0.7; x += 0.01) { const v = lum(r.after, Math.round(y * r.h) * r.w + Math.round(x * r.w)); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return hi - lo;
  });
  assert.ok(blots < 8, `the sweater varies by ${blots.toFixed(1)} of 255`);
  return `blots: ${blots.toFixed(1)}`;
});

// A sky that gets darker does not break up into steps.
test(async (page) => {
  const steps = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 70] : [238, 232, 226].map((x) => x - 14 * v); }, person, 'night', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
    // Mean of every line of the sky on the left. Steps are lines that do not change, followed by one that jumps.
    const line = []; for (let y = 20; y < 300; y++) { let s = 0; for (let x = 5; x < 45; x++) s += lum(r.after, y * r.w + x); line.push(s / 40); }
    const move = line.slice(3).map((v, i) => Math.abs(v - line[i])), mean = move.reduce((a, b) => a + b) / move.length;
    return { most: Math.max(...move), mean };
  });
  assert.ok(steps.most < 1.6, `the sky should move by ${steps.mean.toFixed(2)} at a time, but moves by ${steps.most.toFixed(2)} at once`);
  return `steps: ${steps.most.toFixed(2)} / ${steps.mean.toFixed(2)}`;
});

// By day a blue sky gets a richer blue, and the clouds in it stay white and bright: otherwise it looks like bad weather.
test(async (page) => {
  const sunny = await page.evaluate(async () => {
    const body = (u, v) => person(u, v) || (v > 0.4 && Math.abs(u - 0.5) < 0.2 ? 4 : 0), cloud = (v) => Math.min(Math.max((0.045 - Math.abs(v - 0.19)) / 0.03, (0.045 - Math.abs(v - 0.35)) / 0.03, 0), 1);
      const r = await shoot((u, v) => { const c = body(u, v); return c === 3 ? [200, 150, 125] : c ? [70, 74, 88] : v > 0.75 ? [142, 140, 136] : [120, 165, 225].map((x, i) => x + ([180, 205, 240][i] - x) * cloud(v)); }, body, 'g7x', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
      const at = (d, x0, x1, y0, y1) => { const s = { light: 0, much: 0 }; let n = 0; for (let y = Math.round(y0 * r.h); y < y1 * r.h; y++) for (let x = Math.round(x0 * r.w); x < x1 * r.w; x++, n++) { const c = colour(d, y * r.w + x); s.light += c.light; s.much += c.much; } return [100 * s.light / n, 100 * s.much / n]; };
      const both = (...box) => [at(r.before, ...box), at(r.after, ...box)]; return { blue: both(0.03, 0.17, 0.26, 0.28), cloud: both(0.03, 0.17, 0.18, 0.20) };
  });
  const say = ['blue', 'cloud'].map((k) => `${k} ${sunny[k].map((c) => c.map((x) => x.toFixed(1)).join('/')).join(' > ')}`).join(', ');
  assert.ok(sunny.blue[1][1] / sunny.blue[1][0] > 1.05 * sunny.blue[0][1] / sunny.blue[0][0], `a blue sky gets richer (lightness/colour): ${say}`);
  assert.ok(sunny.cloud[1][0] > sunny.cloud[0][0] - 2 && sunny.cloud[1][1] < 1.25 * sunny.cloud[0][1], `clouds stay white (lightness/colour): ${say}`);
});

// Haze that only gets darker towards the ground has no border: nothing gets brighter on the way down.
test(async (page) => {
  const haze = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 70] : [200, 204, 210].map((x) => x * (1 - 0.86 * v)); }, person, 'g7x', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
    const line = []; for (let y = 10; y < 390; y++) { let s = 0; for (let x = 5; x < 45; x++) s += lum(r.after, y * r.w + x); line.push(s / 40); }
    return Math.max(...line.slice(8).map((v, i) => v - line[i]));
  });
  assert.ok(haze < 1, `haze that gets darker towards the ground gets brighter by ${haze.toFixed(1)} somewhere`);
  return `haze: ${haze.toFixed(1)}`;
});

// Strong colours, more than the screen can show once they get light: where blue
// light on a wall or a blue dress gets brighter, no line in it gets darker.
test(async (page) => {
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
  return `strong colours: ${Math.max(...edges.map((o) => o.fall)).toFixed(1)}`;
});

// More light on a red dress or an orange helmet does not make it pale or pink.
test(async (page) => {
  const dress = await page.evaluate(async () => {
    const res = [];
    for (const [name, c] of [['red', [214, 40, 40]], ['orange', [236, 84, 26]], ['pink', [226, 60, 110]]]) for (const look of ['g7x', 'sunset', 'clean']) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 4 ? c : k === 3 ? [96, 66, 54] : [70, 66, 62]; }, person, look), i = 320 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i);
      res.push({ what: `${name}, ${look}`, turned: Math.abs(b.hue - a.hue), left: b.much / a.much });
    }
    return res;
  });
  for (const o of dress) assert.ok(o.turned < 8 && o.left > 0.85, `${o.what} clothes: ${o.turned.toFixed(0)} degrees off, ${(100 * o.left).toFixed(0)}% of the colour left`);
  return `clothes: ${Math.max(...dress.map((o) => o.turned)).toFixed(0)} degrees, ${(100 * Math.min(...dress.map((o) => o.left))).toFixed(0)}%`;
});

// And where the colour or the brightness of such cloth changes slowly, it has no
// border in it and no fold is turned inside out, however much light it gets.
test(async (page) => {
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
  return `cloth: ${Math.max(...cloth.map((o) => o.step)).toFixed(1)} / ${Math.max(...cloth.map((o) => o.back)).toFixed(1)}`;
});

// The dark side of an arm in a dark room: the slope of the mask says how the two
// sides of an outline differ. Where no outline is near, it must not change the light.
test(async (page) => {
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
});

// White clothes turn white, the stripes on them do not, however narrow.
test(async (page) => {
  const stripes = await page.evaluate(async () => {
    const res = [], wide = 600;
    for (const [name, c] of [['blue', [150, 205, 245]], ['mint', [160, 235, 190]], ['pink', [255, 170, 190]]]) for (const px of [5, 14]) {
      const on = (x) => Math.floor(x / px) % 3 === 0, r = await shoot((u, v) => { const k = person(u, v); return k === 4 ? (on(u * wide) ? c : [240, 240, 240]) : k === 3 ? [200, 150, 125] : k === 1 ? [30, 24, 22] : [96, 90, 86]; }, person, 'g7x', {}, { w: wide, h: 800 });
      let a = 0, b = 0; for (let x = 200; x < 400; x++) if (on(x) && on(x - 2) && on(x + 2)) { a += colour(r.before, 660 * r.w + x).much; b += colour(r.after, 660 * r.w + x).much; } res.push({ what: `${name}, ${px} pixels`, left: b / a });
    }
    return res;
  });
  for (const o of stripes) assert.ok(o.left > 0.8, `${o.what}: stripes on a white shirt keep ${(100 * o.left).toFixed(0)}% of their colour`);
  return `stripes: ${(100 * Math.min(...stripes.map((o) => o.left))).toFixed(0)}%`;
});

// A clown's nose is not skin: it stays red, also on reddish skin.
test(async (page) => {
  const nose = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (Math.hypot((u - 0.5) * 3, (v - 0.36) * 4) < 0.15 ? [240, 52, 60] : [182, 122, 112]) : k === 4 ? [225, 225, 228] : [40, 36, 34]; }, person, 'g7x');
    const i = 144 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i); return { turned: Math.abs(b.hue - a.hue), left: b.much / a.much };
  });
  assert.ok(nose.turned < 5 && nose.left > 0.85, `a red nose: ${nose.turned.toFixed(0)} degrees off, ${(100 * nose.left).toFixed(0)}% of the colour left`);
  return `nose: ${nose.turned.toFixed(0)} degrees, ${(100 * nose.left).toFixed(0)}%`;
});

// On a face lit from the side, colour that is weaker between the shade and the bright
// side than on either of them would be a grey smear. A bright spot keeps its colour.
test(async (page) => {
  const shine = await page.evaluate(async () => {
    const soft = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    const across = async (light) => {      // how rich the colour is from left to right, and how bright
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [212, 156, 128].map((c) => c * light(u)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x');
      return Array.from({ length: 80 }, (_, i) => { const c = [-1, 0, 1].map((q) => colour(r.after, 136 * r.w + 110 + i + q)); return { light: c[1].light, rich: c.reduce((s, x) => s + x.much / x.light / 3, 0) }; });      // three pixels each: a single one is rounded to 1/255
    };
    const side = (await across((u) => 0.35 + 0.65 * soft((u - 0.42) / 0.12))).filter((c) => c.light > 0.5), spot = await across((u) => 0.8 + 0.2 * soft(1 - Math.abs(u - 0.5) / 0.05));
    let low = 9, dip = 0; for (const c of side) { low = Math.min(low, c.rich); dip = Math.max(dip, 1 - low / c.rich); }
    return { dip, pale: spot[40].rich / spot[8].rich };
  });
  assert.ok(shine.dip < 0.06, `between the shade and the bright side of a face the colour is ${(100 * shine.dip).toFixed(0)}% weaker than further on`);
  assert.ok(shine.pale > 0.7 && shine.pale < 1.1, `a bright spot on a face has ${(100 * shine.pale).toFixed(0)}% of the colour next to it`);
  return `shine: ${(100 * shine.dip).toFixed(0)}% ${(100 * shine.pale).toFixed(0)}%`;
});

// A soft shine on a face stays soft: it does not turn into a flat patch with an edge.
test(async (page) => {
  const gleam = await page.evaluate(async () => {
    const res = [];
    for (const [what, base, wide] of [['in good light', 1, 0.09], ['in the dark', 0.45, 0.05]]) {
      const light = (u, v) => base * (0.9 + 0.1 * Math.cos(Math.PI * Math.min(1, Math.hypot((u - 0.5) / wide, (v - 0.27) / (0.75 * wide)))));
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [212, 156, 128].map((c) => c * light(u, v)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x', {}, { w: 600, h: 800 });
      const line = (d) => Array.from({ length: 150 }, (_, i) => { let t = 0; for (let y = 214; y < 219; y++) t += colour(d, y * r.w + 225 + i).light / 5; return t; }), bend = (l) => Math.max(...l.slice(12).map((v, i) => Math.abs(v - 2 * l[i + 6] + l[i])));
      res.push({ what, much: bend(line(r.after)) / bend(line(r.before)) });
    }
    return res;
  });
  assert.ok(gleam[0].much < 1.5 && gleam[1].much < 2.4, `the light on a face bends ${gleam.map((o) => `${o.much.toFixed(2)} times as much as in the photo ${o.what}`).join(', ')}`);
  return `soft shine: ${gleam.map((o) => o.much.toFixed(2)).join(' ')}`;
});

// Dark dots on skin (pores, dust) fade, a mole does not, nor does what is much darker.
test(async (page) => {
  const marks = await page.evaluate(async () => {
    const spots = [[264, 240, 0.9], [336, 240, 0.9], [270, 336, 0.9], [330, 336, 0.9], [300, 304, 4]], res = [];
    for (const depth of [0.92, 0.7]) {
      const r = await shoot((u, v) => { const k = person(u, v), s = spots.some(([x, y, q]) => Math.hypot(u * 600 - 0.5 - x, v * 800 - 0.5 - y) < q); return k === 3 ? [200, 150, 125].map((c) => c * (s ? depth : 1)) : k === 4 ? [60, 60, 70] : [40, 36, 34]; }, person, 'g7x', {}, { w: 600, h: 800 });
      const mark = (d, [x, y]) => { let t = 0; for (const [a, b] of [[14, 0], [-14, 0], [0, 14], [0, -14]]) t += colour(d, (y + b) * r.w + x + a).light / 4; return Math.log(t / colour(d, y * r.w + x).light); };
      const [...left] = spots.map((s) => mark(r.after, s) / mark(r.before, s)), mole = left.pop(); res.push({ dots: Math.max(...left), mole });
    }
    return res;
  });
  assert.ok(marks[0].dots < 0.9 && marks[0].mole > 0.75 && marks[1].dots > 0.9, `faint dots on skin keep ${(100 * marks[0].dots).toFixed(0)}%, strong ones ${(100 * marks[1].dots).toFixed(0)}%, a mole ${(100 * marks[0].mole).toFixed(0)}%`);
  return `dots: ${(100 * marks[0].dots).toFixed(0)}%, mole: ${(100 * marks[0].mole).toFixed(0)}%`;
});

// Red cheeks: they get a little calmer, but stay redder than the rest of the face. Pink skin as a whole turns to a usual colour, what is golden stays golden, and only skin so yellow that it looks ill gets a little less so.
test(async (page) => {
  const blush = await page.evaluate(async () => {
    const turn = (d, r, x, y) => { let a = 0, b = 0; for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const c = colour(d, (y + j) * r.w + x + i); a += c.x; b += c.y; } return Math.atan2(b, a) * 180 / Math.PI; }, res = {};
    for (const [what, base, red] of [['usual', [214, 162, 134], [218, 146, 128]], ['pink', [214, 152, 144], [218, 138, 136]], ['golden', [212, 161, 126], [216, 148, 122]], ['yellow', [212, 164, 122], [216, 150, 118]]]) {
      const r = await shoot((u, v) => { const k = person(u, v), dx = Math.abs(u * 600 - 300) - 42, dy = v * 800 - 316; return k === 3 ? (Math.hypot(dx, dy) < 20 ? red : base) : k === 4 ? [90, 96, 110] : k ? [36, 30, 28] : [150, 152, 154]; }, person, 'g7x', {}, { w: 600, h: 800 });
      const [f0, c0, f1, c1] = [[r.before, 300, 236], [r.before, 258, 316], [r.after, 300, 236], [r.after, 258, 316]].map(([d, x, y]) => turn(d, r, x, y)); res[what] = { was: f0, is: f1, left: (f1 - c1) / (f0 - c0) };
    }
    return res;
  });
  for (const [what, o] of Object.entries(blush)) assert.ok(o.left > 0.45 && o.left < 0.95, `red cheeks on ${what} skin keep ${(100 * o.left).toFixed(0)}% of their difference`);
  assert.ok(Math.abs(blush.usual.is - blush.usual.was) < 2.5 && Math.abs(blush.golden.is - blush.golden.was) < 2.5 && blush.yellow.is < blush.yellow.was - 1 && blush.yellow.is > blush.yellow.was - 5 && blush.yellow.is > blush.golden.is + 1 && blush.pink.is > blush.pink.was + 3 && blush.pink.is < blush.usual.is + 1, `the colour of skin, before and after: ${Object.entries(blush).map(([k, o]) => `${k} ${o.was.toFixed(0)} -> ${o.is.toFixed(0)}`).join(', ')} degrees`);
  return `cheeks: ${Object.values(blush).map((o) => `${o.was.toFixed(0)} -> ${o.is.toFixed(0)} degrees, ${(100 * o.left).toFixed(0)}%`).join('; ')}`;
});

// Lips stay red while the skin around them loses its pink. Where the points of the face say lips, but nothing is redder than the skin (a blurred face), no spot is left.
test(async (page) => {
  const lips = await page.evaluate(async () => {
    const res = {}, w = 600, h = 800, spot = (u, v) => Math.hypot((u - 0.5) / 0.07, (v - 0.42) / 0.024) < 1;
    for (const [what, mouth] of [['red', [178, 84, 92]], ['none', null]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (mouth && spot(u, v) ? mouth : [216, 142, 146]) : k === 4 ? [90, 96, 110] : k ? [36, 30, 28] : [150, 152, 154]; }, person, 'g7x', {},
        { w, h, change: (s) => { for (let i = 0; i < w * h; i++) if (spot((i % w + 0.5) / w, (Math.floor(i / w) + 0.5) / h)) s.layer[i * 4 + 2] = 0x3c00; } });      // 1 as a half float
      const at = (d, x, y) => { let a = 0, b = 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const c = colour(d, (y + j) * w + x + i); a += c.x / c.light / 81; b += c.y / c.light / 81; } return [a, b]; }, far = (d) => { const p = at(d, 300, 336), q = at(d, 300, 296); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
      res[what] = { was: far(r.before), is: far(r.after), skin: Math.hypot(...at(r.before, 300, 296).map((x, i) => x - at(r.after, 300, 296)[i])) };
    }
    return res;
  });
  assert.ok(lips.none.skin > 0.03 && lips.none.is < 0.006, `the skin changes by ${lips.none.skin.toFixed(3)}, a spot of ${lips.none.is.toFixed(3)} stays where the lips should be`);
  assert.ok(lips.red.is > 0.85 * lips.red.was, `lips were ${lips.red.was.toFixed(3)} redder than the skin, now ${lips.red.is.toFixed(3)}`);
  return `lips: ${lips.red.was.toFixed(3)} -> ${lips.red.is.toFixed(3)}, wrong ones ${lips.none.is.toFixed(3)}`;
});

// Somebody sits in blue shade, and the sun falls on one side of the face. The shade gets warmer. The sunny side has the right colour already: it must not turn yellow. The same the other way round, under a yellow lamp with daylight on one side. And a grey beard that covers most of a face says nothing about the skin next to it.
test(async (page) => {
  const sides = await page.evaluate(async () => {
    const res = {}, w = 600, h = 800;
    for (const [what, most, some, room] of [['shade', [156, 116, 132], [246, 214, 178], [120, 140, 170]], ['lamp', [206, 158, 84], [222, 176, 160], [140, 142, 140]], ['beard', [178, 170, 146], [216, 164, 134], [40, 38, 40]]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (u > 0.57 ? some : most) : k === 1 ? [40, 34, 34] : k ? [70, 74, 90] : room; }, person, 'g7x', {}, { w, h });
      const hue = (d, x, y) => { let a = 0, b = 0; for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const c = colour(d, (y + j) * w + x + i); a += c.x / c.light; b += c.y / c.light; } return Math.atan2(b, a) * 180 / Math.PI; };
      res[what] = { most: [hue(r.before, 280, 230), hue(r.after, 280, 230)], some: [hue(r.before, 368, 270), hue(r.after, 368, 270)] };
    }
    return res;
  });
  const says = Object.entries(sides).map(([k, o]) => `${k}: ${o.most.map((x) => x.toFixed(0)).join(' -> ')}, the other side ${o.some.map((x) => x.toFixed(0)).join(' -> ')} degrees`).join('; ');
  assert.ok(sides.shade.most[1] > sides.shade.most[0] + 12 && sides.shade.some[1] < Math.max(sides.shade.some[0], 55) + 3, says);
  assert.ok(sides.lamp.most[1] < sides.lamp.most[0] - 5 && sides.lamp.some[1] > Math.min(sides.lamp.some[0], 42) - 3, says);
  assert.ok(Math.abs(sides.beard.some[1] - sides.beard.some[0]) < 5, says);
  return `two lights on a face, ${says}`;
});

// Pale skin gets more colour, but not more blotches.
test(async (page) => {
  const pale = await page.evaluate(async () => {
    const w = 600, h = 800, r = await shoot((u, v) => { const k = person(u, v), s = Math.hypot(Math.abs(u * w - 300) - 42, v * h - 300) < 24; return k === 3 ? (s ? (u < 0.5 ? [242, 235, 217] : [250, 230, 226]) : [247, 233, 222]) : k === 1 ? [120, 96, 78] : k ? [230, 232, 236] : [238, 240, 242]; }, person, 'g7x', {}, { w, h });
    const at = (d, x, y) => { let a = 0, b = 0; for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const c = colour(d, (y + j) * w + x + i); a += c.x / c.light / 289; b += c.y / c.light / 289; } return [a, b]; }, far = (d) => { const p = at(d, 258, 300), q = at(d, 342, 300); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
    return { was: far(r.before), is: far(r.after), colourWas: Math.hypot(...at(r.before, 300, 240)), colour: Math.hypot(...at(r.after, 300, 240)) };
  });
  assert.ok(pale.colour > 1.2 * pale.colourWas && pale.is < 1.12 * pale.was, `pale skin: colour ${pale.colourWas.toFixed(3)} -> ${pale.colour.toFixed(3)}, two blotches were ${pale.was.toFixed(3)} apart, now ${pale.is.toFixed(3)}`);
  return `blotches: ${(100 * pale.is / pale.was).toFixed(0)}% while the colour is ${(100 * pale.colour / pale.colourWas).toFixed(0)}%`;
});

// A face that is washed out by bright light gets a little darker, not grey: it gets some of its colour back. A white beard in it stays white.
test(async (page) => {
  const pale = await page.evaluate(async () => {
    const beard = (u, v) => person(u, v) === 3 && v > 0.42, r = await shoot((u, v) => { const k = person(u, v); return beard(u, v) ? [236, 236, 235] : k === 3 ? [248, 234, 222] : k === 1 ? [120, 96, 78] : k ? [230, 232, 236] : [238, 240, 242]; }, person, 'g7x', {});
    const at = (d, x, y) => { const s = { light: 0, x: 0, y: 0 }; for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) { const c = colour(d, (y + j) * r.w + x + i); for (const k in s) s[k] += c[k] / 121; } return { light: s.light, much: Math.hypot(s.x, s.y) / s.light }; };
    return { was: at(r.before, 150, 110), face: at(r.after, 150, 110), beardWas: at(r.before, 150, 184), beard: at(r.after, 150, 184) };
  });
  assert.ok(pale.face.light < pale.was.light - 0.02 && pale.face.much > 1.12 * pale.was.much && pale.face.much < 1.6 * pale.was.much, `a washed-out face: brightness ${pale.was.light.toFixed(2)} -> ${pale.face.light.toFixed(2)}, colour ${pale.was.much.toFixed(3)} -> ${pale.face.much.toFixed(3)}`);
  assert.ok(pale.beard.much < 0.006, `the white beard gets a colour of ${pale.beard.much.toFixed(3)}, before ${pale.beardWas.much.toFixed(3)}`);
  return `washed-out face: colour ${pale.was.much.toFixed(3)} -> ${pale.face.much.toFixed(3)}, white beard ${pale.beard.much.toFixed(3)}`;
});

// Nor is a flag or a mark painted on a face: with more light it gets brighter, not pink.
test(async (page) => {
  const paint = await page.evaluate(async () => {
    const res = [];
    for (const [what, mark] of [['red', [214, 30, 45]], ['blue', [40, 80, 190]]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? (Math.hypot((u - 0.5) * 3, (v - 0.32) * 4) < 0.07 ? mark : [140, 92, 68]) : k === 1 ? [30, 24, 22] : k === 4 ? [120, 120, 130] : [70, 64, 60]; }, person, 'g7x', { flash: 1.4 });
      const i = 128 * r.w + 150, a = colour(r.before, i), b = colour(r.after, i); res.push({ what, turned: Math.abs(b.hue - a.hue), left: b.much / a.much, lift: r.lift });
    }
    return res;
  });
  for (const o of paint) assert.ok(o.turned < 8 && o.left > 0.85, `${o.what} paint on a face: ${o.turned.toFixed(0)} degrees off, ${(100 * o.left).toFixed(0)}% of the colour left`);
  return `paint: ${paint.map((o) => `${o.turned.toFixed(0)} degrees ${(100 * o.left).toFixed(0)}%`).join(', ')}`;
});

// A burnt-out sky stays white right up to the person: no dark dots in it.
test(async (page) => {
  const dots = await page.evaluate(async () => {
    const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [190, 140, 115] : c === 1 ? [40, 30, 28] : c ? [60, 60, 80] : [255, 255, 255]; }, person, 'night', {}, { w: 600, h: 800 });
    const strip = []; for (let y = 430; y < 760; y++) for (let x = 60; x < 112; x++) strip.push(lum(r.after, y * r.w + x));      // beside the clothes, which start at 120
    const mid = [...strip].sort((a, b) => a - b)[strip.length >> 1]; return strip.filter((v) => Math.abs(v - mid) > 30).length / strip.length;
  });
  assert.ok(dots < 0.001, `${(100 * dots).toFixed(1)}% of a white sky has turned dark`);
  return `dark dots in a white sky: ${(100 * dots).toFixed(2)}%`;
});

// What stands before a burnt-out sky gets a little darker, not black.
test(async (page) => {
  const street = await page.evaluate(async () => {
    const res = [];
    for (const look of ['g7x', 'night', 'sunset', 'day', 'soft']) {
      const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 80] : v > 0.8 ? [150, 150, 150] : [255, 255, 255]; }, person, look, {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
      let s = 0; for (let y = 340; y < 390; y++) for (let x = 8; x < 40; x++) s += lum(r.after, y * r.w + x); res.push({ look, now: s / (50 * 32) });
    }
    return res;
  });
  for (const o of street) assert.ok(o.now > 75, `${o.look}: a grey street of 150 under a white sky turns into ${o.now.toFixed(0)}`);
  return `street: ${street.map((o) => o.now.toFixed(0)).join(' ')}`;
});

// Leaves stay green in every look, also where they are half yellow.
test(async (page) => {
  const leaves = await page.evaluate(async () => {
    const res = [];
    for (const look of ['g7x', 'night', 'sunset', 'day', 'soft', 'clean']) for (const [leaf, place] of [[[118, 122, 46], 'golden'], [[118, 122, 46], 'day'], [[96, 124, 58], 'golden']]) {
      const r = await shoot((u, v) => { const c = person(u, v); return c === 3 ? [200, 150, 125] : c ? [60, 60, 80] : leaf; }, person, look, {}, { place: { indoors: 0, night: 0, golden: 0, day: 0, [place]: 1 } });
      const i = 200 * r.w + 12; res.push({ look, place, leaf: leaf.join(' '), from: colour(r.before, i).hue, to: colour(r.after, i).hue });
    }
    return res;
  });
  for (const o of leaves) assert.ok(o.from - o.to < 9, `${o.look}, ${o.place}: leaves of ${o.leaf} turn from ${o.from.toFixed(0)} to ${o.to.toFixed(0)} degrees, towards orange`);
  return `leaves: ${Math.max(...leaves.map((o) => o.from - o.to)).toFixed(1)} degrees`;
});

// A dark person in front of an evening sky, with a soft outline that the map puts a little outside or inside: no pale and no orange line around them.
test(async (page) => {
  const lines = await page.evaluate(async () => {
    const res = [], w = 600, h = 800;
    for (const wider of [0.985, 1, 1.015]) {
      const body = (u, v) => { const c = person(u, v); return c === 4 ? 2 : c; }, soft = (u, v) => [-1.5, -0.5, 0.5, 1.5].map((d) => { const c = body(u + d / w, v); return c === 1 ? [26, 20, 20] : c ? [74, 48, 44] : [236, 168, 96]; }).reduce((a, b) => a.map((x, i) => x + b[i] / 4), [0, 0, 0]);
      const r = await shoot(soft, (u, v) => body(0.5 + (u - 0.5) / wider, v), 'g7x', {}, { w, h }), at = (x) => colour(r.after, 600 * w + x), sides = [at(90), at(160)];
      let bright = 0, loud = 0; for (let x = 108; x < 134; x++) { const c = at(x); bright = Math.max(bright, c.light - Math.max(...sides.map((q) => q.light))); loud = Math.max(loud, c.much - Math.max(...sides.map((q) => q.much))); }
      res.push({ wider, bright, loud, lift: sides[1].light });
    }
    return res;
  });
  for (const { wider, bright, loud, lift } of lines) assert.ok(lift > 0.4 && bright < 0.028 && loud < 0.02, `a map ${wider} times as wide: the outline is ${bright.toFixed(3)} brighter and ${loud.toFixed(3)} more colourful than what is beside it (skin ${lift.toFixed(2)})`);
  return `outline: ${Math.max(...lines.map((o) => o.bright)).toFixed(3)} ${Math.max(...lines.map((o) => o.loud)).toFixed(3)}`;
});

// More light does not flatten a face: the way the light falls on it stays, in the dark as well as in front of a bright sky.
test(async (page) => {
  const shape = await page.evaluate(async () => {
    const res = [], soft = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    for (const [where, back, level] of [['in the dark', [26, 24, 24], 0.36], ['in front of a bright sky', [214, 224, 240], 0.45]]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [212, 156, 128].map((c) => c * level * (0.6 + 0.4 * soft((u - 0.38) / 0.24))) : k === 4 ? [50, 50, 60] : k ? [6, 5, 5] : back; }, person, 'g7x', {}, { place: { indoors: 0, night: 0, golden: 0, day: 1 } });
      const at = (d, x) => { let s = 0; for (let y = 130; y < 142; y++) for (let i = -3; i < 4; i++) s += colour(d, y * r.w + x + i).light / 84; return s; }, logit = (l) => Math.log(l ** 3 / (1 - l ** 3)), side = (d) => logit(at(d, 178)) - logit(at(d, 122));
      res.push({ where, lift: r.lift, left: side(r.after) / side(r.before) });
    }
    return res;
  });
  for (const o of shape) assert.ok(o.lift > 0.5 && o.left > 0.55 && o.left < 1.35, `${o.where}: the light and the shade on a face keep ${(100 * o.left).toFixed(0)}% of their difference (${o.lift.toFixed(1)} more light)`);
  return `shading: ${shape.map((o) => `${(100 * o.left).toFixed(0)}%`).join(' ')}`;
});

// One correction for the whole picture: what is white in yellow light on people and behind them ends up with the same colour.
test(async (page) => {
  const whites = await page.evaluate(async () => {
    const by = [1, 0.86, 0.66], r = await shoot((u, v) => { const k = person(u, v); return (k === 3 ? [205, 155, 130] : k === 4 ? [205, 205, 205] : k ? [40, 34, 30] : [150, 150, 150]).map((c, i) => c * by[i]); }, person, 'g7x', {}, { place: { indoors: 1, night: 0, golden: 0, day: 0 } });
    const at = (d, x, y) => { const c = colour(d, y * r.w + x); return [c.x / c.light, c.y / c.light]; }; return { was: at(r.before, 150, 330), shirt: at(r.after, 150, 330), wall: at(r.after, 20, 200) };
  });
  assert.ok(Math.hypot(...whites.shirt) < 0.6 * Math.hypot(...whites.was) && Math.hypot(whites.shirt[0] - whites.wall[0], whites.shirt[1] - whites.wall[1]) < 0.02, `white in yellow light: shirt ${whites.shirt.map((x) => x.toFixed(3))}, wall ${whites.wall.map((x) => x.toFixed(3))}, in the photo ${whites.was.map((x) => x.toFixed(3))}`);
});

// What is white under a lamp gets whiter than the rest, and as much where it is bright as where it is darker. What has a colour of its own keeps it: a pink wall gets no
// grey halo where it is brighter, right beside a person, and blond hair stays blond, also where the network takes it for cloth.
test(async (page) => {
  const walls = await page.evaluate(async () => {
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), gam = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055), lit = (c, k) => c.map((x) => gam(Math.min(1, lin(x / 255) * k))), res = {};
    const many = (d, w, x, y) => { let s = 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const c = colour(d, (y + j) * w + x + i); s += c.much / c.light / 81; } return s; };      // how much colour, for its brightness
    for (const [what, paint, light] of [['pink', [200, 160, 146], [0, 0]], ['white', [213, 193, 165], [0.0124, 0.0522]]]) {
      const r = await shoot((u, v) => { const k = person(u, v), t = 1 - Math.min(Math.abs(u - 0.5) / 0.5, 1); return k === 3 ? [214, 162, 134] : k === 1 ? [70, 52, 42] : k ? (Math.abs(u - 0.5) < 0.12 ? [222, 184, 132] : [40, 44, 60]) : lit(paint, 0.35 + 0.85 * t); }, person, 'g7x', {}, { change: (s) => { s.cast = { ...s.cast, u: light[0], v: light[1] }; s.castS = { ...s.castS, u: light[0], v: light[1] }; } });
      const row = [12, 34, 56, 70].map((x) => many(r.after, r.w, x, 150)); res[what] = { was: many(r.before, r.w, 34, 150), row, rest: Math.hypot(r.rest[0], r.rest[1]), blond: many(r.after, r.w, 150, 300), blondWas: many(r.before, r.w, 150, 300) };
    }
    return res;
  });
  const { pink, white } = walls, even = (o) => Math.max(...o.row) / Math.min(...o.row), list = (o) => o.row.map((x) => x.toFixed(3)).join(' ');
  assert.ok(even(pink) < 1.12 && Math.min(...pink.row) > 0.85 * pink.was, `a pink wall has a colour of ${pink.was.toFixed(3)}, towards the person it becomes ${list(pink)}`);
  assert.ok(white.rest > 0.012 && Math.max(...white.row) < 0.82 * white.rest && even(white) < 1.25, `a white wall in yellow light: ${white.rest.toFixed(3)} of that light is left, on the wall ${list(white)}`);
  assert.ok(pink.blond > 0.95 * pink.blondWas, `blond hair that counts as cloth: colour ${pink.blondWas.toFixed(3)} -> ${pink.blond.toFixed(3)}`);
  return `pink wall: ${list(pink)}, white one in lamplight: ${list(white)} of ${white.rest.toFixed(3)}, blond: ${(100 * pink.blond / pink.blondWas).toFixed(0)}%`;
});

// Crisper, but without lines: where a dark sleeve ends before a bright wall, nothing gets darker than the sleeve or brighter than the wall, however far the sharpness is turned up.
test(async (page) => {
  const lines = await page.evaluate(async () => {
    const res = [], w = 600, h = 800, bare = (u, v) => { const c = person(u, v); return c === 4 ? 2 : c; };
    for (const [what, parts, inside, behind] of [['a sleeve before a bright wall', person, [52, 54, 60], [205, 205, 208]], ['an arm before a dark wall', bare, [214, 164, 140], [58, 60, 66]]]) for (const sharp of [0.35, 1]) {
      const soft = (u, v) => [-1.5, -0.5, 0.5, 1.5].map((d) => (parts(u + d / w, v) ? (parts(u + d / w, v) === 1 ? [30, 26, 25] : inside) : behind)).reduce((a, b) => a.map((x, i) => x + b[i] / 4), [0, 0, 0]);
      const r = await shoot(soft, parts, 'g7x', { sharp }, { w, h }), at = (x) => { let s = 0; for (let y = 590; y < 610; y++) s += colour(r.after, y * w + x).light / 20; return s; }, sides = [at(96), at(146)]; let over = 0;
      for (let x = 108; x < 134; x++) over = Math.max(over, at(x) - Math.max(...sides), Math.min(...sides) - at(x));
      res.push({ what: `${what}, sharpness ${100 * sharp}`, over });
    }
    return res;
  });
  for (const o of lines) assert.ok(o.over < 0.012, `${o.what}: a line that sticks out by ${o.over.toFixed(3)}`);
  return `lines: ${Math.max(...lines.map((o) => o.over)).toFixed(3)}`;
});

// Skin keeps its fine detail, or it would look like plastic. Only the slider takes it away. And very bright skin, which has next to no colour, gets no patches.
test(async (page) => {
  const skin = await page.evaluate(async () => {
    const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s) - 0.5; }, res = [];
    const spread = (d, w, f) => { let n = 0, m = 0, q = 0; for (let y = 236; y < 300; y++) for (let x = 268; x < 332; x++) { const v = f(d, y * w + x); n++; m += v; q += v * v; } return Math.sqrt(Math.max(q / n - (m / n) ** 2, 0)); };
    for (const smooth of [0.35, 1]) {
      const r = await shoot((u, v) => { const k = person(u, v), x = u * 600, y = v * 800; return k === 3 ? [205, 154, 130].map((c) => c * (1 + 0.035 * Math.sin(x * 1.9 + 2 * Math.sin(y * 0.7)) * Math.sin(y * 1.7))) : k === 4 ? [90, 90, 100] : k ? [36, 30, 28] : [120, 124, 128]; }, person, 'g7x', { smooth }, { w: 600, h: 800 });
      res.push(spread(r.after, r.w, (d, i) => colour(d, i).light) / spread(r.before, r.w, (d, i) => colour(d, i).light));
    }
    const r = await shoot((u, v) => { const k = person(u, v), x = Math.floor(u * 600 / 6), y = Math.floor(v * 800 / 6); return k === 3 ? (v < 0.42 ? [244, 239, 236].map((c, i) => c + 18 * hash(x, y) + 3 * hash(x + 31 * i, y)) : [214, 160, 136]) : k === 4 ? [90, 90, 100] : k ? [36, 30, 28] : [120, 124, 128]; }, person, 'g7x', {}, { w: 600, h: 800 });
    return { detail: res, patches: Math.max(...['x', 'y'].map((k) => spread(r.after, r.w, (d, i) => colour(d, i)[k]) / spread(r.before, r.w, (d, i) => colour(d, i)[k]))) };
  });
  assert.ok(skin.detail[0] > 0.85 && skin.detail[0] < 1.25 && skin.detail[1] < 0.75 * skin.detail[0], `fine detail on skin: ${(100 * skin.detail[0]).toFixed(0)}%, smoothed ${(100 * skin.detail[1]).toFixed(0)}%`);
  assert.ok(skin.patches < 1.4, `the colour of very bright skin varies ${skin.patches.toFixed(2)} times as much as in the photo`);
  return `skin: ${skin.detail.map((x) => `${(100 * x).toFixed(0)}%`).join(' ')}, patches ${skin.patches.toFixed(2)}`;
});

// The picture that is saved looks like the one on the screen, whatever size they have.
test(async (page) => {
  const sizes = await page.evaluate(async () => {
    const small = {}, res = []; for (const w of [300, 900]) {
      const r = await shoot((u, v) => { const k = person(u, v); return k === 3 ? [120, 84, 68] : k === 4 ? [90, 30, 40] : k ? [30, 24, 22] : [40, 44, 60]; }, person, 'g7x', {}, { w, h: w * 4 / 3, place: { indoors: 1, night: 1, golden: 0, day: 0 } });
      for (const [what, x, y] of [['face', 0.5, 0.34], ['shirt', 0.5, 0.8], ['wall', 0.08, 0.5]]) { let s = 0; const n = Math.round(0.02 * w); for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) s += lum(r.after, Math.round(y * r.h + j) * r.w + Math.round(x * r.w + i)) / (2 * n + 1) ** 2; if (w === 300) small[what] = s; else res.push({ what, small: small[what], large: s }); }
    }
    return res;
  });
  for (const o of sizes) assert.ok(Math.abs(o.small - o.large) < 3, `${o.what}: ${o.small.toFixed(1)} in a small picture, ${o.large.toFixed(1)} in a large one`);
});

// Leaves are detail, not noise. Noise on top of them is noise.
test(async (page) => {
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
  return `noise: ${noise.clean.toFixed(4)} / ${noise.noisy.toFixed(4)}`;
});

// Three pages side by side, or it would take more than a minute.
let failed = 0; const notes = [];
await Promise.all([0, 1, 2].map(async () => {
  const { page, errors } = await app.open({ path: '#convert' }); await prepare(page);
  while (tests.length) { const run = tests.shift(); try { const note = await run(page); if (note) notes.push(note); assert.deepEqual(errors, [], 'no console errors'); } catch (e) { failed++; console.error(e); errors.length = 0; } }
}));
await app.close();
console.log(failed ? `${failed} render checks failed` : `render test passed (${notes.join(', ')})`);
process.exit(failed ? 1 : 0);
