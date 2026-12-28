// Live camera: every viewfinder frame runs through the same pipeline as the
// final photo, so what you frame is what you get.
import { cropFor } from './engine.js';
import { LOOKS, lookById, lookParams } from './looks.js';
import { Roll } from './roll.js';
import { $, sleep, toast, pref, setPref, nextFileName, encode, drawDateStamp, toCanvas, fitFrame, previewSize, isTouch } from './util.js';

// 35mm-equivalent stops on the G7 X zoom ring, as digital crops of a ~24mm phone lens.
const ZOOMS = [{ mm: 24, z: 1 }, { mm: 35, z: 35 / 24 }, { mm: 50, z: 50 / 24 }, { mm: 85, z: 85 / 24 }];
const MIN_EDGE = 1600;   // smallest long edge a saved photo may have
const READ_GAP = 90;     // ms between readings of the viewfinder picture
const ASPECTS = [{ label: '4:3', r: 4 / 3 }, { label: '3:2', r: 3 / 2 }, { label: '16:9', r: 16 / 9 }, { label: '1:1', r: 1 }];

export class CameraView {
  constructor(app) {
    this.app = app;
    this.engine = app.engine;
    this.video = $('#camVideo');
    this.canvas = $('#camCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.stage = $('#camStage');
    this.frame = $('#camFrame');
    this.af = $('#camAf');

    this.facing = pref('facing', 'environment');
    this.lookId = lookById(pref('camLook', 'g7x')).id;
    this.flashOn = pref('camFlash', true);
    this.stamp = pref('stamp', false);
    this.aspect = ASPECTS.find((a) => a.label === pref('camAspect', '4:3')) || ASPECTS[0];
    this.zoom = ZOOMS[0];
    this.aim = null;         // tapped: light this as well as the people
    this.scene = null;       // what the reader knows about the current picture
    this.active = false;
    this.busy = false;
    this.turn = 0;           // goes up when the camera is switched off: whatever was being opened is out of date
    this.grabbing = null;    // the camera stays on until the shot that is being taken is in
    this.frameAspect = 3 / 4;
    this.reviewUntil = 0;

    for (const l of LOOKS) {
      const b = document.createElement('button');
      b.textContent = l.name; b.dataset.id = l.id; b.title = l.hint;
      b.onclick = () => this.setLook(l.id, true);
      $('#camLooks').append(b);
    }
    for (const z of ZOOMS) {
      const b = document.createElement('button');
      b.textContent = z.mm; b.setAttribute('aria-label', `${z.mm} millimetre`);
      b.onclick = () => { this.zoom = z; this.sync(); };
      b._z = z;
      $('#camZooms').append(b);
    }
    $('#camShutter').onclick = () => this.capture();
    $('#camFlip').onclick = () => this.flip();
    $('#camFlash').onclick = () => { this.flashOn = !this.flashOn; setPref('camFlash', this.flashOn); this.sync(); };
    $('#camStamp').onclick = () => { this.stamp = !this.stamp; setPref('stamp', this.stamp); this.sync(); };
    $('#camAspect').onclick = () => {
      this.aspect = ASPECTS[(ASPECTS.indexOf(this.aspect) + 1) % ASPECTS.length];
      setPref('camAspect', this.aspect.label); this.sync();
    };
    // Browsers only hand out a video frame; the phone's own camera app takes the
    // full-resolution photo, which then opens in Convert with the same look.
    const native = $('#camNative');
    $('#camHq').hidden = !isTouch();
    $('#camHq').onclick = () => { native.setAttribute('capture', this.facing); native.click(); };
    native.onchange = () => {
      const files = [...native.files]; native.value = '';
      if (!files.length) return;
      app.views.convert.setLook(this.lookId, true);
      app.show('convert');
      app.views.convert.addFiles(files);
    };
    $('#camThumb').onclick = () => app.show('roll');
    $('#camRetry').onclick = () => this.start();
    $('#camToConvert').onclick = () => app.show('convert');
    this.frame.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = this.frame.getBoundingClientRect();
      const at = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
      const again = this.aim && Math.hypot(at.x - this.aim.x, at.y - this.aim.y) < 0.08;
      this.aim = again ? null : at;
      this.placeAf(at);
    });
    addEventListener('resize', () => this.layout());
    addEventListener('keydown', (e) => {
      if (this.active && (e.code === 'Space' || e.code === 'Enter') && !e.target.closest('button, input')) { e.preventDefault(); this.capture(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (!this.shown) return;
      if (document.hidden) this.leave(); else this.start();
    });
    this.setLook(this.lookId);
  }

  setLook(id, announce) {
    this.lookId = id;
    setPref('camLook', id);
    this.look = lookParams(id);
    if (announce) {
      // Picking a look also picks its usual flash setting, like turning the mode dial.
      this.flashOn = this.look.flash > 0;
      setPref('camFlash', this.flashOn);
      toast(lookById(id).hint, 1600);
    }
    this.sync();
  }

  // The look with the flash switch applied. No flash: the background is not
  // under-exposed either.
  get params() {
    if (!this.flashOn) return { ...this.look, flash: 0, drop: 0 };
    return this.look.flash > 0 ? this.look : { ...this.look, flash: 1, drop: 1 };
  }

  // The tapped point in fractions of the unmirrored, uncropped picture.
  aimIn(crop, { aim, mirror } = this) {
    if (!aim) return null;
    const x = mirror ? 1 - aim.x : aim.x;
    return { x: crop.x + x * crop.w, y: crop.y + aim.y * crop.h };
  }

  sync() {
    for (const b of $('#camLooks').children) b.setAttribute('aria-pressed', b.dataset.id === this.lookId);
    for (const b of $('#camZooms').children) b.setAttribute('aria-pressed', b._z === this.zoom);
    const flash = $('#camFlash');
    flash.setAttribute('aria-pressed', this.flashOn);
    flash.lastElementChild.textContent = this.flashOn ? 'ON' : 'OFF';
    $('#camStamp').setAttribute('aria-pressed', this.stamp);
    $('#camAspect').firstElementChild.textContent = this.aspect.label;
    $('#camAspect').setAttribute('aria-label', 'Aspect ratio ' + this.aspect.label);
    $('#camFocal').textContent = this.zoom.mm + 'mm';
    $('#camLookName').textContent = lookById(this.lookId).name.toUpperCase();
  }

  setShots(n) {
    $('#camShots').textContent = `[${String(Math.max(0, 9999 - n)).padStart(5, ' ')}]`;
  }

  setThumb(url) {
    const t = $('#camThumb');
    t.style.backgroundImage = url ? `url(${url})` : '';
    t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop');
  }

  placeAf(at = { x: 0.5, y: 0.42 }) {
    this.af.style.left = at.x * 100 + '%';
    this.af.style.top = at.y * 100 + '%';
    this.af.classList.remove('idle');
    this.af.classList.add('lock');
    clearTimeout(this.afTimer);
    this.afTimer = setTimeout(() => { this.af.classList.remove('lock'); this.af.classList.add('idle'); }, 900);
  }

  layout() {
    if (!this.shown) return;
    const box = fitFrame(this.stage, this.frame, this.frameAspect);
    if (!box) return;
    const s = previewSize(box.w, box.h, 1080);
    if (this.canvas.width !== s.w || this.canvas.height !== s.h) { this.canvas.width = s.w; this.canvas.height = s.h; }
  }

  notice(title, text, retry = true) {
    $('#camNoticeTitle').textContent = title;
    $('#camNoticeText').textContent = text;
    $('#camRetry').hidden = !retry;
    $('#camNotice').hidden = false;
  }

  async show() {
    this.shown = true;
    this.stamp = pref('stamp', this.stamp); this.sync();      // Convert has the same switch
    this.layout();
    await this.start();
  }

  hide() { this.shown = false; this.leave(); }

  // Out of sight: switch the camera off, but let a shot finish first.
  async leave() {
    await this.grabbing?.catch(() => {});
    if (!this.shown || document.hidden) this.stop();
  }

  async start() {
    if (this.track?.readyState === 'ended') this.stop();
    if (this.starting || this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.notice('No camera here', 'This browser can\'t open a camera on this page. Open digi over https, or convert photos you already have.', false);
      return;
    }
    const turn = this.turn, wanted = () => turn === this.turn && this.shown && !document.hidden;
    this.starting = true;
    try {
      const want = (facingMode) => ({ audio: false, video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia(want(this.facing)); }
      catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      if (!wanted()) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.track = stream.getVideoTracks()[0];
      this.track.addEventListener('ended', () => {      // taken away: a call, another app, a cable
        if (this.stream !== stream) return;
        this.stop();
        this.notice('The camera stopped', 'Another app may be using it, or it was unplugged.');
      });
      this.noStill = false; this.late = 0;
      const set = this.track.getSettings?.() || {};
      // Laptop webcams report no facing mode and behave like a selfie camera.
      this.mirror = set.facingMode ? set.facingMode === 'user' : true;
      this.torch = !!this.track.getCapabilities?.().torch;
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      if (!wanted()) { if (this.stream === stream) this.stop(); return; }
      $('#camNotice').hidden = true;
      this.active = true;
      this.placeAf();
      this.loop();
    } catch (e) {
      if (!wanted()) return;
      const denied = e.name === 'NotAllowedError' || e.name === 'SecurityError';
      this.notice(denied ? 'Camera access is blocked' : 'No camera found',
        denied ? 'Allow camera access for this site in your browser settings, then try again.'
               : 'This device doesn\'t seem to have a camera available. You can still convert photos you already have.');
    } finally {
      this.starting = false;
      if (!wanted() && this.shown && !document.hidden) this.start();      // flipped, or away and back, while it was opening
    }
  }

  stop() {
    this.turn++;
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = this.track = null;
    this.scene = this.aim = null;
    this.video.srcObject = null;
  }

  async flip() {
    if (this.busy) return;
    this.facing = this.facing === 'user' ? 'environment' : 'user';
    setPref('facing', this.facing);
    this.stop();
    await this.start();
  }

  // Crop of the current source for the chosen aspect (which follows the sensor's orientation).
  cropOf(sw, sh, { aspect, zoom } = this) {
    const a = sw >= sh ? aspect.r : 1 / aspect.r;
    return { a, crop: cropFor(sw, sh, a, zoom.z) };
  }

  loop = () => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.loop);
    const v = this.video, now = performance.now();
    if (this.busy || v.readyState < 2 || !v.videoWidth || now < this.reviewUntil || now - this.drawn < 28) return;
    this.drawn = now;
    const { a, crop } = this.cropOf(v.videoWidth, v.videoHeight);
    if (Math.abs(a - this.frameAspect) > 1e-3) { this.frameAspect = a; this.layout(); }
    if (!this.canvas.width) return;
    this.readLive(crop);
    if (!this.scene) return;
    this.engine.setSource(v, v.videoWidth, v.videoHeight);
    if (this.engine.scene !== this.scene) this.engine.setScene(this.scene);
    this.engine.render({ ...this.params, seed: Math.floor(now / 70) % 997 }, this.canvas.width, this.canvas.height, { crop, mirror: this.mirror, live: true });
    this.ctx.drawImage(this.engine.canvas, 0, 0);
  };
  drawn = 0;

