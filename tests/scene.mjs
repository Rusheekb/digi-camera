// Feeds the photo analysis difficult input and checks that every number it
// hands to the renderer is a sensible one. Needs no browser: node tests/scene.mjs
import assert from 'node:assert/strict';
import { analyse, CLASSES } from '../js/scene.js';
import { plan } from '../js/edit.js';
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

const half = (x) => { const e = (x >> 10) & 31, m = x & 1023; return (x & 0x8000 ? -1 : 1) * (e === 31 ? NaN : e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); };

function check(name, [px, w, h, seg], { aim = null, place = null, faces = [] } = {}) {
  const scene = analyse(px, w, h, { seg, aim, place, faces });
  assert.equal(scene.aim, aim, `${name}: what was tapped is passed on`); assert.ok(scene.middle >= 0 && scene.middle <= 1, `${name}: middle ${scene.middle}`);
  for (const v of scene.probe) assert.ok(Number.isFinite(v), `${name}: probe holds ${v}`);
  for (const key of ['person', 'skinMap', 'layer']) for (const v of scene[key] || []) assert.ok(Number.isFinite(half(v)), `${name}: ${key} holds ${half(v)}`);
  const looks = LOOKS.map((l) => lookParams(l.id));
  for (const t of TOOLS) looks.push({ ...BASE, [t.key]: t.min }, { ...BASE, [t.key]: t.max });
  for (const look of looks) {
    const u = plan(scene, look);
    for (const [k, v] of Object.entries(u)) for (const x of [v].flat()) if (typeof x === 'number') assert.ok(Number.isFinite(x), `${name}: ${k} is ${x}`);
    assert.ok(Math.abs(u.all + u.people) < 4.5 && Math.abs(u.back) < 2 && u.gain.every((g) => g > 0.7 && g < 1.4), `${name}: light ${u.all} + ${u.people}, behind ${u.back}, white balance ${u.gain}`);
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
// Somebody in good light, and something dark next to them is tapped: only that gets light. In front of a bright wall it is the other way round.
for (const [name, look, faceNeeds, tapGets] of [['a dark thing', { back: [38, 36, 34] }, false, 0.8], ['a bright thing', { skin: [70, 48, 40], cloth: [60, 60, 60], back: [225, 225, 225] }, true, 0.3]]) for (const people of [1, 2]) {
  const s = check(`${name}, tapped next to ${people}`, photo({ people, ...look }), { aim: { x: 0.03, y: 0.05 }, place: { w: 1, h: 1, ...PLACES.day } }), V = plan(s, lookParams('g7x')), at = (x, y) => V.all + V.people - V.less * (s.around[(Math.floor(y * s.aroundH) * s.aroundW + Math.floor(x * s.aroundW)) * 4 + 3] - 128) / 60;
  const there = at(0.03, 0.05), face = at(1 / (people + 1), 0.34); assert.ok(faceNeeds ? face > there + 0.2 : there > face + 0.4, `${name}: gets ${there.toFixed(2)}, the face ${face.toFixed(2)}`); assert.ok(there > tapGets - 0.1 && there < 1.5 && Math.abs(there - V.tap) < 0.1, `${name}: gets ${there.toFixed(2)}, planned ${V.tap.toFixed(2)}`);
}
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
  state = 7; const u = plan(check(`sure ${sure}`, photo({ skin: [96, 66, 52], cloth: [60, 60, 66], sure })), lookParams('g7x')), lift = u.all + u.people;
  if (last !== null) step = Math.max(step, Math.abs(lift - last)); last = lift;
}
assert.ok(step < 0.7, `the light jumps by ${step.toFixed(2)} when a face is found`);

// More light on a person does not change who they are: the deeper the skin, the
// deeper it stays, and a well-lit face is left as it is.
const lightness = (rgb) => { const [r, g, b] = rgb.map((v) => (v / 255) ** 2.2); return Math.cbrt(0.21 * r + 0.68 * g + 0.11 * b); };
const lg = (L) => Math.log(L ** 3 / (1 - L ** 3)), ex = (x) => Math.cbrt(1 / (1 + Math.exp(-x))), ends = (scene, look = 'g7x') => { const u = plan(scene, lookParams(look)); return ex(lg(u.face) + u.all + u.people); };      // the lightness of the face afterwards
const after = (skin, more = {}) => { state = 3; const s = check('skin', photo({ skin, noise: 14, ...more })); return { s, L: ends(s) }; };
const TONES = [[74, 47, 36], [120, 80, 60], [176, 128, 102], [222, 178, 152]].map((c) => ({ from: lightness(c), ...after(c) }));
for (let i = 1; i < TONES.length; i++) assert.ok(TONES[i].L > TONES[i - 1].L + 0.02, `skin tones move together: ${TONES.map((t) => t.L.toFixed(2))}`);
for (const deep of [0, 0.5, 1]) {
  const { s } = after([110, 74, 56]); s.skin.deep = deep; s.skin.fair = 0;
  const gain = ends(s) - s.skin.L;
  assert.ok(gain > -0.02 && gain < [0.16, 0.12, 0.08][deep * 2], `depth ${deep}: a face of ${s.skin.L.toFixed(2)} gains ${gain.toFixed(3)}`);
}

// What is behind people steps back in a dark place, stays as it is by day, and falls
// into the dark in the Night look; and it never gets brighter.
const drop = (place, back, look = 'g7x') => { state = 5; return -plan(check(`background ${place}`, photo({ back, cloth: [120, 40, 60] }), { place: PLACES[place] }), lookParams(look)).back; };
const DARK = [38, 36, 40], LIGHT = [118, 120, 126];
assert.ok(drop('night', DARK) > drop('day', LIGHT) + 0.2 && drop('day', LIGHT) >= 0 && drop('day', LIGHT) < 0.15, `background at night ${drop('night', DARK).toFixed(2)}, by day ${drop('day', LIGHT).toFixed(2)}`);
assert.ok(drop('night', DARK, 'night') > drop('night', DARK) + 0.5, 'the Night look should be darker');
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
const { around, aroundW } = check('dark corners', [corners, W, H, view], { place: PLACES.day }), top = Array.from({ length: aroundW }, (_, x) => around[(2 * aroundW + x) * 4] / 255);
assert.ok(Math.min(...top) > 0.5, `the top of the sky, from corner to corner: ${top.filter((_, x) => x % 8 === 0).map((v) => v.toFixed(1))}`);

// The network flickers on the coat of someone out of focus at the front. Where it
// has to be guessed what is lit, the light runs out slowly instead of tearing.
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

// The colours on both sides of an outline: what is next to it, not a mixture of both.
{
  state = 9; const colours = { skin: [190, 140, 115], cloth: [200, 40, 50], hair: [30, 25, 25], back: [90, 140, 200] }, { on, off, halfW, halfH } = check('both sides', photo({ ...colours, noise: 2 })), at = (map, x, y) => Array.from(map.subarray((y * halfW + x) * 4, (y * halfW + x) * 4 + 3), (v) => (v / 255) ** 2);
  const linear = (c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)), far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])), y = Math.round(halfH * 0.8), edge = Math.round(halfW * 0.5 - 1.6 * W / 2 / 3.2 / 2);
  for (const x of [edge - 2, edge, edge + 2]) assert.ok(far(at(on, x, y), linear(colours.cloth)) < 0.05 && far(at(off, x, y), linear(colours.back)) < 0.05, `at the outline of a red shirt before a blue wall: ${at(on, x, y).map((v) => v.toFixed(2))} and ${at(off, x, y).map((v) => v.toFixed(2))}`);
}

// Friends side by side, one in the shade: the one in the light needs less than the other.
{
  const [px, w, h, seg] = photo({ people: 2, skin: [205, 155, 130], noise: 2 }); for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) for (let j = 0; j < 3; j++) px[(y * w + x) * 4 + j] *= 0.55;
  const { faces, around, aroundW, aroundH } = check('one in the shade', [px, w, h, seg], { place: PLACES.day }), less = (x) => (around[(Math.round(aroundH * 0.32) * aroundW + Math.round(aroundW * x)) * 4 + 3] - 128) / 60, [dark, bright] = [...faces].sort((a, b) => a.x - b.x);
  assert.ok(faces.length === 2 && bright.less - dark.less > 0.4 && less(2 / 3) - less(1 / 3) > 0.8 * (bright.less - dark.less), `less light for the one in the sun: ${faces.map((f) => f.less.toFixed(2))}, on the map ${less(1 / 3).toFixed(2)} and ${less(2 / 3).toFixed(2)}`);
}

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
