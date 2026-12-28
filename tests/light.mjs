// The last touch on a photo, in numbers: what the finished picture takes from the second
// look (blend.js), that no border is left in the light (calm.js), and where skin shines
// (shine.js). Runs in Node, without a browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calm, prepareCalm } from '../js/calm.js';
import { wanted, correction } from '../js/blend.js';
import { shineOf, spanOf } from '../js/shine.js';

let seed = 5; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const w = 160, h = 200, n = w * h, grid = (f) => Float32Array.from({ length: n }, (_, i) => f(i % w, Math.floor(i / w)));
const finite = (maps, what) => { for (const v of maps) for (const x of v) assert.ok(Number.isFinite(x), `${what}: every number is one`); };

// ── No border in the light where the photo has none ──
{
  const gam = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055), lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  // base(x, y): the photo in 0..255; gain(x, y): how many times as much light the edit has there; who(x, y): how sure it is a person.
  const run = (base, gain, who, faces = []) => {
    const photo = new Uint8Array(n * 4), edit = new Uint8Array(n * 4), person = grid(who);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, c = base(x, y); for (let j = 0; j < 3; j++) { photo[i * 4 + j] = c[j]; edit[i * 4 + j] = Math.min(255, gam(Math.min(1, lin(c[j]) * gain(x, y)))); } edit[i * 4 + 3] = 255 * person[i]; }
    const [l, a, b] = calm(prepareCalm(photo, w, h, person), edit, faces); finite([l, a, b], 'calm');
    return { l, a, b, ln: (x, y) => Math.log(gain(x, y)) / 3 + l[y * w + x] };      // ln of the lightness, which is about the third root of the light
  };
  const smooth = (x, y) => [150 - 40 * x / w, 140 - 30 * y / h, 130 - 20 * x / w], nobody = () => 0;
  const jump = (r, x, d) => { let s = 0; for (let y = 60; y < 140; y++) s += r.ln(x + d, y) - r.ln(x - d, y); return s / 80; };

  // A wall gets twice the light on the right of a line that is not there: the line goes.
  const wall = run(smooth, (x) => (x < 80 ? 1 : 2), nobody);
  assert.ok(Math.abs(jump(wall, 80, 3)) < 0.35 * Math.log(2) / 3, `${(300 * jump(wall, 80, 3) / Math.log(2)).toFixed(0)}% of a border in the light on a smooth wall is left`);

  // Where the wall ends in the photo as well, the light may change.
  const corner = run((x) => (x < 80 ? [60, 60, 66] : [190, 180, 170]), (x) => (x < 80 ? 1 : 2), nobody);
  assert.ok(jump(corner, 80, 3) > 0.7 * Math.log(2) / 3, `only ${(300 * jump(corner, 80, 3) / Math.log(2)).toFixed(0)}% of the light is left at an edge the photo has`);

  // The light of a flash ends where the person ends, if one can see where that is.
  const body = (x, y) => (Math.abs(x - 80) < 34 && y > 50 ? 1 : 0), lit = run((x, y) => (body(x, y) ? [176, 128, 104] : [70, 74, 84]), (x, y) => (body(x, y) ? 2.6 : 0.7), body, [{ x: 80, y: 90, size: 40 }]);
  assert.ok(lit.ln(80, 90) - lit.ln(20, 90) > 0.75 * Math.log(2.6 / 0.7) / 3, 'a person in the light of a flash stays brighter than the room');
  assert.ok(Math.abs(lit.l[90 * w + 80]) < 0.03, `a face changes its brightness by ${(100 * lit.l[90 * w + 80]).toFixed(1)}%`);

  // Teeth do not get darker with the white wall behind the person.
  const tooth = (x, y) => Math.abs(x - 80) < 9 && Math.abs(y - 100) < 4, smile = run((x, y) => (tooth(x, y) ? [246, 240, 228] : body(x, y) ? [130, 84, 62] : [250, 248, 244]), (x, y) => (body(x, y) ? 1 : 0.55), body, [{ x: 80, y: 90, size: 40 }]);
  assert.ok(smile.ln(80, 100) > -0.08, `white teeth in front of a wall that gets darker lose ${(-100 * smile.ln(80, 100)).toFixed(0)}% of their brightness`);

  // Light that changes slowly is left alone, and so is an edit that does nothing.
  for (const [what, gain, most] of [['slowly changing light', (x) => 1 + x / w, 0.02], ['no edit', () => 1, 0.004]]) {
    let worst = 0; for (const v of run(smooth, gain, nobody).l) worst = Math.max(worst, Math.abs(v));
    assert.ok(worst < most, `${what} is changed by ${(100 * worst).toFixed(1)}%`);
  }
}

