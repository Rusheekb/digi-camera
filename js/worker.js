// Background thread: reads photos so the page stays responsive.
import { analyse } from './scene.js';
import { loadNet, findPeople, resize } from './segment.js';

const EDGE = 512;        // long edge of the picture that is analysed
const LIVE_EDGE = 224;   // ... for the viewfinder

let net = null, loading = null;

function load() {
  loading ||= loadNet((got, total) => postMessage({ progress: got / total }))
    .then((n) => { net = n; return true; }, (e) => { loading = null; throw e; });
  return loading;
}

function read({ rgba, w, h, aim, live }) {
  const px = new Uint8ClampedArray(rgba);
  const seg = net ? findPeople(net, px, w, h, { quick: live }) : null;
  const k = Math.min(1, (live ? LIVE_EDGE : EDGE) / Math.max(w, h)), sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k));
  const small = k < 1 ? resize(px, w, h, { x: 0, y: 0, w: 1, h: 1 }, sw, sh) : px;
  return { ...analyse(small, k < 1 ? sw : w, k < 1 ? sh : h, seg, aim), people: !!net };
}

onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') { await load(); postMessage({ id, ok: true }); return; }
    const scene = read(data);
    const move = ['person', 'skinMap', 'light', 'marks', 'tint', 'probe'].map((k) => scene[k]?.buffer).filter(Boolean);
    postMessage({ id, ok: true, scene }, move);
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
