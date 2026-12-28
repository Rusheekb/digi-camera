// Finds faces and 478 points on each of them, with two small neural networks
// (model/, see README there), and works out which way every bit of a face looks.
// No DOM, no WebGL: runs in the worker and in Node.
import { ramp, LINEAR as LIN } from './maths.js';

const SURE = -0.85;          // raw score of the finder that is worth a closer look (30%)
const REAL = 0.5;            // raw score of the second network: is this a face at all?
const MOST = 8;              // faces per photo

// Half-size copies of a picture, so that a crop of any size can be read quickly.
function pyramid(rgba, w, h) {
  const levels = [{ d: rgba, w, h }];
  while (Math.min(w, h) >= 128) {
    const { d, w: W } = levels[levels.length - 1], q = new Uint8ClampedArray((w >> 1) * (h >> 1) * 4);
    w >>= 1; h >>= 1;
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) for (let c = 0, i = (y * 2 * W + x * 2) * 4; c < 3; c++, i++) q[o + c] = (d[i] + d[i + 4] + d[i + W * 4] + d[i + W * 4 + 4] + 2) >> 2;
    levels.push({ d: q, w, h });
  }
  return levels;
}

// A square of the picture as n x n pixels, black where it sticks out of the frame.
// box: centre and side in pixels, angle: how far it is turned.
function crop(levels, { x, y, size, angle = 0 }, n) {
  const out = new Uint8ClampedArray(n * n * 4), step = size / n, k = Math.max(0, Math.min(levels.length - 1, Math.floor(Math.log2(step) + 0.25)));
  const { d, w, h } = levels[k], f = levels[0].w / w, g = levels[0].h / h, c = Math.cos(angle) * step, s = Math.sin(angle) * step;
  const at = (i, j, q) => (i < 0 || j < 0 || i >= w || j >= h ? 0 : d[(j * w + i) * 4 + q]);
  for (let v = 0, o = 0; v < n; v++) for (let u = 0; u < n; u++, o += 4) {
    const a = u + 0.5 - n / 2, b = v + 0.5 - n / 2, px = (x + a * c - b * s) / f - 0.5, py = (y + a * s + b * c) / g - 0.5;
    const i = Math.floor(px), j = Math.floor(py), tx = px - i, ty = py - j;
    if (i >= -1 && j >= -1 && i < w && j < h) for (let q = 0; q < 3; q++) out[o + q] = (at(i, j, q) * (1 - tx) + at(i + 1, j, q) * tx) * (1 - ty) + (at(i, j + 1, q) * (1 - tx) + at(i + 1, j + 1, q) * tx) * ty;
    out[o + 3] = 255;
  }
  return out;
}

// The finder looks at 128 x 128 pixels. Its result: for each cell of a 16 x 16
// grid 2 scores and 2 x 16 numbers, then the same for 8 x 8 cells with 6 each.
// The numbers: box (centre, size), then six points; the first two are the eyes.
function look(net, levels, box, found) {
  const out = net.run(crop(levels, box, 128));
  for (const [cells, each, from] of [[16, 2, 0], [8, 6, 16 * 16 * 34]]) for (let c = 0; c < cells * cells; c++) for (let j = 0; j < each; j++) {
    const o = from + c * each * 17, score = out[o + j]; if (score < SURE) continue;
    const q = o + each + j * 16, ax = (c % cells + 0.5) / cells - 0.5, ay = (Math.floor(c / cells) + 0.5) / cells - 0.5;
    const X = (i) => box.x + (out[q + i] / 128 + ax) * box.size, Y = (i) => box.y + (out[q + i] / 128 + ay) * box.size;
    found.push({ score, x: X(0), y: Y(1), w: out[q + 2] / 128 * box.size, h: out[q + 3] / 128 * box.size, angle: Math.atan2(Y(7) - Y(5), X(6) - X(4)) });
  }
}

// How much of the smaller of two boxes, or of both together, they share.
function overlap(a, b, both = false) {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2), h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  const s = Math.max(w, 0) * Math.max(h, 0), p = a.w * a.h, q = b.w * b.h;
  return s / ((both ? p + q - s : Math.min(p, q)) + 1e-9);
}

// 478 points (x, y in pixels of the picture, z in the same unit, smaller is nearer).
function points(net, levels, box) {
  const px = crop(levels, box, 256), out = net.run(px), P = new Float32Array(478 * 3), k = box.size / 256, c = Math.cos(box.angle) * k, s = Math.sin(box.angle) * k;
  for (let i = 0; i < 478; i++) {
    const a = out[1 + i * 3] - 128, b = out[2 + i * 3] - 128;
    P[i * 3] = box.x + a * c - b * s; P[i * 3 + 1] = box.y + a * s + b * c; P[i * 3 + 2] = out[3 + i * 3] * k;
  }
  return { score: out[0], P, px, at: out.slice(1, 1 + 478 * 3) };
}

// The square to look at next: around the points, turned so that the eyes are level.
function around(P) {
  const angle = Math.atan2(P[263 * 3 + 1] - P[33 * 3 + 1], P[263 * 3] - P[33 * 3]), c = Math.cos(angle), s = Math.sin(angle); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < 478; i++) { const x = P[i * 3] * c + P[i * 3 + 1] * s, y = P[i * 3 + 1] * c - P[i * 3] * s; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  return { x: x * c - y * s, y: x * s + y * c, size: Math.max(x1 - x0, y1 - y0) * 1.5, angle, w: x1 - x0, h: y1 - y0 };
}

