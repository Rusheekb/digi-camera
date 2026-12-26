// The roll: every photo shot or converted, kept in IndexedDB on this device.
import { $, toast, canShare, share, download } from './util.js';

const DB = 'digi', STORE = 'photos';

class Store {
  constructor() { this.mem = []; this.memId = 0; this.db = null; }

  async open() {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => reject(req.error);
      });
      const gone = () => { if (this.db === db) this.db = null; };
      db.onclose = gone;
      db.onversionchange = () => { db.close(); gone(); };
      this.db = db;
    } catch { this.db = null; }   // private browsing: keep photos in memory for this visit
    return this.db;
  }

  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = t.onabort = () => reject(t.error || req?.error);
    });
  }

  // Phones close the database of a page that was in the background for a while.
  // Open it again and give it one more try.
  async use(mode, fn) {
    if (!this.db && !(await this.open())) throw new Error('no database');
    try { return await this.tx(mode, fn); } catch (e) {
      if (e?.name === 'QuotaExceededError') throw e;
      try { this.db?.close(); } catch { /* closed already */ }
      if (!(await this.open())) throw e;
      return this.tx(mode, fn);
    }
  }

  // A photo that could not be stored is kept until the page is closed. `temp`
  // says so, and why: the user has to save it elsewhere now.
  async add(photo) {
    try { photo.id = await this.use('readwrite', (s) => s.add(photo)); return photo; } catch (e) {
      console.warn('roll:', e?.message || e);
      photo.temp = e?.name === 'QuotaExceededError' ? 'full' : 'closed';
    }
    photo.id = 'm' + (++this.memId);
    this.mem.push(photo);
    return photo;
  }

  async all() {
    const saved = await this.use('readonly', (s) => s.getAll()).catch(() => []);
    return [...saved, ...this.mem].sort((a, b) => b.ts - a.ts);
  }

  async remove(id) {
    if (typeof id === 'string') this.mem = this.mem.filter((p) => p.id !== id);
    else await this.use('readwrite', (s) => s.delete(id));
  }
}

export class Roll {
  constructor(app) {
    this.app = app;
    this.store = new Store();
    this.photos = [];
    this.urls = new Map();
    this.current = null;
    $('#viewerClose').onclick = () => this.close();
    $('#viewerDelete').onclick = () => this.removeCurrent();
    $('#viewerSave').onclick = () => this.current && download(this.current.blob, this.current.name);
    $('#viewerShare').onclick = async () => { if (this.current) await share(this.current.blob, this.current.name); };
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#viewer').hidden) this.close(); });
  }

  async init() {
    await this.store.open();
    this.photos = await this.store.all();
    this.changed();
  }

  thumbUrl(p) {
    if (!this.urls.has(p.id)) this.urls.set(p.id, URL.createObjectURL(p.thumb));
    return this.urls.get(p.id);
  }

  async add(photo) {
    const saved = await this.store.add({ ...photo, ts: Date.now() });
    this.photos.unshift(saved);
    this.changed();
    if (!saved.temp && !this.asked) {      // ask the browser not to clear the photos when space gets tight
      this.asked = true;
      navigator.storage?.persisted?.().then((on) => on || navigator.storage.persist()).catch(() => {});
    }
    return saved;
  }

  /** What to tell the user about a photo that is only in memory. */
  static warning(photo, many = false) {
    return (photo.temp === 'full' ? 'Storage is full' : 'Not stored on this device') + (many ? ': save or share these photos now.' : ': save or share this photo now.');
  }

  changed() {
    $('#rollCount').textContent = this.photos.length ? String(this.photos.length) : '';
    this.app.onRollChange?.(this.photos);
    if ($('#view-roll').classList.contains('on')) this.render();
  }

  render() {
    const grid = $('#rollGrid');
    $('#rollEmpty').hidden = this.photos.length > 0;
    grid.replaceChildren(...this.photos.map((p) => {
      const b = document.createElement('button');
      b.style.backgroundImage = `url(${this.thumbUrl(p)})`;
      b.setAttribute('aria-label', `Open ${p.name}` + (p.temp ? ', not stored' : ''));
      b.classList.toggle('temp', !!p.temp);
      b.onclick = () => this.open(p);
      return b;
    }));
  }

  open(p, hint) {
    if (!this.current) this.back = document.activeElement;
    this.current = p;
    if (this.fullUrl) URL.revokeObjectURL(this.fullUrl);
    this.fullUrl = URL.createObjectURL(p.blob);
    $('#viewerImg').src = this.fullUrl;
    $('#viewerInfo').textContent = `${p.name}  ${p.w}×${p.h}  ${p.temp ? 'NOT STORED' : (p.look || '').toUpperCase()}`;
    $('#viewerShare').hidden = !canShare(p.blob, p.name);
    $('#viewer').hidden = false;
    $('#app').inert = true;      // keyboard and screen reader stay in the viewer
    $('#viewerClose').focus({ preventScroll: true });
    if (hint) toast(hint, 3200);
  }

  close() {
    $('#viewer').hidden = true;
    $('#app').inert = false;
    $('#viewerImg').removeAttribute('src');
    if (this.fullUrl) { URL.revokeObjectURL(this.fullUrl); this.fullUrl = null; }
    this.current = null;
    if (this.back?.isConnected) this.back.focus({ preventScroll: true });
    this.back = null;
  }

  async removeCurrent() {
    const p = this.current;
    if (!p || !confirm(`Delete ${p.name}? This can't be undone.`)) return;
    await this.store.remove(p.id);
    this.photos = this.photos.filter((x) => x !== p);
    const url = this.urls.get(p.id);
    if (url) { URL.revokeObjectURL(url); this.urls.delete(p.id); }
    this.close();
    this.changed();
  }
}
