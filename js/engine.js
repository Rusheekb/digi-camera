// WebGL2 render engine. One offscreen canvas does all the work; views blit
// from it with drawImage, so preview and full-resolution export share one
// code path (and one GL context, which matters on phones).
import { VS, FS_SMOOTH, FS_COPY, FS_BLUR, FS_BLOOM, FS_GRADE } from './shaders.js';

const LOW_EDGE = 128;    // long edge of the scene-light map
const BLOOM_EDGE = 512;  // long edge of the halation buffer

export class Engine {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.init(); this.onrestore?.(); });
    this.init();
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

    const vs = this.shader(gl.VERTEX_SHADER, VS);
    this.progs = {};
    for (const [name, fs] of Object.entries({ smooth: FS_SMOOTH, copy: FS_COPY, blur: FS_BLUR, bloom: FS_BLOOM, grade: FS_GRADE })) {
      this.progs[name] = this.program(vs, fs, name);
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.srcTex = this.texture();
    this.srcMip = false;
    this.targets = {};
    gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  shader(type, src) {
    const gl = this.gl, sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(sh));
    return sh;
  }

  program(vs, fsSrc, name) {
    const gl = this.gl, prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, this.shader(gl.FRAGMENT_SHADER, fsSrc));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program ${name} failed to link: ` + gl.getProgramInfoLog(prog));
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
   * (canvas, video, ImageBitmap). Stills get mipmaps so big photos downsample
   * cleanly in the preview; video frames skip them to stay fast.
   */
  setSource(src, { mip = false } = {}) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    if (mip !== this.srcMip) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      this.srcMip = mip;
    }
  }

  use(p, target, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
  }

  bind(p, name, unit, tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u[name], unit);
  }

  blur(name, w, h, steps) {
    const gl = this.gl, p = this.progs.blur;
    const a = this.targets[name], b = this.target(name + 'B', w, h);
    for (const s of steps) {
      this.use(p, b, w, h); this.bind(p, 'uImg', 0, a.tex);
      gl.uniform2f(p.u.uDir, s / w, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.use(p, a, w, h); this.bind(p, 'uImg', 0, b.tex);
      gl.uniform2f(p.u.uDir, 0, s / h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  light(p, P, aspect) {
    const gl = this.gl, u = p.u;
    gl.uniform1f(u.uEv, P.ev); gl.uniform1f(u.uTemp, P.temp); gl.uniform1f(u.uTint, P.tint);
    gl.uniform1f(u.uDehdr, P.dehdr); gl.uniform1f(u.uVig, P.vig); gl.uniform1f(u.uAspect, aspect);
    gl.uniform1f(u.uFlash, P.flash); gl.uniform1f(u.uAmbient, P.ambient); gl.uniform1f(u.uFlashPow, P.flashPow);
    gl.uniform1f(u.uFlashFill, P.flashFill); gl.uniform1f(u.uFlashR, P.flashR); gl.uniform1f(u.uFlashCool, P.flashCool);
    gl.uniform1f(u.uFlashNeutral, P.flashNeutral);
    gl.uniform2f(u.uFlashC, P.flashX, P.flashY);
  }

  /**
   * Render `P` (see looks.js) at w x h into this.canvas.
   * view.crop = {x, y, w, h} in source UV (origin top-left); view.mirror flips X.
   */
  render(P, w, h, view = {}) {
    if (this.lost) return;
    const gl = this.gl, T = this.progs;
    const crop = view.crop || { x: 0, y: 0, w: 1, h: 1 };
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    const long = Math.max(w, h), scale = long / 1600, aspect = w / h;

    // 1. crop + skin smoothing
    const smooth = this.target('smooth', w, h, true);
    this.use(T.smooth, smooth, w, h);
    this.bind(T.smooth, 'uSrc', 0, this.srcTex);
    gl.uniform4f(T.smooth.u.uCrop, crop.x, crop.y, crop.w, crop.h);
    gl.uniform1f(T.smooth.u.uMirror, view.mirror ? 1 : 0);
    gl.uniform1f(T.smooth.u.uSkin, P.skin * P.strength);
    gl.uniform1f(T.smooth.u.uRadius, 11 * scale);
    gl.uniform2f(T.smooth.u.uPx, 1 / w, 1 / h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, smooth.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // 2. scene-light map
    const lw = Math.max(8, Math.round(LOW_EDGE * w / long)), lh = Math.max(8, Math.round(LOW_EDGE * h / long));
    const low = this.target('low', lw, lh);
    this.use(T.copy, low, lw, lh);
    this.bind(T.copy, 'uImg', 0, smooth.tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.blur('low', lw, lh, [1, 2, 3]);

    // 3. halation
    const bw = Math.max(8, Math.round(BLOOM_EDGE * w / long)), bh = Math.max(8, Math.round(BLOOM_EDGE * h / long));
    const bloom = this.target('bloom', bw, bh);
    if (P.bloom > 0.001) {
      this.use(T.bloom, bloom, bw, bh);
      this.bind(T.bloom, 'uImg', 0, smooth.tex);
      this.bind(T.bloom, 'uLow', 1, low.tex);
      this.light(T.bloom, P, aspect);
      gl.uniform1f(T.bloom.u.uBloomThr, P.bloomThr);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.blur('bloom', bw, bh, [1, 2, 3.5]);
    }

    // 4. grade to the canvas
    const g = T.grade, u = g.u;
    this.use(g, null, w, h);
    this.bind(g, 'uImg', 0, smooth.tex);
    this.bind(g, 'uLow', 1, low.tex);
    this.bind(g, 'uBloomTex', 2, bloom.tex);
    this.light(g, P, aspect);
    gl.uniform2f(u.uPx, 1 / w, 1 / h);
    gl.uniform1f(u.uScale, scale);
    gl.uniform1f(u.uSoftLod, Math.log2(Math.max(1, 3 * scale)));
    gl.uniform1f(u.uSeed, P.seed || 0);
    gl.uniform1f(u.uStrength, P.strength);
    gl.uniform1f(u.uSoft, P.soft); gl.uniform1f(u.uSharp, P.sharp); gl.uniform1f(u.uCA, P.ca);
    gl.uniform1f(u.uBloom, P.bloom); gl.uniform1f(u.uSkin, P.skin);
    gl.uniform1f(u.uCanon, P.canon); gl.uniform1f(u.uSat, P.sat); gl.uniform1f(u.uVib, P.vib);
    gl.uniform1f(u.uContrast, P.contrast); gl.uniform1f(u.uBlacks, P.blacks); gl.uniform1f(u.uWhites, P.whites);
    gl.uniform1f(u.uGrain, P.grain);
    gl.uniform1f(u.uHiCut, P.hiCut); gl.uniform1f(u.uFade, P.fade); gl.uniform1f(u.uSplit, P.split);
    gl.uniform1f(u.uBronze, P.bronze); gl.uniform1f(u.uSheen, P.sheen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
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
