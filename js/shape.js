// The shape of what is in a photo: which way every bit of a person looks and how
// far away everything is. Runs the network model/shape.bin on this device.
import { resize } from './segment.js';
import { clamp, ramp } from './maths.js';

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
// What the network says about every place: direction (x right, y up, z to the camera), person, ln distance, sky, how
// sure, and the light that is missing: ln of the factor for green, and by how much those of red and blue differ from it.
const CLOSER = 0.38;         // a closer look takes in at least this share of the long side

// A square of the photo, grey where it leaves it, and what the network says about it.
function look(net, rgba, w, h, x, y, side) {
  const N = net.width, box = { x: x / w, y: y / h, w: side / w, h: side / h }, px = resize(rgba, w, h, box, N, N), k = N / side;
  const covered = (i, from, size) => clamp(Math.min(i + 1, (size - from) * k) - Math.max(i, -from * k), 0, 1), X = Array.from({ length: N }, (_, i) => covered(i, x, w)), Y = Array.from({ length: N }, (_, i) => covered(i, y, h));
  for (let v = 0, i = 0; v < N; v++) for (let u = 0; u < N; u++, i += 4) { const t = X[u] * Y[v]; if (t < 1) for (let c = 0; c < 3; c++) px[i + c] = 128 + (px[i + c] - 128) * t; }
  const o = net.run(px), size = N / 2, n = size * size, C = o.length / n, r = { w: size, h: size, box, n: new Float32Array(n * 3), m: new Float32Array(n), d: new Float32Array(n), s: new Float32Array(n), g: new Float32Array(n * 3) };
  for (let i = 0; i < n; i++) {
    const q = i * C, l = Math.hypot(o[q], o[q + 1], o[q + 2]) || 1;
    for (let c = 0; c < 3; c++) r.n[i * 3 + c] = o[q + c] / l;
    r.m[i] = sigmoid(o[q + 3]); r.d[i] = o[q + 4]; r.s[i] = sigmoid(o[q + 5]); if (C > 9) for (let c = 0; c < 3; c++) r.g[i * 3 + c] = o[q + 7 + c];
  }
  return r;
}

// Where a closer look is worth it: around people who fill only a part of the photo, or
// around the head of someone who can be seen from head to toe.
function where(first, w, h, faces) {
  const { m, w: N, box } = first, long = Math.max(w, h), cols = new Float64Array(N), rows = new Float64Array(N); let all = 0;
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) if (m[i] > 0.5) { cols[x]++; rows[y]++; all++; }
  if (all < 0.002 * N * N) return null;
  const range = (v) => { let a = 0, i = 0, b = 0, j = N - 1; while ((a += v[i]) < 0.005 * all) i++; while ((b += v[j]) < 0.005 * all) j--; return [i / N, (j + 1) / N]; };
  const [x0, x1] = range(cols).map((v) => (box.x + v * box.w) * w), [y0, y1] = range(rows).map((v) => (box.y + v * box.h) * h), whole = 1.15 * Math.max(x1 - x0, y1 - y0), face = faces[0];
  const at = (cx, cy, side) => { const s = Math.round(Math.min(side, long)), put = (c, size) => Math.round(s < size ? clamp(c - s / 2, 0, size - s) : (size - s) / 2); return [put(cx, w), put(cy, h), s]; };
  if (whole < 0.7 * long) return at((x0 + x1) / 2, (y0 + y1) / 2, Math.max(whole, CLOSER * long));
  if (face && 4.5 * face.size < 0.7 * long) { const side = Math.max(4.5 * face.size, CLOSER * long); return at(face.x, face.y + 0.2 * side, side); }
  return null;
}

/**
 * What the network says about an RGBA picture: one look at all of it and, where people
 * are small, a second one from closer up. faces: patches of facial skin { x, y, size } in
 * pixels, biggest first. Every look: { w, h, box (in fractions of the picture), n, m, d, s, g }.
 */
export function readShape(net, rgba, w, h, faces = []) {
  const long = Math.max(w, h), first = look(net, rgba, w, h, Math.floor((w - long) / 2), Math.floor((h - long) / 2), long), more = where(first, w, h, faces);
  return more ? [first, look(net, rgba, w, h, ...more)] : [first];
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };

