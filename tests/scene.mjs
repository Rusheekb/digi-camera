// Feeds the photo analysis difficult input and checks that every number it
// hands to the renderer is a sensible one. Needs no browser: node tests/scene.mjs
import assert from 'node:assert/strict';
import { analyse, learnSky, plan, CLASSES } from '../js/scene.js';
import { LOOKS, BASE, TOOLS, lookParams } from '../js/looks.js';
import { signsOf } from '../js/faces.js';

let state = 1;
const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647;
const W = 96, H = 128;

// A person (face, hair, body, clothes) in front of a background, or parts of that.
function photo({ skin = [190, 140, 115], cloth = [240, 240, 240], hair = [30, 25, 25], back = [90, 100, 110], noise = 6, black = 0, people = 1, sure = 1, paint = skin } = {}) {
  const px = new Uint8ClampedArray(W * H * 4), data = new Uint8Array(W * H * CLASSES);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let c = back, k = 0;
    for (let p = 0; p < people; p++) {
      const cx = W * (p + 1) / (people + 1), r = W / (people + 1) / 3.2, dx = (x - cx) / r, dy = (y - H * 0.32) / (r * 1.3);
      if (dx * dx + (dy + 0.35) ** 2 < 1.7 && dy < -0.2) { c = hair; k = 1; }
      if (dx * dx + dy * dy < 1) { c = paint; k = 3; }
      if (dy >= 1 && Math.abs(dx) < 1.6) { c = dy < 1.5 ? skin : cloth; k = dy < 1.5 ? 2 : 4; }
    }
    for (let j = 0; j < 3; j++) px[i * 4 + j] = c[j] + (rnd() - 0.5) * noise;
    if (rnd() < black) px.fill(0, i * 4, i * 4 + 3);        // dead black pixels, also on skin
    px[i * 4 + 3] = 255;
    data[i * CLASSES + k] = 255 * sure; if (k) data[i * CLASSES] = 255 * (1 - sure);
  }
  return [px, W, H, { w: W, h: H, data, box: { x: 0, y: 0, w: 1, h: 1 } }];
}

const PLACES = { indoors: { indoors: 1, night: 0, golden: 0, day: 0 }, night: { indoors: 0, night: 1, golden: 0, day: 0 }, golden: { indoors: 0, night: 0, golden: 1, day: 0 }, day: { indoors: 0, night: 0, golden: 0, day: 1 } };

function check(name, [px, w, h, seg], { aim = null, place = null, faces = [], form = null } = {}) {
  const scene = analyse(px, w, h, { seg, aim, place, faces, form });
  for (const key of ['light', 'marks', 'tint', 'probe', 'person', 'skinMap']) {
    for (const v of scene[key] || []) assert.ok(Number.isFinite(v), `${name}: ${key} holds ${v}`);
  }
  // The colour of the light can differ over the skin, but never by this much.
  for (let i = 0; i < scene.tint.length; i += 4) assert.ok(Math.abs(scene.tint[i] - 128) < 90 && Math.abs(scene.tint[i + 1] - 128) < 110, `${name}: tint ${scene.tint[i]}, ${scene.tint[i + 1]}`);
  const looks = LOOKS.map((l) => lookParams(l.id));
  for (const t of TOOLS) looks.push({ ...BASE, [t.key]: t.min }, { ...BASE, [t.key]: t.max });
  for (const look of looks) {
    const u = plan(scene, look);
    for (const [k, v] of Object.entries(u)) for (const x of [v].flat()) if (typeof x === 'number') assert.ok(Number.isFinite(x), `${name}: ${k} is ${x}`);
    assert.ok(u.lift > -3 && u.lift < 6, `${name}: lift ${u.lift}`);
  }
  return scene;
}