// Centres of windows that cover a length n, overlapping by a third.
function steps(n, size) {
  const k = n > size ? Math.max(1, Math.round((n - size) / (0.62 * size))) : 0;
  return k ? Array.from({ length: k + 1 }, (_, i) => size / 2 + (n - size) * i / k) : [n / 2];
}

/**
 * nets: { find, face } from segment.js. hints: places where there may be a face,
 * { x, y, size } in pixels (skin found by the people finder); small faces are
 * only seen there. Returns the faces, biggest first: P, 478 x (x, y, z) in
 * fractions of the frame width and height (z: of the width), and signsOf() each.
 */
export function findFaces({ find, face }, rgba, w, h, hints = [], { quick = false } = {}) {
  const levels = pyramid(rgba, w, h), found = [], tried = [], list = [];
  look(find, levels, { x: w / 2, y: h / 2, size: Math.max(w, h) }, found);
  if (!quick) for (const size of [0.675, 0.45].map((k) => k * Math.max(w, h))) for (const x of steps(w, size)) for (const y of steps(h, size)) look(find, levels, { x, y, size }, found);
  for (const b of quick ? [] : hints) {
    if (found.some((f) => f.score > 3 && Math.hypot(f.x - b.x, f.y - b.y) < 0.4 * f.w && f.w < 2 * b.size && b.size < 2 * f.w)) continue;
    const n = found.length; for (const k of [2.2, 3.6]) if (found.length === n) look(find, levels, { ...b, size: b.size * k }, found);
  }
  found.sort((a, b) => b.score - a.score);
  for (const f of found) {      // the second network has the last word
    if (list.length >= (quick ? 2 : MOST) || tried.length >= (quick ? 3 : 2 * MOST)) break;
    if (list.some((e) => overlap(e.box, f) > 0.5) || tried.some((e) => overlap(e, f, true) > 0.4)) continue;
    tried.push(f);
    let p = points(face, levels, { x: f.x, y: f.y, size: Math.max(f.w, f.h) * 1.5, angle: f.angle });
    if (p.score > -3) p = points(face, levels, around(p.P));
    const box = around(p.P);
    if (p.score > REAL && !list.some((e) => overlap(e.box, box) > 0.5)) list.push({ box, score: p.score, P: p.P, signs: signsOf(p.px, p.at) });
  }
  list.sort((a, b) => b.box.size - a.box.size);
  return list.map(({ P, score, signs }) => { for (let i = 0; i < P.length; i += 3) { P[i] /= w; P[i + 1] /= h; P[i + 2] /= w; } return { P, score, signs }; });
}

// ── the light on a face ────────────────────────────────────────────────────

// Outlines, as numbers of points. The eyebrows are not in order: outline of all.
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const MOUTH = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
const EYES = [[374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373], [154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33, 7, 163, 144, 145, 153]];
const BROWS = [[276, 283, 282, 295, 285, 336, 296, 334, 293, 300], [46, 53, 52, 65, 55, 107, 66, 105, 63, 70]];

const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

