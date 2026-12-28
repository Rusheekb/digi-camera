// Page side of worker.js: hands photos over and gets back a "scene", the
// description of people and light that the engine needs to relight them.
import { sleep, toCanvas } from './util.js';

const EDGE = 1024;       // enough detail for a second look at small people
const LIVE_EDGE = 256;
const TRIES = 3;         // a worker that fails to start this often will not start at all
const PAUSES = [5000, 15000, 45000, 120000];      // after a failed download, until the next try
const PATIENCE = 12000;  // ms from its start that photos wait for the download the second look needs
const SILENCE = 15000;   // ms after which a worker that has not reported is given up: a connection can hang without an error

export class Reader {
  constructor() {
    this.calls = new Map();
    this.next = 1;
    this.progress = 0;       // download of the people finder, 0..1
    this.more = 0;           // ... and of what the second look needs. 1: it can be used
    this.wanted = 0;         // since when photos have been waiting for that
    this.hopes = new Set();
    this.moved = 0;          // when data last came in
    this.state = 'idle';     // idle, loading, ready, failed
    this.onchange = null;
    this.onready = null;
    this.onmore = null;
    this.worker = null;
    this.up = null;          // resolves to whether the worker runs
    this.tries = 0;
    this.missed = 0;         // how often it has failed and is tried again by itself
    this.short = 0;          // ... and what the second look needs
    this.timer = 0;
    this.began = 0;
  }

