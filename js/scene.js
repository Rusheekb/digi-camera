// Reads a photo once and works out everything the renderer needs to relight it:
// where the person is, how the light falls on them, what colour the light is,
// and how bright the subject and the background already are.
//
// Pure number crunching on typed arrays: no DOM, no WebGL, so it runs in Node
// and in a worker as well as on the page.
//
//   analyse(rgba, w, h, found)  once per photo      -> scene
//   plan(scene, params)         on every adjustment -> uniforms for engine.js
//
// Light is handled in "logit" units: brightness y (0..1) is moved with
// logit(y') = logit(y) + shift. A positive shift behaves like extra light that
// can never blow out white, a negative one like underexposure that keeps
// highlights alive. The measured before/after pairs in docs/RESEARCH.md follow
// this curve closely.

import { shapeOf, relightFace } from './faces.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const logit = (y) => Math.log(clamp(y, 1e-5, 0.9999) / (1 - clamp(y, 1e-5, 0.9999)));
const expit = (x) => 1 / (1 + Math.exp(-x));
const cube = (x) => x * x * x;

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }

const PROBE = 13;           // numbers per sample in scene.probe
export const CLASSES = 6;   // background, hair, body skin, face skin, clothes, other

// ── small image helpers ────────────────────────────────────────────────────

// Box blur by running sums, `passes` times (three passes are close to a gaussian).
export function blur(src, w, h, r, passes = 3, out = new Float32Array(src.length)) {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(src.length);
  let a = src;
  for (let p = 0; p < passes; p++) {
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {                                  // rows
      const o = y * w; let s = a[o] * (r + 1);
      for (let x = 1; x <= r; x++) s += a[o + Math.min(x, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[o + x] = s / n;
        s += a[o + Math.min(x + r + 1, w - 1)] - a[o + Math.max(x - r, 0)];
      }
    }
    const acc = new Float64Array(w);                               // columns, a whole row at a time
    for (let x = 0; x < w; x++) acc[x] = tmp[x] * (r + 1);
    for (let y = 1; y <= r; y++) { const o = Math.min(y, h - 1) * w; for (let x = 0; x < w; x++) acc[x] += tmp[o + x]; }
    for (let y = 0; y < h; y++) {
      const o = y * w, i = Math.min(y + r + 1, h - 1) * w, d = Math.max(y - r, 0) * w;
      for (let x = 0; x < w; x++) { out[o + x] = acc[x] / n; acc[x] += tmp[i + x] - tmp[d + x]; }
    }
    a = out;
  }
  return out;
}

function shrink(src, w, h, sw, sh) {   // area average down to sw x sh
  const out = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const y0 = Math.floor(y * h / sh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / sh));
    for (let x = 0; x < sw; x++) {
      const x0 = Math.floor(x * w / sw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / sw));
      let s = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) s += src[j * w + i];
      out[y * sw + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

// One class of a segmentation map, resampled to w x h. The map may cover only
// part of the frame (seg.box, in fractions); outside it everything is background.
function classMap(seg, c, w, h) {
  const { data, w: sw, h: sh, box = { x: 0, y: 0, w: 1, h: 1 } } = seg, scale = data instanceof Float32Array ? 1 : 1 / 255;
  const out = new Float32Array(w * h).fill(c === 0 ? 1 : 0);
  const at = (j, i) => data[(j * sw + i) * CLASSES + c];
  for (let y = 0; y < h; y++) {
    const v = ((y + 0.5) / h - box.y) / box.h; if (v < 0 || v > 1) continue;
    const fy = clamp(v * sh - 0.5, 0, sh - 1), y0 = Math.floor(fy), y1 = Math.min(y0 + 1, sh - 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w - box.x) / box.w; if (u < 0 || u > 1) continue;
      const fx = clamp(u * sw - 0.5, 0, sw - 1), x0 = Math.floor(fx), x1 = Math.min(x0 + 1, sw - 1), tx = fx - x0;
      out[y * w + x] = mix(mix(at(y0, x0), at(y0, x1), tx), mix(at(y1, x0), at(y1, x1), tx), ty) * scale;
    }
  }
  return out;
}

// 32-bit to 16-bit floats, the format the mask textures are stored in.
const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
function half(src) {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    F32[0] = src[i]; const x = U32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    out[i] = e >= 31 ? sign | 0x7bff : e > 0 ? sign | (e << 10) | (m >>> 13) : e < -10 ? sign : sign | ((m | 0x800000) >>> (14 - e));
  }
  return out;
}

// Weighted percentiles of `v` (range lo..hi) by histogram.
function percentiles(v, weight, qs, lo = 0, hi = 1, bins = 512) {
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

// ── mask refinement: colour guided filter ──────────────────────────────────
// The network's masks are 256 px wide. The guided filter expresses each mask as
// a local linear function of the photo's own colours; the renderer evaluates
// that function on the full-resolution pixels, so mask edges snap to real edges
// (hair, shoulders) at any output size.

function guide(r, g, b, w, h, rad) {
  const m = (f) => { const t = new Float32Array(w * h); for (let i = 0; i < t.length; i++) t[i] = f(i); return blur(t, w, h, rad, 2); };
  const mr = blur(r, w, h, rad, 2), mg = blur(g, w, h, rad, 2), mb = blur(b, w, h, rad, 2);
  return { r, g, b, w, h, rad, mr, mg, mb,
    rr: m((i) => r[i] * r[i]), rg: m((i) => r[i] * g[i]), rb: m((i) => r[i] * b[i]),
    gg: m((i) => g[i] * g[i]), gb: m((i) => g[i] * b[i]), bb: m((i) => b[i] * b[i]) };
}

// Borders of a mask that nothing in the photo explains: the network is in doubt over a
// wider area there, and both sides look the same.
function looseBorders(m, doubt, L, A, B, w, h) {
  const n = w * h, long = Math.max(w, h), s = 0.010 * long, r = 1.6 * s, [M, l, a, b, d] = [m, L, A, B, doubt].map((c) => blur(c, w, h, s, 2)), out = new Float32Array(n), at = (x, y) => clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1); let any = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (M[i] < 0.08 || M[i] > 0.92 || d[i] < 0.1) continue;
    const gx = M[at(x + r, y)] - M[at(x - r, y)], gy = M[at(x, y + r)] - M[at(x, y - r)], step = Math.hypot(gx, gy); if (step < 0.2) continue;
    const p = at(x + r * gx / step, y + r * gy / step), q = at(x - r * gx / step, y - r * gy / step), edge = Math.abs(l[p] - l[q]) + Math.abs(a[p] - a[q]) + Math.abs(b[p] - b[q]);
    out[i] = ramp(0.2, 0.6, step) * ramp(0.1, 0.4, d[i]) * (1 - ramp(0.04, 0.09, edge)); any += out[i];
  }
  return any < 0.0005 * n ? null : blur(out, w, h, 0.03 * long, 2).map((x) => ramp(0.06, 0.25, x));
}

// First, where the network hesitates, its answer is put to a vote among nearby
// pixels of the same colour, where those it is certain about count most. Darker
// but otherwise equal counts as nearly the same: that is a shadow. Without this
// the shadow an arm throws on a wall is lit along with the arm.
function vote(m, doubt, L, A, B, w, h, rad) {
  const out = Float32Array.from(m), at = [], step = rad > 6 ? 2 : 1;
  for (let y = -rad; y <= rad; y += step) for (let x = -rad; x <= rad; x += step) {
    const d = (x * x + y * y) / (rad * rad); if (d <= 1.01) at.push([x, y, Math.exp(-1.5 * d)]);
  }
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const own = Math.abs(m[i]), open = ramp(0.10, 0.45, 4 * own * (1 - own)) * (1 - ramp(0.35, 0.8, doubt[i])); if (open < 0.01) continue;
    const l = Math.max(L[i], 0.05), a = A[i] / l, b = B[i] / l; let s = 0, k = 0;
    for (const [dx, dy, near] of at) {
      const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= w || v >= h) continue;
      const j = v * w + u, lj = Math.max(L[j], 0.05), dl = (l - lj) * (l < lj ? 0.3 : 1), da = a - A[j] / lj, db = b - B[j] / lj;
      const sure = 2 * Math.abs(m[j]) - 1, q = near * (0.05 + sure * sure) * Math.exp(-(dl * dl + da * da + db * db) / (2 * 0.04 ** 2));
      s += q * m[j]; k += q;
    }
    const mean = s / k;
    out[i] = mix(m[i], Math.sign(mean) * ramp(0.35, 0.65, Math.abs(mean)), open);
  }
  return out;
}

// eps: how much contrast an edge needs to shape the mask. In doubtful areas it
// needs a lot, so the mask fades there instead of following every bit of texture.
function guidedCoefficients(G, p, eps0, doubt) {
  const { r, g, b, w, h, rad } = G, n = w * h;
  const m = (f) => { const t = new Float32Array(n); for (let i = 0; i < n; i++) t[i] = f(i); return blur(t, w, h, rad, 2); };
  const mp = blur(p, w, h, rad, 2), pr = m((i) => p[i] * r[i]), pg = m((i) => p[i] * g[i]), pb = m((i) => p[i] * b[i]);
  const ar = new Float32Array(n), ag = new Float32Array(n), ab = new Float32Array(n), c0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const xr = G.mr[i], xg = G.mg[i], xb = G.mb[i], eps = doubt ? eps0 + 0.02 * doubt[i] : eps0;
    const s11 = G.rr[i] - xr * xr + eps, s12 = G.rg[i] - xr * xg, s13 = G.rb[i] - xr * xb;
    const s22 = G.gg[i] - xg * xg + eps, s23 = G.gb[i] - xg * xb, s33 = G.bb[i] - xb * xb + eps;
    const c1 = pr[i] - xr * mp[i], c2 = pg[i] - xg * mp[i], c3 = pb[i] - xb * mp[i];
    const i11 = s22 * s33 - s23 * s23, i12 = s13 * s23 - s12 * s33, i13 = s12 * s23 - s13 * s22;
    const i22 = s11 * s33 - s13 * s13, i23 = s12 * s13 - s11 * s23, i33 = s11 * s22 - s12 * s12;
    const det = 1 / (s11 * i11 + s12 * i12 + s13 * i13);
    ar[i] = (i11 * c1 + i12 * c2 + i13 * c3) * det;
    ag[i] = (i12 * c1 + i22 * c2 + i23 * c3) * det;
    ab[i] = (i13 * c1 + i23 * c2 + i33 * c3) * det;
    c0[i] = mp[i] - ar[i] * xr - ag[i] * xg - ab[i] * xb;
  }
  const R = blur(ar, w, h, rad, 2), Gg = blur(ag, w, h, rad, 2), B = blur(ab, w, h, rad, 2), C = blur(c0, w, h, rad, 2);
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { out[i * 4] = R[i]; out[i * 4 + 1] = Gg[i]; out[i * 4 + 2] = B[i]; out[i * 4 + 3] = C[i]; }
  return out;
}

