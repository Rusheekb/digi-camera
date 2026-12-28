// Convert: restyle photos you already have. Preview runs on a downsized copy;
// saving re-renders from the full-resolution original.
import { cropFor } from './engine.js';
import { LOOKS, TOOLS, lookById, lookParams } from './looks.js';
import { Roll } from './roll.js';
import { $, toast, busy, pref, setPref, nextFileName, loadImage, toCanvas, encode, drawDateStamp, fitFrame, previewSize, canShare, share, download, isTouch } from './util.js';

const PREVIEW_EDGE = 1600;
const KEEP = 6;          // previews held in memory: phones limit the total size of all canvases
const PHOTO = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i;
const count = (n) => `${n} photo${n === 1 ? '' : 's'}`;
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
    this.recent = [];                    // items with a preview, the one used last at the end
    this.queue = Promise.resolve();      // photos are read one after the other
    this.saved = false;                  // everything in view has been saved
    this.lookId = lookById(pref('edLook', 'g7x')).id;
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
    range.oninput = () => { this.params[this.tool.key] = Number(range.value); this.sync(false); this.edited(); };
    $('#edReset').onclick = () => { this.params[this.tool.key] = lookParams(this.lookId)[this.tool.key]; this.sync(); this.edited(); };
    $('#edAspect').onclick = () => { this.crop = CROPS[(CROPS.indexOf(this.crop) + 1) % CROPS.length]; this.sync(); this.layout(); this.edited(); };
    $('#edStamp').onclick = () => { this.stamp = !this.stamp; setPref('stamp', this.stamp); this.sync(); this.edited(); };
    $('#edSave').onclick = () => this.save();

    // Hold to compare with the original.
    const cmp = $('#edCompare');
    const hold = (on) => { this.comparing = on; this.renderSoon(); };
    cmp.addEventListener('pointerdown', (e) => { cmp.setPointerCapture(e.pointerId); hold(true); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cmp.addEventListener(ev, () => hold(false));
    cmp.addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Enter') hold(true); });
    cmp.addEventListener('keyup', () => hold(false));
    cmp.addEventListener('contextmenu', (e) => e.preventDefault());

    // People are lit automatically. Tap anything else (a pet, a drink) to light
    // it as well; tap it again to undo.
    this.frame.addEventListener('pointerdown', (e) => {
      const it = this.item;
      if (!it || e.target.closest('button')) return;
      const r = this.frame.getBoundingClientRect(), c = this.cropFor(it);
      const at = { x: c.x + ((e.clientX - r.left) / r.width) * c.w, y: c.y + ((e.clientY - r.top) / r.height) * c.h };
      const again = it.aim && Math.hypot(at.x - it.aim.x, at.y - it.aim.y) < 0.08;
      it.aim = again ? null : at;
      this.placeAf(at);
      this.edited();
      this.read(it);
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

  show() {
    this.shown = true;
    this.stamp = pref('stamp', this.stamp); this.sync();      // Camera has the same switch
    this.layout();
    this.renderSoon();
  }

  hide() { this.shown = false; }

  // What is on screen is no longer what was saved.
  edited() { this.saved = false; this.renderSoon(); }

  async addFiles(files) {
    if (this.saving) { toast('Still saving. Add these when it is done.'); return; }
    const other = files.length;
    files = files.filter((f) => f.type.startsWith('image/') || PHOTO.test(f.name));
    if (!files.length) { if (other) toast('Those aren\'t photos this app can open.'); return; }
    busy(files.length > 1 ? `Loading ${files.length} photos…` : 'Loading…');
    const failed = [], added = [];
    for (const file of files) {
      try {
        const img = await loadImage(file), w = img.naturalWidth, h = img.naturalHeight, preview = toCanvas(img, w, h, PREVIEW_EDGE);
        const it = { file, w, h, preview, aim: null, scene: null, thumb: toCanvas(preview, preview.width, preview.height, 120).toDataURL('image/jpeg', 0.7) };
        added.push(it);
        if (added.length > KEEP) this.drop(it);
      } catch { failed.push(file.name); }
    }
    if (added.length) {
      if (this.saved) { for (const it of this.recent) this.drop(it); this.recent = []; this.items = []; }   // a new batch
      this.saved = false;
    }
    const first = this.items.length;
    this.items.push(...added);
    busy(null);
    if (failed.length) {
      toast(failed.every((name) => /\.hei[cf]$/i.test(name)) ? 'This browser can\'t open HEIC photos. Use Safari, or export them as JPEG first.'
        : failed.length === files.length ? 'Those files couldn\'t be opened as images.' : `${count(failed.length)} couldn't be opened.`, 4000);
    }
    if (this.items.length > first) {
      $('#edEmpty').hidden = true;
      $('#editor').hidden = false;
      this.buildStrip();
      this.select(first);
      for (const it of added) {
        if (it.preview) this.keep(it);
        // Unless it has been opened meanwhile. (Not "ready" here: readAgain() makes that one wait for this queue.)
        if (!it.turn) it.ready = this.queue = this.queue.then(() => (it.turn ? it.reading : this.read(it)));
      }
      this.ahead(added);
    }
  }

  // When all of them have been read: the second look at those that will be opened next.
  async ahead(items) {
    const last = this.queue, { reader } = this.app; await last;
    for (const it of items) {
      if (this.queue !== last || this.saving) return;      // there is something better to do
      if (it.preview && it.scene && it.scene.second === undefined && reader.more === 1) await (it.scene.second = reader.second(it.preview, it.preview.width, it.preview.height, it.scene));
    }
  }

  // Previews of photos that have not been looked at for a while are dropped, and
  // made again from the file when they are needed.
  async previewOf(it) {
    if (!it.preview) {
      it.making ||= loadImage(it.file).then((img) => { it.preview = toCanvas(img, it.w, it.h, PREVIEW_EDGE); }).finally(() => { it.making = null; });
      await it.making;
    }
    this.keep(it);
    return it.preview;
  }

  keep(it) {
    this.recent = [...this.recent.filter((x) => x !== it), it];
    while (this.recent.length > KEEP) this.drop(this.recent.splice(this.recent[0] === this.item ? 1 : 0, 1)[0]);
  }

  drop(it) {
    if (it.preview) it.preview.width = it.preview.height = 0;      // frees the memory now, not some time later
    it.preview = null;
    if (it.scene) it.scene.calm = it.scene.second = undefined;      // as large as a preview, and made again when they are needed
  }

  // Find the people and the light in a photo. The photo shows as it is until
  // then. Tapped again meanwhile: once more afterwards, for the last tap only.
  read(it) {
    it.turn = (it.turn || 0) + 1;
    it.ready = it.reading ||= (async () => {
      try {
        for (let turn = 0; turn !== it.turn;) {
          turn = it.turn;
          const found = await this.app.reader.soon(), p = await this.previewOf(it);
          const scene = await this.app.reader.read(p, p.width, p.height, { aim: it.aim });
          if (turn !== it.turn) continue;
          it.scene = scene; it.failed = false;
          if (!found && !this.warned) { this.warned = true; toast(this.app.reader.excuse, 5000); }
        }
      } catch (e) {
        console.error(e);
        it.failed = !it.scene;
        if (it === this.item) toast('That photo couldn\'t be read. Try adding it again.');
      } finally { it.reading = null; }
      if (it === this.item) this.renderSoon();
    })();
    return it.ready;
  }

  // The people finder came late: read the photos again that were read without it.
  readAgain() {
    for (const it of [this.item, ...this.items]) if (it?.scene && !it.scene.people && !it.late) {
      it.late = true;
      it.ready = this.queue = this.queue.then(() => this.read(it)).finally(() => { it.late = false; });
    }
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
    if (this.item.preview) this.keep(this.item);
    if (!this.item.turn) this.read(this.item);      // ahead of the others in the queue
    [...$('#edStrip').children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    this.layout();
    this.renderSoon();
  }

  setLook(id, quiet) {
    this.lookId = id;
    setPref('edLook', id);
    this.params = lookParams(id);
    if (!quiet) { toast(lookById(id).hint, 1600); this.saved = false; }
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

  // Small label on the picture: what it is showing.
  badge() {
    const it = this.item, reader = this.app.reader;
    let text = '';
    if (this.comparing) text = 'ORIGINAL';
    else if (it?.failed) text = 'COULDN\'T READ THIS PHOTO';
    else if (it && !it.scene) text = reader.state === 'loading' ? `GETTING READY ${Math.round(reader.progress * 100)}%` : 'READING THE LIGHT…';
    else if (it && this.settling && !it.scene.calm) text = reader.more < 1 && it.scene.people ? `SETTING THE LIGHT ${Math.round(reader.more * 100)}%` : 'SETTING THE LIGHT…';
    else if (it && !it.scene.hasPerson && !it.scene.second?.hasPerson) text = 'NO PERSON: TAP TO AIM THE FLASH';
    const el = $('#edBadge');
    el.textContent = text;
    el.hidden = !text;
  }

  cropFor(it) { return cropFor(it.w, it.h, this.crop.a(it.w >= it.h), 1); }

  placeAf(at) {
    const c = this.cropFor(this.item);
    this.af.style.left = ((at.x - c.x) / c.w) * 100 + '%';
    this.af.style.top = ((at.y - c.y) / c.h) * 100 + '%';
    this.af.classList.remove('idle');
    this.af.classList.add('lock');
    clearTimeout(this.afTimer);
    this.afTimer = setTimeout(() => { this.af.classList.remove('lock'); this.af.classList.add('idle'); }, 900);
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
    this.badge();
    const crop = this.cropFor(it), { width: W, height: H } = this.canvas, p = it.preview;
    if (!p) { this.previewOf(it).then(() => this.renderSoon(), () => {}); return; }
    if (!it.scene || this.comparing) {
      this.ctx.drawImage(p, crop.x * p.width, crop.y * p.height, crop.w * p.width, crop.h * p.height, 0, 0, W, H);
      return;
    }
    if (this.engine.source !== p || this.engine.scene !== it.scene) this.engine.setSource(p, p.width, p.height, it.scene);
    if (!this.engine.render({ ...this.params, seed: 7 }, W, H, { crop })) return;      // no GPU at the moment: again when it is back
    this.ctx.drawImage(this.engine.canvas, 0, 0);
    if (this.stamp) drawDateStamp(this.ctx, W, H);
    this.settle(it, p);
  }

  // The last touch for a new setting takes a moment: it comes when it is ready, one at a time.
  async settle(it, p) {
    if (this.settling) { this.next = true; return; }
    this.settling = true; this.next = false; this.badge();
    const { scene } = it; let done = false;
    try { done = await this.engine.settle(p, p.width, p.height, scene, this.params); } catch (e) { console.warn('settle:', e.message); }
    if (!it.preview) scene.calm = scene.second = undefined;      // dropped meanwhile
    this.settling = false; this.badge();
    if (done || this.next) this.renderSoon();
  }

  // Full-resolution version of one item, as files.
  async develop(it) {
    if (!it.scene && !it.reading) this.read(it);
    await it.ready;
    if (!it.scene) throw new Error('photo was not read');
    const full = toCanvas(await loadImage(it.file), it.w, it.h, this.engine.maxSize), crop = this.cropFor(it);
    const ow = Math.max(2, Math.round(crop.w * full.width)), oh = Math.max(2, Math.round(crop.h * full.height));
    try {
      const photo = await this.engine.develop(full, full.width, full.height, it.scene, { ...this.params, seed: Math.random() * 500 }, ow, oh, { crop });
      if (this.stamp) drawDateStamp(photo.getContext('2d'), ow, oh);
      return await encode(photo);
    } finally { full.width = full.height = 0; if (!it.preview) it.scene.calm = it.scene.second = undefined; }      // release the big canvas promptly
  }

  async save() {
    if (!this.items.length || this.saving) return;
    this.saving = true;
    // After a save in which something went wrong, only what is missing is saved again.
    const list = [...this.items], many = list.length > 1, retry = this.missed, kept = []; let failed = 0;
    const settings = (it) => JSON.stringify([this.lookId, this.params, this.crop.label, this.stamp, it.aim]);
    for (const [i, it] of list.entries()) {
      const now = settings(it);
      if (retry && it.savedAs === now) continue;
      busy(many ? `Developing ${i + 1} of ${list.length}…` : 'Developing…');
      await new Promise((r) => setTimeout(r, 30));   // let the overlay paint
      try {
        kept.push(await this.app.roll.add({ ...await this.develop(it), name: nextFileName(), look: this.lookId, from: 'convert' }));
        it.savedAs = now;
      } catch (e) { console.error(e); failed++; }
    }
    busy(null);
    this.saving = false;
    this.missed = failed > 0;
    this.saved = !failed;
    this.renderSoon();
    const rest = failed ? ` ${count(failed)} couldn't be developed: tap Save to try again.` : '';
    if (!kept.length) { toast(failed > 1 ? rest.trim() : 'Something went wrong while developing. Try again.', 4000); return; }

    // Hand the files to the device. Phones go through the share sheet (that is
    // where "Save Image" lives); desktops get ordinary downloads.
    const lost = kept.find((p) => p.temp);
    if (isTouch() && canShare(kept[0].blob, kept[0].name)) {
      if (many) {
        toast((lost ? Roll.warning(lost, true) : `${count(kept.length)} ${kept.length === 1 ? 'is' : 'are'} in your Roll. Open one to save or share it.`) + rest, lost || failed ? 6000 : 3600);
        this.app.show('roll');
        return;
      }
      if (!(await share(kept[0].blob, kept[0].name))) this.app.roll.open(kept[0], lost ? Roll.warning(lost) : 'Saved to your Roll. Tap Share to add it to your photo library.');
      else toast(lost ? 'Shared. It is not kept in your Roll: the browser didn\'t store it.' : 'Saved to your Roll');
    } else {
      kept.forEach((p, i) => setTimeout(() => download(p.blob, p.name), i * 350));
      const what = many ? `${count(kept.length)} saved` : `${kept[0].name} saved`;
      toast(what + (lost ? ', but not kept in your Roll: the browser didn\'t store ' + (many ? 'them.' : 'it.') : ' and added to your Roll.') + rest, lost || failed ? 6000 : 2400);
    }
  }
}
