// Small shared helpers: DOM, files, saving, the date stamp.

export const $ = (sel, root = document) => root.querySelector(sel);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let toastTimer;
export function toast(msg, ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

export function busy(text) {
  const el = $('#busy');
  if (text) $('#busyText').textContent = text;
  el.hidden = !text;
}

export function pref(key, fallback) {
  try { const v = localStorage.getItem('digi.' + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
}
export function setPref(key, value) {
  try { localStorage.setItem('digi.' + key, JSON.stringify(value)); } catch { /* private mode */ }
}

// Camera-style running file number: IMG_0001.JPG, IMG_0002.JPG, ...
let lastNumber = 0;      // in case the browser does not let us store it
export function nextFileName() {
  const n = (Math.max(lastNumber, pref('counter', 0)) % 9999) + 1;
  lastNumber = n;
  setPref('counter', n);
  return `IMG_${String(n).padStart(4, '0')}.JPG`;
}

export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
    img.src = url;
  });
}

// Draw any image source into a canvas whose long edge is at most maxEdge, on
// white where it is transparent.
// reads: the pixels are going to be read back, so keep them in normal memory.
export function toCanvas(src, sw, sh, maxEdge, { reads = false } = {}) {
  const k = Math.min(1, maxEdge / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k));
  c.height = Math.max(1, Math.round(sh * k));
  const ctx = c.getContext('2d', { willReadFrequently: reads });
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

const QUALITY = 0.95;   // high enough that skin and skies stay clean when an app compresses the photo again

export function canvasBlob(canvas, type = 'image/jpeg', quality = QUALITY) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo'))), type, quality));
}

// Orange burned-in date, bottom right, like a compact camera's date imprint.
export function drawDateStamp(ctx, w, h, date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const text = `'${p(date.getFullYear() % 100)} ${p(date.getMonth() + 1)} ${p(date.getDate())}`;
  const size = Math.round(Math.min(w, h) * 0.042);
  ctx.save();
  ctx.font = `700 ${size}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  const x = w - Math.min(w, h) * 0.055, y = h - Math.min(w, h) * 0.055;
  ctx.shadowColor = 'rgba(255, 110, 20, 0.9)';
  ctx.shadowBlur = size * 0.35;
  ctx.fillStyle = '#ffb347';
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffd9a0';
  ctx.globalAlpha = 0.55;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// A finished picture as files: photo and thumbnail. Uses up the canvas.
export async function encode(canvas) {
  const { width: w, height: h } = canvas;
  try {
    const blob = await canvasBlob(canvas);
    const thumb = await canvasBlob(toCanvas(canvas, w, h, 420), 'image/jpeg', 0.8);
    return { blob, thumb, w, h };
  } finally { canvas.width = canvas.height = 0; }      // frees the memory now, not some time later
}

const asFile = (blob, name) => new File([blob], name, { type: blob.type || 'image/jpeg' });

export function canShare(blob, name = 'photo.jpg') {
  try { return !!navigator.canShare && navigator.canShare({ files: [asFile(blob, name)] }); } catch { return false; }
}

// Returns true if shared, false if the user cancelled or sharing was refused.
export async function share(blob, name) {
  try { await navigator.share({ files: [asFile(blob, name)] }); return true; } catch { return false; }
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches;

// Size `frame` to the largest box of `aspect` (w/h) that fits inside `stage`.
export function fitFrame(stage, frame, aspect) {
  const cs = getComputedStyle(stage);
  const aw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const ah = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (aw <= 0 || ah <= 0) return null;
  let w = aw, h = aw / aspect;
  if (h > ah) { h = ah; w = ah * aspect; }
  w = Math.floor(w); h = Math.floor(h);
  frame.style.width = w + 'px';
  frame.style.height = h + 'px';
  return { w, h };
}

// Backing-store size for a preview canvas shown at w x h CSS pixels.
export function previewSize(w, h, maxEdge) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = Math.min(dpr, maxEdge / Math.max(w, h));
  return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
}
