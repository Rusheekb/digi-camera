// Background thread: reads photos so the page stays responsive.
import { analyse } from './scene.js';
import { loadNets, findPeople, resize } from './segment.js';
import { findFaces } from './faces.js';

const EDGE = 512;        // long edge of the picture that is analysed
const LIVE_EDGE = 224;   // ... for the viewfinder

let nets = null, loading = null;

function load() {
  loading ||= loadNets((progress, kept) => postMessage({ progress, kept }))
    .then((n) => { nets = n; return true; }, (e) => { loading = null; throw e; });
  return loading;
}

function read({ rgba, w, h, aim, live }) {
  const px = new Uint8ClampedArray(rgba), k = Math.min(1, (live ? LIVE_EDGE : EDGE) / Math.max(w, h));
  const { seg, patches, place } = nets ? findPeople(nets.people, px, w, h, { quick: live }) : {}, faces = seg ? findFaces(nets, px, w, h, patches, { quick: live }) : [];
  const size = k < 1 ? [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))] : [w, h];
  const scene = analyse(k < 1 ? resize(px, w, h, { x: 0, y: 0, w: 1, h: 1 }, ...size) : px, ...size, { seg, faces, place, aim });
  return { ...scene, people: !!nets };
}

onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') { await load(); postMessage({ id, ok: true }); return; }
    const scene = read(data);
    postMessage({ id, ok: true, result: scene }, ['person', 'skinMap', 'layer', 'around', 'on', 'off', 'probe'].map((k) => scene[k]?.buffer).filter(Boolean));
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};

postMessage({ progress: 0, kept: true });      // it runs: see start() in reader.js
