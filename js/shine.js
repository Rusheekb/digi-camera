// The shine a flash next to the lens leaves on skin: small and soft, where the skin looks
// straight into the light. Which way it looks comes from the face model, and for shoulders,
// arms and legs from the shape network. How bright it gets is up to shaders.js.
// No DOM, no WebGL: runs in the worker and in Node.
import { shapeOf } from './faces.js';
import { shapeAt } from './shape.js';
import { clamp, mix, ramp, blur } from './maths.js';

// Where a face shines, as points of the face model: [point, reach, how much].
const SPOTS = [[151, 0.11, 0.75], [9, 0.07, 0.6],                                      // forehead
  [6, 0.05, 0.6], [195, 0.05, 0.9], [4, 0.06, 1],                                      // nose
  [50, 0.09, 0.9], [280, 0.09, 0.9], [117, 0.08, 0.85], [346, 0.08, 0.85],             // cheekbones
  [199, 0.06, 0.75], [0, 0.03, 0.5]];                                                  // chin, upper lip
const UP = 0.16, LONG = Math.hypot(UP, 1), LIGHT = [-UP / LONG, 1 / LONG];             // the flash sits a little above the lens
const FACE = [0.9, 1.2], BODY = [0.22, 0.42], RELIEF = [2.5, 0.8];                                                  // shoulders, chest, arms, legs: broader. There the photo knows more about the shape than the network: collarbones, muscles. How much that counts, and at most

const rank = (list, q) => list[Math.min(list.length - 1, Math.floor(q * list.length))];

