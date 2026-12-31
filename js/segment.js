// Finds people in a photo: hair, skin, face, clothes. Runs a small neural
// network (model/, see README for its origin) on this device. Also loads the
// networks that faces.js needs.
import { createNet } from './nn.js';

const HERE = new URL('../model/', import.meta.url);
const CACHE = 'digi-model-2';   // kept across app updates, also when offline
// The networks and their sizes in bytes. A file of another size is damaged or
// belongs to another version of the app: it is not used and not kept.
export const FILES = { people: ['people.bin', 4280624], find: ['find.bin', 222100], face: ['face.bin', 1411720] };
const EMPTY = 0.004;            // share of the frame below which there is nobody
const STALL = 15000;            // ms without any data for any of the files after which the download is given up

// All downloads share one line: they are given up together, when none of them moves.
let line = new AbortController(), timer = 0;
const alive = () => { clearTimeout(timer); timer = setTimeout(() => { line.abort(); line = new AbortController(); }, STALL); };

// The whole file, from this device if it is there.
async function fetchBytes(name, size, onProgress) {
  const url = new URL(name, HERE).href;
  let cache = null;
  try {
    cache = size ? await caches.open(CACHE) : null;
    const kept = await (await cache?.match(url))?.arrayBuffer();
    if (kept?.byteLength === size) { onProgress(size, true); return kept; }
  } catch { /* no cache in private windows */ }
  for (const how of ['no-cache', 'reload']) {      // ask the server whether the copy in the browser's memory is still right; if that goes wrong, leave it out
    const res = await fetch(url, { signal: line.signal, cache: how });
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    const says = res.headers.get('content-encoding') ? 0 : +res.headers.get('content-length');
    if (size && says && says !== size) { res.body?.cancel().catch(() => {}); continue; }      // no need to download it to find out
    let out;
    if (res.body) {
      const parts = [], reader = res.body.getReader(); let got = 0, at = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive(); parts.push(value); got += value.length; onProgress(got);
      }
      out = new Uint8Array(got); for (const p of parts) { out.set(p, at); at += p.length; }
    } else out = new Uint8Array(await res.arrayBuffer());
    if (size && out.length !== size) continue;
    cache?.put(url, new Response(out)).catch(() => {});      // no room: it is downloaded again next time
    return out.buffer;
  }
  throw new Error(`${name}: not the right file`);
}

const got = {}, under = {};      // by file: bytes so far, and the download that is under way

// Files that earlier versions of the app needed.
async function tidy(files) {
  try {
    const cache = await caches.open(CACHE), ours = Object.values(files).map(([file]) => new URL(file, HERE).href);
    for (const { url } of await cache.keys()) if (!ours.includes(url)) await cache.delete(url);
  } catch { /* no cache in private windows */ }
}

// When one file fails, the next try takes over the downloads of the others.
export async function loadNets(onProgress, files = FILES) {
  const all = Object.values(files).reduce((sum, [, size]) => sum + size, 0);
  const get = (file, size) => under[file] ||= fetchBytes(file, size, (bytes, kept) => {
    if (size) { got[file] = bytes; onProgress?.(Math.min(1, Object.values(files).reduce((sum, [f]) => sum + (got[f] || 0), 0) / all), kept); }
  }).finally(() => { under[file] = null; });
  alive();
  const wasm = get('nn.wasm', 0);      // belongs to nn.js: same version
  wasm.catch(() => {});      // when all of them fail, one report is enough
  const nets = await Promise.all(Object.entries(files).map(async ([name, [file, size]]) => { const bytes = await get(file, size); return [name, await createNet(await wasm, bytes)]; }));
  clearTimeout(timer);      // but not after a failure: the others may still be on their way
  tidy(files);
  return Object.fromEntries(nets);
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
const PLACES = ['indoors', 'night', 'golden', 'day'];      // golden: sunset, low sun

// Where the network sees the skin of a face: centre and size of each patch, in
// pixels of the picture, biggest first.
function facePatches({ data, w: N, h: M, box }, C, w, h) {
  const seen = new Uint8Array(N * M), list = [], stack = [];
  for (let s = 0; s < N * M; s++) {
    if (seen[s] || data[s * C + 3] < 0.5) continue;
    let a = 0, x = 0, y = 0; stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), u = i % N, v = (i - u) / N; a++; x += u + 0.5; y += v + 0.5;
      for (const j of [u ? i - 1 : -1, u < N - 1 ? i + 1 : -1, i - N, i + N]) if (j >= 0 && j < N * M && !seen[j] && data[j * C + 3] >= 0.5) { seen[j] = 1; stack.push(j); }
    }
    const size = 1.3 * Math.sqrt(a * box.w * w / N * box.h * h / M);
    if (a > 8 && size > 12) list.push({ x: (box.x + x / a / N * box.w) * w, y: (box.y + y / a / M * box.h) * h, size });
  }
  return list.sort((a, b) => b.size - a.size).slice(0, 8);
}

/**
 * What is in an RGBA picture: { seg, patches, place }.
 * seg: class confidences { w, h, data, box }, or null when nobody is there. A
 * person who fills only part of the frame gets a second, closer look, which
 * finds hands, hair and edges the first one misses.
 * patches: where facial skin is, for findFaces().
 * place: how likely the photo was taken indoors, at night, at golden hour, in
 * daylight (adds up to 1).
 */
export function findPeople(net, rgba, w, h, { quick = false } = {}) {
  const look = (box) => ({ w: net.width, h: net.height, box, data: net.run(resize(rgba, w, h, box, net.width, net.height)) });
  const first = look(FULL), scores = net.extra(), top = Math.max(...scores), odds = Array.from(scores, (x) => Math.exp(x - top)), all = odds.reduce((a, b) => a + b);
  const seg = closer(first, look, w, h, net.channels, quick);
  return { seg, patches: seg ? facePatches(seg, net.channels, w, h) : [], place: Object.fromEntries(PLACES.map((name, i) => [name, odds[i] / all])) };
}

function closer(first, look, w, h, C, quick) {
  const { w: N, h: M } = first;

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