// ── What the finished picture takes from the second look ──
// photo: lightness 0..1 and both colours (as in measure() of calm.js); first, second: what each edit changes of ln(lightness).
{
  const zero = () => new Float32Array(n), body = (x, y) => (Math.abs(x - 80) < 40 && y > 40 ? 1 : 0);
  const run = ({ photo, a = () => 0, b = () => 0, first = () => 0, second = () => 0, person = body, skin = () => 0, hair = () => 0, sky = () => 0, faces = [], amount = 1 }) => {
    const both = (f) => [grid(f), zero(), zero()], r = wanted({ w, h, O: [grid((x, y) => Math.log(photo(x, y))), grid(a), grid(b)], first: both(first), second: both(second), person: grid(person), skin: grid((x, y) => person(x, y) * skin(x, y)), hair: grid((x, y) => person(x, y) * hair(x, y)), sky: grid(sky), face: 40, faces, amount });
    finite([...r.on, ...r.back], 'blend'); return { on: (x, y) => r.on[0][y * w + x], tint: (x, y) => [r.on[1][y * w + x], r.on[2][y * w + x]], back: (x, y) => r.back[0][y * w + x], behind: (x, y) => [r.back[1][y * w + x], r.back[2][y * w + x]] };
  };
  const all = () => 1, tan = { a: () => 0.08, b: () => 0.13, skin: all };

  // Skin in the dark gets the light it lacks; skin that is bright already does not.
  const dim = run({ photo: () => 0.35, second: () => 0.5, ...tan }).on(80, 120), fair = run({ photo: () => 0.85, second: () => 0.3, ...tan }).on(80, 120);
  assert.ok(dim > 0.4 && fair < 0.03, `more light on dark skin: ${dim.toFixed(2)}, on bright skin: ${fair.toFixed(2)}`);
  // White cloth gets all of it, up to white; a coloured shirt only half.
  const white = run({ photo: () => 0.75, second: () => 0.18 }).on(80, 120), red = run({ photo: () => 0.5, second: () => 0.18, a: () => 0.3 }).on(80, 120);
  assert.ok(white > 0.15 && red < 0.11, `more light on a white shirt: ${white.toFixed(2)}, on a red one: ${red.toFixed(2)}`);
  // Black hair under a veil of light becomes black again; blond hair stays as it is.
  const black = run({ photo: () => 0.45, second: () => -0.55, hair: all }).on(80, 120), blond = run({ photo: () => 0.6, second: () => -0.1, hair: all }).on(80, 120);
  assert.ok(black < -0.35 && Math.abs(blond) < 0.02, `light on black hair: ${black.toFixed(2)}, on blond hair: ${blond.toFixed(2)}`);
  // Dark brown hair keeps its brown, hair that has turned blue loses that; a black shirt that is a little red becomes black.
  const [brown, blue, shirt] = [[0.10, 0.09, 1], [0, -0.10, 1], [0.10, 0.05, 0]].map(([a, b, hair]) => run({ photo: () => 0.2, a: () => a, b: () => b, hair: () => hair }).tint(80, 120));
  assert.ok(Math.min(...brown) > -0.01 && Math.max(...brown) < 0.05, `the colour of brown hair changes by ${brown.map((x) => x.toFixed(3))}`);
  assert.ok(blue[1] > 0.04 && shirt[0] < -0.04, `blue in black hair changes by ${blue[1].toFixed(3)}, red in a black shirt by ${shirt[0].toFixed(3)}`);
  // Pale blonde hair gets a little richer, chestnut hair in the sun does not.
  const [blonde, chestnut] = [[0.02, 0.10], [0.20, 0.25]].map(([a, b]) => run({ photo: () => 0.55, a: () => a, b: () => b, hair: all }).tint(80, 120));
  assert.ok(blonde[1] > 0.008 && Math.max(...chestnut.map(Math.abs)) < 0.005, `blonde hair gets ${blonde[1].toFixed(3)} yellower, chestnut hair ${chestnut.map((x) => x.toFixed(3))}`);
  // Shoulders and arms are a little darker and richer than the face.
  const beach = run({ photo: () => 0.55, ...tan, faces: [{ x: 80, y: 70, size: 30 }] }), [face, chest] = [[80, 70], [80, 160]].map(([x, y]) => [beach.on(x, y), Math.hypot(...beach.tint(x, y).map((v, i) => v + [0.08, 0.13][i]))]);
  assert.ok(chest[0] < face[0] - 0.005 && chest[0] > face[0] - 0.05 && chest[1] > 1.04 * face[1] && chest[1] < 1.15 * face[1], `light on face and chest: ${face[0].toFixed(3)}, ${chest[0].toFixed(3)}; colour: ${face[1].toFixed(3)}, ${chest[1].toFixed(3)}`);
  // One side of a face in the shade gets softer, but not without a flash.
  // A chest keeps more of its shape than a face.
  const shade = (amount, faces) => { const r = run({ photo: (x) => (x > 84 ? 0.45 : 0.62), ...tan, faces, amount }); return r.on(94, 120) - r.on(66, 120); }, close = [{ x: 80, y: 120, size: 60 }];
  assert.ok(shade(1, close) > 0.10 && Math.abs(shade(0, close)) < 0.01, `the shade gets lighter by ${shade(1, close).toFixed(2)}, without a flash by ${shade(0, close).toFixed(2)}`);
  assert.ok(shade(1, []) > 0.05 && shade(1, []) < 0.85 * shade(1, close), `on the body it gets lighter by ${shade(1, []).toFixed(2)}`);

  // A phone in front of a bright sky, held by a hand nobody has found: the second look takes light away from it, and
  // from the sky beside it, where the map of the sky is unsure. No smoke around it.
  const phone = (x, y) => Math.abs(x - 135) < 10 && Math.abs(y - 60) < 22, beside = (x, y) => Math.abs(x - 135) < 14 && Math.abs(y - 60) < 26;
  const smoke = run({ photo: (x, y) => (phone(x, y) ? 0.2 : 0.93), second: (x, y) => (phone(x, y) ? -0.6 : beside(x, y) ? -0.2 : 0), sky: (x, y) => (phone(x, y) ? 0 : beside(x, y) ? 0.5 : 1), person: (x, y) => (x < 70 && y > 80 ? 1 : 0) });
  const veil = Math.max(...[[122, 60], [135, 35], [148, 70], [118, 88]].map(([x, y]) => Math.abs(smoke.back(x, y) - smoke.back(20, 20))));
  assert.ok(veil < 0.02 && smoke.back(135, 60) < -0.3, `around a dark phone the sky is off by ${(100 * veil).toFixed(0)}%, the phone by ${smoke.back(135, 60).toFixed(2)}`);
  // What is bright all over behind people steps back a little, a colourful landscape less than a pale room, and it keeps its colour. A dark room stays as it is.
  const land = run({ photo: () => 0.8, a: () => -0.05, b: () => -0.15 }), [open, bright, dark] = [land, run({ photo: () => 0.8 }), run({ photo: () => 0.25 })].map((r) => r.back(10, 20));
  assert.ok(bright < -0.05 && open < -0.02 && open > bright && Math.abs(dark) < 0.01, `light behind people: a landscape ${open.toFixed(2)}, a white room ${bright.toFixed(2)}, a dark one ${dark.toFixed(2)}`);
  assert.ok(land.behind(10, 20)[1] < -0.004, 'less light, but not less colour');
}