// One look at the size of the analysis, and how much it counts at every pixel.
function spread({ w: W, h: H, box = FULL, n, m, d, s, g }, w, h) {
  const all = w * h, N = [0, 1, 2].map(() => new Float32Array(all)), D = new Float32Array(all), M = new Float32Array(all), S = new Float32Array(all), T = new Float32Array(all), G = g && [0, 1, 2].map(() => new Float32Array(all));
  const kn = n instanceof Int8Array ? 1 / 127 : 1, km = m instanceof Uint8Array ? 1 / 255 : 1;
  // Close to its border a look knows less. Not where that is the border of the photo.
  const weight = (v, from, size) => { const t = (v - from) / size; return t < 0 || t > 1 ? 0 : Math.min(from <= 0.001 ? 1 : ramp(0, 0.10, t), from + size >= 0.999 ? 1 : ramp(0, 0.10, 1 - t)); };
  const across = Array.from({ length: w }, (_, x) => { const v = (x + 0.5) / w, f = clamp((v - box.x) / box.w * W - 0.5, 0, W - 1), i = Math.floor(f); return [i, Math.min(i + 1, W - 1), f - i, weight(v, box.x, box.w)]; });
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h, ky = weight(v, box.y, box.h), fy = clamp((v - box.y) / box.h * H - 0.5, 0, H - 1), y0 = Math.floor(fy), y1 = Math.min(y0 + 1, H - 1), ty = fy - y0; if (ky === 0) continue;
    for (let x = 0; x < w; x++) {
      const [x0, x1, tx, kx] = across[x], i = y * w + x; T[i] = kx * ky; if (T[i] === 0) continue;
      let sum = 0, a = 0, b = 0, c = 0;
      for (let q = 0; q < 4; q++) {
        const j = (q < 2 ? y0 : y1) * W + (q % 2 ? x1 : x0), k = (q % 2 ? tx : 1 - tx) * (q < 2 ? 1 - ty : ty), p = m[j] * km, f = k * (p + 0.001);
        M[i] += k * p; S[i] += k * s[j] * km; D[i] += k * d[j]; if (G) { G[0][i] += k * g[j * 3]; G[1][i] += k * g[j * 3 + 1]; G[2][i] += k * g[j * 3 + 2]; } sum += f; a += f * n[j * 3]; b += f * n[j * 3 + 1]; c += f * n[j * 3 + 2];
      }
      N[0][i] = a * kn / sum; N[1][i] = b * kn / sum; N[2][i] = c * kn / sum;
    }
  }
  return { N, D, M, S, T, G };
}

/**
 * All looks together, at w x h pixels: N, three maps with the direction; D, ln distance;
 * M, person; S, sky; G, three maps with the light that is missing. Only distances compared with each other mean something.
 */
export function shapeAt(form, w, h) {
  const [first, closer] = (Array.isArray(form) ? form : [form]).map((look) => spread(look, w, h)); if (!closer) return first;
  const { N, D, M, S, G } = first, { T } = closer, both = [], all = w * h, median = (v) => (v.length > 30 ? v.sort((a, b) => a - b)[v.length >> 1] : 0);
  for (let i = 0; i < all; i++) if (T[i] > 0.9 && M[i] > 0.7 && closer.M[i] > 0.7) both.push(i);
  const shift = median(both.map((i) => D[i] - closer.D[i])), level = G && [0, 1, 2].map((c) => 0.5 * median(both.map((i) => G[c][i] - closer.G[c][i])));      // how bright it should be, both know
  for (let i = 0; i < all; i++) {
    const t = T[i]; if (t === 0) continue;
    for (let c = 0; c < 3; c++) N[c][i] += (closer.N[c][i] - N[c][i]) * t;
    if (G) for (let c = 0; c < 3; c++) G[c][i] += (closer.G[c][i] + level[c] - G[c][i]) * t * Math.max(M[i], closer.M[i]);
    M[i] += (closer.M[i] - M[i]) * t; S[i] *= 1 - closer.M[i] * t;      // what is sky, the look at everything knows best
    if (both.length > 30) D[i] += (closer.D[i] + shift - D[i]) * t * M[i];      // how far the wall is, the first look knows better
  }
  return first;
}

/** How much light every place lacks, in ln of the lightness (OKLab), at w x h: 0 is -1, 255 is 1. null if the network does not say. */
export function lackOf(form, w, h) {
  const { G } = shapeAt(form, w, h); if (!G) return null;
  return Uint8ClampedArray.from(G[0], (g, i) => 127.5 + 127.5 * (g + 0.2126 * G[1][i] + 0.0722 * G[2][i]) / 3);
}