/** points: faces as in faces.js. form: the shape network's looks. skin: 0..1 for each of the w x h pixels. Gives one byte for each: how much it shines there, how much it looks into the lens (facing), what is an eye or an open mouth (glints), where eyebrows are (brows), and what a face is known by: eyes, brows, lips (traits). */
export function shineOf(points, w, h, form, skin, lnY, size, dusk = 0) {
  const n = w * h, out = new Float32Array(n), taken = new Float32Array(n), glints = new Float32Array(n), brows = new Float32Array(n), traits = new Float32Array(n);
  for (const f of points) {
    const s = shapeOf(f, w, h); if (!s || s.size < 20) continue;
    const m = s.w * s.h, r = Math.max(1, 0.03 * s.size), cover = blur(s.inside, s.w, s.h, r, 2), D = [0, 1, 2].map((c) => blur(Float32Array.from({ length: m }, (_, i) => s.D[i * 3 + c]), s.w, s.h, r, 2)), d = new Float32Array(m), all = [];
    for (let i = 0; i < m; i++) if (s.inside[i]) { d[i] = Math.max(0, (D[1][i] * LIGHT[0] + D[2][i] * LIGHT[1]) / (Math.hypot(D[0][i], D[1][i], D[2][i]) + 1e-6)); if (s.features[i] < 0.3) all.push(d[i]); }
    if (all.length < 40) continue;
    // Eyebrows are dark on lighter skin. If it is as dark around them, hair hangs over the face.
    const about = blur(s.brows, s.w, s.h, Math.max(1, 0.08 * s.size), 2), light = [0, 0], count = [1e-3, 1e-3];
    for (let i = 0; i < m; i++) { const l = lnY[(s.y + Math.floor(i / s.w)) * w + s.x + (i % s.w)], a = s.brows[i] > 0.9 ? 1 : 0, b = about[i] * Math.max(0, 1 - 4 * s.brows[i]) * s.inside[i]; light[0] += a * l; count[0] += a; light[1] += b * l; count[1] += b; }
    const free = ramp(0.25, 0.70, light[1] / count[1] - light[0] / count[0]);
    const ears = [0, 1, 2].map((c) => (f.P[454 * 3 + c] - f.P[234 * 3 + c]) * (c === 1 ? h : w)), aside = ramp(0.30, 0.65, Math.abs(ears[2]) / (Math.hypot(...ears) + 1e-6)), fewer = mix(1, 0.6, aside);      // seen from the side, one cheek is all that looks into the light: no large patch there
    all.sort((a, b) => a - b); const low = rank(all, mix(0.76, 0.86, aside)), high = Math.max(rank(all, 0.985), low + 1e-4);      // only the few places that look into the light the most
    const spots = SPOTS.map(([p, reach, k]) => [f.P[p * 3] * w - s.x, f.P[p * 3 + 1] * h - s.y, 1 / (2 * (fewer * reach * s.size) ** 2), fewer * k]);
    const g = blur(d.map((v, i) => {
      if (!s.inside[i]) return 0;
      const x = i % s.w + 0.5, y = Math.floor(i / s.w) + 0.5; let near = 0; for (const [a, b, c, k] of spots) near = Math.max(near, k * Math.exp(-((x - a) ** 2 + (y - b) ** 2) * c));
      return mix(...FACE, dusk) * near * ramp(low, high, v) * mix(v ** 60, v ** 12, 0.6) * (1 - s.features[i]) * ramp(0.7, 0.98, cover[i]);      // not on lips, eyes and brows
    }), s.w, s.h, Math.max(1, 0.014 * s.size), 2);
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const j = (s.y + y) * w + s.x + x, i = y * s.w + x; out[j] = Math.max(out[j], g[i]); taken[j] = Math.max(taken[j], cover[i]); glints[j] = Math.max(glints[j], s.eyes[i], s.mouth[i]); brows[j] = Math.max(brows[j], free * s.brows[i]); traits[j] = Math.max(traits[j], free * s.brows[i], s.traits[i]); }
  }
  const { N, M } = shapeAt(form, w, h), r = Math.max(1.5, 0.006 * Math.max(w, h)), W = M.map((x, i) => x * ramp(0.5, 0.9, skin[i]) * (1 - ramp(0.05, 0.5, taken[i]))), b = blur(W, w, h, r, 2), V = N.map((v) => blur(v.map((x, i) => x * W[i]), w, h, r, 2)), d = new Float32Array(n), all = [];
  for (let i = 0; i < n; i++) if (W[i] > 0.3) { d[i] = Math.max(0, (V[1][i] * -LIGHT[0] + V[2][i] * LIGHT[1]) / (Math.hypot(V[0][i], V[1][i], V[2][i]) + 1e-6)); all.push(d[i]); }      // (here y points up)
  if (all.length > 60) {
    all.sort((a, c) => a - c); const low = rank(all, 0.60), high = Math.max(rank(all, 0.985), low + 1e-3), R = Math.max(2, 0.2 * size), sum = blur(W, w, h, R, 2), about = blur(lnY.map((x, i) => x * W[i]), w, h, R, 2), near = blur(lnY.map((x, i) => x * W[i]), w, h, r, 2);
    const g = blur(d.map((v, i) => (W[i] > 0.3 ? ramp(low, high, v) * mix(v ** 40, v ** 12, 0.6) * ramp(0.7, 0.97, b[i]) * Math.exp(clamp(RELIEF[0] * (near[i] / (b[i] + 1e-3) - about[i] / (sum[i] + 1e-3)), -RELIEF[1], RELIEF[1])) : 0)), w, h, r, 2);
    for (let i = 0; i < n; i++) out[i] = Math.max(out[i], mix(...BODY, dusk) * g[i] * ramp(0.3, 0.8, W[i]));
  }
  const bytes = (v) => Uint8Array.from(v, (x) => Math.round(255 * clamp(x, 0, 1)));
  return { shine: bytes(out), facing: bytes(M.map((m, i) => (m > 0.3 ? Math.max(0, N[2][i]) ** 2 / (N[0][i] ** 2 + N[1][i] ** 2 + N[2][i] ** 2 + 1e-6) : 0.6))), glints: bytes(glints), brows: bytes(brows), traits: bytes(traits) };
}

/** The size of the biggest of these faces, in long sides of the picture. 0: none. */
export function spanOf(points, w, h) {
  return Math.max(0, ...points.map(({ P }) => { let a = 1, b = 0, c = 1, d = 0; for (let i = 0; i < 468; i++) { a = Math.min(a, P[i * 3]); b = Math.max(b, P[i * 3]); c = Math.min(c, P[i * 3 + 1]); d = Math.max(d, P[i * 3 + 1]); } return Math.sqrt((b - a) * w * (d - c) * h); })) / Math.max(w, h);
}
