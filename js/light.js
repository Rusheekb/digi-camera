// The light of a flash next to the lens, worked out from the shape of what is in
// the picture: which way every bit of a person looks, and how far away it is.
// No DOM, no WebGL: runs in the worker and in Node.
import { shapeAt } from './shape.js';
import { clamp, mix, ramp, blur } from './maths.js';

const FOCAL = 0.9;           // focal length of a phone's main camera, in long sides of the picture

// The values at the given ranks (0..1) of where weight is above one half. null if that is too little.
function ranks(v, weight, qs, least = 30) {
  const at = []; for (let i = 0; i < v.length; i++) if (weight[i] > 0.5) at.push(v[i]);
  if (at.length < least) return null;
  const s = Float32Array.from(at).sort(); return qs.map((q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]);
}
const median = (v, weight, least) => ranks(v, weight, [0.5], least)?.[0] ?? null;

// Brightness of the skin as a function of the direction it looks in, in the light
// that is there: a plane, fitted again and again without what does not fit it.
function fitLight(N, rel, on) {
  const at = []; for (let i = 0; i < on.length; i++) if (on[i] > 0.6) at.push(i);
  const step = Math.max(1, Math.floor(at.length / 6000)), c = [0, 0, 0, 0], weight = []; if (at.length < 60) return c;
  for (let turn = 0; turn < 5; turn++) {
    const A = Array.from({ length: 4 }, () => new Float64Array(5)); let all = 0;
    for (let k = 0, q = 0; k < at.length; k += step, q++) {
      const i = at[k], f = weight[q] ?? 1, t = [1, N[0][i], N[1][i], N[2][i]]; all += f;
      for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) A[a][b] += f * t[a] * t[b]; A[a][4] += f * t[a] * rel[i]; }
    }
    for (let a = 1; a < 4; a++) A[a][a] += 0.01 * all;
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (b !== a) { const f = A[b][a] / A[a][a]; for (let k = a; k < 5; k++) A[b][k] -= f * A[a][k]; }
    for (let a = 0; a < 4; a++) c[a] = A[a][4] / A[a][a];
    for (let k = 0, q = 0; k < at.length; k += step, q++) { const i = at[k], v = rel[i] - c[0] - c[1] * N[0][i] - c[2] * N[1][i] - c[3] * N[2][i]; weight[q] = 1 / (1 + (v / 0.35) ** 2); }
  }
  return c;
}

/**
 * What the flash does here, and what the present light does.
 * lnY: ln(brightness); P, K, F: person, skin, face; plain: 1 but on eyes, brows, lips;
 * base: ln(brightness) of the face; own: the same of the person next to here, against base.
 * Four numbers for each pixel: the light of the flash compared with the face (ln), how
 * much of it reaches what is behind the person (1 = as much as the face), gloss, and how
 * bright the same kind of thing is around here (ln, against the face).
 */
