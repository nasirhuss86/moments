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
const font = (dpr: number) => `500 ${11.5 * dpr}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

function cssColor(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * `fixed` pins the field to the viewport (extension popup/windows), so it always fills the window
 * even when the content is shorter than the window Chrome opened.
 */
export function CipherBackground({ className, fixed }: { className?: string; fixed?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // All mutable animation state lives here (outside React; nothing re-renders).
    const st = {
      // Cells are whole device pixels (cw×ch). With fractional scaling (e.g. 150%), CSS-pixel cells
      // land between pixels and every redraw leaves faint residue, so hovered areas grew brighter.
      cols: 0, rows: 0, dpr: 1, cw: CELL_W, ch: CELL_H, radius: RADIUS,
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
      const x = (i % st.cols) * st.cw;
      const y = Math.floor(i / st.cols) * st.ch;
      ctx.clearRect(x, y, st.cw, st.ch);
      const h = st.heat[i];
      ctx.globalAlpha = BASE_ALPHA + h * 0.75;
      ctx.fillStyle = h > 0.04 ? st.accent : st.fg;
      ctx.fillText(CHARS[st.chars[i]], x + st.cw / 2, y + st.ch / 2 + st.dpr / 2);
    };

    const drawAll = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = font(st.dpr);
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
      st.cw = Math.max(1, Math.round(CELL_W * st.dpr));
      st.ch = Math.max(1, Math.round(CELL_H * st.dpr));
      st.radius = RADIUS * st.dpr;
      st.cols = Math.ceil(canvas.width / st.cw);
      st.rows = Math.ceil(canvas.height / st.ch);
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
      st.px = (e.clientX - r.left) * st.dpr;
      st.py = (e.clientY - r.top) * st.dpr;
      st.inside = st.px >= -st.radius && st.py >= -st.radius && st.px <= canvas.width + st.radius && st.py <= canvas.height + st.radius;
    };
    const onLeave = () => { st.inside = false; };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);

    const frame = (now: number) => {
      st.raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - st.last) / 1000);
      st.last = now;
      ctx.font = font(st.dpr);

      // Warm the cells around the pointer.
      if (st.inside) {
        const c0 = Math.max(0, Math.floor((st.px - st.radius) / st.cw));
        const c1 = Math.min(st.cols - 1, Math.floor((st.px + st.radius) / st.cw));
        const r0 = Math.max(0, Math.floor((st.py - st.radius) / st.ch));
        const r1 = Math.min(st.rows - 1, Math.floor((st.py + st.radius) / st.ch));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const dx = c * st.cw + st.cw / 2 - st.px;
            const dy = r * st.ch + st.ch / 2 - st.py;
            const t = 1 - Math.sqrt(dx * dx + dy * dy) / st.radius;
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

  return <canvas ref={ref} aria-hidden className={cn('pointer-events-none inset-0', fixed ? 'fixed h-dvh w-screen' : 'absolute size-full', className)} />;
}