// Where such a mask loses a part of a face, because that has the colours of what
// is behind it, the network's own mask takes over. Single hairs stay as they are.
function mend(coef, shapes, which, r, g, b, w) {
  for (const s of shapes) {
    const lack = new Float32Array(s.w * s.h);
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const q = y * s.w + x, i = (s.y + y) * w + s.x + x, c = i * 4;
      if (s.sure[q] > 0) lack[q] = s.sure[q] * Math.max(s.net[q * 2 + which] - (coef[c] * r[i] + coef[c + 1] * g[i] + coef[c + 2] * b[i] + coef[c + 3]), 0);
    }
    const much = blur(lack, s.w, s.h, Math.max(1, 0.03 * s.size), 2);
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const q = y * s.w + x, c = ((s.y + y) * w + s.x + x) * 4, k = s.sure[q] * ramp(0.05, 0.18, much[q]);
      if (k > 0) { for (let j = 0; j < 3; j++) coef[c + j] *= 1 - k; coef[c + 3] = mix(coef[c + 3], s.net[q * 2 + which], k); }
    }
  }
  return coef;
}

// ── people ─────────────────────────────────────────────────────────────────

// Connected areas of a mask: a number for each pixel (0 = none), and their sizes.
function regions(m, min, w, h) {
  const label = new Int32Array(w * h), stack = new Int32Array(w * h), areas = [0];
  for (let s = 0; s < m.length; s++) {
    if (label[s] || m[s] < min) continue;
    const id = areas.length; let top = 0, area = 0; stack[top++] = s; label[s] = id;
    while (top) {
      const i = stack[--top], x = i % w; area += m[i];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < m.length && !label[j] && m[j] >= min) { label[j] = id; stack[top++] = j; }
      }
    }
    areas.push(area);
  }
  return { label, areas };
}

// Passers-by far behind the subject should not be lit by the flash: scale each
// connected person region by its size relative to the biggest one. Friends in the
// second row belong to the picture: their faces are not much smaller.
function focusOnSubject(P, w, h, shapes) {
  const { label, areas } = regions(P, 0.35, w, h), big = areas.reduce((m, a) => Math.max(m, a), 0);
  if (big <= 0) return { weight: null, big: 0 };
  const weight = new Float32Array(w * h).fill(1), part = areas.map((a) => ramp(0.02, 0.16, a / big)), most = shapes.reduce((m, s) => Math.max(m, s.size), 0);
  for (const s of shapes) {
    const seen = new Map();
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.inside[y * s.w + x]) { const id = label[(s.y + y) * w + s.x + x]; if (id) seen.set(id, (seen.get(id) || 0) + 1); }
    for (const [id, k] of seen) if (k > 0.3 * s.size * s.size * 0.7) part[id] = Math.max(part[id], ramp(0.25, 0.60, s.size / most));
  }
  for (let i = 0; i < P.length; i++) if (label[i]) weight[i] = part[label[i]];
  return { weight, big };
}

// Where the network cannot decide (out of focus, too dark) its mask is a patchwork
// of maybes, and lighting it as it is would show the patches. Average those
// areas; clear edges are only a few pixels of doubt and stay as they are.
function settle(m, w, h) {
  const long = Math.max(w, h), wide = blur(m, w, h, 0.05 * long, 2);
  const maybe = blur(m.map((x) => 4 * x * (1 - x)), w, h, 0.018 * long, 2), doubt = maybe.map((x) => ramp(0.28, 0.55, x));
  return { mask: m.map((x, i) => mix(x, wide[i], doubt[i])), doubt, maybe };
}

// How far every pixel is from the ones where D is 0: cheap inside one surface,
// expensive across edges.
function travel(D, L, A, B, w, h, passes = 3) {
  const edge = 0.25 * Math.max(w, h) / 0.15;
  const step = (i, j, d) => {
    const c = D[j] + d + edge * (Math.abs(L[i] - L[j]) + Math.abs(A[i] - A[j]) + Math.abs(B[i] - B[j]));
    if (c < D[i]) D[i] = c;
  };
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) step(i, i - 1, 1);
      if (y > 0) { step(i, i - w, 1); if (x > 0) step(i, i - w - 1, 1.41); if (x < w - 1) step(i, i - w + 1, 1.41); }
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) step(i, i + 1, 1);
      if (y < h - 1) { step(i, i + w, 1); if (x > 0) step(i, i + w - 1, 1.41); if (x < w - 1) step(i, i + w + 1, 1.41); }
    }
  }
  return D;
}

// Something the network has no class for (a pet, a drink, a flower) can be lit
// by tapping it: whatever is on the same surface as that point.
function growFrom(aim, L, A, B, w, h) {
  const long = Math.max(w, h), D = new Float32Array(w * h).fill(1e6);
  D[clamp(Math.floor(aim.y * h), 0, h - 1) * w + clamp(Math.floor(aim.x * w), 0, w - 1)] = 0;
  return travel(D, L, A, B, w, h).map((d) => 1 - ramp(0.12 * long, 0.30 * long, d));
}

// Black clothes at night, white pyjamas on white sheets, people out of focus: the
// network sees parts of them and hesitates about the rest. There its opinions are
// averaged within each surface, up to the next edge in the photo, so that a border
// of the light can only fall where the photo has one. (Edge-aware smoothing after
// Gastal and Oliveira: a running average that forgets quickly across an edge.)
function agree(m, L, A, B, w, h) {
  const n = w * h, long = Math.max(w, h), maybe = blur(m.map((x) => 4 * x * (1 - x)), w, h, 0.030 * long, 2);
  let open = 0; for (let i = 0; i < n; i++) if (maybe[i] > 0.15) open++;
  if (open < 0.004 * n) return m;
  const reach = 0.14 * long, soft = 0.10, passes = 3, [l, a, b] = [L, A, B].map((c) => blur(c, w, h, 1, 1));
  const gap = (i, j) => 1 + reach / soft * Math.max(Math.abs(l[i] - l[j]) + Math.abs(a[i] - a[j]) + Math.abs(b[i] - b[j]) - 0.010 * l[i], 0);      // shading is no edge
  const den = m.map((x) => (2 * x - 1) ** 2 + 0.02), num = den.map((k, i) => k * m[i]), left = new Float32Array(n), up = new Float32Array(n), kx = new Float32Array(n), ky = new Float32Array(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (x) left[i] = gap(i, i - 1); if (y) up[i] = gap(i, i - w); }
  for (let p = 0; p < passes; p++) {
    const f = -Math.SQRT2 / (reach * Math.sqrt(3) * 2 ** (passes - 1 - p) / Math.sqrt(4 ** passes - 1));
    for (let i = 0; i < n; i++) { kx[i] = Math.exp(f * left[i]); ky[i] = Math.exp(f * up[i]); }
    for (const v of [num, den]) {
      for (let y = 0; y < h; y++) {
        const o = y * w;
        for (let i = o + 1; i < o + w; i++) v[i] += kx[i] * (v[i - 1] - v[i]);
        for (let i = o + w - 2; i >= o; i--) v[i] += kx[i + 1] * (v[i + 1] - v[i]);
      }
      for (let i = w; i < n; i++) v[i] += ky[i] * (v[i - w] - v[i]);
      for (let i = n - w - 1; i >= 0; i--) v[i] += ky[i + w] * (v[i + w] - v[i]);
    }
  }
  return m.map((x, i) => mix(x, ramp(0.15, 0.85, num[i] / den[i]), ramp(0.10, 0.28, maybe[i])));
}

// ── white balance ──────────────────────────────────────────────────────────
// Works on (a/L, b/L) in OKLab, which does not change with exposure. A colour
// cast moves every neutral surface to the same point in that plane; the best
// estimate is the shift that turns the most pixels neutral, puts face skin on
// the hue that skin has under white light, and is a plausible light source.

const SKIN_HUE = 0.785;                       // 45 degrees
const SKIN_LO = 0.10, SKIN_HI = 0.175;        // chroma / lightness of skin under white light

function skinError(u, v, L) {   // vector from the plausible-skin segment to (u, v)
  const cx = Math.cos(SKIN_HUE), cy = Math.sin(SKIN_HUE);
  const r = clamp(u * cx + v * cy, SKIN_LO * (1 - 0.75 * ramp(0.62, 0.90, L)), SKIN_HI);   // bright skin is pale: not a cast
  let du = u - r * cx, dv = v - r * cy;
  const d = Math.hypot(du, dv), slack = 0.012;       // people differ: small deviations are not a cast
  const k = d > slack ? (d - slack) / d : 0;
  return [du * k, dv * k];
}

function hairError(u, v) {   // distance from the nearest colour that hair has in white light, from black to copper red and gold
  const hue = clamp(Math.atan2(v, u), 0.44, 1.48), r = clamp(u * Math.cos(hue) + v * Math.sin(hue), 0, 0.26);
  return Math.hypot(u - r * Math.cos(hue), v - r * Math.sin(hue));
}

function estimateCast(L, a, b, weight, skin) {
  const N = 61, S = 0.01, half = (N - 1) / 2, hist = new Float32Array(N * N); let total = 0;
  for (let i = 0; i < L.length; i += 2) {
    const k = weight[i]; if (k < 0.02 || L[i] < 0.2) continue;
    const u = a[i] / L[i], v = b[i] / L[i], q = k * ramp(0.2, 0.75, L[i]);
    total += q;
    const x = Math.round(u / S + half), y = Math.round(v / S + half);
    if (x >= 0 && y >= 0 && x < N && y < N) hist[y * N + x] += q;
  }
  if (total < 20) return { u: 0, v: 0 };
  const near = blur(hist, N, N, 1, 3);
  const peakScale = 27 / total;     // blur spreads one count over about 27 bins' worth of area
  let su = 0, sv = 0, sw = 0, best = -1e9;
  const E = [];
  for (let y = 8; y < N - 8; y++) for (let x = 14; x < N - 14; x++) {
    const u = (x - half) * S, v = (y - half) * S;
    let e = Math.log(0.03 + near[y * N + x] * peakScale) - (u * u) / (2 * 0.030 ** 2) - (v * v) / (2 * 0.070 ** 2);
    if (skin) { const [du, dv] = skinError(skin.u - u, skin.v - v, skin.L); e -= skin.tells * (du * du + dv * dv) / (2 * 0.028 ** 2); }
    E.push(u, v, e); if (e > best) best = e;
  }
  for (let i = 0; i < E.length; i += 3) { const p = Math.exp((E[i + 2] - best) * 1.6); su += p * E[i]; sv += p * E[i + 1]; sw += p; }
  return { u: su / sw, v: sv / sw };
}

// Sky (or a plain far wall): smooth, bright and connected to the top edge. The
// flash never reaches it, and when it is blue it is meant to be blue, so it
// must not count as evidence for a colour cast.
function findSky(L, a, b, P, w, h) {
  const n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), dim = []; let top = 0, u = 0, v = 0, count = 0;
  const flood = (from, dark) => {
    const add = (i) => { if (!seen[i] && P[i] < 0.3 && L[i] > dark && !(b[i] > 0.05 * L[i] && a[i] < -0.35 * b[i])) { seen[i] = 1; stack[top++] = i; } };      // green is grass or leaves
    for (const i of from) add(i);
    while (top) {
      const i = stack[--top], x = i % w; count++; u += a[i] / L[i]; v += b[i] / L[i];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || seen[j] || P[j] >= 0.3) continue;
        if (Math.abs(L[i] - L[j]) + Math.abs(a[i] - a[j]) + Math.abs(b[i] - b[j]) < 0.025) { add(j); if (L[j] <= dark) dim.push(j); }
      }
    }
  };
  flood(Array.from({ length: w }, (_, x) => x), 0.35);
  if (count <= 0.03 * n) return null;
  const sky = { mask: seen, blue: v / count < -0.010 };
  flood(dim.slice(), 0.15);      // haze, an evening sky, a vignette: where it only gets darker, without an edge, the sky goes on
  return sky;
}