// Signs of how deep the skin of a face is. They compare it with eyes, brows, teeth
// and lips, and so say the same in good and in poor light: lips are redder than
// light skin but hardly redder than deep skin, and shine stands out far more on
// deep skin. rgba: the face as 256 x 256 pixels, q: its points in there. Weighed in scene.js.
export function signsOf(rgba, q) {
  const N = 256, OUT = 1, EYE = 2, BROW = 4, LIP = 8, FACE = 16, TEETH = 32, NEAR = 64, m = new Uint8Array(N * N);
  const fill = (ids, grow, bit, wider = 0) => {      // every pixel whose centre is inside the outline
    let cx = 0, cy = 0; for (const i of ids) { cx += q[i * 3] / ids.length; cy += q[i * 3 + 1] / ids.length; }
    const X = ids.map((i) => { const d = q[i * 3] - cx; return cx + d * grow + Math.sign(d) * wider; }), Y = ids.map((i) => { const d = q[i * 3 + 1] - cy; return cy + d * grow + Math.sign(d) * wider; });
    for (let y = Math.max(0, Math.floor(Math.min(...Y))); y < Math.min(N, Math.max(...Y)); y++) {
      const c = []; for (let i = 0, j = ids.length - 1; i < ids.length; j = i++) if ((Y[i] > y + 0.5) !== (Y[j] > y + 0.5)) c.push(X[i] + (X[j] - X[i]) * (y + 0.5 - Y[i]) / (Y[j] - Y[i]));
      c.sort((a, b) => a - b);
      for (let k = 0; k + 1 < c.length; k += 2) for (let x = Math.max(0, Math.ceil(c[k] - 0.5)); x < Math.min(N, c[k + 1] - 0.5); x++) m[y * N + x] |= bit;
    }
  };
  fill(OVAL, 0.97, FACE); fill(LIPS, 1.2, OUT); fill(LIPS, 0.95, LIP); fill(MOUTH, 0.95, TEETH);
  for (const e of EYES) { fill(e, 1.9, OUT); fill(e, 1, EYE); fill(e, 1, NEAR, 12); }
  for (const e of BROWS) { fill(e, 1.3, OUT); fill(e, 0.9, BROW); }
  const L = new Float32Array(N * N), A = new Float32Array(N * N), B = new Float32Array(N * N), skin = [], eye = [], brow = [], lip = [], teeth = [], near = []; let sx = 0, sy = 0, sl = 0;
  for (let i = 0; i < N * N; i++) {
    const k = m[i]; if (!k || rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2] === 0) continue;
    const r = LIN[rgba[i * 4]], g = LIN[rgba[i * 4 + 1]], b = LIN[rgba[i * 4 + 2]];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), a = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const e = 0.2104542553 * l + 0.7936177850 * a - 0.0040720468 * s;
    L[i] = Math.log(Math.max(e, 0.03)); A[i] = (1.9779984951 * l - 2.4285922050 * a + 0.4505937099 * s) / Math.max(e, 0.01); B[i] = (0.0259040371 * l + 0.7827717662 * a - 0.8086757660 * s) / Math.max(e, 0.01);
    if ((k & FACE) && !(k & OUT) && e > 0.02) { if (k & NEAR) near.push(L[i]); if (i % 3 === 0) { skin.push(i); sx += i % N; sy += i >> 8; sl += L[i]; } }
    if (k & EYE) eye.push(i); if (k & BROW) brow.push(L[i]); if ((k & LIP) && !(k & TEETH)) lip.push(i); if (k & TEETH) teeth.push(L[i]);
  }
  const n = skin.length; if (n < 70 || eye.length < 20) return null;
  const at = (list, p) => { const s = Float32Array.from(list).sort(); return s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))]; };
  const tint = (list) => [at(list.map((i) => A[i]), 0.5), at(list.map((i) => B[i]), 0.5)];
  // Light usually falls off across a face. Take that slope out first.
  sx /= n; sy /= n; sl /= n; let xx = 1e-6, xy = 0, yy = 1e-6, xl = 0, yl = 0;
  for (const i of skin) { const x = i % N - sx, y = (i >> 8) - sy, l = L[i] - sl; xx += x * x; xy += x * y; yy += y * y; xl += x * l; yl += y * l; }
  const det = Math.max(xx * yy - xy * xy, 1e-6), gx = (yy * xl - xy * yl) / det, gy = (xx * yl - xy * xl) / det, rest = skin.map((i) => L[i] - sl - gx * (i % N - sx) - gy * ((i >> 8) - sy));
  const r25 = at(rest, 0.25), r75 = at(rest, 0.75), base = at(skin.map((i) => L[i]), 0.5), mid = tint(skin.filter((_, k) => rest[k] >= r25 && rest[k] <= r75));
  const inEye = eye.map((i) => L[i]), white = at(inEye, 0.8), beside = near.length > 50 ? at(near, 0.5) : base, lips = lip.length > 20 ? tint(lip) : null;
  // How well each of them can be seen: not at all with closed eyes, with sunglasses,
  // or when the mouth is shut or dark inside. Never a hard limit, or the light would
  // jump when somebody laughs.
  const open = ramp(-0.45, -0.15, at(inEye, 0.9) - beside), smile = teeth.length > 40 ? at(teeth, 0.85) - base : 0;
  const free = lips ? ramp(-0.08, -0.04, lips[0] - mid[0]) : 1;      // less red than the skin: that is a cup or a microphone in front of the mouth
  return [[beside - at(inEye, 0.08), open], brow.length > 20 ? [beside - at(brow, 0.25), 1] : [0, 0], [Math.hypot(...mid), 1], ...mid.map((x) => [x, 1]), [tint(eye.filter((i) => L[i] >= white))[0], open],
    ...(lips ? [at(lip.map((i) => L[i]), 0.5) - base, lips[0] - mid[0], lips[1] - mid[1]].map((x) => [x, free]) : [[0, 0], [0, 0], [0, 0]]), [smile, free * ramp(-0.1, 0.1, smile) * ramp(40, 160, teeth.length)]];
}

// How bright skin is under a flash next to the lens, by the direction it looks
// in, as ln(brightness) against the middle tone of the face. Measured on 173
// faces in finished flash photos (docs/RESEARCH.md): brightest where it faces
// the camera, falling off faster to the sides than up and down.
const flash = (x, y, z) => -0.27 - 0.13 * y - 0.08 * z - 0.20 * (x * x - y * y) + 0.30 * (3 * z * z - 1);
const TERMS = 9;
const terms = (x, y, z, t) => { t[0] = 1; t[1] = x; t[2] = y; t[3] = z; t[4] = x * y; t[5] = x * z; t[6] = y * z; t[7] = x * x - y * y; t[8] = 3 * z * z - 1; return t; };

// Share of each pixel that is inside a polygon. pts: [x, y, x, y, …] in pixels
function polygon(pts, w, h, add) {
  const N = 3; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, y1); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, x1); x++) {
    let k = 0;
    for (let q = 0; q < N * N; q++) {
      const px = x + (q % N + 0.5) / N, py = y + (Math.floor(q / N) + 0.5) / N; let inside = false;
      for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) if ((pts[i + 1] > py) !== (pts[j + 1] > py) && px < (pts[j] - pts[i]) * (py - pts[i + 1]) / (pts[j + 1] - pts[i + 1]) + pts[i]) inside = !inside;
      if (inside) k++;
    }
    if (k) add(y * w + x, k / (N * N));
  }
}

