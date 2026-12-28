// Background thread: reads photos so the page stays responsive.
import { analyse } from './scene.js';
import { loadNets, findPeople, resize, MORE } from './segment.js';
import { findFaces } from './faces.js';
import { readShape } from './shape.js';
import { correction } from './blend.js';

const EDGE = 512;        // long edge of the picture that is analysed
const LIVE_EDGE = 224;   // ... for the viewfinder

let nets = null, loading = null, form = null, shape = null, last = null;      // last: who was found in the last photo

function load() {
  loading ||= loadNets((progress, kept) => postMessage({ progress, kept }))
    .then((n) => { nets = n; return true; }, (e) => { loading = null; throw e; });
  return loading;
}
// The network for the second look comes afterwards. If it fails, reader.js asks again.
function more() {
  form ||= loadNets((part, kept) => postMessage({ more: Math.min(part, 0.99), kept }), MORE).then((n) => { shape = n.shape; postMessage({ more: 1 }); }, () => { form = null; postMessage({ more: 0, kept: true, failed: true }); });
}

function read({ id, rgba, w, h, aim, live, of }, again = false) {
  const px = new Uint8ClampedArray(rgba), k = Math.min(1, (live ? LIVE_EDGE : EDGE) / Math.max(w, h));
  let who = again && last?.of === of ? last : null;
  if (!who) {
    const { seg, patches, place } = nets ? findPeople(nets.people, px, w, h, { quick: live }) : {};
    who = { of: again ? of : id, seg, patches, place, faces: seg ? findFaces(nets, px, w, h, patches, { quick: live }) : [] };
    if (!live) last = who;
  }
  const { seg, patches, place, faces } = who;
  if (again && !seg) return null;
  const size = k < 1 ? [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))] : [w, h];
  const scene = analyse(k < 1 ? resize(px, w, h, { x: 0, y: 0, w: 1, h: 1 }, ...size) : px, ...size, { seg, faces, place, aim, form: again ? readShape(shape, px, w, h, patches) : null });
  return again && !scene.hasPerson ? null : { ...scene, id: who.of, people: !!nets };
}

onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') { await load(); more(); postMessage({ id, ok: true }); return; }
    if (type === 'again' && !shape) throw new Error('the network for that is not there yet');
    if (type === 'calm') { const result = correction(data); postMessage({ id, ok: true, result }, [result.on.buffer, result.back.buffer]); return; }
    const scene = read(data, type === 'again');
    const move = scene ? ['person', 'skinMap', 'face', 'light', 'marks', 'tint', 'probe', 'flash', 'heaven', 'dye', 'shine', 'facing', 'glints', 'brows', 'traits', 'lack'].map((k) => scene[k]?.buffer).filter(Boolean) : [];
    postMessage({ id, ok: true, result: scene }, move);
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};

postMessage({ progress: 0, kept: true });      // it runs: see start() in reader.js