// Lamps, candles, signs, the sun: small spots that clip and are much brighter
// than what is around them. (A warm lamp clips in red long before it looks
// white.) In reality they are far brighter than the picture can show, so they
// stay bright, and keep their colour, when the room around them gets darker.
// Patches of sky between leaves are not brighter than the rest of the sky.
function findLamps(L, r, P, w, h, skyL) {
  const n = w * h, long = Math.max(w, h), out = new Float32Array(n), seen = new Uint8Array(n), stack = new Int32Array(n);
  const hot = new Uint8Array(n); let any = false;
  for (let i = 0; i < n; i++) if (P[i] < 0.5 && L[i] > 0.7 && (L[i] > 0.94 || r[i] > 0.985)) { hot[i] = 1; any = true; }
  if (!any) return null;
  const rest = Float32Array.from(hot, (x) => 1 - x), den = blur(rest, w, h, 0.04 * long, 2), num = blur(rest.map((x, i) => x * L[i]), w, h, 0.04 * long, 2);
  any = false;
  for (let s = 0; s < n; s++) {
    if (!hot[s] || seen[s]) continue;
    let top = 0, step = 0, count = 0; const list = []; stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top], x = i % w; list.push(i);
      if (den[i] > 0.05) { step += L[i] - num[i] / den[i]; count++; }
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && hot[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
    }
    let k = (1 - ramp(0.03, 0.08, list.length / n)) * ramp(2, 8, list.length) * ramp(0.10, 0.24, step / Math.max(count, 1));
    if (k > 0 && skyL) k *= ramp(0.01, 0.06, list.reduce((s, i) => s + L[i], 0) / list.length - skyL);
    if (k > 0) { any = true; for (const i of list) out[i] = k; }
  }
  if (!any) return null;
  // Spread a little, then let the photo's own fall-off shape the edge: hard
  // around a bulb, gradual in the sky around a setting sun.
  const soft = blur(out, w, h, Math.max(2, 0.008 * long), 2);
  return soft.map((x, i) => Math.min(1, x * 3) * Math.max(ramp(0.88, 0.99, r[i]) * ramp(0.70, 1.0, L[i]), ramp(0.84, 0.96, L[i])));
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
function balance(u, v, [kl, km, ks]) {
  const l = kl * (1 + 0.3963377774 * u + 0.2158037573 * v), m = km * (1 - 0.1055613458 * u - 0.0638541728 * v), s = ks * (1 - 0.0894841775 * u - 1.2914855480 * v);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  return [(1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) / L, (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) / L, L];
}

// Is this deep skin in good light, or light skin in poor light? Both are dark,
// and must not be lit the same way. What tells them apart does not change with
// exposure: on deep skin the shine, the eyes and the teeth stand out far more
// from the base tone, the shine has less colour than the tone, and the tone is
// more colourful for its brightness. Returns a score: below -0.3 surely not deep,
// above 1.2 surely deep. Weights fitted to 568 photos, see docs/RESEARCH.md.
export const DEEP = [-5.5, 8.3, 3.6, 27.4, -2.36];

// The same from signsOf() in faces.js, where the points of the face are known, and
// from the score above as one more sign: [usual value, spread, weight for "deep",
// weight for "light"] each. Fitted to 701 faces: finished flash photos and stock
// photos, all of them also in other light (docs/RESEARCH.md). Then the constants.
export const SIGNS = [[0.7778, 0.3234, 0.7469, 0.2736], [0.4014, 0.3163, -0.5482, -0.273], [0.1293, 0.05981, 0.2118, -0.3934], [0.08767, 0.05107, 0.3899, -0.4682],
  [0.08847, 0.04662, -0.306, -0.3301], [0.04883, 0.0516, -0.7723, 0.5285], [-0.1349, 0.1553, 0.08658, 0.4631], [0.07307, 0.04735, -1.438, 0.3641],
  [0.00189, 0.02528, -0.396, 0.2293], [0.03871, 0.1731, 0.3397, -0.4357], [-1.92, 1.553, 1.88, -0.9925]], REST = [-2.481, -0.1465];
function deepSkin(L, A, B, at, near, w, cast) {
  const n = at.length; let mx = 0, my = 0, ml = 0; if (n < 30) return -9;
  for (const i of at) { mx += i % w; my += Math.floor(i / w); ml += Math.log(L[i]); }
  mx /= n; my /= n; ml /= n;
  // Light usually falls off across a face. Take that slope out first.
  let xx = 0, xy = 0, yy = 0, xl = 0, yl = 0;
  for (const i of at) { const x = i % w - mx, y = Math.floor(i / w) - my, l = Math.log(L[i]) - ml; xx += x * x; xy += x * y; yy += y * y; xl += x * l; yl += y * l; }
  const det = Math.max(xx * yy - xy * xy, 1e-6), gx = (yy * xl - xy * yl) / det, gy = (xx * yl - xy * xl) / det;
  const rest = Float32Array.from(at, (i) => Math.log(L[i]) - ml - gx * (i % w - mx) - gy * (Math.floor(i / w) - my));
  const spark = Float32Array.from(at, (i) => Math.log(L[i]) - near[i] / 3);
  const [r25, r50, r75, r95] = percentiles(rest, null, [0.25, 0.5, 0.75, 0.95], -2, 2, 1024), [s50, s99] = percentiles(spark, null, [0.5, 0.99], -2, 2, 1024);
  const gains = castGains(cast.u, cast.v), base = new Float32Array(n), top = new Float32Array(n), C = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = at[k], [a, b] = balance(A[i] / L[i], B[i] / L[i], gains);
    C[k] = Math.hypot(a, b); base[k] = rest[k] > r25 && rest[k] < r75 ? 1 : 0; top[k] = rest[k] >= r95 ? 1 : 0;
  }
  const c = Math.max(percentiles(C, base, [0.5], 0, 0.5)[0], 0.02), ct = percentiles(C, top, [0.5], 0, 0.5)[0];
  // Under strongly coloured light the skin's own colour is a guess: count it less.
  const cues = [Math.min(r95 - r50, 0.6), Math.min(s99 - s50, 0.8), mix(Math.min(c, 0.22), 0.12, 0.6 * ramp(0.03, 0.07, Math.hypot(cast.u, cast.v))), clamp(ct / c, 0.2, 1.3)];
  return DEEP[0] + cues.reduce((s, x, k) => s + x * DEEP[k + 1], 0);
}

// Every face in the photo: where, how bright, and how deep its skin is.
// Those with known points (shapes) are told apart even when they touch, and are
// measured without eyes, brows and lips.
function readFaces(L, A, B, mask, near, w, h, cast, shapes) {
  const { label, areas } = regions(mask, 0.6, w, h), known = new Set();
  let faces = shapes.map((s) => {
    const at = [];
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const q = y * s.w + x, i = (s.y + y) * w + s.x + x; if (!s.inside[q] || mask[i] < 0.6) continue;
      known.add(label[i]); if (s.features[q] < 0.3 && L[i] > 0.02) at.push(i);
    }
    return { at, area: at.length * 1.25, signs: s.signs };
  });
  areas.forEach((area, id) => { if (id && !known.has(id)) faces.push({ id, area, at: [] }); });
  const big = faces.reduce((m, f) => Math.max(m, f.area), 0);
  faces = faces.filter((f) => f.area > 0.12 * big).sort((a, b) => b.area - a.area); faces.length = Math.min(faces.length, 8);
  const byId = []; for (const f of faces) if (f.id) byId[f.id] = f;
  for (let i = 0; i < label.length; i++) if (L[i] > 0.02) byId[label[i]]?.at.push(i);
  faces = faces.filter((f) => f.at.length);
  const seen = near(Math.sqrt(big / (w * h)));
  for (const f of faces) {
    f.L = percentiles(Float32Array.from(f.at, (i) => L[i]), null, [0.5])[0];
    f.score = deepSkin(L, A, B, f.at, seen, w, cast);
    f.x = f.at.reduce((s, i) => s + i % w, 0) / f.at.length; f.y = f.at.reduce((s, i) => s + Math.floor(i / w), 0) / f.at.length;
  }
  // People next to each other stand in the same light: if one is much darker,
  // that is mostly the skin.
  const top = Math.max(...faces.map((f) => (f.area > 0.3 * big ? f.L : 0)));
  for (const f of faces) {
    const darker = clamp(Math.log(top / f.L) - 0.12, 0, 0.5), s = f.score + 4 * darker;
    if (!f.signs) { f.deep = ramp(-0.7, 1.0, s); f.fair = 1 - ramp(-4.4, -1.6, s); continue; }
    const [deep, light] = [2, 3].map((q) => [...f.signs, [clamp(s, -6, 0.5), 1]].reduce((sum, [x, seen], k) => sum + seen * SIGNS[k][q] * clamp((x - SIGNS[k][0]) / SIGNS[k][1], -2.5, 2.5), REST[q - 2]));
    const red = ramp(0.20, 0.30, f.signs[2][0]) * (1 - ramp(0.62, 0.75, Math.atan2(f.signs[4][0], f.signs[3][0])));      // red light hides how red lips and skin are: then be less sure
    f.score = deep; f.deep = ramp(-0.5, 2.0, deep + 2 * darker) * (1 - 0.7 * red);
    f.fair = ramp(-1, 2, light);
  }
  return faces;
}

// ── analysis ───────────────────────────────────────────────────────────────

/**
 * rgba: Uint8 pixels, w x h (about 512 px on the long edge is plenty)
 * seg:   null, or { w, h, data, box } with 6 interleaved class confidences
 * faces: from findFaces(), biggest first
 * place: null, or how likely this is { indoors, night, golden, day }
 * aim:   null, or { x, y } in fractions of the frame: light this as well
 */
