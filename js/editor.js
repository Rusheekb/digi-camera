// Convert: restyle photos you already have. Preview runs on a downsized copy;
// saving re-renders from the full-resolution original.
import { cropFor } from './engine.js';
import { LOOKS, TOOLS, lookById, lookParams } from './looks.js';
import { $, toast, busy, pref, setPref, nextFileName, loadImage, toCanvas, finishPhoto, drawDateStamp, fitFrame, previewSize, canShare, share, download, isTouch } from './util.js';

const PREVIEW_EDGE = 1600;
const CROPS = [
  { label: 'Original', a: () => null },
  { label: '4:3', a: (land) => (land ? 4 / 3 : 3 / 4) },
  { label: '1:1', a: () => 1 },
  { label: '4:5', a: () => 4 / 5 },
  { label: '9:16', a: () => 9 / 16 },
];

export class EditorView {
  constructor(app) {
    this.app = app;
    this.engine = app.engine;
    this.canvas = $('#edCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.stage = $('#edStage');
    this.frame = $('#edFrame');
    this.af = $('#edAf');
    this.items = [];
    this.index = -1;
    this.lookId = lookById(pref('edLook', 'flash')).id;
    this.params = lookParams(this.lookId);
    this.tool = TOOLS[0];
    this.crop = CROPS[0];
    this.stamp = pref('stamp', false);
    this.comparing = false;

    const file = $('#edFile');
    $('#edPick').onclick = () => file.click();
    $('#edAdd').onclick = () => file.click();
    file.onchange = () => { this.addFiles([...file.files]); file.value = ''; };

    for (const l of LOOKS) {
      const b = document.createElement('button');
      b.textContent = l.name; b.dataset.id = l.id; b.title = l.hint;
      b.onclick = () => this.setLook(l.id);
      $('#edLooks').append(b);
    }
    for (const t of TOOLS) {
      const b = document.createElement('button');
      b.append(document.createElement('b'), Object.assign(document.createElement('span'), { textContent: t.label }));
      b._t = t;
      b.onclick = () => { this.tool = t; this.sync(); };
      $('#edTools').append(b);
    }
    const range = $('#edRange');
    range.oninput = () => { this.params[this.tool.key] = Number(range.value); this.sync(false); this.renderSoon(); };
    $('#edReset').onclick = () => { this.params[this.tool.key] = lookParams(this.lookId)[this.tool.key]; this.sync(); this.renderSoon(); };
    $('#edAspect').onclick = () => { this.crop = CROPS[(CROPS.indexOf(this.crop) + 1) % CROPS.length]; this.sync(); this.layout(); this.renderSoon(); };
    $('#edStamp').onclick = () => { this.stamp = !this.stamp; setPref('stamp', this.stamp); this.sync(); this.renderSoon(); };
    $('#edSave').onclick = () => this.save();

    // Hold to compare with the original.
    const cmp = $('#edCompare');
    const hold = (on) => { this.comparing = on; $('#edBadge').hidden = !on; this.renderSoon(); };
    cmp.addEventListener('pointerdown', (e) => { cmp.setPointerCapture(e.pointerId); hold(true); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cmp.addEventListener(ev, () => hold(false));
    cmp.addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Enter') hold(true); });
    cmp.addEventListener('keyup', () => hold(false));
    cmp.addEventListener('contextmenu', (e) => e.preventDefault());

    // Tap the subject to aim the flash.
    this.frame.addEventListener('pointerdown', (e) => {
      const it = this.item;
      if (!it || e.target.closest('button')) return;
      const r = this.frame.getBoundingClientRect(), c = this.cropFor(it);
      it.fx = c.x + ((e.clientX - r.left) / r.width) * c.w;
      it.fy = c.y + ((e.clientY - r.top) / r.height) * c.h;
      this.placeAf(true);
      this.renderSoon();
    });

    addEventListener('resize', () => { this.layout(); this.renderSoon(); });
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => {
      e.preventDefault();
      const files = [...(e.dataTransfer?.files || [])];
      if (files.length) { app.show('convert'); this.addFiles(files); }
    });
    addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { app.show('convert'); this.addFiles(files); }
    });
    this.sync();
  }

