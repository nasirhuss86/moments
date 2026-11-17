import { useEffect, useRef } from 'react';
import { cn } from '../../utils/format';

/**
 * "Encrypted" background: a quiet field of ciphertext (hex characters). Near the pointer the
 * characters scramble and light up in the brand colour, as if being decrypted, then settle back.
 * A few random characters flicker while idle.
 *
 * Cheap to run: the field is drawn once, then only the cells that change are redrawn each frame.
 * It pauses while the page is hidden, and with "reduce motion" it is a still field.
 */
const CHARS = '0123456789abcdef';
const CELL_W = 15;
const CELL_H = 19;
const RADIUS = 130;
const BASE_ALPHA = 0.085;
const FONT = '500 11.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function cssColor(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function CipherBackground({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // All mutable animation state lives here (outside React; nothing re-renders).
    const st = {
      cols: 0, rows: 0, dpr: 1,
      chars: new Uint8Array(0), heat: new Float32Array(0), hot: new Set<number>(),
      fg: '#888', accent: '#6d5cff',
      px: -1e4, py: -1e4, inside: false,
      raf: 0, last: 0, flickerAt: 0,
    };

    const readColors = () => {
      st.fg = cssColor('--fg', '#888');
      st.accent = cssColor('--primary', '#6d5cff');
    };

    const drawCell = (i: number) => {
      const x = (i % st.cols) * CELL_W;
      const y = Math.floor(i / st.cols) * CELL_H;
      ctx.clearRect(x, y, CELL_W, CELL_H);
      const h = st.heat[i];
      ctx.globalAlpha = BASE_ALPHA + h * 0.75;
      ctx.fillStyle = h > 0.04 ? st.accent : st.fg;
      ctx.fillText(CHARS[st.chars[i]], x + CELL_W / 2, y + CELL_H / 2 + 0.5);
    };

    const drawAll = () => {
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < st.chars.length; i++) drawCell(i);
    };

    const resize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      st.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * st.dpr);
      canvas.height = Math.round(h * st.dpr);
      st.cols = Math.ceil(w / CELL_W);
      st.rows = Math.ceil(h / CELL_H);
      st.chars = new Uint8Array(st.cols * st.rows);
      st.heat = new Float32Array(st.cols * st.rows);
      st.hot.clear();
      for (let i = 0; i < st.chars.length; i++) st.chars[i] = (Math.random() * CHARS.length) | 0;
      drawAll();
    };

    readColors();
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    // Theme switches change the colours.
    const mo = new MutationObserver(() => { readColors(); drawAll(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    if (reduce) return () => { ro.disconnect(); mo.disconnect(); };

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      st.px = e.clientX - r.left;
      st.py = e.clientY - r.top;
      st.inside = st.px >= -RADIUS && st.py >= -RADIUS && st.px <= r.width + RADIUS && st.py <= r.height + RADIUS;
    };
    const onLeave = () => { st.inside = false; };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);

    const frame = (now: number) => {
      st.raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - st.last) / 1000);
      st.last = now;
      ctx.font = FONT;

      // Warm the cells around the pointer.
      if (st.inside) {
        const c0 = Math.max(0, Math.floor((st.px - RADIUS) / CELL_W));
        const c1 = Math.min(st.cols - 1, Math.floor((st.px + RADIUS) / CELL_W));
        const r0 = Math.max(0, Math.floor((st.py - RADIUS) / CELL_H));
        const r1 = Math.min(st.rows - 1, Math.floor((st.py + RADIUS) / CELL_H));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const dx = c * CELL_W + CELL_W / 2 - st.px;
            const dy = r * CELL_H + CELL_H / 2 - st.py;
            const t = 1 - Math.sqrt(dx * dx + dy * dy) / RADIUS;
            if (t <= 0) continue;
            const i = r * st.cols + c;
            const target = t * t;
            if (target > st.heat[i]) { st.heat[i] = target; st.hot.add(i); }
          }
        }
      }

      // Idle shimmer: a few cells re-encrypt now and then.
      if (now > st.flickerAt && st.chars.length) {
        st.flickerAt = now + 90;
        for (let k = 0; k < 3; k++) {
          const i = (Math.random() * st.chars.length) | 0;
          st.chars[i] = (Math.random() * CHARS.length) | 0;
          st.heat[i] = Math.max(st.heat[i], 0.18);
          st.hot.add(i);
        }
      }

      // Hot cells scramble and cool down; settled cells are drawn once more and dropped.
      for (const i of st.hot) {
        const h = Math.max(0, st.heat[i] - dt * 1.4);
        st.heat[i] = h;
        if (Math.random() < h * 0.6) st.chars[i] = (Math.random() * CHARS.length) | 0;
        drawCell(i);
        if (h === 0) st.hot.delete(i);
      }
    };

    const onVisibility = () => {
      cancelAnimationFrame(st.raf);
      if (!document.hidden) { st.last = performance.now(); st.raf = requestAnimationFrame(frame); }
    };
    document.addEventListener('visibilitychange', onVisibility);
    st.last = performance.now();
    st.raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(st.raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className={cn('pointer-events-none absolute inset-0 size-full', className)} />;
}