export function analyse(rgba, w, h, { seg = null, faces: points = [], place = null, aim = null } = {}) {
  const n = w * h, long = Math.max(w, h);
  const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);      // gamma, 0..1
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);      // OKLab
  for (let i = 0; i < n; i++) {
    const R = rgba[i * 4], G = rgba[i * 4 + 1], U = rgba[i * 4 + 2];
    r[i] = R / 255; g[i] = G / 255; b[i] = U / 255;
    const lr = LIN[R], lg = LIN[G], lb = LIN[U];
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    L[i] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    A[i] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    B[i] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  }

  const C = A.map((a, i) => Math.hypot(a, B[i]));

  // Masks at analysis size.
  let P = new Float32Array(n), K = new Float32Array(n), F = new Float32Array(n), H = new Float32Array(n);
  let hasPerson = false, unsure = null, torn = null, outline = null, tapped = null, doubt = 0, shapes = [], friends = [];
  if (seg) {
    const bg = classMap(seg, 0, w, h), body = classMap(seg, 2, w, h), cloth = classMap(seg, 4, w, h); H = classMap(seg, 1, w, h); F = classMap(seg, 3, w, h);
    for (let i = 0; i < n; i++) { P[i] = clamp((0.9 - bg[i]) / 0.87, 0, 1); K[i] = Math.min(1, body[i] + F[i]); }   // the network never says 100% background
    const netP = P.slice(), netK = K.slice();
    shapes = points.map((p) => ({ ...shapeOf(p, w, h), score: p.score, signs: p.signs })).filter((s) => {      // a hand or a pattern can look like a face: both networks have to agree
      let a = 0, k = 0; for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.inside[y * s.w + x]) { a++; k += F[(s.y + y) * w + s.x + x]; }
      if (a && k <= 0.3 * a && s.score > 5) friends.push(s);
      return k > 0.3 * a;
    });
    // People out of focus are background to the network. Friends behind the
    // main person should at least not disappear in the dark.
    friends = friends.filter((f) => shapes.some((s) => f.size > 0.3 * s.size));
    const { weight, big } = focusOnSubject(P, w, h, shapes);
    hasPerson = big > 0.004 * n;
    if (hasPerson) {
      for (let i = 0; i < n; i++) { P[i] *= weight[i]; F[i] *= weight[i]; H[i] *= weight[i]; K[i] *= mix(0.3, 1, weight[i]); }
      // Cloth or background? Then it is about surfaces. Skin or not? Then colour says more.
      const some = blur(bg.map((x) => 1 - x), w, h, 0.02 * long, 2), dress = blur(cloth, w, h, 0.02 * long, 2).map((x, i) => ramp(0.45, 0.75, x / (some[i] + 0.02)));
      const waver = settle(P, w, h).doubt.map((x, i) => x * dress[i]), one = agree(P, L, A, B, w, h); P = P.map((x, i) => mix(x, one[i], dress[i]));
      torn = blur(waver, w, h, 0.03 * long, 2).map((x) => ramp(0.05, 0.30, x));
      const p = settle(P, w, h), k = settle(K, w, h);
      P = P.map((x, i) => mix(p.mask[i], x, dress[i])); K = k.mask;
      // Inside a face whose points are known, colour has no say: the far cheek may
      // look just like the wall behind it. Unless it is a grey face on a poster.
      for (const s of shapes) {
        const red = []; for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.inside[y * s.w + x] > 0.5) { const i = (s.y + y) * w + s.x + x; red.push(A[i] / Math.max(L[i], 0.05)); }
        const living = ramp(0.002, 0.014, red.sort((a, b) => a - b)[red.length >> 1] || 0);
        const inside = blur(s.inside, s.w, s.h, Math.max(1, 0.03 * s.size), 2); s.net = new Float32Array(s.w * s.h * 2); s.sure = inside.map((x) => living * ramp(0.45, 0.85, x));
        for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
          const q = y * s.w + x, i = (s.y + y) * w + s.x + x; s.net[q * 2] = netP[i] * weight[i]; s.net[q * 2 + 1] = (netK[i] - H[i]) * weight[i];
          P[i] = Math.max(P[i], s.sure[q] * s.net[q * 2]); K[i] = Math.max(K[i], s.sure[q] * s.net[q * 2 + 1]);
        }
      }
      let a = 0, d = 0; for (let i = 0; i < n; i++) { const f = P[i] * (F[i] + 0.05); a += f; d += f * p.doubt[i]; }     // mostly: is the face certain?
      doubt = d / a;
      const bare = P.map((x, i) => ramp(0.2, 0.5, x) * (1 - H[i]) * (1 - Math.max(dress[i], ramp(0.5, 0.9, cloth[i]))));
      unsure = bare.map((x, i) => x * Math.max(p.doubt[i], k.doubt[i])); outline = bare.map((x, i) => x * Math.max(p.doubt[i], k.doubt[i] * ramp(0.10, 0.30, p.maybe[i])));
    }
    else { P = new Float32Array(n); K = new Float32Array(n); F = new Float32Array(n); H = new Float32Array(n); shapes = []; }
  }
  if (aim && P[clamp(Math.floor(aim.y * h), 0, h - 1) * w + clamp(Math.floor(aim.x * w), 0, w - 1)] < 0.5) {
    tapped = growFrom(aim, L, A, B, w, h);
    for (let i = 0; i < n; i++) P[i] = Math.max(P[i], tapped[i]);
    hasPerson = true; unsure ||= new Float32Array(n);
  }
  const sum = (m) => { let s = 0; for (let i = 0; i < n; i++) s += m[i]; return s; };

  // Skin that can be trusted for measuring: confident, not clipped, not in deep
  // shadow. The face if there is one, otherwise whatever skin is in view.
  const faceArea = sum(F) / n, skinArea = sum(K) / n, sel = new Float32Array(n), plain = new Float32Array(n).fill(1);
  for (const s of shapes) for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const i = (s.y + y) * w + s.x + x; plain[i] = Math.min(plain[i], 1 - s.features[y * s.w + x]); }      // no eyes, brows, lips
  let skin = null;
  for (const from of hasPerson ? [F, K] : []) {
    let a = 0, c = 1e-9;
    for (let i = 0; i < n; i++) {
      const k = from[i]; sel[i] = L[i] < 0.97 ? k * ramp(0.35, 0.65, k) * plain[i] : 0;
      if (k > 0.2) { c += k; a += k * k; }
    }
    const trust = ramp(0.0002, 0.0012, sum(sel) / n) * ramp(0.35, 0.70, a / c);      // a dim face is found bit by bit, not all at once
    if (from === F ? trust < 0.5 || (!shapes.length && faceArea < 0.15 * skinArea) : !trust) continue;      // of someone seen from behind, an ear does not speak for the back
    const [q50, q85] = percentiles(L, sel, [0.5, 0.85]);
    const u = new Float32Array(n), v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (L[i] < q50 * 0.6 || L[i] > Math.max(q85, q50 * 1.15)) sel[i] = 0;
      if (sel[i]) { u[i] = A[i] / L[i]; v[i] = B[i] / L[i]; }
    }
    skin = { on: from, trust, L: q50, u: percentiles(u, sel, [0.5], -0.3, 0.5)[0], v: percentiles(v, sel, [0.5], -0.3, 0.5)[0] };
    // Without a face to prove it, something far from the colour of any skin is a
    // table under a coloured lamp: it keeps its colour, and hands get a mild correction.
    skin.sure = shapes.length ? 1 : 0.6 * (1 - ramp(0.12, 0.18, Math.hypot(...skinError(skin.u, skin.v, skin.L))));
    if (skin.sure < 0.6) skin.trust *= skin.sure / 0.6;
    break;
  }

  // Face paint. Light that turns a face green or blue does the same to all other skin and
  // to the hair. So the colour is on the face if other skin looks as usual, or if the hair
  // has a colour that hair can have, but could not have come from any under such a light.
  // Not if walls and clothes have that colour too: then it is light, and the hair is dyed.
  // Paint stays there, and what skin and light are like is read from the rest of the skin.
  if (skin) {
    const [eu, ev] = skinError(skin.u, skin.v, skin.L), e = Math.hypot(eu, ev), odd = ramp(0.085, 0.12, e); let rest = null, usual = 0, own = 0;
    if (odd > 0) {
      const [hands, hair] = [[K, 0.002], [H, 0.003]].map(([map, least]) => {
        const on = map.map((x, i) => (x > 0.7 && P[i] > 0.7 && F[i] < 0.1 && L[i] > 0.13 && L[i] < 0.97 ? 1 : 0)); if (sum(on) < least * n) return null;
        const [u, v] = [A, B].map((c) => percentiles(c.map((x, i) => x / Math.max(L[i], 0.05)), on, [0.5], -0.3, 0.5)[0]); return { u, v };
      });
      const now = hair ? hairError(hair.u, hair.v) : 1, before = hair ? hairError(hair.u - eu, hair.v - ev) : 1; own = (1 - ramp(0.03, 0.05, now)) * ramp(0.05, 0.09, before);
      if (hands) {
        const [du, dv] = skinError(hands.u, hands.v, skin.L), same = clamp((du * eu + dv * ev) / (e * e), 0, 1);
        usual = (1 - ramp(0.15, 0.35, same)) * (hair ? 1 - ramp(0.02, 0.05, now) * (1 - ramp(0.03, 0.07, before)) : 1); if (same < 0.3) rest = hands;
      }
    }
    skin.paint = odd * Math.max(usual, own);
    if (skin.paint > 0) {
      const on = L.map((x, i) => (Math.max(K[i], H[i], F[i]) < 0.1 && x > 0.25 && x < 0.96 ? 1 : 0)), like = L.map((x, i) => (A[i] * eu + B[i] * ev) / (Math.max(x, 0.05) * e * e));
      if (sum(on) > 0.02 * n) skin.paint *= 1 - ramp(0.7, 0.95, percentiles(like, on, [0.5], -3, 3)[0]);
    }
    skin.tells = skin.trust * (rest ? 1 : 1 - skin.paint);
    if (rest) { skin.u = mix(skin.u, rest.u, skin.paint); skin.v = mix(skin.v, rest.v, skin.paint); } else skin.sure *= 1 - skin.paint;
  }

  // Beards, brows and lashes belong to the skin of a face for the network, and so do
  // teeth. As skin they would be smoothed and turn brown or pink: call them hair and cloth.
  if (skin) for (const s of shapes) {
    const at = []; for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.inside[y * s.w + x] > 0.5 && s.features[y * s.w + x] < 0.3) at.push((s.y + y) * w + s.x + x);
    if (at.length < 30) continue;
    const mid = percentiles(Float32Array.from(at, (i) => L[i]), null, [0.6])[0], rich = percentiles(Float32Array.from(at, (i) => C[i] / Math.max(L[i], 0.05)), null, [0.5], 0, 0.5)[0];
    const x0 = Math.max(0, Math.round(s.x - 0.15 * s.w)), x1 = Math.min(w, Math.round(s.x + 1.15 * s.w)), y0 = Math.max(0, s.y), y1 = Math.min(h, Math.round(s.y + 1.45 * s.h));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, q = (y - s.y) * s.w + x - s.x, inside = x >= s.x && y < s.y + s.h && x < s.x + s.w, c = C[i] / Math.max(L[i], 0.05); if (K[i] < 0.02) continue;
      const beard = (1 - ramp(0.42, 0.60, L[i] / mid)) * (1 - ramp(0.55, 0.90, c / Math.max(rich, 0.04))), teeth = inside ? Math.min(1, 1.5 * s.mouth[q]) * ramp(0.85, 1.05, L[i] / mid) * (1 - ramp(0.45, 0.75, c / Math.max(rich, 0.04))) : 0;
      if (beard > 0.01) { H[i] = Math.max(H[i], beard * K[i]); K[i] *= 1 - beard; F[i] *= 1 - beard; }
      if (teeth > 0.01) { K[i] *= 1 - teeth; }
      if (inside && s.net && (beard > 0.01 || teeth > 0.01)) s.net[q * 2 + 1] = s.net[q * 2 + 1] * (1 - beard) * (1 - teeth) - beard;
    }
  }

  // Painted nails, a red bracelet: small, and far richer in colour than this skin.
  // As skin they would turn brown. A whole arm in red light is not small.
  if (skin) {
    const own = Math.hypot(skin.u, skin.v), paint = C.map((c, i) => (K[i] > 0.05 ? ramp(0.14, 0.22, c / Math.max(L[i], 0.15) - own) * (1 - F[i]) : 0)), much = blur(paint, w, h, 0.016 * long, 2);
    for (let i = 0; i < n; i++) if (paint[i] > 0) K[i] *= 1 - paint[i] * (1 - ramp(0.45, 0.70, much[i]));
  }

  // In those doubtful areas, whatever mostly has the colour of this person's skin
  // is skin. Decided per area, not per pixel, so that it is lit in one piece.
  if (skin && unsure) {
    const like = new Float32Array(n), sure = new Float32Array(n), close = Math.min(0.065, 0.5 * Math.hypot(skin.u, skin.v));      // pale skin is not far from white cloth
    for (let i = 0; i < n; i++) {
      const du = A[i] / Math.max(L[i], 0.05) - skin.u, dv = B[i] / Math.max(L[i], 0.05) - skin.v, k = unsure[i] * ramp(0.12, 0.28, L[i]);
      sure[i] = k; like[i] = k * Math.exp(-(du * du + dv * dv) / (2 * close ** 2));
    }
    const num = blur(like, w, h, 0.022 * long, 2), den = blur(sure, w, h, 0.022 * long, 2);
    for (let i = 0; i < n; i++) { const k = unsure[i] * ramp(0.30, 0.60, num[i] / (den[i] + 0.02)); K[i] = Math.max(K[i], k); P[i] = Math.max(P[i], k); }
  }
  // Where the network is not sure that this is the person at all, light would
  // land in patches. If at least the face is certain, let the flash fade out
  // there, as it would with distance. Skin is certain enough, unless it is much
  // darker than the rest: a leg in black tights.
  let fade = null;
  if (outline && doubt < 0.4) {
    const dim = skin && skin.trust > 0.5 ? skin.L : 0, near = blur(outline.map((x, i) => x * (1 - ramp(0.4, 0.8, K[i]) * (dim ? ramp(0.50, 0.75, L[i] / dim) : 1))), w, h, 0.06 * long, 2), most = 0.75 * (1 - ramp(0.2, 0.4, doubt));
    fade = near.map((x, i) => 1 - most * ramp(0.12, 0.45, x) * (1 - F[i]));
    for (let i = 0; i < n; i++) P[i] *= fade[i];
  }
  // Where the network is in doubt over a wider area and its border follows nothing in
  // the photo (half a thigh in tights), a step in the light would look like a
  // mistake: let it run out slowly.
  if (unsure && seg) {
    const loose = looseBorders(P, unsure, L, A, B, w, h);
    if (loose) { const wide = [P, K, H].map((m) => blur(m, w, h, 0.05 * long, 2)); for (let i = 0; i < n; i++) if (loose[i] > 0) { const k = loose[i] * (1 - F[i]); P[i] = mix(P[i], wide[0][i], k); K[i] = mix(K[i], wide[1][i], k); H[i] = mix(H[i], wide[2][i], k); unsure[i] = Math.max(unsure[i], k); } }
  }
  // The same for clothes it flickers on, like the coat of someone out of focus at the
  // front: a guess, so its border stays as wide as it is and is not made sharp again.
  if (torn && torn.some((x) => x > 0.1)) {
    const loose = looseBorders(P, torn, L, A, B, w, h), wide = loose && blur(P, w, h, 0.05 * long, 2);
    if (loose) for (let i = 0; i < n; i++) if (loose[i] > 0) { const k = loose[i] * (1 - F[i]); P[i] = mix(P[i], wide[i], k); unsure[i] = Math.max(unsure[i], k); }
    const edge = blur(P.map((x) => 4 * x * (1 - x)), w, h, 0.012 * long, 2); for (let i = 0; i < n; i++) unsure[i] = Math.max(unsure[i], torn[i] * ramp(0.40, 0.65, edge[i]));
  }
  // Black on black: what belongs to whom is guesswork, and holes in a black sleeve
  // would show as blots once its haze is gone. Dark places share one opinion.
  if (seg && hasPerson) {
    const dark = L.map((x, i) => (1 - ramp(0.24, 0.36, x)) * (1 - K[i])), num = blur(dark.map((x, i) => x * P[i]), w, h, 0.022 * long, 2), den = blur(dark, w, h, 0.022 * long, 2);
    for (let i = 0; i < n; i++) if (dark[i] > 0) P[i] = mix(P[i], num[i] / (den[i] + 1e-6), 0.9 * dark[i]);
  }
  const BG = new Float32Array(n), Y = new Float32Array(n);
  for (let i = 0; i < n; i++) { BG[i] = 1 - P[i]; Y[i] = cube(L[i]); }

  const bgL = percentiles(L, BG, [0.05, 0.25, 0.5, 0.75, 0.95, 0.99]);
  const pL = hasPerson ? percentiles(L, P, [0.05, 0.5, 0.9, 0.98]) : null;
  // A silhouette is dark, has almost nothing recorded in it, and stands in front
  // of something bright. Lighting it would only show grey haze.
  let silhouette = 0;
  const allL = percentiles(L, null, [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99]);
  if (hasPerson) {
    const near = blur(L, w, h, Math.max(2, 0.012 * long), 2), core = blur(P, w, h, Math.max(2, 0.012 * long), 2);
    let d = 0, k = 0;
    for (let i = 0; i < n; i++) if (core[i] > 0.97) { d += Math.abs(L[i] - near[i]) / (near[i] + 0.05); k++; }
    const blank = k ? 1 - ramp(0.014, 0.026, d / k) : 0, black = skin ? 1 - ramp(0.12, 0.17, skin.L) : 1 - ramp(0.10, 0.18, pL[1]);
    const buried = (1 - ramp(0.04, 0.09, pL[2] - allL[1])) * (1 - ramp(0.27, 0.36, pL[1]));      // in a faded photo, black is grey: all of the person is as dark as the darkest things there are
    silhouette = Math.max(blank * ramp(0.08, 0.24, bgL[2] - pL[1]) * (1 - ramp(0.27, 0.36, pL[1])), black, buried);
  }

  // Colour of the light, from everything that is not skin: once for the room,
  // once for the subject (mostly clothes), where the flash will replace it.
  // In daylight the flash only fills in and the scene stays visible; in a room or
  // at night it is the main light, and the background falls away.
  const golden = place ? place.golden * (1 - ramp(0.2, 0.5, place.indoors)) : 0, open = place ? golden + place.day : 0.5;
  // How much of the room is orange from its lamps: skin looks more orange there than
  // it is. But a large area in a bright colour is what the photo is about: neon, or
  // a lamp that paints a sunset on the wall.
  let orange = 0, vivid = 0, seen = 0.1 * n;
  for (let i = 0; i < n; i++) if (BG[i] > 0.5 && L[i] > 0.12) {
    const c = Math.hypot(A[i], B[i]) / L[i]; seen++;
    if (A[i] > 0.02 * L[i] && B[i] > 0.25 * A[i]) orange += ramp(0.14, 0.24, c);
    if (L[i] > 0.5) vivid += ramp(0.16, 0.22, c);
  }
  const wBack = new Float32Array(n), wSubj = new Float32Array(n), sky = findSky(L, A, B, P, w, h);
  let tb = 0, ts = 0;
  for (let i = 0; i < n; i++) {
    const k = L[i] > 0.985 ? 0 : (1 - K[i]) * (1 - 0.8 * H[i]) * (sky && sky.mask[i] ? 1 - 0.94 * (sky.blue ? 1 : open) : 1);
    wBack[i] = k * BG[i]; wSubj[i] = k * P[i]; tb += wBack[i]; ts += wSubj[i];
  }
  // A black and white photo has no colour to correct.
  const colour = ramp(0.008, 0.025, percentiles(C, null, [0.98], 0, 0.4)[0]);
  const cast = estimateCast(L, A, B, wBack, null);
  let castS = cast;
  if (hasPerson) {
    const share = Math.min(1, (0.4 * Math.max(ts, 0.01 * n)) / Math.max(tb, 1));
    for (let i = 0; i < n; i++) wSubj[i] += wBack[i] * share;
    castS = estimateCast(L, A, B, wSubj, skin);
  }
  cast.u *= colour; cast.v *= colour;
  if (castS !== cast) { castS.u *= colour; castS.v *= colour; }
  // Orange skin and yellowish whites say that it is the light, not the paint: then
  // the walls were lit by it as well, however vivid they are.
  const own = skin ? Math.hypot(skin.u, skin.v) : 0, bulb = own ? ramp(0.175, 0.21, own) * ramp(0.72, 0.84, Math.atan2(skin.v, skin.u)) * ramp(0.025, 0.06, castS.v) * (place ? place.indoors : 0) * skin.tells : 0;
  if (castS !== cast) cast.v += Math.max(0.65 * castS.v - cast.v, 0) * bulb;
  const muted = Math.max(1 - ramp(0.06, 0.16, vivid / seen), bulb), lamplit = ramp(0.12, 0.45, orange / seen) * (1 - open) * muted;
  const lamps = findLamps(L, r, P, w, h, sky && open > 0.5 ? percentiles(L, sky.mask, [0.8])[0] : 0);

  // Illumination on the subject: skin lightness spread over the whole person.
  // `fine` follows the light across a face, `wide` is the average around it.
  const size = Math.sqrt(Math.max(faceArea, skinArea * 0.25, 0.002));    // face size as a fraction of the frame
  const lnY = new Float32Array(n), kw = new Float32Array(n);
  for (let i = 0; i < n; i++) { const k = K[i] > 0.5 && P[i] > 0.4 ? K[i] : 0; kw[i] = k; lnY[i] = k * Math.log(Math.max(Y[i], 1e-3)); }
  let base = skin ? Math.log(cube(skin.L)) : hasPerson ? Math.log(cube(Math.max(pL[1], 0.25))) : Math.log(0.18);
  const field = (rad) => {
    const num = blur(lnY, w, h, rad), den = blur(kw, w, h, rad), out = new Float32Array(n), e = 0.02;
    for (let i = 0; i < n; i++) out[i] = (num[i] + e * base) / (den[i] + e);
    return out;
  };
  const fine = field(clamp(size * 0.12, 0.006, 0.04) * long), wide = field(clamp(size * 0.75, 0.03, 0.2) * long);

  // Friends side by side: everybody is brought to the brightness that suits
  // them. The exposure goes by the lighter ones; `less` is how much less light
  // the others need, `own` how bright they are to begin with.
  let faces = [];
  if (skin) {
    const bare = skin.on === K;
    faces = readFaces(L, A, B, skin.on, (r) => field(Math.max(2, 0.2 * r * long)), w, h, castS, bare ? [] : shapes); delete skin.on;
    const share = (f) => f.area * (1.05 - f.deep), all = faces.reduce((s, f) => s + share(f), 0), average = (key) => faces.reduce((s, f) => s + share(f) * f[key], 0) / Math.max(all, 1e-6);
    skin.deep = average('deep') * (bare ? 0.5 : 1); skin.fair = bare ? 0.4 : average('fair');      // the signs were learnt from faces
    if (faces.length > 1 && !bare) {
      const k = new Float32Array(n); for (const f of faces) for (const i of f.at) k[i] = 1.05 - f.deep;
      skin.L = percentiles(L, k, [0.5])[0]; base = Math.log(cube(skin.L));
      for (const f of faces) { f.own = Math.log(cube(f.L)) - base; f.less = faceLift(skin.L, skin) - faceLift(f.L, f); }
    } else faces.length = Math.min(faces.length, 1);
  }

  // How close things are to the camera, for the fall-off of the flash. Without
  // a depth map: surfaces around the person catch some light, and the bottom of
  // the frame (table, floor, sand) is nearer than the top.
  const wideR = 0.11 * long, halo = blur(P, w, h, wideR), aura = blur(P, w, h, 0.26 * long), behind = blur(L.map((x, i) => x * BG[i]), w, h, wideR), puff = blur(P, w, h, clamp(size * 0.10, 0.006, 0.03) * long);
  // Light from the camera is strongest where a surface faces it and fades toward
  // the edges of a face, an arm, a leg. That is what makes flash look like flash.
  const dome = blur(K, w, h, clamp(size * 0.12, 0.006, 0.045) * long); let dm = 0, dk = 0;
  for (let i = 0; i < n; i++) if (kw[i] > 0.8) { const k = 0.15 + F[i]; dm += k * dome[i]; dk += k; }
  const mid = dk ? dm / dk : 1;
  // How uneven the light on the skin is: across a face, and from its bumps and
  // hollows (both as standard deviations of ln brightness).
  const small = field(clamp(size * 0.035, 0.002, 0.012) * long), spread = (m, at) => {
    let a = 0, b = 0, c = 0;
    const add = (i) => { if (kw[i] > 0.8) { const x = m[i] ; a++; b += x; c += x * x; } };
    if (at) at.forEach(add); else for (let i = 0; i < n; i++) add(i);
    return [a, a > 20 ? Math.sqrt(Math.max(c / a - (b / a) ** 2, 0)) : 0];
  };
  const bumps = small.map((x, i) => x - fine[i]), average = (m) => {
    let a = 0, b = 0; for (const f of faces.length ? faces : [{}]) { const [k, x] = spread(m, f.at); a += k; b += k * x; }
    return a > 20 ? b / a : 0;
  };
  const shape = average(fine) || 0.2, relief = average(bumps) || 0.17;
  let bottom = 0;
  if (hasPerson) for (let y = h - 1; y >= 0; y--) { let s = 0; for (let x = 0; x < w; x++) s += P[y * w + x]; if (s > 0.02 * w) { bottom = (y + 1) / h; break; } }
  const sw = Math.max(8, Math.round(w / 4)), sh = Math.max(8, Math.round(h / 4));
  // White walls, clouds, snow: bright and without a colour. They stay bright when
  // the rest gets darker; grey is not a colour anyone wants a wall to have.
  const bright = new Float32Array(n), plainly = new Float32Array(n);
  for (let i = 0; i < n; i++) if (L[i] > 0.6) { bright[i] = BG[i] * ramp(0.62, 0.80, L[i]); plainly[i] = bright[i] * (1 - ramp(0.045, 0.11, Math.hypot(A[i] / L[i] - 0.6 * cast.u, B[i] / L[i] - 0.6 * cast.v))); }
  const [lb, lq] = [bright, plainly].map((m) => shrink(blur(m, w, h, 0.012 * long, 2), w, h, sw, sh)), pale = lq.map((x, i) => x / (lb[i] + 0.01));
  for (let i = 0; i < n; i++) halo[i] = (0.10 * ramp(0, 0.6, halo[i]) + 0.17 * ramp(0, 0.45, aura[i])) * (1 - ramp(0.55, 0.8, behind[i] / Math.max(1 - halo[i], 0.05)));   // the sky is out of reach
  let far = null;
  if (sky) {      // measured against the background only, so that it reaches right up to the person. In a room it is the wall, and that is not far away
    const all = shrink(blur(BG, w, h, 0.02 * long, 2), w, h, sw, sh), out = mix(0.2, 1, ramp(0.35, 0.65, open));
    far = shrink(blur(BG.map((x, i) => x * sky.mask[i]), w, h, 0.02 * long, 2), w, h, sw, sh).map((x, i) => out * ramp(0.15, 0.7, x / Math.max(all[i], 0.02)));
  }
  const lf = shrink(fine, w, h, sw, sh), lw = shrink(wide, w, h, sw, sh), lh = shrink(halo, w, h, sw, sh), lp = shrink(puff, w, h, sw, sh);
  const light = new Float32Array(sw * sh * 4), persons = new Float32Array(sw * sh * 2);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = y * sw + x, fy = (y + 0.5) / sh;
    const floor = hasPerson ? 0.75 * ramp(Math.min(bottom, 0.98) - 0.42, Math.max(bottom, 0.9) + 0.12, fy) : 0;
    let less = 0, own = 0, near = 1e-9;
    if (faces.length > 1) for (const f of faces) {      // whose body is this? Bodies are below their faces
      const s = Math.sqrt(f.area), dx = ((x + 0.5) * w / sw - f.x) / (1.1 * s), dy = ((y + 0.5) * h / sh - f.y) / (3.5 * s), k = Math.exp(-0.5 * (dx * dx + dy * dy));
      less += k * f.less; own += k * f.own; near += k;
    }
    let friend = 0;
    for (const f of friends) {
      const dx = Math.abs(((x + 0.5) * w / sw - f.x - f.w / 2) / f.size), dy = ((y + 0.5) * h / sh - f.y - f.h / 2) / f.size;
      friend = Math.max(friend, 1 - ramp(0.7, 1.5, Math.hypot(dx, 0.8 * dy)), (1 - ramp(0.8, 1.8, dx)) * ramp(0.1, 0.8, dy) * (1 - ramp(2.5, 5, dy)));
    }
    light[i * 4] = clamp(lf[i] - base - own / near, -1.2, 1.2);    // light falling here compared with the face
    persons[i * 2] = less / near; persons[i * 2 + 1] = own / near;
    light[i * 4 + 1] = lw[i];                                      // ln(brightness) of skin around here
    light[i * 4 + 2] = Math.max(Math.max(lh[i], floor) * (far ? 1 - far[i] : 1), friend) - (far ? open * ramp(0.3, 1, far[i]) * (1 - friend) : 0);      // within reach of the flash, or below 0: sky
    light[i * 4 + 3] = lp[i];                                      // falls off toward the edge of the body
  }

  // A warm lamp on one side, blue dusk on the other: the light on an arm can
  // have another colour than the light on the face. Where skin has lost its
  // warmth (grey, violet, greenish), note what is missing so that the flash can
  // make up for it. Richer skin is left alone, and so are pale highlights.
  const tint = new Uint8Array(sw * sh * 4).fill(128), vague = unsure && shrink(blur(unsure, w, h, 0.012 * long, 2), w, h, sw, sh);
  for (let i = 0; i < sw * sh; i++) { tint[i * 4 + 2] = vague ? clamp(vague[i], 0, 1) * 255 : 0; tint[i * 4 + 3] = pale[i] * 255; }      // where the outline is not to be trusted
  if (skin) {
    const U = new Float32Array(n), V = new Float32Array(n), k = new Float32Array(n), rad = clamp(size * 0.16, 0.008, 0.05) * long, ex = Math.cos(SKIN_HUE), ey = Math.sin(SKIN_HUE);
    for (let i = 0; i < n; i++) if (kw[i]) { k[i] = kw[i] * ramp(0.10, 0.24, L[i]) * (1 - ramp(0.93, 0.99, L[i])); U[i] = k[i] * A[i] / Math.max(L[i], 0.05); V[i] = k[i] * B[i] / Math.max(L[i], 0.05); }
    const [us, vs, ks] = [U, V, k].map((m) => shrink(blur(m, w, h, rad), w, h, sw, sh));
    for (let i = 0; i < ks.length; i++) {
      if (ks[i] < 0.01) continue;
      const du = us[i] / ks[i] - skin.u, dv = vs[i] / ks[i] - skin.v, along = du * ex + dv * ey, across = dv * ex - du * ey, sure = skin.trust * (1 - skin.paint) * ks[i] / (ks[i] + 0.12) * 1.12;
      const less = Math.min(along + 0.024 + 0.05 * ramp(0.1, 0.8, light[i * 4]), 0), off = Math.sign(across) * Math.max(Math.abs(across) - 0.02, 0);
      tint[i * 4] = clamp(Math.round(128 + 400 * sure * (less * ex - off * ey)), 0, 255); tint[i * 4 + 1] = clamp(Math.round(128 + 400 * sure * (less * ey + off * ex)), 0, 255);
    }
  }

  // One byte each: lamps, how squarely the skin here faces the camera, and for
  // groups how much less light this person needs and how bright they were.
  const marks = new Uint8Array(sw * sh * 4), ld = shrink(dome, w, h, sw, sh), ll = lamps && shrink(lamps, w, h, sw, sh);
  for (let i = 0; i < ld.length; i++) {
    marks[i * 4] = ll ? ll[i] * 255 : 0; marks[i * 4 + 1] = clamp(ld[i], 0, 1) * 255;
    marks[i * 4 + 2] = clamp(Math.round(128 + 60 * persons[i * 2]), 0, 255); marks[i * 4 + 3] = clamp(Math.round(128 + 60 * persons[i * 2 + 1]), 0, 255);
  }

  // Where the points of a face are known, the light on it can be put right bit by
  // bit: what is missing (ln brightness), how far that is to be believed, the lips,
  // and where the flash would leave a shine.
  let face = null, blond = null;
  // Blonde hair in the shade is as dark as black hair. What tells them apart: a good
  // part of the hair around it does get light, and is light and coloured there.
  if (skin) {
    const on = H.map((x, i) => (x > 0.6 && K[i] < 0.3 && L[i] < 0.98 ? x * P[i] : 0)), rad = clamp(size * 0.35, 0.02, 0.12) * long, usual = Math.max(skin.L, 0.5);
    const all = blur(on, w, h, rad, 2), light = blur(on.map((x, i) => (x ? x * ramp(-1.2, -0.5, 3 * Math.log(Math.max(L[i], 0.02) / usual)) * ramp(0.07, 0.11, C[i] / Math.max(L[i], 0.05)) : 0)), w, h, rad, 2); let most = 0;
    blond = H.map((x, i) => { if (x < 0.2 || all[i] < 1e-4) return 0; const v = ramp(0.2, 0.6, x) * ramp(0.35, 0.65, light[i] / all[i]); if (v > most) most = v; return v; });
    if (most < 0.05) blond = null;
  }
  if (shapes.length || blond) {
    face = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { face[i * 4] = 128; face[i * 4 + 2] = blond ? Math.round(128 * (1 - blond[i])) : 128; }
    const all = Float32Array.from(Y, (y) => Math.log(Math.max(y, 1e-3)));
    for (const s of shapes) {
      const r = Math.max(1, 0.045 * s.size), inside = blur(s.inside, s.w, s.h, r, 2), lips = blur(s.lips, s.w, s.h, Math.max(1, 0.012 * s.size), 1);
      const lit = s.size > 14 ? relightFace(s, all, K, w) : null, G = lit && blur(lit.G, s.w, s.h, r, 2), front = blur(s.D.filter((_, i) => i % 3 === 2), s.w, s.h, r, 2), glow = blur(front.map((z, q) => Math.min(1, z / Math.max(inside[q], 0.05)) ** 16), s.w, s.h, 1.3 * r, 2);
      for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
        const q = y * s.w + x, i = ((s.y + y) * w + s.x + x) * 4, sure = G ? ramp(0.05, 0.75, inside[q]) * 255 : 0;
        if (sure > face[i + 1]) { face[i] = clamp(Math.round(128 + 127 * G[q] / Math.max(inside[q], 0.05)), 0, 255); face[i + 1] = sure; face[i + 3] = 255 * Math.min(1, 1.35 * glow[q]); }
        if (lips[q] > 0.01) face[i + 2] = Math.max(face[i + 2], 128 + 127 * Math.min(1, lips[q]));
      }
    }
  }

  // Mask functions for the renderer. Skin and hair share one: +1 skin, -1 hair.
  let person = null, skinMap = null;
  if (hasPerson) {
    const G = guide(r, g, b, w, h, Math.max(2, Math.round(long * 0.0065)));
    const reach = Math.max(2, 2 * Math.round(long * 0.012)), sharp = (m) => vote(m, unsure, L, A, B, w, h, reach), body = fade ? sharp(P.map((x, i) => x / fade[i])).map((x, i) => x * fade[i]) : sharp(P);      // a fade is no doubt: it must not be made sharp
    if (tapped) for (let i = 0; i < n; i++) if (tapped[i] > 0.01) body[i] = P[i];      // soft on purpose
    person = half(mend(guidedCoefficients(G, body, 2e-4, unsure), shapes, 0, r, g, b, w));
    skinMap = half(mend(guidedCoefficients(G, sharp(K.map((x, i) => x - H[i])), 4e-4, unsure), shapes, 1, r, g, b, w));
  }

  // Plain patches of skin, where the noise can be measured at full resolution.
  const spots = [], cell = Math.max(6, Math.round(long / 40));
  for (let y = 0; hasPerson && y + cell <= h; y += cell) for (let x = 0; x + cell <= w; x += cell) {
    let k = 1, lo = 1, hi = 0;
    for (let j = y; j < y + cell; j += 2) for (let i = x; i < x + cell; i += 2) { const p = j * w + i; k = Math.min(k, K[p]); lo = Math.min(lo, L[p]); hi = Math.max(hi, L[p]); }
    if (k > 0.8) spots.push([(x + cell / 2) / w, (y + cell / 2) / h, hi - lo]);
  }
  spots.sort((a, b) => a[2] - b[2]); spots.length = Math.min(spots.length, 16);

  // A thin sample of the photo, so plan() can predict its histogram:
  // lightness, person, brightness against nearby skin, illumination, nearness,
  // less light for this person, skin (+) or hair (-), hair and its colour, white walls,
  // light for this part of the body, light hair in the shade.
  const probe = new Float32Array(Math.ceil(w / 3) * Math.ceil(h / 3) * PROBE);
  let k = 0;
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3, k += PROBE) {
    const i = y * w + x, j = (Math.min(sh - 1, (y * sh / h) | 0) * sw + Math.min(sw - 1, (x * sw / w) | 0)) * 4;
    probe[k] = L[i]; probe[k + 1] = P[i]; probe[k + 2] = Y[i] / Math.exp(light[j + 1]); probe[k + 3] = light[j]; probe[k + 4] = light[j + 2]; probe[k + 5] = persons[j / 2];
    probe[k + 6] = K[i] - H[i]; probe[k + 7] = Math.max(H[i] - K[i], 0); probe[k + 8] = A[i] / Math.max(L[i], 0.05); probe[k + 9] = B[i] / Math.max(L[i], 0.05); probe[k + 10] = pale[j / 4]; probe[k + 11] = clamp(light[j + 1] - base - persons[j / 2 + 1], -1.2, 1.2); probe[k + 12] = blond ? blond[i] : 0;
  }
  return { w, h, hasPerson, faces: faces.map((f) => ({ L: f.L, deep: f.deep, fair: f.fair, score: f.score, less: f.less, area: f.area / n })), doubt, silhouette, place, open, golden, lamplit, muted, skin, faceArea, skinArea, size, base, bgL, pL, allL, cast, castS, colour,
    person, skinMap, face, light, lightW: sw, lightH: sh, marks, tint, shape, relief, dome: mid, probe, spots };
}