check('plain', photo());
check('black pixels', photo({ black: 0.05 }));
check('all black', photo({ skin: [0, 0, 0], cloth: [0, 0, 0], hair: [0, 0, 0], back: [0, 0, 0], noise: 0 }));
check('all white', photo({ skin: [255, 255, 255], cloth: [255, 255, 255], hair: [255, 255, 255], back: [255, 255, 255], noise: 0 }));
check('grey', photo({ skin: [150, 150, 150], cloth: [90, 90, 90], hair: [20, 20, 20], back: [120, 120, 120], noise: 0 }));
check('nobody', photo({ people: 0 }));
check('nobody, tapped', photo({ people: 0 }), { aim: { x: 0.5, y: 0.5 } });
check('three people', photo({ people: 3 }));
check('deep skin', photo({ skin: [92, 60, 46] }));
check('orange light', photo({ skin: [230, 120, 40], cloth: [235, 160, 70], back: [120, 60, 15] }));
check('blue light', photo({ skin: [90, 90, 170], cloth: [130, 150, 240], back: [30, 40, 120] }));
for (let i = 0; i < 60; i++) {
  const c = () => [rnd() * 255, rnd() * 255, rnd() * 255];
  check(`random ${i}`, photo({ skin: c(), cloth: c(), hair: c(), back: c(), noise: rnd() * 60, black: rnd() < 0.3 ? 0.2 : 0, people: Math.floor(rnd() * 4), sure: 0.3 + 0.7 * rnd() }), { place: Object.values(PLACES)[i % 5] });
}

// A face the network is less and less sure of must not change brightness in a jump.
let last = null, step = 0;
for (let sure = 0.30; sure <= 0.80; sure += 0.02) {
  state = 7; const lift = plan(check(`sure ${sure}`, photo({ skin: [96, 66, 52], cloth: [60, 60, 66], sure })), lookParams('g7x')).lift;
  if (last !== null) step = Math.max(step, Math.abs(lift - last)); last = lift;
}
assert.ok(step < 0.5, `the light jumps by ${step.toFixed(2)} when a face is found`);

// The flash lights a person, it does not change who they are: the deeper the
// skin, the deeper it stays, and a well-lit face is left as it is.
const lightness = (rgb) => { const [r, g, b] = rgb.map((v) => (v / 255) ** 2.2); return Math.cbrt(0.21 * r + 0.68 * g + 0.11 * b); };
const after = (skin, more = {}) => { state = 3; const s = check('skin', photo({ skin, noise: 14, ...more })); return { s, L: plan(s, lookParams('g7x')).toneL }; };
const TONES = [[74, 47, 36], [120, 80, 60], [176, 128, 102], [222, 178, 152]].map((c) => ({ from: lightness(c), ...after(c) }));
for (let i = 1; i < TONES.length; i++) assert.ok(TONES[i].L > TONES[i - 1].L + 0.02, `skin tones move together: ${TONES.map((t) => t.L.toFixed(2))}`);
for (const deep of [0, 0.5, 1]) {
  const { s } = after([110, 74, 56]), L = 0.52; s.skin.deep = deep; s.skin.fair = 0; s.skin.L = L;
  const gain = plan(s, lookParams('g7x')).toneL - L;
  assert.ok(gain > -0.03 && gain < [0.13, 0.09, 0.05][deep * 2], `depth ${deep}: a face of ${L} gains ${gain.toFixed(3)}`);
}

// The background falls away in a room, stays visible outdoors, and nearly
// disappears in the Night look; and it never gets brighter.
const drop = (place, look = 'g7x') => { state = 5; return plan(check(`background ${place}`, photo({ back: [150, 150, 160], cloth: [120, 40, 60] }), { place: PLACES[place] }), lookParams(look)).drop; };
assert.ok(drop('indoors') > drop('day') + 0.2 && drop('day') > 0.1, `background indoors ${drop('indoors').toFixed(2)}, outdoors ${drop('day').toFixed(2)}`);
assert.ok(drop('night', 'night') > drop('night') + 0.5, 'the Night look should be darker');
// The light in the room has a colour of its own: what is known about the light on
// the person must not hide a bluish wall, nor invent a yellow one.
const wall = (back) => check('coloured wall', photo({ back }), { place: PLACES.indoors }).cast.v;
assert.ok(wall([120, 132, 158]) < -0.02 && Math.abs(wall([135, 135, 135])) < 0.01 && wall([160, 142, 112]) > 0.01, `the light on a blue, grey and yellow wall: ${[[120, 132, 158], [135, 135, 135], [160, 142, 112]].map((c) => wall(c).toFixed(3))}`);