// One face in a picture of w x h pixels: which pixels it covers, which way each
// of them looks (x right, y down, z toward the camera), and where the features are.
export function shapeOf({ P }, w, h) {
  const n = 468, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), N = new Float32Array(n * 3);
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < n; i++) { X[i] = P[i * 3] * w; Y[i] = P[i * 3 + 1] * h; Z[i] = P[i * 3 + 2] * w; x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
  for (let t = 0; t < MESH.length; t += 3) {
    const a = MESH[t], b = MESH[t + 1], c = MESH[t + 2], ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { N[i * 3] += nx; N[i * 3 + 1] += ny; N[i * 3 + 2] += nz; }
  }
  const side = N[4 * 3 + 2] < 0 ? -1 : 1;      // the tip of the nose looks at the camera
  const size = Math.sqrt((x1 - x0) * (y1 - y0)), pad = Math.ceil(0.14 * size) + 2;
  const bx = Math.max(0, Math.floor(x0) - pad), by = Math.max(0, Math.floor(y0) - pad), bw = Math.min(w, Math.ceil(x1) + pad) - bx, bh = Math.min(h, Math.ceil(y1) + pad) - by;
  if (bw < 4 || bh < 4) return null;
  const inside = new Float32Array(bw * bh), D = new Float32Array(bw * bh * 3), near = new Float32Array(bw * bh).fill(1e9), lips = new Float32Array(bw * bh), tone = new Float32Array(bw * bh), mouth = new Float32Array(bw * bh), features = new Float32Array(bw * bh), eyes = new Float32Array(bw * bh), brows = new Float32Array(bw * bh), traits = new Float32Array(bw * bh);
  for (let t = 0; t < MESH.length; t += 3) {
    const a = MESH[t], b = MESH[t + 1], c = MESH[t + 2], ax = X[a] - bx, ay = Y[a] - by, det = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]); if (Math.abs(det) < 1e-6) continue;
    const u0 = Math.max(0, Math.floor(Math.min(X[a], X[b], X[c]) - bx)), u1 = Math.min(bw - 1, Math.ceil(Math.max(X[a], X[b], X[c]) - bx)), v0 = Math.max(0, Math.floor(Math.min(Y[a], Y[b], Y[c]) - by)), v1 = Math.min(bh - 1, Math.ceil(Math.max(Y[a], Y[b], Y[c]) - by));
    for (let y = v0; y <= v1; y++) for (let x = u0; x <= u1; x++) {
      const px = x + 0.5 - ax, py = y + 0.5 - ay, q = (px * (Y[c] - Y[a]) - (X[c] - X[a]) * py) / det, r = ((X[b] - X[a]) * py - px * (Y[b] - Y[a])) / det, p = 1 - q - r;
      if (p < -0.001 || q < -0.001 || r < -0.001) continue;
      const i = y * bw + x, z = p * Z[a] + q * Z[b] + r * Z[c]; if (z >= near[i]) continue;
      near[i] = z; inside[i] = 1; tone[i] = (p * SCULPT[a] + q * SCULPT[b] + r * SCULPT[c]) / 200;
      let nx = 0, ny = 0, nz = 0; for (const [k, f] of [[a, p], [b, q], [c, r]]) { const l = f * side / (Math.hypot(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]) + 1e-9); nx += N[k * 3] * l; ny += N[k * 3 + 1] * l; nz += N[k * 3 + 2] * l; }
      const l = 1 / (Math.hypot(nx, ny, nz) + 1e-9); D[i * 3] = nx * l; D[i * 3 + 1] = ny * l; D[i * 3 + 2] = nz * l;
    }
  }
  const ring = (at, grow = 1) => { let cx = 0, cy = 0; for (const i of at) { cx += X[i] / at.length; cy += Y[i] / at.length; } return at.flatMap((i) => [cx + (X[i] - cx) * grow - bx, cy + (Y[i] - cy) * grow - by]); };
  polygon(ring(LIPS, 1.02), bw, bh, (i, k) => { lips[i] = k; }); polygon(ring(MOUTH), bw, bh, (i, k) => { lips[i] = Math.max(0, lips[i] - k); });
  polygon(ring(MOUTH, 1.12), bw, bh, (i, k) => { mouth[i] = k; });
  const mark = (i, k) => { features[i] = Math.max(features[i], k); };
  polygon(ring(LIPS, 1.2), bw, bh, mark); for (const e of EYES) polygon(ring(e, 1.9), bw, bh, mark); for (const e of BROWS) { polygon(ring(e, 1.3), bw, bh, mark); polygon(ring(e, 1.2), bw, bh, (i, k) => { brows[i] = Math.max(brows[i], k); }); }
  for (const e of EYES) polygon(ring(e, 1.35), bw, bh, (i, k) => { eyes[i] = Math.max(eyes[i], k); });
  for (const at of [ring(EYES[0], 1.6), ring(EYES[1], 1.6), ring(LIPS, 1.08)]) polygon(at, bw, bh, (i, k) => { traits[i] = Math.max(traits[i], k); });
  let front = 0, all = 0; for (let i = 0; i < bw * bh; i++) if (inside[i]) { front += D[i * 3 + 2]; all++; }
  return { x: bx, y: by, w: bw, h: bh, size, inside, D, lips, mouth, features, eyes, brows, traits, tone, front: front / Math.max(all, 1) };      // front: 0.8 = looks at the camera, below 0.5: seen from the side
}

/**
 * What has to change on this face so that it looks lit by the flash of the
 * camera, as ln(brightness) for each pixel of shape: the light it should have
 * minus the light it has. The latter is fitted: brightness as a smooth function
 * of the direction, from whatever skin is visible. lnY, skin: whole picture, w wide.
 */