// ── turning a scene and a look into uniforms ───────────────────────────────

// Lightness (OKLab) a face ends up at for the lightness it had, for fair, tan and
// deep skin. From the before/after pairs and from 269 finished photos: dark faces
// gain a lot, bright ones nothing, and nobody is pushed to one common brightness.
const FACE_FROM = [0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1];
const FAIR_TO = [0.31, 0.52, 0.61, 0.665, 0.70, 0.732, 0.763, 0.80, 0.96];
const FACE_TO = [0.30, 0.50, 0.59, 0.628, 0.66, 0.695, 0.736, 0.79, 0.96];
const DEEP_TO = [0.22, 0.345, 0.42, 0.465, 0.518, 0.592, 0.695, 0.785, 0.96];
// Brightness of the background, for what it was: in rooms and at night, outdoors, and for the Night look.
const BACK_FROM = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const BACK_IN = [0, 0.10, 0.158, 0.193, 0.235, 0.295, 0.395, 0.53, 0.65, 0.775, 0.905];
const BACK_OUT = [0, 0.10, 0.178, 0.243, 0.312, 0.388, 0.47, 0.555, 0.66, 0.78, 0.925];
const BACK_BLACK = [0, 0.05, 0.09, 0.12, 0.15, 0.19, 0.25, 0.34, 0.46, 0.61, 0.82];      // a hard flash in the dark: hardly anything is left
// Chroma of healthy skin at each lightness: richest in the middle, less in
// bright light, less in the deepest tones.
const TONE_L = [0.2, 0.35, 0.46, 0.53, 0.6, 0.66, 0.72, 0.8, 0.9], TONE_C = [0.053, 0.078, 0.091, 0.097, 0.096, 0.092, 0.086, 0.070, 0.045];
const TONE_H = [0.735, 0.750, 0.760, 0.775, 0.790, 0.805, 0.822, 0.850, 0.870];      // and its usual hue: 43 degrees when deep, 48 when light
function table(x, xs, ys) {
  let i = 1; while (i < xs.length - 1 && x > xs[i]) i++;
  return mix(ys[i - 1], ys[i], clamp((x - xs[i - 1]) / (xs[i] - xs[i - 1]), 0, 1));
}
const lightTo = (L, { deep, fair }) => Math.max(mix(mix(table(L, FACE_FROM, FACE_TO), table(L, FACE_FROM, FAIR_TO), fair), table(L, FACE_FROM, DEEP_TO), deep), L - 0.03);