// A face painted green is no reason to turn hair and clothes pink. In green light, where
// everything is green, the light is what gets corrected.
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const points = Float32Array.from({ length: 478 * 3 }, (_, i) => { const j = OVAL.indexOf(Math.floor(i / 3)), at = j < 0 ? i : j * Math.PI / 18, r = j < 0 ? 0.1 : 1, size = W / 2 / 3.2; return [0.5 + r * size * Math.sin(at) / W, 0.32 - r * 1.3 * size * Math.cos(at) / H, 0][i % 3]; });
const seen = { skin: [200, 150, 125], cloth: [225, 225, 225], hair: [70, 48, 38], back: [90, 100, 110] }, PAINT = [70, 165, 75];
const light = (more) => { const { castS } = check('face paint', photo({ ...seen, ...more }), { place: PLACES.indoors, faces: [{ P: points, score: 9 }] }); return Math.hypot(castS.u, castS.v); };
const lit = (by, more = {}) => light(Object.fromEntries(Object.entries({ ...seen, ...more }).map(([k, c]) => [k, c.map((x, j) => x * by[j])])));
const inPaint = [light({ paint: PAINT }), light({ paint: PAINT, skin: PAINT })], inGreen = lit([0.55, 1, 0.45]), inBlue = [[30, 25, 25], [125, 58, 34], [200, 150, 70]].map((hair) => lit([0.42, 0.6, 1], { hair }));
assert.ok(Math.max(...inPaint) < 0.02 && inGreen > 0.06, `the light on a painted face, and on all painted skin: ${inPaint.map((x) => x.toFixed(3))}; in green light: ${inGreen.toFixed(3)}`);
assert.ok(inBlue[0] > 0.1 && inBlue.every((x) => Math.abs(x - inBlue[0]) < 0.02), `blue light is found whatever colour the hair is, black, red or blond: ${inBlue.map((x) => x.toFixed(3))}`);      // red and golden hair hardly look blue in it
// Green hair looks brown in red light, and pink hair in green light: as if the light were white.
const dyed = [[[1, 0.4, 0.35], [75, 120, 75]], [[0.55, 1, 0.45], [215, 90, 150]]].map(([by, hair]) => [lit(by, { hair }), lit(by)]);
assert.ok(dyed.every(([x, plain]) => plain > 0.05 && Math.abs(x - plain) < 0.02), `coloured light is found on dyed hair as well, compared with brown hair: ${dyed.map((d) => d.map((x) => x.toFixed(3)).join(' and '))}`);

// A sky that only gets darker towards the corners is sky up to the corners, also
// when trees stand in it. Where it stopped, the photo would get an outline.
const [corners, , , view] = photo({ noise: 0 });
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = y * W + x, dark = Math.min(Math.max((Math.hypot(x / W - 0.5, y / H - 0.4) - 0.36) / 0.24, 0), 1);
  if (view.data[i * CLASSES]) (y > 0.65 * H ? [150, 140, 122] : y > 0.25 * H && x % 6 < 2 ? [70, 110, 60] : [120, 160, 178].map((c) => c * (1 - 0.9 * dark))).forEach((c, j) => { corners[i * 4 + j] = c; });
}
const { light: map, lightW } = check('dark corners', [corners, W, H, view], { place: PLACES.day }), top = Array.from({ length: lightW }, (_, x) => map[(2 * lightW + x) * 4 + 2]);
assert.ok(Math.max(...top) < -0.5, `the top of the sky, from corner to corner: ${top.filter((_, x) => x % 8 === 0).map((v) => v.toFixed(1))}`);

// The second look knows better what is sky: the first edit goes by it, on the left (sky after all) and on the right (a white wall). Once is enough.
{
  const one = check('sky, once more', [corners, W, H, view], { place: PLACES.day }), { lightW: sw, lightH: sh } = one, wall = one.light.slice(); for (let i = 2; i < wall.length; i += 4) wall[i] = ((i >> 2) % sw) < sw / 2 ? -0.9 : 0;
  const told = learnSky(one, { ...one, light: wall, open: 0.9, blueSky: 0.8, cleanSky: 0.3 }), sides = [[], []]; one.light.forEach((z, i) => { if (i % 4 === 2) sides[((i >> 2) % sw) < sw / 2 ? 0 : 1].push(z); });
  assert.ok(told && Math.max(...sides[0]) < -0.89 && Math.min(...sides[1]) > -0.001 && one.blueSky === 0.8, `sky on the left only: ${sides.map((s) => `${Math.min(...s).toFixed(2)} to ${Math.max(...s).toFixed(2)}`).join(', ')}`);
  assert.ok(one.probe[4] === one.light[2] && !learnSky(one, { ...one, light: wall }) && !learnSky({ ...one, taught: false }, null), 'once is enough, and nothing without a second look');
}