export function relightFace(shape, lnY, skin, w) {
  const { D, inside, features } = shape, at = []; let sum = 0;
  for (let y = 0; y < shape.h; y++) for (let x = 0; x < shape.w; x++) {
    const i = y * shape.w + x, j = (shape.y + y) * w + shape.x + x;
    if (inside[i] && features[i] < 0.3 && skin[j] > 0.6 && D[i * 3 + 2] > 0.12) at.push(i, j);
  }
  const n = at.length / 2; if (n < 60) return null;
  const step = Math.max(1, Math.floor(n / 4000)), t = new Float64Array(TERMS), weight = [], c = new Float64Array(TERMS);
  const some = []; for (let k = 0; k < n; k += step) { some.push(k); sum += lnY[at[k * 2 + 1]]; }
  const mean = sum / some.length;
  for (let turn = 0; turn < 4; turn++) {      // least squares, then again without what does not fit (shadows, hair, shine)
    const M = Array.from({ length: TERMS }, () => new Float64Array(TERMS + 1)); let all = 0;
    some.forEach((k, q) => {
      const i = at[k * 2] * 3, v = lnY[at[k * 2 + 1]] - mean, f = weight[q] ?? 1; terms(D[i], D[i + 1], D[i + 2], t); all += f;
      for (let a = 0; a < TERMS; a++) { const g = f * t[a]; for (let b = a; b < TERMS; b++) M[a][b] += g * t[b]; M[a][TERMS] += g * v; }
    });
    for (let a = 0; a < TERMS; a++) { for (let b = 0; b < a; b++) M[a][b] = M[b][a]; if (a) M[a][a] += (a < 4 ? 0.002 : 0.006) * all; }      // directions nobody has seen: no guesses
    for (let a = 0; a < TERMS; a++) for (let b = 0; b < TERMS; b++) if (b !== a) { const f = M[b][a] / M[a][a]; for (let k = a; k <= TERMS; k++) M[b][k] -= f * M[a][k]; }
    for (let a = 0; a < TERMS; a++) c[a] = M[a][TERMS] / M[a][a];
    some.forEach((k, q) => { const i = at[k * 2] * 3, v = lnY[at[k * 2 + 1]] - mean; terms(D[i], D[i + 1], D[i + 2], t); let f = 0; for (let a = 0; a < TERMS; a++) f += c[a] * t[a]; weight[q] = 1 / (1 + ((v - f) / 0.18) ** 2); });
  }
  const G = new Float32Array(shape.w * shape.h), list = [];
  for (let i = 0; i < G.length; i++) if (inside[i]) {
    const x = D[i * 3], y = D[i * 3 + 1], z = Math.max(D[i * 3 + 2], 0.1); terms(x, y, z, t); let f = 0; for (let a = 0; a < TERMS; a++) f += c[a] * t[a];
    G[i] = flash(x, y, z) - f;
  }
  for (const k of some) list.push(G[at[k * 2]]);
  list.sort((a, b) => a - b); const mid = list[list.length >> 1];      // the face as a whole stays as bright as it is
  for (let i = 0; i < G.length; i++) if (inside[i]) G[i] = Math.max(-1, Math.min(1, G[i] - mid));
  return { G, n };
}

// The triangles between the points of the face model (Apache-2.0, see model/README.md).
// How much brighter (ln, in steps of 1/200) a flash leaves every point of a face than smooth shading by its
// shape does: the sides of the nose are dark and its tip shines, the eyes are open, the temples fall away.
const SCULPT = new Int8Array(Uint8Array.from(atob(
  'ChIR0gzl9gMGFjUSGSIj7QwgHhYXABoXEfwn+OUA/wcFIPf8HxIp9BokLg368NTz3tQP3zDw/g8WHQ0VVUZS8fBBHTLiD971HA05GkgoR/w3JiQUCgT5DBj65+f+/RQsLgfxIBMU+/sdDPodHCsEDi' +
  'kN57sACAwbGQrcFe4E7v7sHhi+AjO8MQ/7L/0VAxL1ITMIGT0QGidMOD091nheZ0tcABbu8OzbGh4KMQxg1FYyDBb69PcRXVghERzaCSRBJfMG49nvzR4ZDBUiCiUpHA7pEBIgLBANJdfv6736/wcN' +
  'DRn9DhMXHB8I/ePC/CAZACEAJPffSAnSGyAAGhcR/Cf45QD/BwUg9/wfByn0GiBbDfrw1PPx1A/fMPD+DxYdBxVVRE/x60EdMuIP3vUcDTkpRghHJTckJBQKBAwMGA3n6f77Lhsi8SATFB77HQz6HR' +
  'wrBA4pDefWAAgMGxkK3BXuBO7+7PsYvgIzvDEP/C/9FRES9SEz/Rk9EBo4Pj3WeF5nS1wAFvAV2x4KMQxg1DIMFPr0/BFYWy4RHNoJJFMl8wbZzQwVIgolKRwO6RASICwQDSXX7+O9+v8HDQ0Z/Q4T' +
  'FxwfCP3swvwACRAhBCT330gJ'), (c) => c.charCodeAt(0)).buffer);
