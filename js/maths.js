// Small helpers for numbers and maps, shared by everything that looks at a photo.
// No DOM, no WebGL: runs in the worker and in Node.

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const mix = (a, b, t) => a + (b - a) * t;
// 0 at a, 1 at b, smooth in between. Also downhill, with a > b.
export const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// sRGB bytes as linear light.
export const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

// Box blur by running sums, `passes` times (three passes are close to a gaussian).
let spare = new Float32Array(0);
export function blur(src, w, h, r, passes = 3, out = new Float32Array(src.length)) {
  r = Math.max(1, Math.round(r));
  if (spare.length < src.length) spare = new Float32Array(src.length);
  const tmp = spare, acc = new Float64Array(w), k = 1 / (2 * r + 1), left = Math.min(r, w), right = Math.max(w - r - 1, 0);
  let a = src;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {                                  // rows: the start, the middle, the end
      const o = y * w, first = a[o], last = a[o + w - 1]; let s = first * (r + 1), x = 0;
      for (let i = 1; i <= r; i++) s += i < w ? a[o + i] : last;
      for (const to = Math.min(left, right); x < to; x++) { tmp[o + x] = s * k; s += a[o + x + r + 1] - first; }
      for (; x < right; x++) { tmp[o + x] = s * k; s += a[o + x + r + 1] - a[o + x - r]; }
      for (; x < w; x++) { tmp[o + x] = s * k; s += last - (x < r ? first : a[o + x - r]); }
    }
    for (let x = 0; x < w; x++) acc[x] = tmp[x] * (r + 1);         // columns, a whole row at a time
    for (let y = 1; y <= r; y++) { const o = Math.min(y, h - 1) * w; for (let x = 0; x < w; x++) acc[x] += tmp[o + x]; }
    for (let y = 0; y < h; y++) {
      const o = y * w, i = Math.min(y + r + 1, h - 1) * w, d = Math.max(y - r, 0) * w;
      for (let x = 0; x < w; x++) { const s = acc[x]; out[o + x] = s * k; acc[x] = s + tmp[i + x] - tmp[d + x]; }
    }
    a = out;
  }
  return out;
}

// A map at another size.
export function resized(v, w, h, W, H) {
  if (w === W && h === H) return v;
  const out = new Float32Array(W * H), at = (n, N) => Array.from({ length: n }, (_, i) => { const p = clamp((i + 0.5) * N / n - 0.5, 0, N - 1), k = Math.floor(p); return [k, Math.min(k + 1, N - 1), p - k]; }), xs = at(W, w), ys = at(H, h);
  ys.forEach(([a, b, t], y) => xs.forEach(([c, d, u], x) => { out[y * W + x] = mix(mix(v[a * w + c], v[a * w + d], u), mix(v[b * w + c], v[b * w + d], u), t); }));
  return out;
}

// Weighted percentiles of `v` (range lo..hi) by histogram.
export function percentiles(v, weight, qs, lo = 0, hi = 1, bins = 512) {
  const hist = new Float64Array(bins); let total = 0;
  for (let i = 0; i < v.length; i++) {
    const k = weight ? weight[i] : 1; if (k < 0.02) continue;
    hist[clamp(Math.floor((v[i] - lo) / (hi - lo) * bins), 0, bins - 1)] += k; total += k;
  }
  let acc = 0, b = 0;
  return qs.map((q) => {
    const want = q * total;
    while (b < bins - 1 && acc + hist[b] < want) acc += hist[b++];
    return lo + (b + (hist[b] ? clamp((want - acc) / hist[b], 0, 1) : 0.5)) / bins * (hi - lo);
  });
}

// Gains on cube-root LMS (OKLab's cone space) that turn a surface with cast
// (u, v) neutral while keeping its lightness.
export function castGains(u, v) {
  const l = 1 + 0.3963377774 * u + 0.2158037573 * v;
  const m = 1 - 0.1055613458 * u - 0.0638541728 * v;
  const s = 1 - 0.0894841775 * u - 1.2914855480 * v;
  return [1 / l, 1 / m, 1 / s];
}

// A colour (a/L, b/L) after white balance: [a/L, b/L, L relative to before].
export function balance(u, v, [kl, km, ks]) {
  const l = kl * (1 + 0.3963377774 * u + 0.2158037573 * v), m = km * (1 - 0.1055613458 * u - 0.0638541728 * v), s = ks * (1 - 0.0894841775 * u - 1.2914855480 * v);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  return [(1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) / L, (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) / L, L];
}

// 32-bit to 16-bit floats, the format the maps are stored in on the GPU.
const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
export function half(src) {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    F32[0] = src[i]; const x = U32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    out[i] = e >= 31 ? sign | 0x7bff : e > 0 ? sign | (e << 10) | (m >>> 13) : e < -10 ? sign : sign | ((m | 0x800000) >>> (14 - e));
  }
  return out;
}

export const PROBE = 7;      // numbers per sample in scene.probe
