// Live camera: every viewfinder frame runs through the same pipeline as the
// final photo, so what you frame is what you get.
import { cropFor } from './engine.js';
import { LOOKS, lookById, lookParams } from './looks.js';
import { $, sleep, toast, pref, setPref, nextFileName, finishPhoto, toCanvas, fitFrame, previewSize } from './util.js';

// 35mm-equivalent stops on the G7 X zoom ring, as digital crops of a ~24mm phone lens.
const ZOOMS = [{ mm: 24, z: 1 }, { mm: 35, z: 35 / 24 }, { mm: 50, z: 50 / 24 }, { mm: 85, z: 85 / 24 }];
const MIN_EDGE = 1600;   // smallest long edge a saved photo may have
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
    this.lookId = lookById(pref('camLook', 'flash')).id;
    this.flashOn = pref('camFlash', true);
    this.stamp = pref('stamp', false);
    this.aspect = ASPECTS.find((a) => a.label === pref('camAspect', '4:3')) || ASPECTS[0];
    this.zoom = ZOOMS[0];
    this.focus = { x: 0.5, y: 0.42 };
    this.active = false;
    this.busy = false;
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
    $('#camThumb').onclick = () => app.show('roll');
    $('#camRetry').onclick = () => this.start();
    $('#camToConvert').onclick = () => app.show('convert');
    this.frame.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = this.frame.getBoundingClientRect();
      this.focus = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
      this.placeAf(true);
    });
    addEventListener('resize', () => this.layout());
    addEventListener('keydown', (e) => {
      if (this.active && (e.code === 'Space' || e.code === 'Enter') && !e.target.closest('button, input')) { e.preventDefault(); this.capture(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (!this.shown) return;
      if (document.hidden) this.stop(); else this.start();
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

  // Current render parameters: the look, the flash switch and the focus point.
  get params() {
    const p = { ...this.look };
    p.flash = this.flashOn ? (this.look.flash || 0.8) : 0;
    p.flashX = this.focus.x; p.flashY = this.focus.y;
    return p;
  }

  sync() {
    for (const b of $('#camLooks').children) b.setAttribute('aria-pressed', b.dataset.id === this.lookId);
    for (const b of $('#camZooms').children) b.setAttribute('aria-pressed', b._z === this.zoom);
    const flash = $('#camFlash');
    flash.setAttribute('aria-pressed', this.flashOn);
    flash.lastElementChild.textContent = this.flashOn ? 'ON' : 'OFF';
    $('#camStamp').setAttribute('aria-pressed', this.stamp);
    $('#camAspect').firstElementChild.textContent = this.aspect.label;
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

  placeAf(pulse) {
    this.af.style.left = this.focus.x * 100 + '%';
    this.af.style.top = this.focus.y * 100 + '%';
    if (pulse) {
      this.af.classList.add('lock');
      clearTimeout(this.afTimer);
      this.afTimer = setTimeout(() => this.af.classList.remove('lock'), 500);
    }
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

  async show() { this.shown = true; this.layout(); await this.start(); }
  hide() { this.shown = false; this.stop(); }

  async start() {
    if (this.starting || this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.notice('No camera here', 'This browser can\'t open a camera on this page. Open digi over https, or convert photos you already have.', false);
      return;
    }
    this.starting = true;
    try {
      const want = (facingMode) => ({ audio: false, video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia(want(this.facing)); }
      catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      if (!this.shown) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.track = stream.getVideoTracks()[0];
      const set = this.track.getSettings?.() || {};
      // Laptop webcams report no facing mode and behave like a selfie camera.
      this.mirror = set.facingMode ? set.facingMode === 'user' : true;
      this.torch = !!this.track.getCapabilities?.().torch;
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      $('#camNotice').hidden = true;
      this.active = true;
      this.placeAf();
      this.loop();
    } catch (e) {
      const denied = e.name === 'NotAllowedError' || e.name === 'SecurityError';
      this.notice(denied ? 'Camera access is blocked' : 'No camera found',
        denied ? 'Allow camera access for this site in your browser settings, then try again.'
               : 'This device doesn\'t seem to have a camera available. You can still convert photos you already have.');
    } finally { this.starting = false; }
  }

  stop() {
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = this.track = null;
    this.video.srcObject = null;
  }

  async flip() {
    this.facing = this.facing === 'user' ? 'environment' : 'user';
    setPref('facing', this.facing);
    this.stop();
    await this.start();
  }

  // Crop of the current source for the chosen aspect (which follows the sensor's orientation).
  cropOf(sw, sh) {
    const a = sw >= sh ? this.aspect.r : 1 / this.aspect.r;
    return { a, crop: cropFor(sw, sh, a, this.zoom.z) };
  }

  loop = () => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.loop);
    const v = this.video;
    if (this.busy || v.readyState < 2 || !v.videoWidth || performance.now() < this.reviewUntil) return;
    const { a, crop } = this.cropOf(v.videoWidth, v.videoHeight);
    if (Math.abs(a - this.frameAspect) > 1e-3) { this.frameAspect = a; this.layout(); }
    if (!this.canvas.width) return;
    this.engine.setSource(v);
    this.app.sourceOwner = this;
    this.engine.render({ ...this.params, seed: Math.floor(performance.now() / 70) % 997 }, this.canvas.width, this.canvas.height, { crop, mirror: this.mirror });
    this.ctx.drawImage(this.engine.canvas, 0, 0);
  };

  // Real light for the exposure: the screen for selfies, the LED for the rear camera.
  async fireLight(on) {
    if (this.mirror) {
      $('#screenFlash').classList.toggle('on', on);
      if (on) await sleep(420);          // let auto-exposure settle on the lit face
    } else if (this.torch) {
      try { await this.track.applyConstraints({ advanced: [{ torch: on }] }); if (on) await sleep(380); } catch { this.torch = false; }
    }
  }

  // The sharpest still the browser will give us: a real photo where
  // ImageCapture exists (Android), otherwise the current video frame.
  async grabStill() {
    const v = this.video;
    if ('ImageCapture' in window && this.track && !this.noStill) {
      try {
        const blob = await Promise.race([
          new ImageCapture(this.track).takePhoto(),
          sleep(3000).then(() => { throw new Error('timeout'); }),
        ]);
        const bmp = await createImageBitmap(blob);
        if ((bmp.width >= bmp.height) === (v.videoWidth >= v.videoHeight)) return { src: bmp, w: bmp.width, h: bmp.height };
        bmp.close();
      } catch { /* fall back to the video frame */ }
      this.noStill = true;
    }
    return { src: toCanvas(v, v.videoWidth, v.videoHeight, Infinity), w: v.videoWidth, h: v.videoHeight };
  }

  async capture() {
    if (this.busy || !this.active || this.video.readyState < 2) return;
    this.busy = true;
    $('#camShutter').classList.add('busy');
    this.af.classList.add('lock');
    const params = { ...this.params, seed: Math.random() * 500 };
    try {
      if (params.flash > 0) await this.fireLight(true);
      let { src, w, h } = await this.grabStill();
      if (params.flash > 0) this.fireLight(false);
      navigator.vibrate?.(12);
      const blink = $('#camBlink');
      blink.classList.remove('go'); void blink.offsetWidth; blink.classList.add('go');

      const max = this.engine.maxSize;
      if (Math.max(w, h) > max) { const c = toCanvas(src, w, h, max); src.close?.(); src = c; w = c.width; h = c.height; }
      const { crop } = this.cropOf(w, h);
      // Zoom is a digital crop; keep zoomed shots at a shareable size.
      const up = Math.max(1, Math.min(MIN_EDGE, max) / Math.max(crop.w * w, crop.h * h));
      const ow = Math.max(2, Math.round(crop.w * w * up)), oh = Math.max(2, Math.round(crop.h * h * up));
      this.engine.setSource(src, { mip: false });
      this.app.sourceOwner = null;
      this.engine.render(params, ow, oh, { crop, mirror: this.mirror });
      src.close?.();
      const out = await finishPhoto(this.engine.canvas, { stamp: this.stamp });

      // Image review, like the camera's LCD after a shot.
      this.ctx.drawImage(out.canvas, 0, 0, this.canvas.width, this.canvas.height);
      this.reviewUntil = performance.now() + 650;
      await this.app.roll.add({ blob: out.blob, thumb: out.thumb, w: out.w, h: out.h, name: nextFileName(), look: this.lookId, from: 'camera' });
    } catch (e) {
      console.error(e);
      $('#screenFlash').classList.remove('on');
      toast('That shot didn\'t save. Try again.');
    } finally {
      this.busy = false;
      $('#camShutter').classList.remove('busy');
      this.af.classList.remove('lock');
    }
  }
}