export function flashOn(at) {
  const veil = veilOf(at), lnY = veil ? at.lnY.map((v, i) => { const y = Math.exp(v); return veil[i] > 0 ? Math.log(Math.max(y - veil[i], 0.15 * y)) : v; }) : at.lnY;
  let base = at.base, fog = 0;
  if (veil) { const on = at.F.map((f, i) => (f > 0.6 && at.P[i] > 0.6 ? 1 : 0)), all = median(lnY, on), was = median(at.lnY, on); if (all !== null) { base += all - was; fog = median(veil, on); } }
  return { ...light({ ...at, lnY, base }), veil, fog, base };
}
// Glare: light that the lens spreads over everything in front of the sun. Black hair shows
// how much of it there is, for hair without a colour is dark or as bright as the face.
function veilOf({ w, h, lnY, L, P, H, F, blond, size, base }) {
  const n = w * h, long = Math.max(w, h), face = Math.exp(base), k = H.map((x, i) => (x > 0.5 && L[i] < 0.985 ? x * P[i] * (1 - ramp(0.3, 0.7, blond ? blond[i] : 0)) : 0));
  let all = 0; for (let i = 0; i < n; i++) all += k[i]; if (all < 60) return null;
  const r = Math.max(1, 0.12 * size * long), den = blur(k, w, h, r, 2), mean = blur(lnY.map((x, i) => x * k[i]), w, h, r, 2), square = blur(lnY.map((x, i) => x * x * k[i]), w, h, r, 2), v = new Float32Array(n); let most = 0;
  for (let i = 0; i < n; i++) if (k[i] > 0) { const m = mean[i] / den[i], low = Math.exp(m - Math.sqrt(Math.max(square[i] / den[i] - m * m, 0))); v[i] = 0.95 * Math.max(low - 0.06 * face, 0) * (1 - ramp(0.42, 0.60, low / face)); most = Math.max(most, v[i]); }
  if (most < 0.006) return null;
  const wide = 0.5 * size * long, a = blur(v.map((x, i) => x * k[i]), w, h, wide, 2), b = blur(k, w, h, wide, 2), c = b.map((x, i) => (k[i] > 0.5 ? 1 : ramp(0.0, 0.15, x))), o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = (k[i] > 0 ? mix(a[i] / (b[i] + 1e-6), v[i], 0.5) : 0.75 * c[i] * a[i] / (b[i] + 1e-6)) * ramp(0.006, 0.014, most);
  return blur(o, w, h, Math.max(1, 0.006 * long), 1);
}
// The smallest (sign 1) or largest (-1) value within r pixels, along rows and columns.
function extreme(v, w, h, r, sign) {
  let from = v;
  for (const [step, size, lines, next] of [[1, w, h, w], [w, h, w, 1]]) {
    const to = new Float32Array(v.length);
    for (let q = 0; q < lines; q++) for (let k = 0; k < size; k++) {
      let best = Infinity; for (let j = Math.max(0, k - r), e = Math.min(size - 1, k + r); j <= e; j++) { const x = sign * from[q * next + j * step]; if (x < best) best = x; }
      to[q * next + k * step] = sign * best;
    }
    from = to;
  }
  return from;
}
// Between an arm and a chest the network now and then sees a gap, far away, where there is
// cloth. A body has no narrow pits that deep: there it is as far away as what is around it.
function fillPits(D, P, w, h, long) {
  const far = 1e3, r = Math.max(1, Math.round(0.04 * long)), on = D.map((d, i) => (P[i] > 0.4 ? d : far)), flat = extreme(extreme(on, w, h, r, 1), w, h, r, -1);
  for (let i = 0; i < D.length; i++) if (P[i] > 0.4) { const deep = D[i] - flat[i]; if (deep > 0.10) D[i] = flat[i] + deep * (1 - ramp(0.10, 0.22, deep)); }
}
// The flash sits a little above the lens: a chin throws a shadow on the neck, an arm on a shirt,
// somebody close to a wall on the wall. self: ln(distance) of what is at a pixel, not mixed with what is next to it.
function shadows({ w, h, D, at, size, self, O }) {
  const n = w * h, long = Math.max(w, h), o = new Float32Array(n), far = FOCAL * 0.17 / Math.max(size, 0.03), most = Math.ceil(0.05 * long), edge = Math.max(1, Math.round(0.016 * long)), way = new Float32Array(most + 1);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const each = far * Math.exp(clamp(self[i] - at, -1, 1.5)) / (FOCAL * O.above * long); let s = 0, step = 0;      // how much nearer the way to the flash gets with every pixel
    way[0] = self[i];
    for (let k = 1; k <= most && k * each < 0.7; k++) {
      const a = x - Math.round(0.3 * k), b = y - k; if (a < 0 || b < 0) break;
      const d = way[k] = D[b * w + a], gap = self[i] - d - k * each; step = Math.max(step, way[Math.max(k - edge, 0)] - d);
      if (gap > 0.012) { s = Math.max(s, ramp(0.012, 0.05, gap) * ramp(O.step, O.step + 0.3, step / (self[i] - d)) * (1 - ramp(0.11, 0.20, self[i] - d))); if (s >= 1) break; }      // something with an edge stands in the way, not the same surface further up. An arm held out to the camera only makes a blurred spot
    }
    o[i] = s;
  }
  return blur(o, w, h, 1, 2);
}
function light({ w, h, lnY, L, P, K, F, H, blond, plain, own, size, base, form, glare = 0 }) {
  const O = { power: 1.05, wide: 0.85, near: 0.4, hair: 0.55, cloth: 0.5, inside: 0.8, behind: 1.9, floor: 0.2, black: 0.7, body: 0.15, bright: 1.25, gloss: 0.16, relief: 0.9, shine: 0.65, rough: 0.55, above: 0.14, shadow: 0.6, step: 0.45 };
  const n = w * h, long = Math.max(w, h), { N, D, M, S } = shapeAt(form, w, h), px = size * long;
  fillPits(D, P, w, h, long);
  // Directions run on a little beyond the outline: two networks never agree on it completely.
  // What counts there is how the edge itself looks, turned away already, not the middle of an arm.
  const m = M.map((x) => ramp(0.4, 0.9, x)), core = blur(m, w, h, Math.max(1, 0.006 * long), 2), rim = m.map((x, i) => x * (0.02 + 0.98 * (1 - ramp(0.80, 0.97, core[i]))));
  const [near, far] = [0.006, 0.03].map((r) => blur(rim, w, h, Math.max(1, r * long), 2)), spread = N.map((v) => [0.006, 0.03].map((r) => blur(v.map((x, i) => x * rim[i]), w, h, Math.max(1, r * long), 2)));
  const facing = new Float32Array(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const t = m[i], q = spread.map(([a, b], c) => t * N[c][i] + (1 - t) * (a[i] + 0.05 * b[i] + (c === 2 ? 0.0015 : 0)) / (near[i] + 0.05 * far[i] + 0.0015)), l = 1 / Math.hypot(q[0], q[1], q[2] + 1e-3);
    N[0][i] = q[0] * l; N[1][i] = q[1] * l; N[2][i] = (q[2] + 1e-3) * l;
    const u = (x + 0.5 - w / 2) / (FOCAL * long), v = (y + 0.5 - h / 2) / (FOCAL * long); facing[i] = clamp((-N[0][i] * u + N[1][i] * v + N[2][i]) / Math.sqrt(1 + u * u + v * v), 0.02, 1);
  }
  // The light that is there. On skin it can be seen: skin has the same colour all over.
  const on = K.map((k, i) => (k > 0.5 && P[i] > 0.4 && L[i] < 0.985 ? k * plain[i] : 0)), rel = lnY.map((v, i) => v - base - own[i]), lit = rel.map((v, i) => v * on[i]);
  const field = (r) => { const den = blur(on, w, h, Math.max(1, r)), num = blur(lit, w, h, Math.max(1, r)); return [num.map((v, i) => v / (den[i] + 1e-3)), den]; };
  field.of = (v, k, r) => { const den = blur(k, w, h, Math.max(1, r)), num = blur(v.map((x, i) => x * k[i]), w, h, Math.max(1, r)); return [num.map((x, i) => x / (den[i] + 1e-6)), den]; };
  const [wide, seen] = field(0.30 * px), [mid, close] = field(0.055 * px);
  // Harsh light is taken away further than dull light, and in dull light the flash models more:
  // in the end the contrast of every face is about that of a photo with a flash.
  const tones = ranks(mid, F.map((f, i) => (f > 0.6 && P[i] > 0.6 && K[i] > 0.6 ? 1 : 0)), [0.1, 0.9]), rough = tones ? tones[1] - tones[0] : 1, hard = ramp(0.9, 1.7, rough), dull = 1 - ramp(0.4, 0.9, rough);
  O.wide += 0.20 * hard; O.near += 0.25 * hard; O.power *= 1 + 0.35 * dull + 0.35 * (1 - ramp(-3.9, -2.9, base));
  // Elsewhere it is worked out from the direction: what skin that looks this way gets.
  const c = fitLight(N, rel, on), old = new Float32Array(n), head = blur(F, w, h, 0.10 * px, 2);
  for (let i = 0; i < n; i++) {
    const guess = O.cloth * clamp(c[0] + c[1] * N[0][i] + c[2] * N[1][i] + c[3] * N[2][i], -1.2, 0.9), around = O.wide * clamp(wide[i], -1.2, 0.9);
    const step = clamp(mid[i] - wide[i], -1.4, 1.2), relief = clamp(step, -0.45, 0.45) * (1 - ramp(0.03, 0.35, head[i])) * O.relief;      // muscles, collarbones: that is the shape of a body, not the light on it
    old[i] = mix(mix(guess, around, 0.6 * ramp(0.03, 0.4, seen[i])), clamp(O.wide * wide[i] * (wide[i] > 0 ? O.bright : 1) + O.near * (mid[i] > wide[i] ? O.bright : 1) * (step - relief), -2.4, 1.3), K[i] * ramp(0.02, 0.2, seen[i]));
  }
  // Hair has one colour all over as well: its deep shadows are filled, up to the brightness
  // that most of it has.
  const strands = H.map((x, i) => (x > 0.5 && K[i] < 0.3 && L[i] < 0.985 ? x * P[i] : 0)), hairs = field.of(lnY, strands, 0.10 * px), around = field.of(lnY, strands, 0.9 * px);
  for (let i = 0; i < n; i++) if (H[i] > 0.05) { const k = ramp(0.2, 0.7, H[i]) * ramp(0.02, 0.2, hairs[1][i]); const d = hairs[0][i] - around[0][i]; old[i] += k * (d < 0.3 ? O.hair * Math.max(d - 0.3, -2.0) : O.shine * Math.min(d - 0.3, 1.4)); }
  // Black hair in front of a bright sky looks grey: glare. Hair without a colour is never
  // nearly as bright as skin, so what is above that is not lit up any further.
  const veiled = (x) => x * (1 + 1.6 * glare * x * (1 - ramp(1.25, 1.6, x)));      // hair as bright as the face is grey or white hair
  const heads = blond && field.of(blond, strands, 0.5 * px)[0], light = blond && blond.map((x, i) => Math.max(x, ramp(0.40, 0.70, heads[i])));      // dark roots of blonde hair are not black hair
  if (blond) { for (let i = 0; i < n; i++) if (H[i] > 0.05 && light[i] < 0.9) old[i] += (1 - light[i]) * ramp(0.2, 0.7, H[i]) * ramp(0.02, 0.2, around[1][i]) * O.black * veiled(clamp(around[0][i] - (base + own[i]) + 1.9, 0, 1.6)); }
  // Next to black there is nothing left that could be lit up, and black cloth is black, not in the shade.
  const rest = P.map((p, i) => p * Math.max(1 - K[i] - H[i], 0)), stuff = field.of(lnY, rest, 0.20 * px), dim = blur(L, w, h, Math.max(1, 0.012 * long), 2), black = Float32Array.from(dim).sort()[Math.floor(0.02 * n)];
  for (let i = 0; i < n; i++) if (old[i] < 0) old[i] *= mix(0.25, 1, ramp(black + 0.03, black + 0.17, dim[i])) * mix(1, 0.15 + 0.85 * ramp(-2.6, -1.3, stuff[0][i] - base - own[i]), ramp(0.4, 0.8, rest[i]));
  // No specks: whatever the networks see in single pixels is not light.
  { const k = m.map((x) => x + 0.02), a = blur(old.map((x, i) => x * k[i]), w, h, Math.max(1, 0.004 * long), 2), b = blur(k, w, h, Math.max(1, 0.004 * long), 2); for (let i = 0; i < n; i++) old[i] = a[i] / b[i]; }
  // How bright the same kind of thing is around here: what a pixel is compared with, so that
  // all of a black jacket gets little light, not only its folds.
  const level = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = K[i], b = H[i], e = rest[i]; level[i] = clamp((a * mix(wide[i], mid[i], ramp(0.03, 0.25, close[i])) + b * (hairs[0][i] - base - own[i]) + e * (stuff[0][i] - base - own[i])) / (a + b + e + 1e-3), -4, 2); }
  const face = F.map((f, i) => (f > 0.6 && P[i] > 0.6 ? plain[i] : 0)), body = P.map((p) => (p > 0.8 ? 1 : 0)), area = (v) => v.reduce((s, x) => s + (x > 0.5 ? 1 : 0), 0), some = median(facing, face) !== null ? face : area(on) > Math.max(30, 0.1 * area(body)) ? on : body, at = median(D, some) ?? 0;      // a hand somewhere does not say how much light a whole person gets
  const wd = blur(m, w, h, Math.max(1, 0.006 * long), 2), dist = blur(D.map((d, i) => d * m[i]), w, h, Math.max(1, 0.006 * long), 2), T = new Float32Array(n), out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) T[i] = O.power * mix(1, O.rough, ramp(0.4, 0.8, rest[i])) * mix(1, 0.7, H[i]) * Math.log(Math.max(facing[i], O.floor)) - old[i] - O.inside * clamp(wd[i] > 0.01 ? dist[i] / wd[i] - at : 0, -0.4, 0.6);
  // The flash points at the face: shoulders and arms get a little less.
  if (some === face) { const near = blur(F, w, h, 0.35 * px, 2); for (let i = 0; i < n; i++) T[i] -= O.body * (1 - ramp(0.03, 0.40, near[i])); }
  const mean = median(T, some) ?? 0, dark = shadows({ w, h, D, at, size, self: D.map((d, i) => mix(d, dist[i] / Math.max(wd[i], 1e-6), ramp(0.02, 0.3, wd[i]) * ramp(0.2, 0.6, P[i]))), O });
  // What reaches things behind the person: not worked out on the person itself, or right next
  // to it, where a small map mixes both, but spread in from further out.
  const nearby = blur(M.map((x, i) => Math.max(x, P[i])), w, h, Math.max(1, 0.030 * long), 2), free = nearby.map((x, i) => (1 - ramp(0.005, 0.05, x)) * (0.05 + ramp(-0.2, 1.2, D[i] - at))), reach = blur(D.map((d, i) => Math.max(1.05 * Math.exp(-O.behind * Math.max(d - at, -0.2)) - 0.05, 0) * (1 - S[i])), w, h, Math.max(1, 0.006 * long), 1), rear = new Float32Array(n), much = new Float32Array(n);
  [0.008, 0.03, 0.10, 0.3].forEach((r, q) => { const k = 0.02 ** q, a = blur(free, w, h, Math.max(1, r * long), 2), b = blur(free.map((f, i) => f * reach[i]), w, h, Math.max(1, r * long), 2); for (let i = 0; i < n; i++) { rear[i] += k * b[i]; much[i] += k * a[i]; } });
  // Things next to the person that are just as near: a bench, a table, a hand that the other network missed. Thin
  // seams along the outline are not things, only the two distances running into each other.
  const seam = Math.max(1, Math.round(0.012 * long)), thing = blur(extreme(extreme(D.map((d, i) => (P[i] < 0.5 && D[i] - at < 0.35 ? 1 - ramp(0.15, 0.35, d - at) : 0)), w, h, seam, 1), w, h, seam, -1), w, h, 1, 2);
  for (let i = 0; i < n; i++) {
    out[i * 4] = clamp(T[i] - mean + Math.log(1 - O.shadow * dark[i]), -3, 2.5); out[i * 4 + 1] = much[i] > 1e-7 ? mix(rear[i] / much[i], reach[i], Math.max(1 - ramp(0.005, 0.05, nearby[i]), thing[i])) * (1 - O.shadow * dark[i]) : reach[i];
    out[i * 4 + 3] = level[i];
  }
  // Gloss: where skin looks straight at the camera. On a wide flat place it would be a white patch, and real
  // skin is not that smooth: only what stands out from its surroundings is left, a cheekbone, a shoulder.
  { const lobe = facing.map((x, i) => (0.35 * x ** 16 + 0.65 * x ** 60) * m[i]), a = blur(lobe, w, h, Math.max(1, O.gloss * px), 2), b = blur(m, w, h, Math.max(1, O.gloss * px), 2);
    for (let i = 0; i < n; i++) { const v = Math.max(1.6 * (lobe[i] - 0.75 * a[i] / (b[i] + 0.02)), 0); out[i * 4 + 2] = v / Math.cbrt(1 + v * v * v); } }
  return { out };
}