  // Keep looking for people and light in the viewfinder picture, one reading at a time.
  async readLive(crop) {
    if (this.reading || performance.now() < this.readAfter) return;
    this.reading = true;
    try {
      const scene = await this.app.reader.read(this.video, this.video.videoWidth, this.video.videoHeight, { live: true, aim: this.aimIn(crop) });
      if (this.active && !this.busy) this.scene = scene;
    } catch (e) { console.warn('viewfinder reading failed:', e.message); this.readAfter = performance.now() + 1000; return; }
    finally { this.reading = false; }
    this.readAfter = performance.now() + READ_GAP;
  }
  readAfter = 0;

  // Real light for the exposure: the screen for selfies, the LED for the rear camera.
  async fireLight(on) {
    if (this.mirror) {
      $('#screenFlash').classList.toggle('on', on);
      if (on) await sleep(420);          // let auto-exposure settle on the lit face
    } else if (this.torch && this.track) {
      try { await this.track.applyConstraints({ advanced: [{ torch: on }] }); if (on) await sleep(380); } catch { this.torch = false; }
    }
  }

  async grab(lit) {
    if (lit) await this.fireLight(true);
    try { return await this.grabStill(); } finally { if (lit) this.fireLight(false); }
  }

  // The sharpest still the browser will give us: a real photo where
  // ImageCapture exists (Android, iOS 18.4 and later), otherwise the current
  // video frame.
  async grabStill() {
    const v = this.video, track = this.track;
    if ('ImageCapture' in window && track && !this.noStill) {
      let late = false;
      try {
        const blob = await Promise.race([
          new ImageCapture(track).takePhoto(),
          sleep(3000).then(() => { late = true; throw new Error('timeout'); }),
        ]);
        const bmp = await createImageBitmap(blob);
        if ((bmp.width >= bmp.height) === (v.videoWidth >= v.videoHeight)) return { src: bmp, w: bmp.width, h: bmp.height };
        bmp.close();
      } catch { /* fall back to the video frame */ }
      // From now on the video, unless the camera was only slow this once or has been switched off.
      if (this.track === track && track.readyState === 'live' && (!late || ++this.late > 1)) this.noStill = true;
    }
    if (!v.videoWidth) throw new Error('the camera is off');
    return { src: toCanvas(v, v.videoWidth, v.videoHeight, Infinity), w: v.videoWidth, h: v.videoHeight };
  }

