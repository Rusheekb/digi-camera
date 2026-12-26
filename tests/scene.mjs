// Feeds the photo analysis difficult input and checks that every number it
// hands to the renderer is a sensible one. Needs no browser: node tests/scene.mjs
import assert from 'node:assert/strict';
import { analyse, plan, CLASSES } from '../js/scene.js';
import { LOOKS, BASE, TOOLS, lookParams } from '../js/looks.js';

let state = 1;
const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647;
const W = 96, H = 128;

// A person (face, hair, body, clothes) in front of a background, or parts of that.
function photo({ skin = [190, 140, 115], cloth = [240, 240, 240], hair = [30, 25, 25], back = [90, 100, 110], noise = 6, black = 0, people = 1, sure = 1 } = {}) {
  const px = new Uint8ClampedArray(W * H * 4), data = new Uint8Array(W * H * CLASSES);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let c = back, k = 0;
    for (let p = 0; p < people; p++) {
      const cx = W * (p + 1) / (people + 1), r = W / (people + 1) / 3.2, dx = (x - cx) / r, dy = (y - H * 0.32) / (r * 1.3);
      if (dx * dx + (dy + 0.35) ** 2 < 1.7 && dy < -0.2) { c = hair; k = 1; }
      if (dx * dx + dy * dy < 1) { c = skin; k = 3; }
      if (dy >= 1 && Math.abs(dx) < 1.6) { c = dy < 1.5 ? skin : cloth; k = dy < 1.5 ? 2 : 4; }
    }
    for (let j = 0; j < 3; j++) px[i * 4 + j] = c[j] + (rnd() - 0.5) * noise;
    if (rnd() < black) px.fill(0, i * 4, i * 4 + 3);        // dead black pixels, also on skin
    px[i * 4 + 3] = 255;
    data[i * CLASSES + k] = 255 * sure; if (k) data[i * CLASSES] = 255 * (1 - sure);
  }
  return [px, W, H, { w: W, h: H, data }];
}

function check(name, args, aim) {
  const scene = analyse(...args, aim);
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
check('nobody, tapped', photo({ people: 0 }), { x: 0.5, y: 0.5 });
check('three people', photo({ people: 3 }));
check('deep skin', photo({ skin: [92, 60, 46] }));
check('orange light', photo({ skin: [230, 120, 40], cloth: [235, 160, 70], back: [120, 60, 15] }));
check('blue light', photo({ skin: [90, 90, 170], cloth: [130, 150, 240], back: [30, 40, 120] }));
for (let i = 0; i < 60; i++) {
  const c = () => [rnd() * 255, rnd() * 255, rnd() * 255];
  check(`random ${i}`, photo({ skin: c(), cloth: c(), hair: c(), back: c(), noise: rnd() * 60, black: rnd() < 0.3 ? 0.2 : 0, people: Math.floor(rnd() * 4), sure: 0.3 + 0.7 * rnd() }));
}

// A face the network is less and less sure of must not change brightness in a jump.
let last = null, step = 0;
for (let sure = 0.30; sure <= 0.80; sure += 0.02) {
  state = 7; const lift = plan(check(`sure ${sure}`, photo({ skin: [96, 66, 52], cloth: [60, 60, 66], sure })), lookParams('g7x')).lift;
  if (last !== null) step = Math.max(step, Math.abs(lift - last)); last = lift;
}
assert.ok(step < 0.5, `the light jumps by ${step.toFixed(2)} when a face is found`);
console.log('scene test passed');
