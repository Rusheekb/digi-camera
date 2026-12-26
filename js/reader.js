// Page side of worker.js: hands photos over and gets back a "scene", the
// description of people and light that the engine needs to relight them.
import { toCanvas } from './util.js';

const EDGE = 1024;       // enough detail for a second look at small people
const LIVE_EDGE = 256;

export class Reader {
  constructor() {
    this.calls = new Map();
    this.next = 1;
    this.progress = 0;       // download of the people finder, 0..1
    this.state = 'idle';     // idle, loading, ready, failed
    this.onchange = null;
    this.worker = null;
    try { this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch { this.state = 'failed'; return; }
    this.worker.onmessage = ({ data }) => {
      if ('progress' in data) { this.progress = data.progress; this.onchange?.(); return; }
      const call = this.calls.get(data.id);
      this.calls.delete(data.id);
      if (data.error) call?.reject(new Error(data.error)); else call?.resolve(data.scene);
    };
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      for (const c of this.calls.values()) c.reject(new Error(e.message || 'worker failed'));
      this.calls.clear();
      this.worker = null;      // too old for module workers: go on without people
    };
  }

  call(msg, move = []) {
    const id = this.next++;
    return new Promise((resolve, reject) => { this.calls.set(id, { resolve, reject }); this.worker.postMessage({ ...msg, id }, move); });
  }

  /** Fetch the people finder. Resolves to false when that is not possible. */
  load() {
    if (this.state === 'ready') return Promise.resolve(true);
    if (!this.worker) { this.state = 'failed'; return Promise.resolve(false); }
    this.loading ||= (async () => {
      this.state = 'loading'; this.onchange?.();
      try { await this.call({ type: 'load' }); this.state = 'ready'; } catch (e) { console.warn('people finder:', e.message); this.state = 'failed'; this.loading = null; }
      this.onchange?.();
      return this.state === 'ready';
    })();
    return this.loading;
  }

  /**
   * Read a picture (canvas, image, video) of sw x sh pixels.
   * live: quick version for the viewfinder. aim: { x, y }, light this as well.
   */
  async read(src, sw, sh, { live = false, aim = null } = {}) {
    if (!this.worker) {
      const { analyse } = await import('./scene.js'), c = toCanvas(src, sw, sh, 320, { reads: true });
      return analyse(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height, null, aim);
    }
    const c = toCanvas(src, sw, sh, live ? LIVE_EDGE : EDGE, { reads: true });
    const { data } = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
    const { width: w, height: h } = c;
    return this.call({ type: 'read', rgba: data.buffer, w, h, live, aim }, [data.buffer]);
  }
}
