// WebGL2 render engine. One offscreen canvas does all the work; views blit
// from it with drawImage, so preview and full-resolution export share one
// code path (and one GL context, which matters on phones).
import { VS, FS_PREP, FS_BLUR, FS_GLOW, FS_GRADE, FS_RELIGHT } from './shaders.js';
import { plan, learnSky } from './scene.js';
import { relight } from './relight.js';
import { toCanvas } from './util.js';

const GLOW_EDGE = 512;  // long edge of the glow buffer
const DONE_EDGE = 1024; // ... of the copy that shows what is on both sides of an outline
const CALM_EDGE = 512;  // ... of the small versions that settle() looks at
const keyOf = (P) => JSON.stringify({ ...P, seed: 0 });
const effort = (P) => P.strength * P.flash;

export class Engine {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => {
      try { this.init(); } catch (e) { this.lost = true; console.warn('engine:', e.message); return; }      // lost again already
      for (const go of this.waiting) go();
      this.onrestore?.();
    });
    this.waiting = new Set();
    this.helper = null;      // a Reader: takes the second look at a photo and does the sums for settle(). Without it there is only the first edit
    this.init();
  }

  /** Resolves when the GPU can be used: phones take it away from a page now and then. */
  ready(ms = 4000) {
    if (!this.lost && !this.gl.isContextLost()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const end = (then) => () => { clearTimeout(timer); this.waiting.delete(go); then(); };
      const go = end(resolve), timer = setTimeout(end(() => reject(new Error('the GPU did not come back'))), ms);
      this.waiting.add(go);
    });
  }

  init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;
    this.lost = false;
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096);

    this.vs = this.shader(gl.VERTEX_SHADER, VS);
    const begun = Object.entries({ prep: FS_PREP, blur: FS_BLUR, glow: FS_GLOW, grade: FS_GRADE }).map(([name, fs]) => [name, this.begin(fs)]);
    this.progs = Object.fromEntries(begun.map(([name, it]) => [name, this.finish(it, name)]));
    this.relight = null;     // begun when it is needed for the first time
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.srcTex = this.texture();
    this.srcLong = 1;
    this.source = null;      // the picture in srcTex, so that a view knows if it is still its own
    this.targets = {};
    this.maps = {};
    for (const name of ['person', 'skinMap', 'light', 'marks', 'tint', 'face', 'flash', 'heaven', 'dye', 'on', 'back', 'who', 'shine']) this.maps[name] = this.texture();
    this.scene = null;
    this.calmed = null;      // whose answer is in the last four of them
    gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  shader(type, src) {
    const gl = this.gl, sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  }

  // In two steps: many browsers compile in the background, as long as nobody asks for the result.
  begin(fsSrc) {
    const gl = this.gl, prog = gl.createProgram(), fs = this.shader(gl.FRAGMENT_SHADER, fsSrc);
    gl.attachShader(prog, this.vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    return { prog, fs };
  }

  finish({ prog, fs }, name) {
    const gl = this.gl;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program ${name} failed: ${gl.getShaderInfoLog(this.vs) || ''} ${gl.getShaderInfoLog(fs) || ''} ${gl.getProgramInfoLog(prog) || ''}`);
    const u = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      u[info.name] = gl.getUniformLocation(prog, info.name);
    }
    return { prog, u };
  }

  texture(mip = false) {
    const gl = this.gl, tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return tex;
  }

  target(name, w, h, mip = false) {
    const gl = this.gl;
    let t = this.targets[name];
    if (t && t.w === w && t.h === h) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    const tex = this.texture(mip);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return (this.targets[name] = { tex, fbo, w, h });
  }

  /**
   * Upload the picture to process. `src` is anything texImage2D accepts
   * (canvas, video, ImageBitmap); w, h are its size in pixels. With `scene`
   * (what analyse() found in it) this also prepares everything for render().
   */
  setSource(src, w, h, scene = null) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.source = src;
    this.srcLong = Math.max(w, h);
    this.noise = scene ? noiseOf(src, w, h, scene.spots) : [0, 0];
    if (scene) this.setScene(scene);
  }

  put(name, data, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maps[name]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, data instanceof Uint16Array ? gl.HALF_FLOAT : gl.FLOAT, data);
  }

  // The same for one byte per pixel.
  grey(name, data, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maps[name]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  }

  /** Upload the result of analyse() for the current picture. */
  setScene(scene) {
    const gl = this.gl, put = (...a) => this.put(...a);
    const none = new Uint16Array(4);
    if (scene.hasPerson) { put('person', scene.person, scene.w, scene.h); put('skinMap', scene.skinMap, scene.w, scene.h); }
    else { put('person', none, 1, 1); put('skinMap', none, 1, 1); }
    put('light', scene.light, scene.lightW, scene.lightH);
    const bytes = (name, data, w, h) => {
      gl.bindTexture(gl.TEXTURE_2D, this.maps[name]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    };
    bytes('marks', scene.marks, scene.lightW, scene.lightH); bytes('tint', scene.tint, scene.lightW, scene.lightH);
    if (scene.face) bytes('face', scene.face, scene.w, scene.h); else bytes('face', new Uint8Array([128, 0, 128, 0]), 1, 1);
    if (scene.flash) {      // a second look
      put('flash', scene.flash, scene.flashW, scene.flashH);
      if (scene.dye) bytes('dye', scene.dye, scene.lightW, scene.lightH); else bytes('dye', new Uint8Array(4), 1, 1);
      if (scene.heaven) bytes('heaven', scene.heaven, scene.lightW, scene.lightH); else bytes('heaven', new Uint8Array(4), 1, 1);
    }
    this.scene = scene;
  }

  /**
   * The last touch for this look. A second edit works out the light of a flash from the
   * shape of people and rooms (relight.js); this one gets from it what it lacks (blend.js),
   * and borders in the light that the photo does not have go (calm.js). Looks at small
   * versions; the sums are done in the background. The answer stays with the scene, for
   * render() to use. Resolves to whether it is new.
   */
  async settle(src, w, h, scene, P) {
    const key = keyOf(P), { helper } = this;
    if (!helper || this.lost || (scene.calm?.key === key && (scene.calm.who !== undefined || helper.more < 1))) return false;
    if (scene.second === undefined) scene.second = helper.second(src, w, h, scene);
    this.relight ||= this.begin(FS_RELIGHT);
    const second = scene.second = await scene.second;      // null: nobody there. undefined: not to be had at the moment
    const news = learnSky(scene, second);
    if (this.lost) return false;
    const k = Math.min(1, CALM_EDGE / Math.max(w, h)), sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k)), long = Math.max(sw, sh);
    if (this.source !== src || this.scene !== scene) { const s = Math.max(w, h) > 2 * CALM_EDGE ? toCanvas(src, w, h, 2 * CALM_EDGE) : src; this.setSource(s, s === src ? w : s.width, s === src ? h : s.height, scene); } else if (news) this.setScene(scene);
    const small = (view) => (this.render(P, sw, sh, { small: true, ...view }) ? this.pixels(this.targets.small).buffer : null), job = { w: sw, h: sh, of: `${scene.id} ${sw} ${sh}`, amount: Math.min(P.strength / 0.8, 1) * Math.min(P.flash, 1), rear: (1 - P.black) * Math.min(Math.max(2 - P.drop, 0) / 0.9, 1) };
    job.first = small({ clean: !!second }); let drop = 0;
    if (second) { this.relight ||= this.begin(FS_RELIGHT); this.setScene(second); job.second = small({ second: true }); drop = this.plan2.drop; job.parts = small({ second: true, parts: true }); job.span = second.span * long; job.dusk = second.dusk; job.maps = { facing: second.facing, glints: second.glints, brows: second.brows, traits: second.traits, lack: second.lack, w: second.w, h: second.h }; this.setScene(scene); }
    job.photo = this.pixels(this.targets.smallPhoto).buffer;
    if (!job.first || (second && !job.parts)) return false;
    const { faces, bare } = second || scene; job.faces = bare ? [] : faces.map((f) => ({ x: f.x * sw, y: f.y * sh, size: f.size * long }));
    let data = null;
    try { data = await helper.calm(job); } catch (e) { console.warn('settle:', e.message); }
    scene.calm = { key, ...data, w: sw, h: sh, much: effort(P), drop, who: second };      // no answer: not again for the same look
    return !!data;
  }

  // What was drawn into a target.
  pixels({ fbo, w, h }) {
    const gl = this.gl, out = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  /** Give back the memory a full-size export needed. */
  trim() {
    const gl = this.gl;
    for (const t of Object.values(this.targets)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    this.targets = {};
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.source = null;
    this.canvas.width = this.canvas.height = 1;
  }

  /**
   * A finished picture, on a canvas of its own. If the GPU is taken away half
   * way, waits for it and starts over; rejects rather than hand over a black one.
   */
  async develop(src, w, h, scene, P, ow, oh, view) {
    for (let turn = 0; turn < 2; turn++) {
      await this.ready();
      await this.settle(src, w, h, scene, P);
      this.setSource(src, w, h, scene);
      if (!this.render(P, ow, oh, view)) continue;
      const out = document.createElement('canvas');
      out.width = ow; out.height = oh;
      out.getContext('2d').drawImage(this.canvas, 0, 0);
      this.gl.getError();      // waits for the GPU: if it is gone, we know now
      if (this.gl.isContextLost()) continue;
      this.trim();
      return out;
    }
    throw new Error('the picture could not be drawn');
  }

  use(p, target, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
  }

  bind(p, name, unit, tex) {
    if (!p.u[name]) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u[name], unit);
  }

  set(p, values) {
    const gl = this.gl;
    for (const [k, v] of Object.entries(values)) {
      const loc = p.u[k];
      if (!loc) continue;
      if (typeof v === 'number') gl.uniform1f(loc, v);
      else gl[`uniform${v.length}f`](loc, ...v);
    }
  }

  /**
   * Render `P` (see looks.js) at w x h into this.canvas.
   * view.crop = {x, y, w, h} in source UV (origin top-left); view.mirror flips X;
   * view.original shows the photo untouched; view.live is the viewfinder;
   * view.small draws all of the photo and its light only, for settle(): this edit (clean:
   * with skin as smooth as it will be), the second one, or (parts) what is a person, skin,
   * hair and sky.
   * Returns whether anything was drawn.
   */
  render(P, w, h, view = {}) {
    if (this.lost || !this.scene) return false;
    const gl = this.gl, T = this.progs, S = this.scene;
    const small = view.small, second = view.second, crop = !small && view.crop || { x: 0, y: 0, w: 1, h: 1 };
    if (!small && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; }
    const long = Math.max(w, h), scale = long / 1600;
    const V = second ? relight(S, P) : plan(S, P);          // the look, adapted to this photo
    if (view.live) {
      // The viewfinder skips the clean-up and follows changes in the light
      // gradually, so that it does not flicker.
      V.smooth = V.clean = V.denoise = 0;
      const old = this.plan;
      if (old?.live) for (const k in V) {
        const f = (a, b) => a + (b - a) * 0.2;
        if (typeof V[k] === 'number' && typeof old[k] === 'number') V[k] = f(old[k], V[k]);
        else if (Array.isArray(V[k]) && Array.isArray(old[k])) V[k] = V[k].map((x, i) => f(old[k][i], x));
      }
      V.live = true;
    }
    if (small) Object.assign(V, view.clean ? {} : { smooth: 0, clean: 0, denoise: 0 }, { sharp: 0, clarity: 0, glow: 0, grain: 0 }); else this.plan = V;
    if (second) this.plan2 = V;

    // Sizes that follow the subject: skin is smoothed relative to the face.
    const face = S.size * Math.max(S.w, S.h) / Math.max(crop.w * S.w, crop.h * S.h);   // fraction of the output's long edge
    const common = {
      uCrop: small ? [0, 1, 1, -1] : [crop.x, crop.y, crop.w, crop.h],      // read back from the GPU a picture starts with its last row
      uMirror: view.mirror ? 1 : 0, uHasPerson: S.hasPerson ? 1 : 0,
      uGuideLod: Math.max(0, Math.log2(this.srcLong / 1400)) + Math.min(1.5, Math.max(0, Math.log2(this.noise[0] / 0.0035))), uPx: [1 / w, 1 / h],      // in a grainy photo outlines must not follow the grain
    };
    const pass = (p, target, tw, th, values) => {
      this.use(p, target, tw, th);
      this.bind(p, 'uSrc', 0, this.srcTex);
      this.bind(p, 'uPerson', 1, this.maps.person);
      this.bind(p, 'uSkinMap', 2, this.maps.skinMap);
      this.bind(p, 'uLight', 3, this.maps.light);
      this.bind(p, 'uMarks', 6, this.maps.marks); this.bind(p, 'uTint', 7, this.maps.tint); this.bind(p, 'uFace', 8, this.maps.face);
      this.set(p, common); this.set(p, values);
    };

    // 1. crop + clean-up
    const prep = this.target(small ? 'smallPhoto' : 'prep', w, h, true), radius = Math.min(Math.max(face * 0.055, 0.0035), 0.012) * long;
    pass(T.prep, prep, w, h, {
      uSmooth: V.smooth, uDenoise: V.denoise, uClean: V.clean, uRadius: radius, uWide: 0.016 * long, uNoise: this.noise,
      uTapLod: Math.log2(Math.max(1, radius / 5 * this.srcLong * Math.max(crop.w * S.w, crop.h * S.h) / Math.max(S.w, S.h) / long)),
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    const light = {
      uWbS: V.wbS, uWbB: V.wbB, uTinted: V.tinted, uDeepSkin: V.deepSkin, uLift: V.lift, uLess: V.less, uFlat: V.flat, uEven: V.even, uBase: S.base, uRound: V.round, uDome: V.dome, uForm: V.form, uMould: V.mould,
      uSheen: V.shine, uDrop: V.drop, uHold: V.hold, uAiry: V.airy, uLamps: V.lamps, uSpill: V.spill, uEv: V.ev,
    };

    // 2. glow (soft look only)
    const gw = Math.max(8, Math.round(GLOW_EDGE * w / long)), gh = Math.max(8, Math.round(GLOW_EDGE * h / long));
    const glow = this.target('glow', gw, gh);
    if (V.glow > 0) {
      pass(T.glow, glow, gw, gh, light);
      this.bind(T.glow, 'uImg', 4, prep.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const b = this.target('glowB', gw, gh), p = T.blur;
      for (const s of [1, 2, 4]) {
        this.use(p, b, gw, gh); this.bind(p, 'uImg', 0, glow.tex); gl.uniform2f(p.u.uDir, s / gw, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.use(p, glow, gw, gh); this.bind(p, 'uImg', 0, b.tex); gl.uniform2f(p.u.uDir, 0, s / gh); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }

    // 3. relight and grade
    const calm = view.live || small || view.original || !S.calm?.on ? null : S.calm, people = calm?.who;
    const p = second ? T.relight ||= this.finish(this.relight, 'relight') : T.grade;
    if (calm && this.calmed !== calm) {
      this.put('on', calm.on, calm.w, calm.h); this.put('back', calm.back, calm.w, calm.h);
      if (people) { this.put('who', people.person, people.w, people.h); this.grey('shine', people.shine, people.w, people.h); }
      this.calmed = calm;
    }
    const k = Math.min(1, DONE_EDGE / long), dw = Math.max(8, Math.round(w * k)), dh = Math.max(8, Math.round(h * k)), done = people ? this.target('done', dw, dh, true) : null, out = small ? this.target('small', w, h) : null;
    const draw = (target, tw, th, values) => { gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null); gl.viewport(0, 0, tw, th); this.set(p, values); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    pass(p, null, w, h, light);
    this.bind(p, 'uImg', 4, prep.tex); this.bind(p, 'uGlowTex', 5, glow.tex);
    this.set(p, {
      uNoise: this.noise.map((x) => x * 0.5), uScale: scale, uDetailLod: Math.log2(Math.max(1, 14 * scale)), uSeed: P.seed || 0, uStrength: view.original ? -1 : P.strength,
      uSharp: V.sharp * 2, uClarity: V.clarity, uGlow: V.glow, uContrast: V.contrast, uVeil: V.veil, uWhite: [V.white, V.whiteS],
      uCastDir: V.castDir, uSkinHue: V.skinHue, uSkinH: V.skinH, uSkinSat: V.skinSat, uSkinC: V.skinC, uPeak: V.peak, uSat: V.sat, uVib: V.vib, uDeep: V.deep, uDusk: V.dusk, uMellow: V.mellow, uKeepSky: V.keepSky, uClear: V.clear, uWarm: V.warm, uGrain: V.grain,
      uLater: view.clean || people ? 1 : 0, uAlpha: small ? 1 : 0, uCalmed: 0, uShine: 0, uReach: 0,
    });
    if (second) {
      this.bind(p, 'uFlashMap', 9, this.maps.flash); this.bind(p, 'uHeaven', 10, this.maps.heaven); this.bind(p, 'uDye', 11, this.maps.dye);
      this.set(p, {
        uMasks: view.parts ? 1 : 0, uWbH: V.wbH, uWbC: V.wbC, uWbN: V.wbN, uFlash: V.flashes, uHaze: V.haze, uSkyTone: V.skyTone, uFair: V.fair, uVivid: V.vivid, uEmber: V.ember, uRaven: V.raven, uRosy: 0.85 * (1 - V.scarlet),
        uOvercast: V.overcast, uScarlet: V.scarlet, uSculpt: V.sculpt, uSunny: V.sunny, uBluer: V.bluer, uFall: V.fall, uTone: V.toneL, uStrands: V.strands,
      });
    } else {
      ['on', 'back', 'who', 'shine'].forEach((name, i) => this.bind(p, ['uOnMap', 'uBackMap', 'uWhoMap', 'uShineMap'][i], 9 + i, this.maps[name]));
      this.bind(p, 'uDone', 13, glow.tex);      // something that is not drawn to
      if (calm) this.set(p, {
        uCalmed: calm.key === keyOf(P) ? 1 : Math.min(effort(P) / Math.max(calm.much, 0.01), 1), uWho: calm.drop,      // while a slider moves, the last answer is nearly right
        uShine: people ? 0.82 * V.shine * Math.min(P.flash, 1) : 0, uShineLod: people ? Math.log2(Math.max(1, 0.078 * people.span * face / S.size * long)) : 0,
      });
      if (people) {      // small first: the picture has to know what is on both sides of an outline
        const reach = 0.0045 * long, lod = (x) => Math.max(0, Math.log2(x / 2.2));
        draw(done, dw, dh, { uAlpha: 1, uGrain: 0 });
        this.bind(p, 'uDone', 13, done.tex); gl.generateMipmap(gl.TEXTURE_2D);
        this.set(p, { uAlpha: 0, uGrain: V.grain, uReach: reach, uLod: [lod(reach * dw / w), lod(reach)] });
      }
    }
    draw(out, w, h, {});
    return !gl.isContextLost();
  }
}

// Standard deviation of the noise, 0..1: [everywhere, on skin]. Looks at small
// patches at full resolution, twice (grain can be larger than a pixel), and
// trusts the quiet ones: there, everything that varies is noise. Leaves, wood or
// cloth can fill every patch; but noise is everywhere, so what is quiet between
// the leaves, in blocks a quarter as wide, sets the limit.
export function noiseOf(src, w, h, spots = []) {
  const S = 48, N = 8;
  if (w < S * 2 || h < S * 2) return [0, 0];
  const at = [];
  for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) at.push([(i + 0.5) / 8, (j + 0.5) / 6]);
  for (const s of spots.slice(0, 16)) at.push(s);
  const c = document.createElement('canvas'); c.width = c.height = S * N;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  at.forEach(([x, y], k) => ctx.drawImage(src, Math.round(Math.min(Math.max(x * w - S / 2, 0), w - S)), Math.round(Math.min(Math.max(y * h - S / 2, 0), h - S)), S, S, (k % N) * S, Math.floor(k / N) * S, S, S));
  const d = ctx.getImageData(0, 0, S * N, S * N).data;
  // Immerkaer's estimator, blind to flat areas, slopes and straight edges: for each
  // of the 16 blocks of a patch, and last for all of it.
  const laplace = (g, n) => {
    const sum = new Float32Array(17), count = new Float32Array(17), b = n / 4;
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
      const k = y * n + x, q = Math.floor(y / b) * 4 + Math.floor(x / b);
      sum[q] += Math.abs(g[k - n - 1] + g[k - n + 1] + g[k + n - 1] + g[k + n + 1] - 2 * (g[k - n] + g[k + n] + g[k - 1] + g[k + 1]) + 4 * g[k]); count[q]++;
    }
    for (let q = 0; q < 16; q++) { sum[16] += sum[q]; count[16] += count[q]; }
    return sum.map((v, q) => v / count[q] * Math.sqrt(Math.PI / 2) / 6);
  };
  const usable = (light) => light >= 0.05 && light <= 0.94;
  const g = new Float32Array(S * S), half = new Float32Array(S * S / 4), everywhere = [], between = [], skin = [];
  at.forEach((_, k) => {
    const ox = (k % N) * S, oy = Math.floor(k / N) * S, mean = new Float32Array(16); let all = 0;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const p = ((oy + y) * S * N + ox + x) * 4, v = (d[p] * 0.25 + d[p + 1] * 0.65 + d[p + 2] * 0.10) / 255; g[y * S + x] = v; mean[(y >> 2) / 3 << 2 | (x >> 2) / 3] += v / 144; all += v / (S * S); }
    for (let y = 0; y < S / 2; y++) for (let x = 0; x < S / 2; x++) { const p = y * 2 * S + x * 2; half[y * S / 2 + x] = (g[p] + g[p + 1] + g[p + S] + g[p + S + 1]) / 4; }
    const fine = laplace(g, S), coarse = laplace(half, S / 2);
    if (usable(all)) (k < 48 ? everywhere : skin).push(Math.max(fine[16], coarse[16]));
    if (k < 48) for (let q = 0; q < 16; q++) { const v = Math.max(fine[q], coarse[q]); if (usable(mean[q]) && v > 0.0003) between.push(v); }
  });
  const quiet = (list, q, least = 3) => (list.length < least ? 0 : Math.min(list.sort((a, b) => a - b)[Math.floor(list.length * q)], 0.08));
  // Skin varies because it is skin: it is never much noisier than the rest.
  const all = Math.min(quiet(everywhere, 0.12), 1.5 * quiet(between, 0.02, 30));
  return [all, Math.min(Math.max(all, quiet(skin, 0.25)), 1.4 * all + 0.0015)];
}

/**
 * Largest centred crop of `aspect` (w/h) inside a sw x sh source, tightened by
 * `zoom`. Returns the crop in source UV plus its size in source pixels.
 */
export function cropFor(sw, sh, aspect, zoom = 1) {
  let cw = sw, ch = sh;
  if (aspect) {
    if (sw / sh > aspect) cw = sh * aspect; else ch = sw / aspect;
  }
  cw /= zoom; ch /= zoom;
  return { x: (sw - cw) / 2 / sw, y: (sh - ch) / 2 / sh, w: cw / sw, h: ch / sh, pw: Math.round(cw), ph: Math.round(ch) };
}