const MESH = new Uint16Array(Uint8Array.from(atob(
  'rQCbAIUA9gAhAAcAfgGOAWoBBwHSAfkANAGfAUQBTgBfAL8AZAGFAQgBfwAiAKIAcAEIAYUBiwCiACIACwEAAC4BJQBIAAAACwAuAQAACwAAAEgAXQHDAV4BeAB5AOcAxAFeAcMB6ADnAHkACwEuAQ' +
  '0BJQAnAEgALwENAS4BSQBIACcAZQFXAV4BgAB5AHIAFQFeAVcBLwByAHkAXgHEAWUBeQCAAOgAxQFlAcQB6QDoAIAAKwFNASkBRQBDAGgATAEpAU0BZwBoAEMArwCYAIwBrwCrAJgAeQGMAZgAlACY' +
  'AKsAfQGAAX4BmgCbAJ0AjgF+AYABrQCdAJsAGAFbAUoBMgBlAHYAXAFKAVsBdwB2AGUADQEvAQ4BJwAoAEkAMAEOAS8BSgBJACgACQBQAZcACQCXAGsAUQGXAFABbABrAJcAWAEWAWgBcwCDADAAFw' +
  'FoARYBMQAwAIMABgGvAaIBIADCANMAqAGiAa8BzADTAMIAMAGYAQ4BSgAoALgAmQEOAZgBuQC4ACgAEAE2AZcBKgC3AFAAnwGXATYBvwBQALcAQgEOAZoBXAC6ACgAmQGaAQ4BuQAoALoAWwHBAVwB' +
  'dgB3AOUAwgFcAcEB5gDlAHcAsgGwAa4B1gDSANQApgGuAbABygDUANIAOQE6ARIAUwASAFQAEQASADoBEQBUABIAMwF3ATIBTQBMAJIAIwEyAXcBPQCSAEwAAwGDAQQBHQAeAKAAhAEEAYMBoQCgAB' +
  '4AHgGeAYABOACdAL4AjgGAAZ4BrQC+AJ0AogGoAZYBwgC2AMwATwGWAagBagDMALYAbwGgAWwBigCHAMAAsgFsAaAB1gDAAIcAhwGnAUcBpQBiAMsAZgFHAacBgQDLAGIAKgEtARwBRAA2AEcA+wAc' +
  'AS0BFQBHADYABAATAQUABAAFAC0AGQEFABMBMwAtAAUA/gB1Af0AGAAXAJAAdgH9AHUBkQCQABcAQAFBATMBWgBNAFsAdwEzAUEBkgBbAE0AGAGpAZsBMgC7AM0AqwGbAakBzwDNALsApQE5AcgAyQ' +
  'DIAFMAEgDIADkBEgBTAMgATwFBAZYBagC2AFsAlQGWAUEBtQBbALYAlQFBAZQBtQC0AFsAQAGUAUEBWgBbALQAEQA6ARAAEQAQAFQAOwEQADoBVQBUABAAqQEKAaoBzQDOACQApwGqAQoBywAkAM4A' +
  'cQGMAZABjACwAKsAeQGQAYwBlACrALAAhwENAUIBpQBcACcADgFCAQ0BKAAnAFwAoQHRAZ0BwQC9APUA0AGdAdEB9AD1AL0AAQECAYIBGwCfABwAgQGCAQIBngAcAJ8ABAGEAdMBHgD3AKEA0gHTAY' +
  'QB9gChAPcA+ADIAaMBAwDEAOwAjwGjAcgBrgDsAMQATQEqAUwBaABnAEQAHAFMASoBNgBEAGcAHQEIAKEBNwDBAAgAqAChAQgAqAAIAMEAVAEFAVoBbwB1AB8AwAFaAQUB5AAfAHUAHQGhAbkBNwDd' +
  'AMEAnQG5AaEBvQDBAN0ARwHMAUYBYgBhAPAASAFGAcwBYwDwAGEAFQFjAUkBLwBkAH4AcwFJAWMBjgB+AGQANQGIAbYBTwDaAKYAtwG2AYgB2wCmANoAfQF+AQABmgAaAJsAVQEAAX4BcACbABoAaA' +
  'EXAaQBgwDGADEArQGkARcB0QAxAMYAbQFsAXsBiACWAIcAigF7AWwBqQCHAJYAYwEVAbUBfgDZAC8AVwG1ARUBcgAvANkAuwG8ARoB3wA0AOAAGwEaAbwBNQDgADQAGQETAWsBMwCGAC0AuAFrARMB' +
  '3AAtAIYArwEGAYsB0wCqACAAcQGLAQYBjAAgAKoAUQErAVIBbABtAEUAKQFSASsBQwBFAG0ATwERAUEBagBbACsAdwFBAREBkgArAFsAXAHCAV0BdwB4AOYAwwFdAcIB5wDmAHgA0wFnAVYB9wBxAI' +
  'IAvgFWAWcB4gCCAHEAGgEbAU4BNABpADUAJQFOARsBPwA1AGkA+gDKAc4BFADyAO4AzQHOAcoB8QDuAPIAFAFhASwBLgBGAHwAfwEsAWEBnAB8AEYARQEkAUQBYABfAD4ANAFEASQBTgA+AF8AGwEU' +
  'ASUBNQA/AC4ALAElARQBRgAuAD8AvwEIAVkB4wB0ACIAdAFZAQgBjwAiAHQAYAFZAVoBewB1AHQAVAFaAVkBbwB0AHUAAQATABIBAQAsABMAYgESARMAfQATACwA+AAZAcgBAwDsADMAawHIARkBhg' +
  'AzAOwAqQGqAasBzQDPAM4AtAGrAaoB2ADOAM8AfAF9AfwAmQAWAJoAAAH8AH0BGgCaABYAhwGJAQ0BpQAnAKcACwENAYkBJQCnACcAxwCsAcgAxwDIANAApQHIAKwByQDQAMgASgFJAQoBZQAkAGQA' +
  'cwEKAUkBjgBkACQApgGwAREBygArANQAHwERAbABOQDUACsAIgH6AEgBPABjABQAzgFIAfoA8gAUAGMAAgEeAYEBHACeADgAgAGBAR4BnQA4AJ4AVgG+AWEBcQB8AOIACQFhAb4BIwDiAHwAAQGCAQ' +
  'MBGwAdAJ8AgwEDAYIBoACfAB0ArgGmAa8B0gDTAMoAqAGvAaYBzADKANMAvQFWARQB4QAuAHEAYQEUAVYBfABxAC4AqAGmAU8BzABqAMoAEQFPAaYBKwDKAGoAMgEkATMBTABNAD4ARQEzASQBYAA+' +
  'AE0AbgG/AWABiQB7AOMAWQFgAb8BdADjAHsALgEMAS8BSABJACYADwEvAQwBKQAmAEkAcwFmAQoBjgAkAIEApwEKAWYBywCBACQARwEmAcwBYgDwAEAAxwHMASYB6wBAAPAAJgFLARYBQAAwAGYAFw' +
  'EWAUsBMQBmADAALwEPATABSQBKACkAEAEwAQ8BKgApAEoAqwG0AbIBzwDWANgAsAGyAbQB1ADYANYAMAEQAZgBSgC4ACoAlwGYARABtwAqALgAigGuAYsBqQCqANIArwGLAa4B0wDSAKoAiwFxAXoB' +
  'qgCVAIwAkAF6AXEBsACMAJUAKAFOASsBQgBFAGkATQErAU4BaABpAEUAoQGoAF8BwQB6AKgABgBfAagABgCoAHoAGAGbAWABMgB7ALsAeAFgAZsBkwC7AHsAPwFAAUUBWQBgAFoAMwFFAUABTQBaAG' +
  'AAHQEnAVABNwBrAEEAKAFQAScBQgBBAGsAlAFAAZMBtACzAFoAPwGTAUABWQBaALMASgFcAUkBZQBkAHcAXQFJAVwBeAB3AGQATgElAU0BaQBoAD8AKgFNASUBRAA/AGgAQwHGAW4BXQCJAOoAvwFu' +
  'AcYB4wDqAIkAEAA7AQ8AEAAPAFUAPAEPADsBVgBVAA8ArQEXAWYB0QCBADEASwFmARcBZgAxAIEADwA8AQ4ADwAOAFYAPQEOADwBVwBWAA4ACAAdAQkACAAJADcAUAEJAB0BawA3AAkASQFdARUBZA' +
  'AvAHgAXgEVAV0BeQB4AC8A/AD9AHwBFgCZABcAdgF8Af0AkQAXAJkAkgGTAT4BsgBYALMAPwE+AZMBWQCzAFgAXwEGAKMBegDEAAYAxQCjAQYAxQAGAMQARAE+AUUBXwBgAFgAPwFFAT4BWQBYAGAA' +
  'jQFvAW0BrACIAIoAbAFtAW8BhwCKAIgAIAGzAY0BOgCsANcAbwGNAbMBigDXAKwAtgG3AVgB2gBzANsAFgFYAbcBMADbAHMADwE3ARABKQAqAFEANgEQATcBUABRACoABQAZAcMABQDDADMA+ADDAB' +
  'kBAwAzAMMAEQEfAXcBKwCSADkAIwF3AR8BPQA5AJIAjAGsAa8AqwCvANAAxwCvAKwBxwDQAK8ADAE4AQ8BJgApAFIANwEPATgBUQBSACkAvAG9ARsB4AA1AOEAFAEbAb0BLgDhADUA/gBTAXUBGACQ' +
  'AG4AhgF1AVMBowBuAJAAJwEaASgBQQBCADQATgEoARoBaQA0AEIAWgHAAVsBdQB2AOQAwQFbAcAB5QDkAHYAxgFkAb8B6gDjAH8ACAG/AWQBIgB/AOMAUAEoAVEBawBsAEIAKwFRASgBRQBCAGwAlw' +
  'BRAQoAlwAKAGwAUgEKAFEBbQBsAAoAFgG3ASYBMABAANsAxwEmAbcB6wDbAEAAlwGfASQBtwA+AL8ANAEkAZ8BTgC/AD4AZgFzAa0BgQDRAI4AYwGtAXMBfgCOANEAWQF0AVQBdABvAI8ACQFUAXQB' +
  'IwCPAG8AhAGGAdIBoQD2AKMA+QDSAYYBBwCjAPYAYAFaARgBewAyAHUAWwEYAVoBdgB1ADIAJwG6ARoBQQA0AN4AuwEaAboB3wDeADQAEwBeAGIBEwB9AF4AcgFiAV4AjQBeAH0AJwEdAboBQQDeAD' +
  'cAuQG6AR0B3QA3AN4AowHFAPgAxAADAMUAwwD4AMUAwwDFAAMAZwEHAf8AggAZACEA+QD/AAcBBwAhABkAEwESAbgBLQDcACwAyQG4ARIB7QAsANwALAF/AS0BRgBHAJwAcAEtAX8BiwCcAEcAoQFf' +
  'AdEBwQD1AHoAnAHRAV8BvAB6APUA0gEHAdMB9gD3ACEAZwHTAQcBggAhAPcAhQH7AHABogCLABUALQFwAfsARwAVAIsAdgGCAXwBkQCZAJ8AgQF8AYIBngCfAJkAewGKAXoBlgCVAKkAiwF6AYoBqg' +
  'CpAJUAXwGjAZwBegC8AMQAjwGcAaMBrgDEALwAqgFCAbQBzgDYAFwAmgG0AUIBugBcANgAgwF1AYQBoAChAJAAhgGEAXUBowCQAKEAiQFGAaQApwCkAGEAAgCkAEYBAgBhAKQAYgFyAc0BfQDxAI0A' +
  'zgHNAXIB8gCNAPEAAAALAaQAAACkACUAiQGkAAsBpwAlAKQACwAMAC4BCwBIAAwADAEuAQwAJgAMAEgAggF2AYMBnwCgAJEAdQGDAXYBkACRAKAADAANAAwBDAAmAA0AOAEMAQ0AUgANACYAJQEsAS' +
  'oBPwBEAEYALQEqASwBRwBGAEQAVAEJAQUBbwAfACMAvgEFAQkB4gAjAB8AfAGBAX0BmQCaAJ4AgAF9AYEBnQCeAJoAGAFKAakBMgDNAGUACgGpAUoBJABlAM0ApwGHAaoBywDOAKUAQgGqAYcBXACl' +
  'AM4ArQFjAaQB0QDGAH4AtQGkAWMB2QB+AMYAhwFHAYkBpQCnAGIARgGJAUcBYQBiAKcAyQG2AbgB7QDcANoAWAG4AbYBcwDaANwAfgFqAVUBmwBwAIUAzwFVAWoB8wCFAHAAyQHNAcsB7QDvAPEAyg' +
  'HLAc0B7gDxAO8AsgGuAWwB1gCHANIAigFsAa4BqQDSAIcAngHPAY4BvgCtAPMAagGOAc8BhQDzAK0ABgGsAXEBIACMANAAjAFxAawBqwDQAIwAyQESAc0B7QDxACwAYgHNARIBfQAsAPEAPAGTAT0B' +
  'VgBXALMAkgE9AZMBsgCzAFcAOwGUATwBVQBWALQAkwE8AZQBswC0AFYAOgGVATsBVABVALUAlAE7AZUBtAC1AFUAOQGWAToBUwBUALYAlQE6AZYBtQC2AFQAogGWAaUBwgDJALYAOQGlAZYBUwC2AM' +
  'kAbgGRAUMBiQBdALEAaQFDAZEBhACxAF0AmAGXATIBuABMALcAJAEyAZcBPgC3AEwAmAEyAZkBuAC5AEwAIwGZATIBPQBMALkAmgGZAR8BugA5ALkAIwEfAZkBPQC5ADkAtAGaAbAB2ADUALoAHwGw' +
  'AZoBOQC6ANQAsgGgAasB1gDPAMAAmwGrAaABuwDAAM8ACAFwAXQBIgCPAIsAfwF0AXABnACLAI8AyQHLAbYB7QDaAO8ANQG2AcsBTwDvANoAYAF4AW4BewCJAJMAkQFuAXgBsQCTAIkABAABABMBBA' +
  'AtAAEAEgETAQEALAABAC0ArAEGAaUB0ADJACAAogGlAQYBwgAgAMkARwFmASYBYgBAAIEASwEmAWYBZgCBAEAAbwGzAaABigDAANcAsQGgAbMB1QDXAMAAxwG3ASEB6wA7ANsAiAEhAbcBpgDbADsA' +
  'SAHOAUYBYwBhAPIAcgFGAc4BjQDyAGEARgFyAQIAYQACAI0AXgACAHIBXgCNAAIAzAHHATEB8ABLAOsAIQExAccBOwDrAEsAwAFTAcEB5ADlAG4A/gDBAVMBGABuAOUABQG+Af8AHwAZAOIAZwH/AL' +
  '4BggDiABkAwQH+AMIB5QDmABgA/QDCAf4AFwAYAOYAwgH9AMMB5gDnABcA/ADDAf0AFgAXAOcAwwH8AMQB5wDoABYAAAHEAfwAGgAWAOgAAAFVAcQBGgDoAHAAxQHEAVUB6QBwAOgAnQHQAZ4BvQC+' +
  'APQAzwGeAdAB8wD0AL4AuQGdAR4B3QA4AL0AngEeAZ0BvgC9ADgAuQEeAboB3QDeADgAAgG6AR4BHAA4AN4AugECAbsB3gDfABwAAQG7AQIBGwAcAN8AvAG7AQMB4AAdAN8AAQEDAbsBGwDfAB0AAw' +
  'EEAbwBHQDgAB4AvQG8AQQB4QAeAOAABAHTAb0BHgDhAPcAVgG9AdMBcQD3AOEA+gA1AcoBFADuAE8AywHKATUB7wBPAO4AIgExAYgBPACmAEsAIQGIATEBOwBLAKYAzAExAUgB8ABjAEsAIgFIATEB' +
  'PABLAGMAeAGxAZEBkwCxANUAswGRAbEB1wDVALEA+gAiATUBFABPADwAiAE1ASIBpgA8AE8AmwGgAXgBuwCTAMAAsQF4AaAB1QDAAJMAVQHPAcUBcADpAPMA0AHFAc8B9ADzAOkAxQHQAWUB6QCAAP' +
  'QA0QFlAdAB9QD0AIAAnAFXAdEBvAD1AHIAZQHRAVcBgAByAPUAtQFXAY8B2QCuAHIAnAGPAVcBvAByAK4AawG4AWgBhgCDANwAWAFoAbgBcwDcAIMAyAGkAY8B7ACuAMYAtQGPAaQB2QDGAK4AyAFr' +
  'AaQB7ADGAIYAaAGkAWsBgwCGAMYAaQGRASABhAA6ALEAswEgAZEB1wCxADoAYQEJAX8BfACcACMAdAF/AQkBjwAjAJwA/wD5AFMBGQBuAAcAhgFTAfkAowAHAG4ABQH/AMABHwDkABkAUwHAAf8Abg' +
  'AZAOQADgA9AQ0ADgANAFcAOAENAD0BUgBXAA0APQGSATgBVwBSALIANwE4AZIBUQCyAFIAkgE+ATcBsgBRAFgANgE3AT4BUABYAFEAPgFEATYBWABQAF8AnwE2AUQBvwBfAFAA'), (c) => c.charCodeAt(0)).buffer);
