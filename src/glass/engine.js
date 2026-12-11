/**
 * Uygulama geneli Liquid Glass motoru (WebGL2)
 *
 * Tek bir görünmez WebGL2 bağlamı tüm cam yüzeyleri sırayla çizer ve her birinin kendi
 * 2B tuvaline kopyalar (tarayıcıların WebGL bağlam sınırına takılmamak için).
 * Yüzeyler sayfada sınıflarıyla otomatik bulunur:
 *   .topbar   → içerik altından kayan cam üst bar (yalnızca alt kenarı bükülür)
 *   .modal    → alt sayfa / diyaloglar: karartılmış sayfayı kırar, kalın buzlu cam
 *   .toast    → renkli cam bildirim
 *   .segmented→ segmentli kontroller: seçim düğmesi yayla kayar; basılı tutup sürükleyince
 *               cama dönüşüp kalkar, altındaki etiketleri büyüterek kırar
 * Alt menü kendi çizicisini kullanır (renderer.js); hepsi aynı sayfa görüntüsünü paylaşır.
 */
import { toCanvas } from 'html-to-image';
import { VERT, SURFACE_FRAG } from './surfaceShaders.js';
import { subscribeBackdrop, getFontCSS } from './backdrop.js';
import { Spring, Jelly, supportsGlassTabBar } from './renderer.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const LIGHT = (() => { const a = (-135 * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; })();
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Herhangi bir CSS rengini [r,g,b,a] (0..1) yapar — color-mix() dahil
let colorCtx = null;
function parseColor(str, fallback = [1, 1, 1, 0]) {
  if (!str) return fallback;
  try {
    colorCtx ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = '#000';
    colorCtx.fillStyle = str;
    colorCtx.fillRect(0, 0, 1, 1);
    const d = colorCtx.getImageData(0, 0, 1, 1).data;
    const a = d[3] / 255;
    if (a === 0) return [0, 0, 0, 0];
    return [d[0] / 255 / a, d[1] / 255 / a, d[2] / 255 / a, a].map(v => clamp(v, 0, 1));
  } catch { return fallback; }
}
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isDark = () => document.documentElement.dataset.theme === 'dark';

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */
class Engine {
  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 yok');
    this.canvas = canvas;
    this.gl = gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, SURFACE_FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.prog = p;
    this.u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; this.u[nm] = gl.getUniformLocation(p, nm); }
    this.vao = gl.createVertexArray();
    this.texBg = this.makeTex(true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.bg = null;

    this.surfaces = new Set();
    this.raf = 0;
    this.last = 0;
    this.watchUntil = 0;

    this.unsub = subscribeBackdrop((b) => {
      gl.bindTexture(gl.TEXTURE_2D, this.texBg);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.bg = b;
      this.invalidatePanels();
    });

    const watch = () => this.watch();
    this.onScroll = () => this.invalidatePanels();
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', watch);
    window.visualViewport?.addEventListener('resize', watch);
    // açılış/kapanış animasyonları boyunca konumları izle
    for (const ev of ['animationstart', 'transitionrun', 'animationend', 'transitionend']) document.addEventListener(ev, watch, true);
    new MutationObserver(() => {
      for (const s of this.surfaces) s.readStyle();
      this.invalidateAll();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
  }

  makeTex(mip) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  add(s) { this.surfaces.add(s); s.dirty = true; this.watch(); }
  remove(s) { this.surfaces.delete(s); s.dispose(); }

  invalidatePanels() { for (const s of this.surfaces) if (s.followsScroll) s.dirty = true; this.kick(); }
  invalidateAll() { for (const s of this.surfaces) s.dirty = true; this.kick(); }
  watch(ms = 700) { this.watchUntil = performance.now() + ms; this.invalidateAll(); }
  kick() { if (!this.raf && !this.lost) this.raf = requestAnimationFrame((t) => this.frame(t)); }

  frame(now) {
    this.raf = 0;
    const dt = this.last ? clamp((now - this.last) / 1000, 1 / 240, 1 / 20) : 1 / 60;
    this.last = now;
    const watching = now < this.watchUntil;
    let again = watching;
    for (const s of this.surfaces) {
      if (!s.el.isConnected) continue;
      if (s.step(dt)) { s.dirty = true; again = true; }
      if (watching) s.dirty = true;
      if (s.dirty) { s.dirty = false; this.draw(s); }
    }
    if (again) this.kick();
    else this.last = 0;
  }

  /** Yüzeyi WebGL'de çizip kendi tuvaline kopyalar */
  draw(s) {
    const geo = s.prepare();
    if (!geo) return;
    const { cw, ch } = geo;
    const gl = this.gl, c = this.canvas;
    if (c.width < cw || c.height < ch) {
      c.width = Math.max(c.width, Math.ceil(cw / 64) * 64);
      c.height = Math.max(c.height, Math.ceil(ch / 64) * 64);
    }
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    const u = this.u;
    gl.uniform2f(u.u_res, cw, ch);
    gl.uniform2fv(u.u_L, LIGHT);
    gl.uniform1f(u.u_ior, 1.5);
    gl.uniform1f(u.u_dark, isDark() ? 1 : 0);
    s.uniforms(gl, u, this);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const ctx = s.ctx;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(c, 0, c.height - ch, cw, ch, 0, 0, cw, ch);
  }
}

/* ------------------------------------------------------------------ */
/* Yüzen paneller                                                       */
/* ------------------------------------------------------------------ */
const PANEL = {
  topbar: { ext: [80, 80, 120, 0], frost: 10, veil: [0.5, 0.42], thick: 18, bezel: 14, refr: 1.0, disp: 0.12, rim: 0.45, glare: 0.3, fresnel: 0.3 },
  modal: { frost: 22, veil: [0.62, 0.55], thick: 42, bezel: 28, refr: 1.2, disp: 0.14, rim: 0.8, glare: 0.55, fresnel: 0.5, dim: true },
  toast: { frost: 8, veil: [0, 0], tint: 0.82, thick: 22, bezel: 12, refr: 1.1, disp: 0.12, rim: 0.7, glare: 0.5, fresnel: 0.4 }
};

class Panel {
  constructor(engine, el, kind) {
    this.engine = engine;
    this.el = el;
    this.kind = kind;
    this.cfg = PANEL[kind];
    this.followsScroll = true;
    this.readStyle();
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lgx-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    el.classList.add('lgx', `lgx-${kind}`);
  }

  readStyle() {
    const el = this.el;
    const had = el.classList.contains('lgx');
    if (had) el.classList.remove('lgx');
    const cs = getComputedStyle(el);
    this.radius = parseFloat(cs.borderTopLeftRadius) || 0;
    this.tint = this.cfg.tint ? parseColor(cs.backgroundColor) : [0, 0, 0, 0];
    if (had) el.classList.add('lgx');
    const bd = el.closest('.modal-backdrop');
    this.dim = this.cfg.dim && bd ? parseColor(getComputedStyle(bd).backgroundColor, [0, 0, 0, 0]) : [0, 0, 0, 0];
    this.veilCol = parseColor(cssVar('--surface'), [1, 1, 1, 1]);
    this.page = parseColor(cssVar('--bg'), [0.96, 0.97, 0.98, 1]);
    this.dirty = true;
  }

  step() { return false; }

  prepare() {
    const el = this.el;
    if (!el.classList.contains('lgx')) el.classList.add('lgx', `lgx-${this.kind}`);
    if (this.canvas.parentNode !== el) el.appendChild(this.canvas);
    const W = el.offsetWidth, H = el.offsetHeight;
    if (W < 4 || H < 4) return null;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return null;
    const px = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(W * px), ch = Math.round(H * px);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.geo = { W, H, px, cw, ch, rect: r };
    return this.geo;
  }

  uniforms(gl, u, engine) {
    const { W, H, px, rect } = this.geo, c = this.cfg, dark = isDark();
    gl.uniform1i(u.u_mode, 0);
    gl.uniform1f(u.u_px, px);
    gl.uniform2f(u.u_origin, rect.left, rect.top);
    gl.uniform2f(u.u_vscale, rect.width / W, rect.height / H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, engine.texBg);
    gl.uniform1i(u.u_src, 0);
    const bg = engine.bg;
    gl.uniform1i(u.u_hasBg, bg ? 1 : 0);
    if (bg) {
      gl.uniform4f(u.u_bgRect, bg.docX - window.scrollX, bg.docY - window.scrollY, bg.width, bg.height);
      gl.uniform1f(u.u_bgTexPx, bg.texPx);
    }
    gl.uniform3f(u.u_page, this.page[0], this.page[1], this.page[2]);
    gl.uniform4fv(u.u_dim, this.dim);
    const [el, er, et, eb] = c.ext || [0, 0, 0, 0];
    const x0 = -el, x1 = W + er, y0 = -et, y1 = H + eb;
    gl.uniform4f(u.u_shape, ((x0 + x1) / 2) * px, ((y0 + y1) / 2) * px, ((x1 - x0) / 2) * px, ((y1 - y0) / 2) * px);
    gl.uniform3f(u.u_shapeX, this.radius * px, 0, 0);
    gl.uniform1f(u.u_op, 1);
    gl.uniform1f(u.u_disp, c.disp);
    gl.uniform1f(u.u_thick, c.thick * px);
    gl.uniform1f(u.u_bezel, c.bezel * px);
    gl.uniform1f(u.u_refr, c.refr);
    gl.uniform1f(u.u_frost, c.frost * px);
    gl.uniform1f(u.u_zoom, 1);
    gl.uniform1f(u.u_veil, c.veil[dark ? 1 : 0]);
    gl.uniform3f(u.u_veilCol, this.veilCol[0], this.veilCol[1], this.veilCol[2]);
    gl.uniform1f(u.u_sat, 1.4);
    gl.uniform1f(u.u_bright, dark ? 1 : 1.03);
    gl.uniform4f(u.u_tint, this.tint[0], this.tint[1], this.tint[2], (c.tint || 0) * this.tint[3]);
    gl.uniform1f(u.u_rimI, c.rim * (dark ? 0.7 : 1));
    gl.uniform1f(u.u_rimW, 1.3 * px);
    gl.uniform1f(u.u_glareI, c.glare * (dark ? 0.75 : 1));
    gl.uniform1f(u.u_glareR, 9 * px);
    gl.uniform1f(u.u_fresnel, c.fresnel);
    gl.uniform1f(u.u_white, 0);
    gl.uniform1f(u.u_showSprite, 0);
  }

  dispose() {
    this.canvas.remove();
    this.el.classList.remove('lgx', `lgx-${this.kind}`);
  }
}

/* ------------------------------------------------------------------ */
/* Segmentli kontrol                                                    */
/* ------------------------------------------------------------------ */
const SEG_M = 12; // tuvalin kontrolden taşma payı (kalkan düğme + gölge)
const SELECTED = '[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]';

class Segmented {
  constructor(engine, el) {
    this.engine = engine;
    this.el = el;
    this.followsScroll = false;
    // Yavaş, yumuşak kayma (≈0.6 sn); düğme kalkıp süzülür, varınca iner
    this.x = new Spring(0, 0.6, 0.8);
    this.w = new Spring(0, 0.6, 0.8);
    this.lift = new Spring(0, 0.4, 0.62);
    this.jelly = new Jelly(0.8);
    this.landing = false;
    this.pressing = false;
    this.lastRelease = 0;
    this.ready = false;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lgx-seg-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    el.classList.add('lgx-seg');
    this.texSprite = engine.makeTex(false);
    engine.gl.texImage2D(engine.gl.TEXTURE_2D, 0, engine.gl.RGBA, 1, 1, 0, engine.gl.RGBA, engine.gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.readStyle();

    this.onDown = (e) => this.down(e);
    this.onMove = (e) => this.move(e);
    this.onUp = (e) => this.up(e, false);
    this.onCancel = (e) => this.up(e, true);
    this.onClick = (e) => {
      // dokunma/sürükleme seçimini kendimiz yaptık; tarayıcının ardından gelen tıklamasını yut
      if (e.isTrusted && e.detail > 0 && performance.now() - this.lastRelease < 700) { e.preventDefault(); e.stopPropagation(); }
    };
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('click', this.onClick, true);
    this.mo = new MutationObserver(() => { this.sync(true); this.snapshotSoon(); });
    this.mo.observe(el, { attributes: true, subtree: true, childList: true, characterData: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-checked', 'class'] });
    this.ro = new ResizeObserver(() => { this.sync(false); this.snapshotSoon(60); });
    this.ro.observe(el);
    this.sync(false);
    this.snapshotSoon(30);
  }

  get buttons() { return [...this.el.querySelectorAll(':scope > button')]; }
  get selIndex() { return this.buttons.findIndex(b => b.matches(SELECTED)); }

  readStyle() {
    this.knobCol = parseColor(cssVar('--surface'), [1, 1, 1, 1]);
    this.track = parseColor(getComputedStyle(this.el).backgroundColor, [0.94, 0.95, 0.97, 1]);
    this.dirty = true;
    this.snapshotSoon(80);
  }

  /** Düğmenin kontrol içindeki merkezi ve genişliği */
  geom(b) { return { cx: b.offsetLeft + b.offsetWidth / 2, w: b.offsetWidth, y: b.offsetTop, h: b.offsetHeight }; }

  /** x konumundaki genişlik: komşu düğmeler arasında yumuşak geçiş */
  widthAt(x) {
    const g = this.buttons.map(b => this.geom(b));
    if (!g.length) return 0;
    if (x <= g[0].cx) return g[0].w;
    for (let i = 0; i < g.length - 1; i++) if (x <= g[i + 1].cx) return lerp(g[i].w, g[i + 1].w, (x - g[i].cx) / (g[i + 1].cx - g[i].cx));
    return g[g.length - 1].w;
  }
  nearest(x) {
    let best = 0, bd = Infinity;
    this.buttons.forEach((b, i) => { const d = Math.abs(this.geom(b).cx - x); if (d < bd) { bd = d; best = i; } });
    return best;
  }

  /** Seçim değişince düğme oraya kayar */
  sync(animate) {
    if (!this.el.classList.contains('lgx-seg')) this.el.classList.add('lgx-seg');
    if (this.canvas.parentNode !== this.el) this.el.appendChild(this.canvas);
    const i = this.selIndex;
    const bs = this.buttons;
    this.has = i >= 0;
    if (!this.has) { this.engine.kick(); this.dirty = true; return; }
    const g = this.geom(bs[i]);
    this.btnH = g.h; this.btnY = g.y;
    if (!this.pressing) {
      if (animate && this.ready && !reduceMotion()) { this.x.t = g.cx; this.w.t = g.w; }
      else { this.x.snap(g.cx); this.w.snap(g.w); }
    }
    this.ready = true;
    this.dirty = true;
    this.engine.kick();
  }

  // Etiket katmanı: kontrolün kendisi (düğme hariç) küçük bir görüntü olarak alınır
  snapshotSoon(delay = 160) {
    clearTimeout(this.snapT);
    this.snapT = setTimeout(() => this.snapshot(), delay);
  }
  async snapshot() {
    if (!this.el.isConnected) return;
    if (this.pressing || this.lift.v > 0.01) { this.snapshotSoon(300); return; }
    const el = this.el, W = el.offsetWidth, H = el.offsetHeight;
    if (W < 4 || H < 4) return;
    try {
      const css = await getFontCSS(el);
      const cv = await toCanvas(el, {
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        width: W, height: H,
        filter: (n) => n !== this.canvas,
        fontEmbedCSS: css || undefined,
        skipFonts: !css,
        cacheBust: false
      });
      if (this.disposed) return;
      const gl = this.engine.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.texSprite);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.hasSprite = true;
    } catch (err) {
      console.warn('Segment görüntüsü alınamadı:', err);
    }
  }

  // ---- Dokunma ----
  localX(e) { return e.clientX - this.el.getBoundingClientRect().left - this.el.clientLeft; }
  clampX(x) {
    const bs = this.buttons;
    if (!bs.length) return x;
    const a = this.geom(bs[0]), b = this.geom(bs[bs.length - 1]);
    return clamp(x, a.cx - a.w * 0.15, b.cx + b.w * 0.15);
  }
  down(e) {
    if (this.pid != null || (e.pointerType === 'mouse' && e.button !== 0) || !this.has) return;
    const btn = e.target.closest?.('button');
    if ((!btn || btn.parentElement !== this.el) && e.target !== this.el) return;
    this.pid = e.pointerId;
    this.startX = e.clientX; this.startY = e.clientY;
    this.pressing = true;
    this.dragging = false;
    this.landing = false;
    this.downX = this.localX(e);
    this.lift.t = 1;
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    this.engine.kick();
  }
  move(e) {
    if (e.pointerId !== this.pid) return;
    const x = this.localX(e);
    if (!this.dragging && Math.abs(x - this.downX) > 6) this.dragging = true;
    if (!this.dragging) return;
    this.x.t = this.clampX(x);
    this.w.t = this.widthAt(this.x.t);
    this.engine.kick();
  }
  up(e, cancel) {
    if (e.pointerId !== this.pid) return;
    this.pid = null;
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    this.pressing = false;
    const bs = this.buttons;
    const cur = this.selIndex;
    const i = cancel ? cur : this.nearest(this.dragging ? this.x.t : this.downX);
    const target = bs[i] || bs[cur];
    if (target) { const g = this.geom(target); this.x.t = g.cx; this.w.t = g.w; }
    // Düğme hedefe varana kadar havada kalır, sonra iner
    if (Math.abs(this.x.v - this.x.t) > 3) this.landing = true;
    else this.lift.t = 0;
    if (!cancel) {
      this.lastRelease = performance.now();
      if (i !== cur && bs[i] && !bs[i].disabled) bs[i].click(); // React onClick (isTrusted=false geçer)
    }
    if (reduceMotion()) { this.x.snap(this.x.t); this.w.snap(this.w.t); this.lift.snap(0); this.landing = false; }
    this.engine.kick();
  }

  step(dt) {
    this.x.step(dt); this.w.step(dt);
    if (this.landing && Math.abs(this.x.v - this.x.t) < 10) { this.landing = false; this.lift.t = 0; }
    this.lift.step(dt); this.jelly.update(this.x.vel, dt);
    const lifted = this.lift.v > 0.02;
    if (lifted !== this.liftedCls) { this.liftedCls = lifted; this.el.classList.toggle('lgx-lifted', lifted && this.hasSprite); }
    return this.pressing || this.landing || !this.x.settled || !this.w.settled || !this.lift.settled || !this.jelly.settled;
  }

  prepare() {
    const el = this.el;
    const W = el.clientWidth, H = el.clientHeight;
    if (W < 4 || H < 4) return null;
    const r = el.getBoundingClientRect();
    if (r.bottom < -40 || r.top > window.innerHeight + 40) return null;
    const px = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round((W + 2 * SEG_M) * px), ch = Math.round((H + 2 * SEG_M) * px);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.geo = { W, H, px, cw, ch };
    return this.geo;
  }

  uniforms(gl, u) {
    const { W, H, px } = this.geo, dark = isDark();
    const lift = clamp(this.lift.v, 0, 1.2), j = this.jelly.get();
    const bh = this.btnH || H - 8, by = this.btnY ?? 4;
    const kw = this.w.v + 14 * lift, kh = bh + 14 * lift;
    const cx = (SEG_M + this.x.v) * px, cy = (SEG_M + by + bh / 2) * px;
    gl.uniform1i(u.u_mode, 1);
    gl.uniform1f(u.u_px, px);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texSprite);
    gl.uniform1i(u.u_src, 0);
    gl.uniform4f(u.u_spRect, SEG_M * px, SEG_M * px, W * px, H * px);
    gl.uniform3f(u.u_page, this.track[0], this.track[1], this.track[2]);
    gl.uniform4f(u.u_dim, 0, 0, 0, 0);
    gl.uniform4f(u.u_shape, cx, cy, (kw / 2) * px, (kh / 2) * px);
    gl.uniform3f(u.u_shapeX, (kh / 2) * px, j.ang, j.s);
    gl.uniform1f(u.u_op, this.has ? 1 : 0);
    gl.uniform1f(u.u_disp, 0.18);
    gl.uniform1f(u.u_thick, 30 * px);
    gl.uniform1f(u.u_bezel, 18 * px);
    gl.uniform1f(u.u_refr, 1.0);
    gl.uniform1f(u.u_frost, 0);
    gl.uniform1f(u.u_zoom, 1 + 0.16 * lift);
    gl.uniform1f(u.u_veil, 0.04);
    gl.uniform3f(u.u_veilCol, 1, 1, 1);
    gl.uniform1f(u.u_sat, 1.15);
    gl.uniform1f(u.u_bright, 1.02);
    gl.uniform4f(u.u_tint, 0, 0, 0, 0);
    gl.uniform1f(u.u_rimI, dark ? 0.5 : 0.75);
    gl.uniform1f(u.u_rimW, 1.2 * px);
    gl.uniform1f(u.u_glareI, 0.5);
    gl.uniform1f(u.u_glareR, 7 * px);
    gl.uniform1f(u.u_fresnel, 0.45);
    gl.uniform1f(u.u_white, this.hasSprite ? clamp(1 - lift * 1.6, 0, 1) : 1);
    gl.uniform3f(u.u_whiteCol, this.knobCol[0], this.knobCol[1], this.knobCol[2]);
    gl.uniform1f(u.u_shA, dark ? 0.35 : 0.14);
    gl.uniform1f(u.u_shR, (6 + 10 * lift) * px);
    gl.uniform1f(u.u_shY, (1 + 4 * lift) * px);
    gl.uniform1f(u.u_showSprite, this.hasSprite && lift > 0.02 ? 1 : 0);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.snapT);
    this.mo.disconnect(); this.ro.disconnect();
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('click', this.onClick, true);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    this.canvas.remove();
    this.el.classList.remove('lgx-seg', 'lgx-lifted');
    this.engine.gl.deleteTexture(this.texSprite);
  }
}

/* ------------------------------------------------------------------ */
/* Otomatik bulma                                                      */
/* ------------------------------------------------------------------ */
const KINDS = [['.topbar', 'topbar'], ['.modal', 'modal'], ['.toast', 'toast']];
let engine = null;

/** Uygulama açılışında bir kez çağrılır. @returns {boolean} WebGL camı etkin mi */
export function initGlassUI() {
  if (engine || typeof window === 'undefined' || !supportsGlassTabBar()) return !!engine;
  try { engine = new Engine(); } catch (err) { console.warn('Liquid Glass motoru başlatılamadı:', err); return false; }
  document.documentElement.classList.add('lgx-on');

  const tracked = new Map();
  const scan = () => {
    for (const [sel, kind] of KINDS) {
      for (const el of document.querySelectorAll(sel)) {
        if (tracked.has(el)) continue;
        const s = new Panel(engine, el, kind);
        tracked.set(el, s); engine.add(s);
      }
    }
    for (const el of document.querySelectorAll('.segmented')) {
      if (tracked.has(el)) continue;
      const s = new Segmented(engine, el);
      tracked.set(el, s); engine.add(s);
    }
    for (const [el, s] of tracked) {
      if (el.isConnected) continue;
      tracked.delete(el); engine.remove(s);
    }
  };
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true });
  scan();
  return true;
}
