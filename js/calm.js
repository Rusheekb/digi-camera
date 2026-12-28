// The edit makes no jump that the photo does not have.
//
// The light of an edit goes by maps: where people are, what is skin, how far away things
// are. Now and then a map is wrong, and then there is a border in the light where the photo
// is smooth: a blot on a wall, a line across a forehead, a dark band on a hedge. No map is
// needed to see that, only the photo. So every step of the edit from one pixel to the next is
// compared with the step the photo makes there. Steps that are larger shrink, the more the
// larger they are, and the light that has these steps is put together again (gradients that
// fit together: a Poisson equation, Perez et al. 2003; solved with a multigrid). Along the
// outline of a person the light may jump, if the photo shows an outline there.
//
// All of it happens on a small version of the picture. What comes out is a smooth
// correction for the large one: three numbers per pixel, in the measures of `measure`.
// No DOM, no WebGL: runs in the worker and in Node.
import { clamp, blur, LINEAR } from './maths.js';

const line = (a, b, x) => clamp((x - a) / (b - a), 0, 1);
const DARK = 0.0012;         // so much light is added before anything is compared: steps between two kinds of black are none. The same number is in shaders.js

// ln of the lightness and the two colours for each pixel (OKLab), so that a step means about as much in the dark as in the light.
export function measure(rgba, n) {
  const l = new Float32Array(n), a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    const r = LINEAR[rgba[k]] + DARK, g = LINEAR[rgba[k + 1]] + DARK, c = LINEAR[rgba[k + 2]] + DARK;
    const x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * c), y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * c), z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * c);
    const d = 0.2104542553 * x + 0.7936177850 * y - 0.0040720468 * z;
    l[i] = Math.log(d); a[i] = 2 * (1.9779984951 * x - 2.4285922050 * y + 0.4505937099 * z) / d; b[i] = 2 * (0.0259040371 * x + 0.7827717662 * y - 0.8086757660 * z) / d;
  }
  return [l, a, b];
}

function shrink(v, w, h, W, H) {
  const out = new Float32Array(W * H), xs = Array.from({ length: W + 1 }, (_, x) => Math.round(x * w / W)), ys = Array.from({ length: H + 1 }, (_, y) => Math.round(y * h / H));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let j = ys[y]; j < ys[y + 1]; j++) for (let i = xs[x], k = j * w + i; i < xs[x + 1]; i++, k++) s += v[k]; out[y * W + x] = s / ((ys[y + 1] - ys[y]) * (xs[x + 1] - xs[x])); }
  return out;
}
function grow(v, W, H, w, h) {      // linear
  const out = new Float32Array(w * h), at = (n, N) => Array.from({ length: n }, (_, i) => { const p = clamp((i + 0.5) * N / n - 0.5, 0, N - 1), k = Math.min(Math.floor(p), N - 2 < 0 ? 0 : N - 2); return [k, p - k]; }), xs = at(w, W), ys = at(h, H);
  for (let y = 0; y < h; y++) { const [j, t] = ys[y], p = j * W, q = Math.min(j + 1, H - 1) * W; for (let x = 0; x < w; x++) { const [i, s] = xs[x], r = Math.min(i + 1, W - 1); out[y * w + x] = (v[p + i] * (1 - s) + v[p + r] * s) * (1 - t) + (v[q + i] * (1 - s) + v[q + r] * s) * t; } }
  return out;
}

