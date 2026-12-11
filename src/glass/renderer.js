/**
 * Liquid Glass sekme çubuğu — WebGL2 çizici ve fizik (yaylar, jöle esnemesi)
 */
import { VERT, FRAG } from './shaders.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** SwiftUI tarzı yay: response (sn) ve sönümleme */
export class Spring {
  constructor(v, response = 0.35, damping = 0.8) { this.v = v; this.t = v; this.vel = 0; this.tune(response, damping); }
  tune(r, d) { this.k = (2 * Math.PI / r) ** 2; this.c = (4 * Math.PI * d) / r; return this; }
  step(dt) {
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.vel += (this.k * (this.t - this.v) - this.c * this.vel) * h;
      this.v += this.vel * h;
    }
  }
  snap(v) { this.v = this.t = v; this.vel = 0; }
  get settled() { return Math.abs(this.t - this.v) < 0.0005 && Math.abs(this.vel) < 0.005; }
}

/** Hareket yönünde uzayıp duruşta hafifçe sekerek toparlanan şekil */
export class Jelly {
  constructor(scale = 1) { this.amt = new Spring(0, 0.34, 0.46); this.ang = 0; this.vx = 0; this.scale = scale; }
  update(vx, dt) {
    const a = 1 - Math.exp(-dt / 0.06);
    this.vx += (vx - this.vx) * a;
    const sp = Math.abs(this.vx);
    if (sp > 40) this.ang = 0; // yatay çubuk: hep yatay uzar
    this.amt.t = clamp(sp / 2800, 0, 0.28) * this.scale;
    this.amt.step(dt);
  }
  get() {
    let a = this.amt.v, ang = this.ang;
    if (a < 0) { ang += Math.PI / 2; a = -a * 0.8; }
    return { ang, s: Math.min(a, 0.45) };
  }
  get settled() { return this.amt.settled && Math.abs(this.vx) < 1; }
}

// Tuvalin çubuktan taşma payları (damla ve gölge için), CSS px
export const MARGIN = { x: 18, top: 16, bottom: 38 };
const PAD = 4;

function hexOrRgb(str, fallback = [1, 1, 1]) {
  const s = (str || '').trim();
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255]; }
  return fallback;
}

export function supportsGlassTabBar() {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches) return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch { return false; }
}

export class GlassTabBar {
  constructor(canvas, nav, { count, onFail }) {
    this.canvas = canvas;
    this.nav = nav;
    this.n = count;
    this.onFail = onFail;
    this.sel = 0;
    this.dark = false;
    this.reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Yavaş, yumuşak kayma (≈0.6 sn); damla kalkıp süzülür, varınca iner
    this.tab = { x: new Spring(0, 0.6, 0.8), lift: new Spring(0, 0.4, 0.62), jelly: new Jelly(0.9), pressing: false, dragging: false, landing: false };
    this.glow = { x: 0, y: 0, sx: 0, sy: 0, a: new Spring(0, 0.22, 1) };
    this.bg = null;
    this.raf = 0;
    this.last = 0;
    this.W = 1; this.H = 1; this.px = 1;
    this.page = [0.96, 0.97, 0.98];

    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 yok');
    this.gl = gl;
    this.prog = this.#program(VERT, FRAG);
    this.u = {};
    const cnt = gl.getProgramParameter(this.prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < cnt; i++) {
      const name = gl.getActiveUniform(this.prog, i).name;
      this.u[name] = gl.getUniformLocation(this.prog, name);
    }
    this.vao = gl.createVertexArray();
    this.texBg = this.#tex(true);
    this.texSprite = this.#tex(false);
    this.texA = this.#tex(false);
    this.fbo = gl.createFramebuffer();
    // boş arka plan / boş katman
    gl.bindTexture(gl.TEXTURE_2D, this.texSprite);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindTexture(gl.TEXTURE_2D, this.texBg);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

    this.onLost = (e) => { e.preventDefault(); this.dispose(); this.onFail?.(); };
    canvas.addEventListener('webglcontextlost', this.onLost);
    this.onScroll = () => this.invalidate();
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.visualViewport?.addEventListener('resize', this.onScroll);
    window.visualViewport?.addEventListener('scroll', this.onScroll);
  }