  async capture() {
    if (this.busy || !this.active || this.video.readyState < 2) return;
    this.busy = true;
    $('#camShutter').classList.add('busy');
    $('#camBusy').hidden = false;
    // As it was when the button was pressed, whatever is tapped meanwhile.
    const params = { ...this.params, seed: Math.random() * 500 }, set = { aim: this.aim, mirror: this.mirror, aspect: this.aspect, zoom: this.zoom };
    const { lookId, stamp } = this;
    let src = null;
    try {
      this.grabbing = this.grab(params.flash > 0);
      let w, h; ({ src, w, h } = await this.grabbing);
      navigator.vibrate?.(12);
      const blink = $('#camBlink');
      blink.classList.remove('go'); void blink.offsetWidth; blink.classList.add('go');

      const max = this.engine.maxSize;
      if (Math.max(w, h) > max) { const c = toCanvas(src, w, h, max); src.close?.(); src = c; w = c.width; h = c.height; }
      const { crop } = this.cropOf(w, h, set);
      // Zoom is a digital crop; keep zoomed shots at a shareable size.
      const up = Math.max(1, Math.min(MIN_EDGE, max) / Math.max(crop.w * w, crop.h * h));
      const ow = Math.max(2, Math.round(crop.w * w * up)), oh = Math.max(2, Math.round(crop.h * h * up));
      if (!(await this.app.reader.soon()) && params.flash > 0 && !this.warned) { this.warned = true; toast(this.app.reader.excuse, 5000); }
      const scene = await this.app.reader.read(src, w, h, { aim: this.aimIn(crop, set) });
      // The photo shows at once. The light of the flash takes a moment longer.
      const view = { crop, mirror: set.mirror };
      this.engine.setSource(src, w, h, scene);
      if (this.engine.render(params, this.canvas.width, this.canvas.height, view)) this.ctx.drawImage(this.engine.canvas, 0, 0);
      const photo = await this.engine.develop(src, w, h, scene, params, ow, oh, view);
      if (stamp) drawDateStamp(photo.getContext('2d'), ow, oh);

      // Image review, like the camera's LCD after a shot.
      this.ctx.drawImage(photo, 0, 0, this.canvas.width, this.canvas.height);
      this.reviewUntil = performance.now() + 650;
      const kept = await this.app.roll.add({ ...await encode(photo), name: nextFileName(), look: lookId, from: 'camera' });
      if (kept.temp) toast(Roll.warning(kept), 6000);
    } catch (e) {
      console.error(e);
      $('#screenFlash').classList.remove('on');
      toast('That shot didn\'t save. Try again.');
    } finally {
      src?.close?.();
      this.grabbing = null;
      this.busy = false;
      $('#camShutter').classList.remove('busy');
      $('#camBusy').hidden = true;
    }
  }
}