  get item() { return this.items[this.index]; }

  show() { this.shown = true; this.layout(); this.renderSoon(); }
  hide() { this.shown = false; }

  async addFiles(files) {
    files = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i.test(f.name));
    if (!files.length) return;
    busy(files.length > 1 ? `Loading ${files.length} photos…` : 'Loading…');
    let failed = 0;
    const first = this.items.length;
    for (const f of files) {
      try {
        const img = await loadImage(f);
        const w = img.naturalWidth, h = img.naturalHeight;
        const preview = toCanvas(img, w, h, PREVIEW_EDGE);
        const item = { img, w, h, preview, fx: 0.5, fy: 0.42, thumb: toCanvas(preview, preview.width, preview.height, 120).toDataURL('image/jpeg', 0.7) };
        this.items.push(item);
        this.findFace(item);
      } catch { failed++; }
    }
    busy(null);
    if (failed) toast(failed === files.length ? 'Those files couldn\'t be opened as images.' : `${failed} file${failed > 1 ? 's' : ''} couldn't be opened.`);
    if (this.items.length > first) {
      $('#edEmpty').hidden = true;
      $('#editor').hidden = false;
      this.buildStrip();
      this.select(first);
    }
  }

  // Aim the flash at the largest face when the browser can find one.
  async findFace(item) {
    if (!('FaceDetector' in window)) return;
    try {
      const faces = await new FaceDetector({ fastMode: true }).detect(item.preview);
      if (!faces.length) return;
      const f = faces.reduce((a, b) => (a.boundingBox.width * a.boundingBox.height > b.boundingBox.width * b.boundingBox.height ? a : b)).boundingBox;
      item.fx = (f.x + f.width / 2) / item.preview.width;
      item.fy = (f.y + f.height / 2) / item.preview.height;
      if (item === this.item) { this.placeAf(); this.renderSoon(); }
    } catch { /* detector unavailable */ }
  }

  buildStrip() {
    const strip = $('#edStrip');
    strip.hidden = this.items.length < 2;
    strip.replaceChildren(...this.items.map((it, i) => {
      const b = document.createElement('button');
      b.style.backgroundImage = `url(${it.thumb})`;
      b.setAttribute('aria-label', `Photo ${i + 1}`);
      b.onclick = () => this.select(i);
      return b;
    }));
    $('#edSave').textContent = this.items.length > 1 ? `Save all (${this.items.length})` : 'Save';
  }

  select(i) {
    this.index = i;
    this.app.sourceOwner = null;
    [...$('#edStrip').children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    this.layout();
    this.placeAf();
    this.renderSoon();
  }

  setLook(id) {
    this.lookId = id;
    setPref('edLook', id);
    this.params = lookParams(id);
    toast(lookById(id).hint, 1600);
    this.sync();
    this.renderSoon();
  }

  sync(moveRange = true) {
    for (const b of $('#edLooks').children) b.setAttribute('aria-pressed', b.dataset.id === this.lookId);
    for (const b of $('#edTools').children) {
      b.setAttribute('aria-pressed', b._t === this.tool);
      b.firstElementChild.textContent = b._t.fmt(this.params[b._t.key]);
    }
    const r = $('#edRange'), t = this.tool;
    if (moveRange) { r.min = t.min; r.max = t.max; r.step = (t.max - t.min) / 200; r.value = this.params[t.key]; }
    r.style.setProperty('--fill', ((this.params[t.key] - t.min) / (t.max - t.min)) * 100 + '%');
    r.setAttribute('aria-label', t.label);
    $('#edAspect').textContent = 'Crop: ' + this.crop.label;
    $('#edStamp').setAttribute('aria-pressed', this.stamp);
  }

  cropFor(it) { return cropFor(it.w, it.h, this.crop.a(it.w >= it.h), 1); }

  // Engine parameters for an item: flash point converted from photo to crop space.
  paramsFor(it, crop) {
    return { ...this.params, flashX: (it.fx - crop.x) / crop.w, flashY: (it.fy - crop.y) / crop.h };
  }

  placeAf(pulse) {
    const it = this.item;
    if (!it) return;
    const c = this.cropFor(it);
    this.af.style.left = ((it.fx - c.x) / c.w) * 100 + '%';
    this.af.style.top = ((it.fy - c.y) / c.h) * 100 + '%';
    this.af.classList.remove('idle');
    if (pulse) this.af.classList.add('lock');
    clearTimeout(this.afTimer);
    this.afTimer = setTimeout(() => { this.af.classList.remove('lock'); this.af.classList.add('idle'); }, 1100);
  }

  layout() {
    const it = this.item;
    if (!this.shown || !it) return;
    const c = this.cropFor(it);
    const box = fitFrame(this.stage, this.frame, c.pw / c.ph);
    if (!box) return;
    const s = previewSize(box.w, box.h, 1400);
    this.canvas.width = s.w; this.canvas.height = s.h;
  }

  renderSoon() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.render(); });
  }

  render() {
    const it = this.item;
    if (!this.shown || !it || !this.canvas.width) return;
    if (this.app.sourceOwner !== it) { this.engine.setSource(it.preview, { mip: true }); this.app.sourceOwner = it; }
    const crop = this.cropFor(it);
    const p = this.paramsFor(it, crop);
    if (this.comparing) p.strength = 0;
    this.engine.render({ ...p, seed: 7 }, this.canvas.width, this.canvas.height, { crop });
    this.ctx.drawImage(this.engine.canvas, 0, 0);
    if (this.stamp && !this.comparing) drawDateStamp(this.ctx, this.canvas.width, this.canvas.height);
  }

  // Full-resolution render of one item.
  async develop(it) {
    const max = this.engine.maxSize;
    const full = toCanvas(it.img, it.w, it.h, max);
    const crop = this.cropFor(it);
    const ow = Math.max(2, Math.round(crop.w * full.width)), oh = Math.max(2, Math.round(crop.h * full.height));
    this.engine.setSource(full, { mip: false });
    this.app.sourceOwner = null;
    this.engine.render({ ...this.paramsFor(it, crop), seed: Math.random() * 500 }, ow, oh, { crop });
    full.width = full.height = 0;   // release the big canvas promptly
    return finishPhoto(this.engine.canvas, { stamp: this.stamp });
  }

  async save() {
    if (!this.items.length || this.saving) return;
    this.saving = true;
    const many = this.items.length > 1;
    const saved = [];
    try {
      for (let i = 0; i < this.items.length; i++) {
        busy(many ? `Developing ${i + 1} of ${this.items.length}…` : 'Developing…');
        await new Promise((r) => setTimeout(r, 30));   // let the overlay paint
        const out = await this.develop(this.items[i]);
        saved.push(await this.app.roll.add({ blob: out.blob, thumb: out.thumb, w: out.w, h: out.h, name: nextFileName(), look: this.lookId, from: 'convert' }));
      }
    } catch (e) {
      console.error(e);
      toast('Something went wrong while developing. Try again.');
    } finally {
      busy(null);
      this.saving = false;
      this.renderSoon();
    }
    if (!saved.length) return;

    // Hand the files to the device. Phones go through the share sheet (that is
    // where "Save Image" lives); desktops get ordinary downloads.
    if (isTouch() && canShare(saved[0].blob, saved[0].name)) {
      if (many) { toast(`${saved.length} photos are in your Roll. Open one to save or share it.`, 3600); this.app.show('roll'); return; }
      if (!(await share(saved[0].blob, saved[0].name))) this.app.roll.open(saved[0], 'Saved to your Roll. Tap Share to add it to your photo library.');
      else toast('Saved to your Roll');
    } else {
      saved.forEach((p, i) => setTimeout(() => download(p.blob, p.name), i * 350));
      toast(many ? `${saved.length} photos saved and added to your Roll` : `${saved[0].name} saved and added to your Roll`);
    }
  }
}