// ── Black, white, tiny and narrow pictures, faces at the edge of the picture ──
for (const [cw, ch] of [[8, 8], [8, 300], [300, 9]]) for (const v of [0, 255, 128]) for (const full of [false, true]) {
  const k = cw * ch, some = () => Uint8Array.from({ length: k * 4 }, () => 255 * rnd()).buffer;
  const out = correction({ photo: new Uint8Array(k * 4).fill(v).buffer, first: some(), second: full ? some() : null, parts: full ? some() : null, w: cw, h: ch, of: `${cw} ${ch} ${v}`, faces: [{ x: 0, y: ch, size: 4 }], span: 4, amount: 1 });
  for (const m of [out.on, out.back]) assert.ok(m.length === k * 4 && m.every((x) => (x & 0x7c00) !== 0x7c00), `${cw} x ${ch}, all ${v}, ${full ? 'both looks' : 'one look'}`);
}

// ── Where skin shines ── The mean of many faces, seen from the front and turned to the side.
{
  const mean = JSON.parse(await readFile(new URL('./face.json', import.meta.url))), size = 0.42 * h;      // x, y, z of 468 points; 1 is the size of the face
  const face = (turn) => { const c = Math.cos(turn), s = Math.sin(turn), P = new Float32Array(468 * 3); for (let i = 0; i < 468; i++) { const [x, y, z] = mean.slice(i * 3, i * 3 + 3); P[i * 3] = 0.5 + (x * c + z * s) * size / w; P[i * 3 + 1] = 0.5 + y * size / h; P[i * 3 + 2] = (z * c - x * s) * size / w; } return { P }; };
  const whole = grid(() => 1), looks = [{ w: 4, h: 4, n: new Float32Array(48), m: new Float32Array(16), d: new Float32Array(16), s: new Float32Array(16) }];      // the shape network has seen nobody
  const at = (f, i) => Math.floor(f.P[i * 3 + 1] * h) * w + Math.floor(f.P[i * 3] * w), share = (m, over) => m.reduce((a, x) => a + (x > over ? 1 : 0), 0) / (size * size);
  const front = face(0), a = shineOf([front], w, h, looks, whole), side = face(0.75), b = shineOf([side], w, h, looks, whole);
  assert.ok(Math.abs(spanOf([front], w, h) * h - size) < 0.1 * size, 'the size of the face');
  let top = 0; a.forEach((x, i) => { if (x > a[top]) top = i; }); const lips = Math.max(a[at(front, 0)], a[at(front, 17)]);
  assert.ok(a[top] > 90 && Math.abs(top % w - w / 2) < 0.05 * size && lips < 30, `it shines the most (${a[top]}) ${((top % w - w / 2) / size).toFixed(2)} beside the middle of the face, and on the lips ${lips}`);
  assert.ok(share(a, 60) > 0.002 && share(a, 60) < 0.10, `${(100 * share(a, 60)).toFixed(1)}% of a face shines`);
  assert.ok(share(b, 60) < 0.05, `${(100 * share(b, 60)).toFixed(1)}% of a face seen from the side shines`);
  assert.equal(Math.max(...shineOf([], w, h, looks, grid(() => 0))), 0, 'nobody, no shine');
}

console.log('light test passed');