// The network flickers on the coat of someone out of focus at the front. Where it
// has to be guessed what is lit, the light runs out slowly instead of tearing.
const half = (x) => { const e = (x >> 10) & 31, m = x & 1023; return (x & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); };
for (const seed of [1, 2, 3]) {
  state = seed * 7919; const w = 192, h = 256, px = new Uint8ClampedArray(w * h * 4), data = new Uint8Array(w * h * CLASSES), waves = Array.from({ length: 6 }, () => [rnd() * 0.16 - 0.08, rnd() * 0.16 - 0.08, rnd() * 6.3]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = w / 7, dx = (x - w * 0.62) / r, dy = (y - h * 0.3) / (r * 1.3); let c = [150, 140, 110], k = 0, sure = 1;
    if (dx * dx + (dy + 0.35) ** 2 < 1.7 && dy < -0.2) { c = [30, 25, 25]; k = 1; }
    if (dx * dx + dy * dy < 1) { c = [170, 120, 95]; k = 3; }
    if (dy >= 1 && Math.abs(dx) < 1.6) { c = dy < 1.5 ? [170, 120, 95] : [190, 60, 40]; k = dy < 1.5 ? 2 : 4; }
    if (x < w * 0.34 && y > h * 0.12) { const s = 1 + 0.2 * Math.sin(y / 60 + x / 50); c = [86 * s, 92 * s, 78 * s]; k = 4; sure = Math.max(0, Math.min(1, 0.5 + 0.35 * waves.reduce((a, [u, v, p]) => a + Math.sin(u * x + v * y + p), 0))); }
    for (let j = 0; j < 3; j++) px[i * 4 + j] = c[j] + (rnd() - 0.5) * 4;
    px[i * 4 + 3] = 255; data[i * CLASSES + k] = 255 * sure; if (k) data[i * CLASSES] = 255 * (1 - sure);
  }
  const { person } = check('flickering coat', [px, w, h, { w, h, data, box: { x: 0, y: 0, w: 1, h: 1 } }], { place: PLACES.indoors }), m = Float32Array.from({ length: w * h }, (_, i) => half(person[i * 4 + 3]) + [0, 1, 2].reduce((a, j) => a + half(person[i * 4 + j]) * px[i * 4 + j] / 255, 0));
  let most = 0; for (let y = Math.round(h * 0.2); y < h - 8; y++) for (let x = 4; x < w * 0.28; x++) { const i = y * w + x; most = Math.max(most, Math.abs(m[i + 4] - m[i - 4]), Math.abs(m[i + 4 * w] - m[i - 4 * w])); }
  assert.ok(most < 0.6, `light on a coat out of focus: a border of ${most.toFixed(2)} within 8 pixels`);
}

// A gap between an arm and the body. The network for people hesitates around it, the one for shapes sees through as well: it stays open.
const gapped = (seen) => {
  state = 11; const w = 192, h = 256, px = new Uint8ClampedArray(w * h * 4), data = new Uint8Array(w * h * CLASSES), W = w / 2, H = h / 2, form = { w: W, h: H, box: { x: 0, y: 0, w: 1, h: 1 }, n: new Float32Array(W * H * 3), m: new Float32Array(W * H), d: new Float32Array(W * H), s: new Float32Array(W * H), g: new Float32Array(W * H * 3) };
  const inside = (x, y) => Math.abs(x - 96) < 60 && y > 80, gap = (x, y) => Math.hypot((x - 70) / 8, (y - 170) / 13), head = (x, y) => Math.hypot((x - 96) / 24, (y - 48) / 31) < 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, q = gap(x, y), face = head(x, y), body = inside(x, y), skin = face || (body && q >= 1), sure = body && !face ? (q < 0.9 ? 0.1 : q < 1.1 ? 0.4 : q < 2.6 ? 0.75 : 1) : 1, c = skin ? [120, 82, 66] : [62, 64, 72];
    for (let j = 0; j < 3; j++) px[i * 4 + j] = c[j] + (rnd() - 0.5) * 4;
    px[i * 4 + 3] = 255; if (face || body) { data[i * CLASSES + (face ? 3 : 2)] = 255 * sure; data[i * CLASSES] = 255 * (1 - sure); } else data[i * CLASSES] = 255;
    if (x % 2 && y % 2) { const j = (y >> 1) * W + (x >> 1), on = face || (body && (q >= 1 || !seen)); form.m[j] = on ? 1 : 0; form.d[j] = on ? 0.3 : 1.5; form.n[j * 3 + 2] = 1; }
  }
  const { person } = check('a gap', [px, w, h, { w, h, data, box: { x: 0, y: 0, w: 1, h: 1 } }], { place: PLACES.night, form: [form] }), at = (x, y) => { const i = y * w + x; return half(person[i * 4 + 3]) + [0, 1, 2].reduce((a, j) => a + half(person[i * 4 + j]) * px[i * 4 + j] / 255, 0); };
  return [at(70, 170), at(120, 170)];
}, [through, drawn] = [gapped(true), gapped(false)];
assert.ok(through[0] < 0.3 && drawn[0] > 0.6 && Math.min(through[1], drawn[1]) > 0.9, `a gap between an arm and the body is a person by ${(100 * through[0]).toFixed(0)}%, by ${(100 * drawn[0]).toFixed(0)}% if only one network sees it`);

