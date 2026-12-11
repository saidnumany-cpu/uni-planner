/**
 * Camların arkasındaki sayfa içeriği için paylaşılan anlık görüntü (snapshot).
 *
 * WebGL, DOM'un arkasını doğrudan okuyamaz. Bu yüzden ana içerik alanı (#main) bütün
 * yüksekliğiyle bir kez tuvale çizilir; kaydırırken yeniden çizmek gerekmez — her cam,
 * kaydırma miktarı kadar kaydırılmış görüntüyü örnekler. İçerik değişince (sekme değişimi,
 * yeni ödev vb.) kaydırma durduktan sonra görüntü sessizce yenilenir.
 * Tüm cam yüzeyler (alt menü, üst bar, modallar, FAB, bildirimler) aynı görüntüyü kullanır.
 */
import { toCanvas, getFontEmbedCSS } from 'html-to-image';

const MAX_TEX = 8192;
const subscribers = new Set();
let latest = null;
let fontCSS = null;
let running = false;
let queued = false;
let timer = 0;
let lastScroll = 0;
let failures = 0;
let mo = null;
let ro = null;
let observed = null;
let started = false;

const getTarget = () => document.getElementById('main');
const pageColor = () => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f6f7fb';

/** html-to-image için yazı tipi CSS'i (bir kez hesaplanır) */
export async function getFontCSS(el = document.body) {
  if (fontCSS === null) {
    try { fontCSS = await getFontEmbedCSS(el); } catch { fontCSS = ''; }
  }
  return fontCSS;
}

// Sabit konumlu katmanlar (FAB, bildirimler) kaydırılan içerikle birlikte hareket etmez
export const skipFixed = (node) => !(node instanceof Element) || getComputedStyle(node).position !== 'fixed';

async function capture() {
  const el = getTarget();
  if (!el) return;
  watch(el);
  const rect = el.getBoundingClientRect();
  const w = Math.ceil(el.scrollWidth || rect.width);
  const h = Math.ceil(Math.max(el.scrollHeight, rect.height));
  if (w < 8 || h < 8) return;
  // Arkası kırılıp buzlandığı için 2x yeterli; çok uzun sayfada doku sınırına sığdır
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ratio = Math.max(0.5, Math.min(dpr, MAX_TEX / h, MAX_TEX / w));
  const css = await getFontCSS(el);
  const scrollX = window.scrollX, scrollY = window.scrollY;
  const canvas = await toCanvas(el, {
    pixelRatio: ratio,
    width: w,
    height: h,
    backgroundColor: pageColor(),
    fontEmbedCSS: css || undefined,
    skipFonts: !css,
    filter: skipFixed,
    cacheBust: false,
    imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
  });
  latest = {
    canvas,
    docX: rect.left + scrollX,   // belge koordinatı: kaydırmadan bağımsız
    docY: rect.top + scrollY,
    width: w,
    height: h,
    texPx: canvas.width / w,
    version: (latest?.version || 0) + 1
  };
  for (const fn of subscribers) fn(latest);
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
    if (queued && subscribers.size) { queued = false; refreshBackdrop(250); }
  }
}

/** Kaydırma ya da etkileşim sürerken ana iş parçacığını meşgul etmemek için bekler */
export function refreshBackdrop(delay = 450) {
  if (!subscribers.size || failures > 5) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (performance.now() - lastScroll < 300) { refreshBackdrop(300); return; }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 0));
    idle(() => run(), { timeout: 600 });
  }, delay);
}

const onScroll = () => { lastScroll = performance.now(); };

// #main, oturum açma/çıkışta yeniden oluşabilir: hangi öğeyi izlediğimizi takip et
function watch(el) {
  if (observed === el) return;
  mo?.disconnect(); ro?.disconnect();
  observed = el;
  mo = new MutationObserver(() => refreshBackdrop());
  mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'aria-checked', 'aria-current', 'aria-selected', 'aria-pressed', 'open', 'value', 'checked'] });
  ro = new ResizeObserver(() => refreshBackdrop(200));
  ro.observe(el);
}

function start() {
  if (started) return;
  started = true;
  window.addEventListener('scroll', onScroll, { passive: true });
  document.fonts?.ready?.then(() => refreshBackdrop(100));
  // tema değişince sayfa renkleri değişir
  new MutationObserver(() => refreshBackdrop(120)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // #main sonradan eklenirse (giriş ekranından sonra) yakala
  new MutationObserver(() => {
    const el = getTarget();
    if (el && el !== observed) { watch(el); refreshBackdrop(150); }
  }).observe(document.body, { childList: true, subtree: true });
}

/** Görüntü her yenilendiğinde fn çağrılır; varsa son görüntü hemen verilir */
export function subscribeBackdrop(fn) {
  start();
  subscribers.add(fn);
  if (latest) fn(latest);
  else refreshBackdrop(0);
  return () => subscribers.delete(fn);
}