// The equation: sum over neighbours of weight * (u here - u there) + near * u = right side.
// Coarser grids of it are made once, from 2 x 2 cells each.
function grids(w, h, right, down, near) {
  const all = [];
  for (let first = true; ; first = false) {
    const n = w * h, inv = new Float32Array(n);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) inv[i] = 1 / (near[i] + right[i] + down[i] + (x ? right[i - 1] : 0) + (y ? down[i - w] : 0));
    all.push({ w, h, right, down, near, inv, u: first ? null : new Float32Array(n), f: first ? null : new Float32Array(n) });
    if (Math.min(w, h) < 4 || n < 40) return all;
    const W = (w + 1) >> 1, H = (h + 1) >> 1, R = new Float32Array(W * H), D = new Float32Array(W * H), N = new Float32Array(W * H);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { const k = (y >> 1) * W + (x >> 1); N[k] += near[i]; if (x & 1) R[k] += 0.5 * right[i]; if (y & 1) D[k] += 0.5 * down[i]; }
    w = W; h = H; right = R; down = D; near = N;
  }
}
function sweep({ w, h, right, down, inv }, u, f, back) {      // Gauss-Seidel, there or back
  const n = w * h;
  if (!back) for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { let s = f[i]; if (x) s += right[i - 1] * u[i - 1]; if (x < w - 1) s += right[i] * u[i + 1]; if (y) s += down[i - w] * u[i - w]; if (y < h - 1) s += down[i] * u[i + w]; u[i] = s * inv[i]; }
  else for (let y = h - 1, i = n - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) { let s = f[i]; if (x) s += right[i - 1] * u[i - 1]; if (x < w - 1) s += right[i] * u[i + 1]; if (y) s += down[i - w] * u[i - w]; if (y < h - 1) s += down[i] * u[i + w]; u[i] = s * inv[i]; }
}
function cycle(all, k, u, f) {
  const g = all[k], { w, h, right, down, inv } = g, last = k === all.length - 1;
  for (let i = 0; i < (last ? 12 : 1); i++) { sweep(g, u, f, false); if (last) sweep(g, u, f, true); }
  if (last) return;
  const c = all[k + 1], W = c.w; c.f.fill(0); c.u.fill(0);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    let s = f[i] - u[i] / inv[i]; if (x) s += right[i - 1] * u[i - 1]; if (x < w - 1) s += right[i] * u[i + 1]; if (y) s += down[i - w] * u[i - w]; if (y < h - 1) s += down[i] * u[i + w];
    c.f[(y >> 1) * W + (x >> 1)] += s;
  }
  cycle(all, k + 1, c.u, c.f);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) u[i] += c.u[(y >> 1) * W + (x >> 1)];
  sweep(g, u, f, true);
}
function solve(all, f, times) {      // conjugate gradients, each step prepared by one cycle through the grids
  const { w, h, right, down, inv } = all[0], n = w * h, u = new Float32Array(n), r = Float32Array.from(f), z = new Float32Array(n), q = new Float32Array(n); let p = null, rz = 0;
  for (let t = 0; t < times; t++) {
    z.fill(0); cycle(all, 0, z, r); let s = 0; for (let i = 0; i < n; i++) s += r[i] * z[i];
    if (!(s > 1e-12)) break;
    if (p) { const b = s / rz; for (let i = 0; i < n; i++) p[i] = z[i] + b * p[i]; } else p = Float32Array.from(z);
    rz = s; let pq = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { let v = p[i] / inv[i]; if (x) v -= right[i - 1] * p[i - 1]; if (x < w - 1) v -= right[i] * p[i + 1]; if (y) v -= down[i - w] * p[i - w]; if (y < h - 1) v -= down[i] * p[i + w]; q[i] = v; pq += v * p[i]; }
    const a = s / Math.max(pq, 1e-20); for (let i = 0; i < n; i++) { u[i] += a * p[i]; r[i] -= a * q[i]; }
  }
  return u;
}

const T = { bare: 0.006, person: 0.010, like: 2, tone: 1, glow: 3, soft: 0.10, stop: 4, near: 1e-4, outline: 0.03, white: 0.01, still: 0.7, times: [8, 6] };

/** What only depends on the photo: how large a step may be, and how much it counts. person: 0..1 for each pixel. */
export function prepareCalm(photo, w, h, person, knobs) {
  const K = { ...T, ...knobs }, O = measure(photo, w * h), levels = [];
  for (const s of [4, 1]) {
    const W = Math.max(8, Math.round(w / s)), H = Math.max(8, Math.round(h / s)), n = W * H, o = s > 1 ? O.map((v) => shrink(v, w, h, W, H)) : O, m = s > 1 ? shrink(person, w, h, W, H) : person;
    // Does the photo look different on the two sides of the outline?
    const r = Math.max(1.5, 5 / s), soft = (v) => blur(v, W, H, r, 2), i1 = soft(m), o1 = soft(m.map((x) => 1 - x)), diff = new Float32Array(n);
    for (const v of o) { const a = soft(v.map((x, i) => x * m[i])), b = soft(v.map((x, i) => x * (1 - m[i]))); for (let i = 0; i < n; i++) if (i1[i] > 0.02 && o1[i] > 0.02) diff[i] += (a[i] / i1[i] - b[i] / o1[i]) ** 2; }
    for (let i = 0; i < n; i++) diff[i] = line(0.06, 0.22, Math.sqrt(diff[i]));
    const most = [], tone = [], free = [], count = [];
    for (const [step, last] of [[1, (i) => i % W === W - 1], [W, (i) => i >= n - W]]) {
      const a = new Float32Array(n), e = new Float32Array(n), f = new Float32Array(n), c = new Float32Array(n);
      for (let i = 0; i < n; i++) { if (last(i)) continue; const j = i + step, d = Math.hypot(o[0][j] - o[0][i], o[1][j] - o[1][i], o[2][j] - o[2][i]); const least = s * (K.bare + (K.person - K.bare) * (m[i] + m[j]) / 2); a[i] = least + K.like * d * (1 + K.glow * line(-0.29, -0.08, Math.max(o[0][i], o[0][j]))); e[i] = least + K.tone * d; f[i] = clamp(Math.abs(m[j] - m[i]) * 6, 0, 1) * (diff[i] + diff[j]) / 2; const g = 1 / (1 + (d / K.soft) ** K.stop); c[i] = g * (1 - f[i]) + K.outline * f[i]; }
      most.push(a); tone.push(e); free.push(f); count.push(c);
    }
    const white = o[0].map((x) => K.white * s * s * line(-0.15, -0.05, x));      // what is white in the photo stays nearly white: the eye measures everything else against it
    const wide = (v) => blur(v, W, H, 0.09 * Math.max(W, H), 2), sides = [m, m.map((x) => 1 - x)].map((on) => { const k = white.map((x, i) => x * on[i]); return { on, k, all: wide(k) }; });      // teeth do not go by the wall behind them
    levels.push({ s, W, H, most, tone, free, count, white, about: (v) => { const out = new Float32Array(n); for (const { on, k, all } of sides) { const a = wide(v.map((x, i) => x * k[i])); for (let i = 0; i < n; i++) out[i] += on[i] * a[i] / (all[i] + 1e-6); } return out; }, grids: grids(W, H, count[0], count[1], white.map((x) => x + K.near * s * s)) });
  }
  return { w, h, O, person, levels, K };
}