// White or beige trousers that the network takes for bare legs are cloth, also in their own
// shadow, and a hand on them stays a hand. Bare legs stay skin: pale ones, and in blue light.
const seated = (legs, by = [1, 1, 1]) => {
  state = 5; const w = 192, h = 256, px = new Uint8ClampedArray(w * h * 4), data = new Uint8Array(w * h * CLASSES), oval = (x, y, cx, cy, a, b) => Math.hypot((x - cx) / a, (y - cy) / b) < 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, head = oval(x, y, 96, 52, 24, 31), hand = oval(x, y, 96, 176, 30, 13), leg = !hand && y > 160 && Math.abs(x - 96) < 74, top = y > 84 && Math.abs(x - 96) < 58, dim = 0.55 + 0.45 * Math.min(1, Math.abs(x - 96) / 36);
    (head || hand ? [150, 104, 80] : leg ? legs.map((v, j) => v * dim * by[j]) : top ? [60, 80, 120] : [90, 100, 110]).forEach((v, j) => { px[i * 4 + j] = v + (rnd() - 0.5) * 4; });
    px[i * 4 + 3] = 255; data[i * CLASSES + (head ? 3 : hand || leg ? 2 : top ? 4 : 0)] = 255;
  }
  const P = Float32Array.from({ length: 478 * 3 }, (_, i) => { const j = OVAL.indexOf(Math.floor(i / 3)), at = j < 0 ? i : j * Math.PI / 18, r = j < 0 ? 0.1 : 1; return [0.5 + r * 24 * Math.sin(at) / w, (52 - r * 31 * Math.cos(at)) / h, 0][i % 3]; });
  const { skinMap } = check('legs', [px, w, h, { w, h, data, box: { x: 0, y: 0, w: 1, h: 1 } }], { place: PLACES.day, faces: [{ P, score: 9 }] });
  return [[40, 220], [152, 220], [90, 220], [96, 176], [96, 52]].map(([x, y]) => { const i = y * w + x; return half(skinMap[i * 4 + 3]) + [0, 1, 2].reduce((a, j) => a + half(skinMap[i * 4 + j]) * px[i * 4 + j] / 255, 0); });
};
for (const [name, bare, ...more] of [['cream trousers', false, [214, 202, 188]], ['white trousers', false, [235, 235, 235]], ['bare legs', true, [190, 140, 115]], ['pale bare legs', true, [225, 190, 170]], ['bare legs in blue light', true, [190, 140, 115], [0.72, 0.9, 1.25]]]) {
  const [left, right, shade, hand, face] = seated(...more), legs = [left, right, shade];
  assert.ok(legs.every((x) => (bare ? x > 0.9 : x < 0.1)) && Math.min(hand, face) > 0.9, `${name} count as skin by ${legs.map((x) => `${(100 * x).toFixed(0)}%`).join(', ')}, the hand on them by ${(100 * hand).toFixed(0)}%, the face by ${(100 * face).toFixed(0)}%`);
}

// A face of one flat colour (a drawing, a mask) gives numbers as well.
const flat = signsOf(new Uint8Array(256 * 256 * 4).fill(150), Float32Array.from({ length: 478 * 3 }, () => 40 + 176 * rnd()));
assert.ok(flat?.flat().every(Number.isFinite), `signs of a flat face: ${flat}`);

console.log('scene test passed');