  #program(vs, fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  #tex(mip) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // ---------------- Geometri (tuval CSS px) ----------------
  get tabW() { return (this.W - 2 * PAD) / this.n; }
  center(i) { return MARGIN.x + PAD + (i + 0.5) * this.tabW; }
  get cy() { return MARGIN.top + this.H / 2; }
  indexAt(x) { return clamp(Math.round((x - MARGIN.x - PAD) / this.tabW - 0.5), 0, this.n - 1); }
  clampX(x) { const e = this.tabW * 0.18; return clamp(x, this.center(0) - e, this.center(this.n - 1) + e); }

  resize() {
    const W = this.nav.offsetWidth, H = this.nav.offsetHeight;
    if (W < 10 || H < 10) return;
    const px = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round((W + 2 * MARGIN.x) * px), ch = Math.round((H + MARGIN.top + MARGIN.bottom) * px);
    const changed = W !== this.W || H !== this.H || px !== this.px;
    this.W = W; this.H = H; this.px = px;
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw; this.canvas.height = ch;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.texA);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cw, ch, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texA, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    if (changed) {
      if (!this.tab.pressing) this.tab.x.snap(this.center(this.sel));
      this.paintSprite();
    }
    this.invalidate();
  }

  // ---------------- Durum ----------------
  setSelected(i, animate = true) {
    i = clamp(i, 0, this.n - 1);
    const changed = i !== this.sel;
    this.sel = i;
    if (!this.tab.pressing) {
      if (animate && !this.reduceMotion) this.tab.x.t = this.center(i);
      else this.tab.x.snap(this.center(i));
    }
    if (changed) this.paintSprite();
    this.invalidate();
  }

  setTheme({ dark, page, colors }) {
    this.dark = dark;
    this.page = hexOrRgb(page, this.page);
    this.colors = colors;
    this.paintSprite();
    this.invalidate();
  }

  setItems(items) { this.items = items; this.paintSprite(); }

  setBackdrop(b) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texBg);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.bg = { docX: b.docX, docY: b.docY, w: b.width, h: b.height, texPx: b.texPx };
    this.invalidate();
  }

  press(x, y) {
    const tb = this.tab;
    tb.pressing = true;
    tb.dragging = false;
    tb.landing = false;
    tb.downX = x;
    tb.lift.t = 1;
    // Dokunur dokunmaz parmağa atlamaz; yalnızca sürükleyince takip eder
    this.glow.x = x; this.glow.y = y; this.glow.sx = x; this.glow.sy = y;
    this.glow.a.t = 1;
    this.invalidate();
  }
  move(x, y) {
    const tb = this.tab;
    if (!tb.pressing) return;
    if (!tb.dragging && Math.abs(x - tb.downX) > 6) tb.dragging = true;
    if (tb.dragging) tb.x.t = this.clampX(x);
    this.glow.x = x; this.glow.y = y;
    this.invalidate();
  }
  /** @returns {number} bırakılınca seçilen sekme */
  release(cancel = false) {
    const tb = this.tab;
    if (!tb.pressing) return this.sel;
    tb.pressing = false;
    const i = cancel ? this.sel : this.indexAt(tb.dragging ? tb.x.t : tb.downX);
    tb.x.t = this.center(i);
    // Damla hedefe varana kadar havada kalır, sonra iner
    if (Math.abs(tb.x.v - tb.x.t) > 3) tb.landing = true;
    else tb.lift.t = 0;
    this.glow.a.t = 0;
    if (this.reduceMotion) { tb.x.snap(tb.x.t); tb.lift.snap(0); tb.landing = false; }
    this.invalidate();
    return i;
  }

  // ---------------- Simge / yazı katmanı ----------------
  paintSprite() {
    if (!this.items || !this.colors || this.W < 10) return;
    const px = this.px, W = this.W, H = this.H;
    const cv = this.spriteCanvas || (this.spriteCanvas = document.createElement('canvas'));
    cv.width = Math.ceil(W * px); cv.height = Math.ceil(H * px);
    const c = cv.getContext('2d');
    c.setTransform(px, 0, 0, px, 0, 0);
    c.clearRect(0, 0, W, H);
    const tabW = this.tabW, iconY = H / 2 - 7, labelY = H / 2 + 18;
    let pending = 0;
    this.items.forEach((it, i) => {
      const cx = PAD + (i + 0.5) * tabW;
      const active = i === this.sel;
      const col = active ? this.colors.active : this.colors.inactive;
      const img = this.#icon(it.svg, col);
      if (img.complete && img.naturalWidth) c.drawImage(img, cx - 11, iconY - 11, 22, 22);
      else { pending++; img.addEventListener('load', () => this.paintSprite(), { once: true }); }
      c.font = `${active ? 700 : 600} 11px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = col;
      c.fillText(it.label, cx, labelY);
      if (it.badge) {
        const bx = cx + 12, by = iconY - 9, txt = String(it.badge);
        c.font = '700 11px Inter, ui-sans-serif, system-ui, sans-serif';
        const bw = Math.max(18, c.measureText(txt).width + 10);
        c.beginPath();
        c.roundRect(bx - bw / 2 - 2, by - 11, bw + 4, 22, 11);
        c.fillStyle = this.colors.ring; c.fill();
        c.beginPath();
        c.roundRect(bx - bw / 2, by - 9, bw, 18, 9);
        c.fillStyle = this.colors.badge; c.fill();
        c.fillStyle = '#fff';
        c.textBaseline = 'middle';
        c.fillText(txt, bx, by + 0.5);
      }
    });
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texSprite);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.invalidate();
    return pending;
  }

  #icon(svg, color) {
    this.iconCache ||= new Map();
    const key = color + svg;
    let img = this.iconCache.get(key);
    if (!img) {
      let s = svg.replace(/currentColor/g, color);
      if (!/xmlns=/.test(s)) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
      this.iconCache.set(key, img);
    }
    return img;
  }

  // ---------------- Döngü ----------------
  invalidate() {
    if (this.disposed || this.raf) return;
    this.raf = requestAnimationFrame((t) => this.#frame(t));
  }

  #frame(now) {
    this.raf = 0;
    if (this.disposed) return;
    const dt = this.last ? clamp((now - this.last) / 1000, 1 / 240, 1 / 20) : 1 / 60;
    this.last = now;
    const tb = this.tab;
    tb.x.step(dt);
    if (tb.landing && Math.abs(tb.x.v - tb.x.t) < 10) { tb.landing = false; tb.lift.t = 0; }
    tb.lift.step(dt); tb.jelly.update(tb.x.vel, dt);
    this.glow.a.step(dt);
    const k = 1 - Math.exp(-dt / 0.05);
    this.glow.sx += (this.glow.x - this.glow.sx) * k;
    this.glow.sy += (this.glow.y - this.glow.sy) * k;
    this.#draw();
    const moving = !tb.x.settled || !tb.lift.settled || !tb.jelly.settled || !this.glow.a.settled || tb.pressing || tb.landing;
    if (moving) this.invalidate();
    else this.last = 0;
  }

  #draw() {
    const gl = this.gl, u = this.u, px = this.px, W = this.W, H = this.H;
    const cw = this.canvas.width, ch = this.canvas.height;
    if (cw < 2) return;
    const rect = this.nav.getBoundingClientRect();
    const dark = this.dark;
    const tb = this.tab, lift = clamp(tb.lift.v, 0, 1.2), j = tb.jelly.get();

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(u.u_res, cw, ch);
    gl.uniform1f(u.u_px, px);
    gl.uniform2f(u.u_origin, rect.left - MARGIN.x, rect.top - MARGIN.top);
    gl.uniform3fv(u.u_page, this.page);
    if (this.bg) {
      gl.uniform1i(u.u_hasBg, 1);
      gl.uniform4f(u.u_bgRect, this.bg.docX - window.scrollX, this.bg.docY - window.scrollY, this.bg.w, this.bg.h);
      gl.uniform1f(u.u_bgTexPx, this.bg.texPx);
    } else gl.uniform1i(u.u_hasBg, 0);

    // Çubuk
    const bar = [(MARGIN.x + W / 2) * px, this.cy * px, (W / 2) * px, (H / 2) * px];
    gl.uniform4fv(u.u_shape, bar);
    gl.uniform3f(u.u_shapeX, (H / 2) * px, 0, 0);
    // Damla: basılı tutunca çubuktan taşacak kadar büyür, hızla uzar
    const tabW = this.tabW;
    const dw = lerp(tabW - 2, tabW + 18, lift), dh = lerp(H - 8, H + 16, lift);
    const dropOp = sstep(0, 0.3, lift);
    gl.uniform4f(u.u_drop, tb.x.v * px, this.cy * px, (dw / 2) * px, (dh / 2) * px);
    gl.uniform3f(u.u_dropX, (dh / 2) * px, j.ang, j.s);
    gl.uniform1f(u.u_dropOp, dropOp);

    // Ortak ışık ve gölge
    const a = (-135 * Math.PI) / 180;
    gl.uniform2f(u.u_L, Math.cos(a), Math.sin(a));
    gl.uniform1f(u.u_ior, 1.5);
    gl.uniform1f(u.u_rimI, dark ? 0.55 : 0.8);
    gl.uniform1f(u.u_rimW, 1.3 * px);
    gl.uniform1f(u.u_glareI, dark ? 0.4 : 0.55);
    gl.uniform1f(u.u_glareR, 9 * px);
    gl.uniform1f(u.u_fresnel, 0.5);
    gl.uniform1f(u.u_shA, dark ? 0.38 : 0.2);
    gl.uniform1f(u.u_shR, 24 * px);
    gl.uniform1f(u.u_shY, 8 * px);
    gl.uniform1f(u.u_dark, dark ? 1 : 0);
    gl.uniform4f(u.u_glow, this.glow.sx * px, this.glow.sy * px, 42 * px, this.glow.a.v * 0.55);

    // ---- Pass 0: çubuk camı → çerçeve tamponu ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, cw, ch);
    gl.uniform1i(u.u_pass, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texBg);
    gl.uniform1i(u.u_src, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texSprite);
    gl.uniform1i(u.u_sprite, 1);
    gl.uniform4f(u.u_spRect, MARGIN.x * px, MARGIN.top * px, W * px, H * px);
    gl.uniform1f(u.u_disp, 0.16);
    gl.uniform1f(u.u_thick, 44 * px);
    gl.uniform1f(u.u_bezel, 30 * px);
    gl.uniform1f(u.u_refr, 1.2);
    gl.uniform1f(u.u_frost, 3 * px);
    gl.uniform1f(u.u_zoom, 1);
    gl.uniform1f(u.u_veil, dark ? 0.32 : 0.2);
    gl.uniform3fv(u.u_veilCol, dark ? [0.07, 0.085, 0.12] : [1, 1, 1]);
    gl.uniform1f(u.u_sat, 1.4);
    gl.uniform1f(u.u_bright, dark ? 1.0 : 1.04);
    const pa = (dark ? 0.12 : 0.075) * (1 - sstep(0, 0.35, lift));
    gl.uniform4f(u.u_pill, tb.x.v * px, this.cy * px, ((tabW - 2) / 2) * px, ((H - 8) / 2) * px);
    gl.uniform1f(u.u_pillA, pa);
    gl.uniform3fv(u.u_pillCol, dark ? [1, 1, 1] : [0, 0, 0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // ---- Pass 1: damla + saydam birleşim → ekran ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.uniform1i(u.u_pass, 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texA);
    gl.uniform1f(u.u_frost, 0);
    gl.uniform1f(u.u_zoom, 1 + 0.12 * clamp(lift, 0, 1.2));
    gl.uniform1f(u.u_veil, dark ? 0.04 : 0.06);
    gl.uniform1f(u.u_sat, 1.15);
    gl.uniform1f(u.u_bright, 1.02);
    gl.uniform1f(u.u_thick, 38 * px);
    gl.uniform1f(u.u_bezel, 24 * px);
    gl.uniform1f(u.u_refr, 1.0);
    gl.uniform1f(u.u_disp, 0.2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('scroll', this.onScroll);
    window.visualViewport?.removeEventListener('resize', this.onScroll);
    window.visualViewport?.removeEventListener('scroll', this.onScroll);
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      gl.deleteTexture(this.texBg); gl.deleteTexture(this.texSprite); gl.deleteTexture(this.texA);
      gl.deleteFramebuffer(this.fbo); gl.deleteProgram(this.prog); gl.deleteVertexArray(this.vao);
    }
  }
}