// Extra light, in logit units, for a face of lightness L.
const faceLift = (L, who) => logit(cube(lightTo(L, who))) - logit(cube(L));

// The part of a deviation d that gets corrected: little of what is normal
// between people (up to `slack`), most of what goes beyond.
const pull = (d, slack, inside, beyond) => { const near = clamp(d, -slack, slack); return inside * near + beyond * (d - near); };

// What the renderer's tone curve makes of a lightness, and the reverse.
const curve = (x, k) => (x < 0.5 ? 0.5 * (x / 0.5) ** k : 1 - 0.5 * ((1 - x) / 0.5) ** k);
const uncurve = (y, k) => (y < 0.5 ? 0.5 * (y / 0.5) ** (1 / k) : 1 - 0.5 * ((1 - Math.min(y, 0.98)) / 0.5) ** (1 / k));
const unclip = (y) => (y < 0.73 ? y : Math.min(0.73 - 0.19 * Math.log(Math.max(1 - (y - 0.73) / 0.19, 0.02)), y + 0.04));      // skin highlights are rolled off: allow for it, within reason

// Everything a look does scales with its strength, so half strength is half the
// flash and half the darkening (blending with the original would add haze).
const SCALED = ['evLook', 'flash', 'flat', 'round', 'form', 'mould', 'shine', 'drop', 'wb', 'smooth', 'clean', 'contrast', 'punch', 'blacks',
  'vib', 'deep', 'clarity', 'sharp', 'glow', 'grain'];