  start() {
    if (this.worker || this.tries >= TRIES) return;
    this.tries++;
    let worker, up;
    try { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch { return; }
    const lost = (why) => {      // it did not load, ran out of memory, or the browser is too old for module workers
      clearTimeout(late); up(false); worker.terminate();
      if (this.worker !== worker) return;
      this.worker = null; this.state = 'failed'; this.more = 0;
      const calls = [...this.calls.values()]; this.calls.clear();
      for (const c of calls) c.reject(new Error(why || 'worker failed'));
    };
    const late = setTimeout(() => lost('worker does not answer'), SILENCE);
    this.up = new Promise((done) => { up = done; });
    worker.onmessage = ({ data }) => {
      clearTimeout(late); up(true); this.tries = 0;
      if ('progress' in data || 'more' in data) { this.progress = data.progress ?? this.progress; this.more = data.more ?? this.more; if (!data.kept) this.moved = performance.now(); this.onchange?.(); if (data.more === 1) { for (const go of this.hopes) go(); this.hopes.clear(); this.onmore?.(); } if (data.failed && this.short < PAUSES.length) setTimeout(() => { if (this.worker === worker && this.more < 1) worker.postMessage({ type: 'load' }); }, PAUSES[this.short++]); return; }
      const call = this.calls.get(data.id);
      this.calls.delete(data.id);
      if (data.error) call?.reject(new Error(data.error)); else call?.resolve(data.result);
    };
    worker.onerror = (e) => { e.preventDefault?.(); lost(e.message); };
    this.worker = worker;
  }

  call(msg, move = []) {
    const id = this.next++;
    return new Promise((resolve, reject) => { this.calls.set(id, { resolve, reject }); this.worker.postMessage({ ...msg, id }, move); });
  }

  /** Fetch the people finder. Resolves to false when that is not possible. */
  load() {
    if (this.state === 'ready') return Promise.resolve(true);
    this.start();
    if (!this.worker) { this.state = 'failed'; return Promise.resolve(false); }
    this.loading ||= (async () => {
      this.state = 'loading'; this.began = performance.now(); this.onchange?.();
      try { await this.call({ type: 'load' }); this.state = 'ready'; } catch (e) { console.warn('people finder:', e.message); this.state = 'failed'; }
      this.loading = null;
      this.onchange?.();
      if (this.state === 'ready') { clearTimeout(this.timer); this.timer = this.missed = 0; this.onready?.(); }
      else if (!this.timer && this.missed < PAUSES.length) this.timer = setTimeout(() => this.again(), PAUSES[this.missed++]);      // the photo on the screen still wants its flash
      return this.state === 'ready';
    })();
    return this.loading;
  }

  /** Try once more: some time has passed or, afresh, the connection is back and no earlier failure counts. */
  again(afresh = false) {
    clearTimeout(this.timer); this.timer = this.tries = 0;
    if (afresh) this.missed = this.short = 0;
    if (this.state === 'ready' && this.more < 1) this.worker?.postMessage({ type: 'load' });
    return this.load();
  }

  /** Like load(), but does not wait for ever: the download goes on behind the scenes. */
  async soon(ms = 8000) {
    this.tries = Math.min(this.tries, TRIES - 1);      // a new photo is worth one more try
    const again = this.missed > 0, now = performance.now(), loaded = this.load(), wait = (t) => Promise.race([loaded, sleep(Math.max(t, 0)).then(() => false)]);
    if (again && !(await wait(1000)) && this.moved < now) return false;      // it has failed before, and nothing comes in
    return wait(this.began + ms - performance.now());
  }

  /** What to tell the user when there is no flash effect. */
  get excuse() {
    return this.state === 'loading' ? 'Still loading the part that finds people, so there is no flash effect yet.'
      : 'Couldn\'t load the part that finds people, so there is no flash effect yet. Check your connection, or update your browser.';
  }

  /** What blend.js makes of two edits of a photo; null when there is no worker. See settle() in engine.js. */
  async calm(job) { return this.worker ? this.call({ type: 'calm', ...job }, [job.photo, job.first, job.second, job.parts].filter(Boolean)) : null; }

  /**
   * A second look at a picture that has been read: the light of a flash by the shape of people and
   * rooms. null: there is nobody. undefined: what it takes has not arrived yet; see onmore.
   */
  async second(src, sw, sh, scene) {
    try {
      if (!this.worker || !scene.people) return null;
      const { data, width: w, height: h } = this.shrink(src, sw, sh, EDGE);      // before any waiting, see read()
      if (this.more < 1) {
        this.worker.postMessage({ type: 'load' });      // once more, if it has failed
        this.wanted ||= performance.now();
        await new Promise((go) => { this.hopes.add(go); setTimeout(go, Math.max(this.wanted + PATIENCE - performance.now(), 0)); });
        if (this.more < 1) return undefined;
      }
      return await this.call({ type: 'again', of: scene.id, rgba: data.buffer, w, h, aim: scene.aim }, [data.buffer]);
    } catch (e) { console.warn('second look:', e.message); return null; }
  }

  shrink(src, sw, sh, edge) { const c = toCanvas(src, sw, sh, edge, { reads: true }); return c.getContext('2d').getImageData(0, 0, c.width, c.height); }

  /**
   * Read a picture (canvas, image, video) of sw x sh pixels.
   * live: quick version for the viewfinder. aim: { x, y }, light this as well.
   */
  async read(src, sw, sh, { live = false, aim = null } = {}) {
    if (!this.worker) this.load();
    const c = toCanvas(src, sw, sh, live ? LIVE_EDGE : EDGE, { reads: true }), { width: w, height: h } = c;      // before any waiting: the editor may empty this preview meanwhile
    if (this.worker && await Promise.race([this.up, sleep(1500).then(() => false)])) {
      const { data } = c.getContext('2d').getImageData(0, 0, w, h);
      try { return { ...await this.call({ type: 'read', rgba: data.buffer, w, h, live, aim }, [data.buffer]), aim }; }
      catch (e) { if (this.worker) throw e; }
    }
    const { analyse } = await import('./scene.js'), s = toCanvas(c, w, h, 320, { reads: true });      // no worker, or not yet: here, without people
    return analyse(s.getContext('2d').getImageData(0, 0, s.width, s.height).data, s.width, s.height, { aim });
  }
}
