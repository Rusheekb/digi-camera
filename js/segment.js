// Finds people in a photo: hair, skin, face, clothes. Runs a small neural
// network (model/, see README for its origin) on this device.
import { createNet } from './nn.js';

const HERE = new URL('../model/', import.meta.url);
const CACHE = 'digi-model-1';   // kept across app updates, also when offline
const EMPTY = 0.004;            // share of the frame below which there is nobody
const STALL = 15000;            // ms without any data after which a download is given up

async function fetchBytes(name, onProgress) {
  const url = new URL(name, HERE).href;
  let cache = null, res = null;
  try { cache = await caches.open(CACHE); res = await cache.match(url); } catch { /* no cache in private windows */ }
  const stop = new AbortController(); let timer = 0;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
  try {
    alive();
    if (!res) {
      res = await fetch(url, { signal: stop.signal });
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      if (cache) cache.put(url, res.clone()).catch(() => {});
    }
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !onProgress) return await res.arrayBuffer();
    const parts = [], reader = res.body.getReader(); let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive(); parts.push(value); got += value.length; onProgress(got, Math.max(total, got));
    }
    const out = new Uint8Array(got); let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out.buffer;
  } finally { clearTimeout(timer); }
}

export async function loadNet(onProgress) {
  const [wasm, model] = await Promise.all([fetchBytes('nn.wasm'), fetchBytes('people.bin', onProgress)]);
  return createNet(wasm, model);
}

// Area-average (or, when enlarging, bilinear) copy of a part of an RGBA picture.
// box is in fractions of the picture.
export function resize(src, sw, sh, box, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  const bx = box.x * sw, by = box.y * sh, kx = box.w * sw / w, ky = box.h * sh / h;
  const spans = (n, k, b, max) => Array.from({ length: n }, (_, i) => {   // source samples and weights for each output pixel
    const c = b + (i + 0.5) * k - 0.5, r = Math.max(k, 1), a = Math.max(0, Math.ceil(c - r)), z = Math.min(max - 1, Math.floor(c + r)), list = [];
    let sum = 0;
    for (let j = a; j <= z; j++) { const f = 1 - Math.abs(j - c) / r; if (f > 0) { list.push(j, f); sum += f; } }
    if (!list.length) { list.push(Math.min(max - 1, Math.max(0, Math.round(c))), 1); sum = 1; }
    for (let j = 1; j < list.length; j += 2) list[j] /= sum;
    return Float64Array.from(list);
  });
  const X = spans(w, kx, bx, sw), Y = spans(h, ky, by, sh);
  const y0 = Y[0][0], y1 = Y[h - 1][Y[h - 1].length - 2], rows = new Float32Array((y1 - y0 + 1) * w * 3);
  for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0; const s = X[x];
    for (let j = 0; j < s.length; j += 2) { const i = (y * sw + s[j]) * 4, f = s[j + 1]; r += src[i] * f; g += src[i + 1] * f; b += src[i + 2] * f; }
    const o = ((y - y0) * w + x) * 3; rows[o] = r; rows[o + 1] = g; rows[o + 2] = b;
  }
  for (let y = 0; y < h; y++) { const s = Y[y]; for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < s.length; j += 2) { const i = ((s[j] - y0) * w + x) * 3, f = s[j + 1]; r += rows[i] * f; g += rows[i + 1] * f; b += rows[i + 2] * f; }
    const o = (y * w + x) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
  } }
  return out;
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };

/**
 * Class confidences for an RGBA picture: { w, h, data, box }, or null when
 * nobody is there. A person who fills only part of the frame gets a second,
 * closer look, which finds hands, hair and edges the first one misses.
 */
export function findPeople(net, rgba, w, h, { quick = false } = {}) {
  const N = net.width, M = net.height, C = net.channels;
  const look = (box) => ({ w: N, h: M, box, data: net.run(resize(rgba, w, h, box, N, M)) });
  const first = look(FULL);

  const cols = new Float64Array(N), rows = new Float64Array(M); let area = 0;
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) if (first.data[(y * N + x) * C] < 0.5) { cols[x]++; rows[y]++; area++; }
  if (area < EMPTY * N * M) return null;
  if (quick) return first;
  const range = (v) => {
    let a = 0, i = 0; while ((a += v[i]) < 0.005 * area) i++;
    let b = 0, j = v.length - 1; while ((b += v[j]) < 0.005 * area) j--;
    return [i / v.length, (j + 1) / v.length];
  };
  const [x0, x1] = range(cols), [y0, y1] = range(rows);
  const size = Math.max((x1 - x0) * w, (y1 - y0) * h) * 1.25;
  if (size >= 0.8 * Math.max(w, h)) return first;
  const cx = (x0 + x1) / 2 * w, cy = (y0 + y1) / 2 * h;
  const ax = Math.max(0, cx - size / 2), ay = Math.max(0, cy - size / 2), bx = Math.min(w, cx + size / 2), by = Math.min(h, cy + size / 2);
  return look({ x: ax / w, y: ay / h, w: (bx - ax) / w, h: (by - ay) / h });
}