const RELIEF = 0.15;                          // usual height of cheekbones and hollows, as brightness
const USUAL = 0.8;                            // the tables above describe the edit at its default strength

export function plan(scene, look) {
  const P = { ...look };
  for (const key of SCALED) P[key] *= P.strength;
  const { hasPerson, skin, bgL, pL, allL, cast, castS } = scene;
  const u = { ...P }, deep = skin ? skin.deep : 0;

  // Colour of the light. The flash is neutral, so the more of the light on the
  // person comes from it, the less of the colour of the room is left on them.
  // Behind them the correction is softer, and lamps and sunsets stay warm.
  let su = castS.u, sv = castS.v;
  if (skin) { const [du, dv] = skinError(skin.u - su, skin.v - sv, skin.L), k = 0.6 * scene.colour * skin.tells; su += du * k; sv += dv * k; }
  // Under an open sky a strong blue cast is mostly things that are blue: jeans, the sea.
  if (sv < 0) sv = mix(sv, 0.04 * (Math.exp(sv / 0.04) - 1), scene.open);
  const keep = mix(cast.v > 0 ? P.keepWarm * (1 - 0.6 * ramp(0.02, 0.06, cast.v)) * (1 - 0.5 * scene.lamplit) : P.keepCool, 0.7, scene.golden), expect = skin ? Math.max(faceLift(skin.L, skin), 0) * P.flash / USUAL : 0;
  const share = Math.min(1, P.wb / (0.85 * USUAL) * (1 - (sv > 0 ? mix(0.6, 0.25, scene.lamplit) : 0.4) * Math.exp(-0.9 * expect)) * 0.92);
  u.wbS = castGains(su * share, sv * share);
  // Shadows carry less of a strong cast than the lit parts: removing all of it would turn them blue.
  const far = Math.hypot(su, sv) * share;
  u.castDir = [su * share / Math.max(far, 1e-4), sv * share / Math.max(far, 1e-4), ramp(0.03, 0.09, far) ** 2 + 0.12 * ramp(0.008, 0.03, far)];
  u.wbB = castGains(cast.u * P.wb * 0.85 * (1 - 0.5 * scene.golden), cast.v * P.wb * (1 - keep));
  const dusk = Math.max(scene.golden, P.dusk);
  u.keepSky = dusk;      // the colours of an evening sky are what the photo is about
  u.tinted = Math.min(1, P.wb / (0.85 * USUAL)) * 0.85 * scene.colour;
  const [a1, b1, k1] = skin ? balance(skin.u, skin.v, u.wbS) : [0, 0, 1];

  // Light on the subject. A dim face gets a lot, a well-lit one almost none. The
  // contrast that follows brightens faces as well: aim for the final result.
  const lit = P.flash * (1 - scene.silhouette), k = 1 + P.contrast;
  u.round = hasPerson ? P.round * lit : 0;
  u.dome = [hasPerson ? 1.5 * P.round * lit : 0, scene.dome];
  let lift = 0, given = 1;
  if (hasPerson) {
    const aim = (L, who) => logit(cube(uncurve(unclip(lightTo(L, who)), k))) - logit(cube(L * k1)) - 0.2 * u.round;
    const blind = Math.min(aim(clamp(pL[1] * 1.25, 0.2, 0.7), { deep: 0, fair: 0.4 }), 1.2);      // no skin to go by
    const need = skin ? mix(blind, aim(skin.L, skin), skin.trust) : blind;
    // If something on the person is already bright (a white top on a dark-skinned
    // person in good light), the exposure was right: do not wash the skin out.
    // Unless the face is in deep shade.
    const room = logit(mix(0.80, 0.70, deep)) - logit(cube(pL[2]));
    lift = need > 0 ? Math.min(need, Math.max(room, (skin ? 0.85 - 0.5 * ramp(0.18, 0.36, skin.L) : 0.35) * need)) : need;
    given = need > 0 ? lift / need : 1;
  }
  u.lift = (lift + P.punchy) * lit / USUAL;
  u.deepSkin = deep;
  u.less = given * lit / USUAL;
  // Harsh light is evened out, dull light gets more shape: the light on every
  // face comes closer to what a flash next to the lens does. Deep skin lives off
  // its shine: it keeps more of the contrast it has.
  const more = 1 + 0.6 * deep;
  u.flat = (1 - clamp((0.17 * more / Math.max(scene.shape, 0.02)) ** 0.58, 0.5, 1.8)) * P.flat / USUAL;
  // A flash reaches the chest as well as the face: the more of the light comes from
  // it, the less is left of the shade the body was in. And what was brighter than
  // the face, like a hand near a lamp, comes down to it.
  u.even = [0.75 * (1 - Math.exp(-Math.max(u.lift, 0))), 0.75 * Math.min(1, lit / USUAL)];
  u.form = hasPerson ? (clamp((RELIEF * more / Math.max(scene.relief, 0.02)) ** 0.57, 0.8, 2.3) - 1) * P.form / USUAL : 0;
  u.mould = scene.face ? 1.3 * P.mould * lit * (1 - 0.35 * deep) : 0;
  u.shine = P.shine * (1 + 0.35 * deep) * (1 - scene.silhouette);      // deep skin shows less of the light and more of its shine
  u.spill = P.spill * Math.min(1, P.flash) * (1 - scene.silhouette);      // no flash, no light on the walls
  u.denoise = 0.85 * ramp(0.2, 1.8, u.lift);      // lifting a dark face lifts its noise too

  // Background: under-exposed so the subject stands out. If it is not clear
  // where the person ends, a dark room would swallow them.
  // How bright a burnt-out sky really was, nobody knows: it counts as not quite
  // white. It stays white, so what stands before it must not get much darker.
  const rear = Math.min(bgL[2], 0.92), back = mix(mix(table(rear, BACK_FROM, BACK_IN), table(rear, BACK_FROM, BACK_OUT), scene.open), table(rear, BACK_FROM, BACK_BLACK), P.black);
  u.drop = hasPerson ? P.drop / USUAL * Math.max(logit(cube(rear)) - logit(cube(uncurve(back, k))), 0) * (1 - 0.4 * ramp(0.88, 0.98, bgL[2])) * (1 - 0.7 * scene.silhouette) * (1 - 0.75 * ramp(0.14, 0.30, scene.doubt)) : 0;

  u.hold = 0.75 * (1 - 0.7 * dusk) * (1 - P.black);
  u.airy = 0.75 * (1 - dusk) * (1 - P.black);
  u.lamps = 0.9 - 0.10 * P.black;
  u.mellow = 0.9 * scene.muted * (1 - scene.open) * (1 - dusk) * Math.min(1, P.wb / (0.85 * USUAL));      // see `amber` in shaders.js
  u.dusk = (0.8 * dusk * Math.min(u.drop, 1.6) + 0.7 * P.dusk) * P.deep;      // an under-exposed evening sky is richer, not grey

  // Skin colour: same hue family for everyone, saturation pulled to a healthy level.
  let hue = 0, sat = 1, toneL = 0.68, skinC = 0.085, skinH = 0.81;
  if (skin) {
    toneL = Math.cbrt(expit(logit(cube(skin.L * k1)) + u.lift));
    const h1 = Math.atan2(b1, a1), c1 = Math.hypot(a1, b1) * toneL, r = Math.log(table(toneL, TONE_L, TONE_C) * mix(0.82, 1.18, P.tan) * mix(1, 1.12, scene.golden) * (1 - 0.13 * skin.fair) * (1 - 0.05 * scene.lamplit) / Math.max(c1, 0.02));
    hue = -clamp(pull(h1 - table(toneL, TONE_L, TONE_H) + 0.03 * deep - 0.05 * (P.tan - 0.5), 0.10, 0.25, 0.9), -0.35, 0.35) * P.strength * skin.sure;
    skinH = h1 + hue;
    sat = clamp(Math.exp((r < 0 ? pull(r, 0.10, 0.6, 0.95) * Math.min(P.strength / USUAL, 1) : pull(r, 0.10, 0.75, 0.80) * P.strength) * skin.sure), 0.5, 1.6);      // too much colour is what looks orange: that goes almost completely
    skinC = c1 * sat / Math.max(1 - 2.6 * (toneL - 0.64) ** 2 - 6 * Math.max(toneL - 0.72, 0) ** 2, 0.3);
  }
  u.skinHue = hue; u.skinSat = sat; u.toneL = toneL; u.skinC = skinC; u.skinH = skinH;

  // No person: a gentle exposure correction instead of the relight.
  u.ev = (P.ev + P.evLook) * 1.2 + (hasPerson ? 0 : clamp(logit(cube(0.56)) - logit(cube(allL[3])), -0.5, 0.8) * 0.6 * P.strength);

  // Predict the result on a sample of pixels to set black and white points.
  const { probe } = scene, [bins, binsS, binsK] = Array.from({ length: 3 }, () => new Float64Array(256)); let total = 0, totalS = 0, totalK = 0;
  const under = Math.exp(-u.drop), full = Math.exp(u.lift);
  for (let k = 0; k < probe.length; k += PROBE) {
    const y = clamp(cube(probe[k]), 1e-5, 0.9999), m = probe[k + 1];
    let rich = 0; if (probe[k + 7] > 0.01) { const [a, b] = balance(probe[k + 8], probe[k + 9], u.wbS); rich = probe[k + 7] * Math.max(ramp(0.07, 0.17, Math.hypot(a, b)) * ramp(0.08, 0.18, probe[k]), probe[k + 12] * ramp(0.03, 0.12, probe[k])); }
    const back = Math.log(mix(under, Math.max(full, under), u.spill * Math.max(probe[k + 4], 0)));
    const s = mix(back * (back < 0 ? 1 - Math.max(u.hold * probe[k + 10] * ramp(0.68, 0.94, probe[k]), u.airy * Math.max(-probe[k + 4], 0)) : 1), subjectShift(u, probe[k], probe[k + 2], probe[k + 3], probe[k + 5], probe[k + 6], rich, probe[k + 11]), m) + u.ev;
    const bin = clamp(Math.floor(Math.cbrt(expit(logit(y) + s)) * 256), 0, 255);
    bins[bin]++; total++;
    if (m > 0.7) { binsS[bin]++; totalS++; if (probe[k + 6] > 0.7) { binsK[bin]++; totalK++; } }
  }
  const at = (q, H, all) => { let a = 0; for (let i = 0; i < 256; i++) { a += H[i]; if (a >= q * all) return (i + 0.5) / 256; } return 1; };
  const lo = at(0.01, bins, total), hi = at(0.995, bins, total), loS = totalS ? at(0.03, binsS, totalS) : lo, least = totalS ? at(0.003, binsS, totalS) : lo, hiS = totalS ? at(0.99, binsS, totalS) : hi;
  u.peak = Math.max(totalK > 30 ? at(0.95, binsK, totalK) : 0, toneL + 0.05);      // how bright the brightest places on the skin are
  // Haze is light added everywhere: take that much away again (linear light).
  // Night is black, daylight has air in its shadows; hair and dark clothes lose
  // their veil, but what is black already is left alone.
  const veil = (from, to) => clamp(cube(from) - cube(uncurve(to, k)), 0, 0.03) * P.punch / USUAL;
  const haze = veil(lo, mix(0.085, 0.13, scene.open));
  u.veil = [haze + P.blacks, mix(Math.min(veil(loS, 0.15), veil(least, 0.12)), haze, scene.silhouette) + P.blacks];      // a silhouette is as black as what is around it: anything less looks like fog
  if (skin) {      // the face should still end up as bright as planned
    const y = expit(logit(cube(skin.L * k1)) + u.lift);
    u.lift += (logit(y + u.veil[1]) - logit(y)) * Math.min(1, lit);
  }
  // The person carries the whites; the background is meant to stay darker.
  u.white = 1 - clamp(0.955 - hi, 0, 0.12) * P.punch * (hasPerson ? 0.3 : 1);
  u.whiteS = mix(1 - clamp(0.92 - hiS, 0, 0.12) * P.punch, u.white, scene.silhouette);
  u.predicted = { lo, hi, loS, hiS };
  return u;
}