/** The correction for an edit of that photo (RGBA, as large as the photo was above). faces: x, y, size in pixels: they stay as bright as they are. */
export function calm(prep, edit, faces = []) { return settle(prep, measure(edit, prep.w * prep.h).map((v, c) => { const o = prep.O[c]; for (let i = 0; i < v.length; i++) v[i] -= o[i]; return v; }), faces); }
/** The same when it is known already what the edit changes. */
export function settle({ w, h, person, levels, K }, E, faces = []) {
  const out = E.map((v) => new Float32Array(v.length));
  levels.forEach(({ s, W, H, most, tone, free, count, white, about, grids: all }, level) => {
    const n = W * H, now = E.map((v, c) => { const x = level ? v.map((e, i) => e + out[c][i]) : v; return s > 1 ? shrink(x, w, h, W, H) : x; }), usual = about(now[0]), f = now.map((v, c) => (c ? new Float32Array(n) : v.map((x, i) => white[i] * (K.still * usual[i] - x))));
    [1, W].forEach((step, d) => {
      const a = most[d], e = tone[d], fr = free[d], c = count[d];
      for (let i = 0; i < n; i++) {
        if (!c[i]) continue; const j = i + step, x = now[0][j] - now[0][i], y = now[1][j] - now[1][i], z = now[2][j] - now[2][i], p = x * x, q = y * y + z * z, stay = c[i] * (1 - fr[i]);
        if (p > a[i] * a[i]) { const v = stay * (1 - a[i] * a[i] / p) * x; f[0][j] -= v; f[0][i] += v; }      // that much of the step goes
        if (q > e[i] * e[i]) { const l = stay * (1 - e[i] * e[i] / q); f[1][j] -= l * y; f[1][i] += l * y; f[2][j] -= l * z; f[2][i] += l * z; }
      }
    });
    f.forEach((v, c) => { let u = solve(all, v, K.times[level]); if (s > 1) u = grow(u, W, H, w, h); for (let i = 0; i < u.length; i++) out[c][i] += u[i]; });
  });
  // The largest area decides how bright all of it is. But the light was meant for the faces.
  if (faces.length) {
    const less = faces.map((f) => { let a = 0, k = 0; const r = 0.36 * f.size; for (let y = Math.max(0, Math.floor(f.y - 2 * r)); y < Math.min(h, f.y + 2 * r); y++) for (let x = Math.max(0, Math.floor(f.x - 2 * r)); x < Math.min(w, f.x + 2 * r); x++) { const i = y * w + x, g = person[i] > 0.8 ? Math.exp(-((x - f.x) ** 2 + (y - f.y) ** 2) / (2 * r * r)) : 0; a += g * out[0][i]; k += g; } return k > 5 ? a / k : 0; });
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (person[i] < 0.02) continue; let a = 0, k = 1e-6; faces.forEach((f, q) => { const r = 1.5 * f.size, g = Math.exp(-((x - f.x) ** 2 + (y - f.y) ** 2) / (2 * r * r)); a += g * g * less[q]; k += g; }); out[0][i] -= person[i] * a / k; }
  }
  return out;
}
