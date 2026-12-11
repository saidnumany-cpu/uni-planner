/**
 * Cam çubuğun arkasındaki sayfa içeriği için anlık görüntü (snapshot).
 *
 * WebGL, DOM'un arkasını doğrudan okuyamaz. Bu yüzden ana içerik alanı (#main) bütün
 * yüksekliğiyle bir kez tuvale çizilir; kaydırırken yeniden çizmek gerekmez — cam, kaydırma
 * miktarı kadar kaydırılmış görüntüyü örnekler. İçerik değişince (sekme değişimi, yeni ödev vb.)
 * kaydırma durduktan sonra görüntü sessizce yenilenir.
 */
import { toCanvas, getFontEmbedCSS } from 'html-to-image';

const MAX_TEX = 8192;

export function createBackdrop({ getTarget, getPageColor, onUpdate }) {
  let fontCSS = null;
  let running = false;
  let queued = false;
  let timer = 0;
  let lastScroll = 0;
  let disposed = false;
  let failures = 0;

  const filter = (node) => {
    if (!(node instanceof Element)) return true;
    // Sabit konumlu katmanlar (FAB, bildirimler) kaydırılan içerikle birlikte hareket etmez
    const pos = getComputedStyle(node).position;
    return pos !== 'fixed';
  };

  async function capture() {
    const el = getTarget();
    if (!el || disposed) return;
    const rect = el.getBoundingClientRect();
    const w = Math.ceil(el.scrollWidth || rect.width);
    const h = Math.ceil(Math.max(el.scrollHeight, rect.height));
    if (w < 8 || h < 8) return;

    // Arkası hafif kırılıp buzlandığı için 2x yeterli; çok uzun sayfada doku sınırına sığdır
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ratio = Math.max(0.5, Math.min(dpr, MAX_TEX / h, MAX_TEX / w));

    if (fontCSS === null) {
      try { fontCSS = await getFontEmbedCSS(el); } catch { fontCSS = ''; }
    }
    const scrollX = window.scrollX, scrollY = window.scrollY;
    const canvas = await toCanvas(el, {
      pixelRatio: ratio,
      width: w,
      height: h,
      backgroundColor: getPageColor(),
      fontEmbedCSS: fontCSS || undefined,
      skipFonts: !fontCSS,
      filter,
      cacheBust: false,
      imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    });
    if (disposed) return;
    // Belge koordinatı: kaydırmadan bağımsız
    onUpdate({
      canvas,
      docX: rect.left + scrollX,
      docY: rect.top + scrollY,
      width: w,
      height: h,
      texPx: canvas.width / w
    });
  }

  async function run() {
    if (running) { queued = true; return; }
    running = true;
    try {
      await capture();
      failures = 0;
    } catch (err) {
      failures++;
      if (failures <= 2) console.warn('Liquid Glass arka plan görüntüsü alınamadı:', err);
    } finally {
      running = false;
      if (queued && !disposed) { queued = false; schedule(250); }
    }
  }

  /** Kaydırma ya da etkileşim sürerken ana iş parçacığını meşgul etmemek için bekler */
  function schedule(delay = 450) {
    if (disposed || failures > 5) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (performance.now() - lastScroll < 300) { schedule(300); return; }
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 0));
      idle(() => run(), { timeout: 600 });
    }, delay);
  }

  const onScroll = () => { lastScroll = performance.now(); };
  window.addEventListener('scroll', onScroll, { passive: true });

  const mo = new MutationObserver(() => schedule());
  const observe = () => {
    const el = getTarget();
    if (el) mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'aria-checked', 'aria-current', 'aria-selected', 'open', 'value', 'checked'] });
  };
  observe();
  const ro = new ResizeObserver(() => schedule(200));
  if (getTarget()) ro.observe(getTarget());
  document.fonts?.ready?.then(() => schedule(100));

  return {
    refresh: (delay) => schedule(delay),
    now: () => run(),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
    }
  };
}