// Extra light for a subject pixel, in logit units; the renderer does the same.
// rho = brightness relative to the skin around it, shade = light here compared
// with the face, part = skin (+) or hair (-), rich = hair that has a colour,
// area = like shade, but for this whole part of the body.
export function subjectShift(u, L, rho, shade, less, part, rich = 0, area = 0) {
  const skin = Math.max(part, 0), hair = Math.max(-part, 0), x = u.lift - u.less * less - u.flat * (shade - area) * (u.flat < 0 ? skin : 1) - area * (area < 0 ? u.even[0] : u.even[1] * mix(0.4, 1, skin));
  if (x <= 0) return x;
  const r = Math.log(Math.max(rho, 1e-4)), dark = ramp(-2.9, -0.35, r);
  let cloth = (0.20 + 0.72 * dark) * (1 - 0.65 * ramp(0.60, 0.85, L)) * (1 - 0.45 * u.deepSkin * ramp(0, 1.2, r));
  cloth /= 1 + x * cloth / mix(1.1, 8, dark ** 3);
  const black = (0.12 + 0.60 * dark) * (1 - 0.6 * ramp(0.24, 0.72, L)), brown = mix(0.95, mix(0.20, 0.65, ramp(0.7, 1.5, u.lift)), ramp(0.15, 0.50, L));
  return x * mix(cloth * (1 - hair) + black * (hair - rich) + brown * rich, 1, skin);
}
