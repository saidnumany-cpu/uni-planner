import { useEffect, useLayoutEffect, useRef } from 'react';
import { GlassTabBar, MARGIN } from './renderer.js';
import { createBackdrop } from './backdrop.js';

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Gerçek Liquid Glass alt menü (WebGL2).
 * Cam, simgeler ve seçim damlası tuvale çizilir; düğmeler erişilebilirlik ve klavye için
 * görünmez olarak üstte durur. Çubuğa basılı tutup parmağı kaydırınca cam damla kalkar,
 * altındaki sekmeleri büyüterek kırar ve bırakılınca en yakın sekmeye oturur.
 */
export default function LiquidTabBar({ items, activeTab, badges = {}, onTabChange, theme, onFail }) {
  const navRef = useRef(null);
  const canvasRef = useRef(null);
  const barRef = useRef(null);
  const btnRefs = useRef([]);
  const onChangeRef = useRef(onTabChange);
  onChangeRef.current = onTabChange;
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const activeIndex = Math.max(0, items.findIndex(it => it.id === activeTab));
  const activeRef = useRef(activeIndex);
  activeRef.current = activeIndex;

  // Kurulum
  useLayoutEffect(() => {
    const nav = navRef.current, canvas = canvasRef.current;
    let bar;
    try {
      bar = new GlassTabBar(canvas, nav, { count: itemsRef.current.length, onFail: () => onFailRef.current?.() });
    } catch (err) {
      console.warn('Liquid Glass sekme çubuğu başlatılamadı:', err);
      onFailRef.current?.();
      return;
    }
    barRef.current = bar;
    bar.sel = activeRef.current;
    bar.resize();

    const ro = new ResizeObserver(() => bar.resize());
    ro.observe(nav);
    const onWin = () => bar.resize();
    window.addEventListener('resize', onWin);

    const backdrop = createBackdrop({
      getTarget: () => document.getElementById('main'),
      getPageColor: () => cssVar('--bg') || '#f6f7fb',
      onUpdate: (b) => bar.setBackdrop(b)
    });
    backdrop.refresh(0);
    bar.backdrop = backdrop;

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWin);
      backdrop.dispose();
      bar.dispose();
      barRef.current = null;
    };
  }, []);

  // Simgeler (gizli DOM simgelerinden SVG olarak alınır), etiketler ve rozetler
  const badgeKey = JSON.stringify(badges);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    bar.setItems(items.map((it, i) => ({
      label: it.label,
      badge: badges[it.id] || 0,
      svg: btnRefs.current[i]?.querySelector('svg')?.outerHTML || ''
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, badgeKey]);

  // Tema renkleri
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    bar.setTheme({
      dark: theme === 'dark',
      page: cssVar('--bg'),
      colors: {
        active: cssVar('--primary-text') || '#1d4ed8',
        inactive: cssVar('--text-2') || '#475569',
        badge: cssVar('--danger-solid') || '#dc2626',
        ring: cssVar('--surface') || '#fff'
      }
    });
    bar.backdrop?.refresh(150);
  }, [theme]);

  // Dışarıdan sekme değişince (ör. klavye) damla oraya kayar; sayfa içeriği değişti
  useEffect(() => {
    barRef.current?.setSelected(activeIndex);
    barRef.current?.backdrop?.refresh(350);
  }, [activeIndex]);

  // ---- Dokunma: bas, kaydır, bırak ----
  const local = (e) => {
    const r = navRef.current.getBoundingClientRect();
    // tuval koordinatı (çubuğun dış payı dahil)
    return { x: e.clientX - r.left + MARGIN.x, y: e.clientY - r.top + MARGIN.top };
  };
  const pointerId = useRef(null);
  const onPointerDown = (e) => {
    const bar = barRef.current;
    if (!bar || pointerId.current !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pointerId.current = e.pointerId;
    try { navRef.current.setPointerCapture(e.pointerId); } catch { /* yoksay */ }
    const p = local(e);
    bar.press(p.x, p.y);
  };
  const onPointerMove = (e) => {
    if (e.pointerId !== pointerId.current) return;
    const p = local(e);
    barRef.current?.move(p.x, p.y);
  };
  const end = (cancel) => (e) => {
    if (e.pointerId !== pointerId.current) return;
    pointerId.current = null;
    const bar = barRef.current;
    if (!bar) return;
    const i = bar.release(cancel);
    if (!cancel && i !== activeRef.current) {
      bar.setSelected(i);
      onChangeRef.current?.(itemsRef.current[i].id);
    }
  };

  return (
    <nav
      ref={navRef}
      className="lg-tabbar"
      aria-label="Ana menü"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end(false)}
      onPointerCancel={end(true)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} className="lg-tabbar-canvas" aria-hidden="true" />
      {items.map((item, i) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            ref={el => { btnRefs.current[i] = el; }}
            type="button"
            className="lg-tabbar-item"
            aria-current={activeTab === item.id ? 'page' : undefined}
            // Dokunma/fare seçimi pointer olaylarında; burada yalnızca klavye (detail === 0)
            onClick={(e) => { if (e.detail === 0) onTabChange(item.id); }}
          >
            <Icon size={22} />
            <span>{item.label}</span>
            {badges[item.id] ? <span className="sr-only">, {badges[item.id]} acil</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
