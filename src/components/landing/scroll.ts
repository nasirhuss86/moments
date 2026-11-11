import { useEffect, useRef, type RefObject } from 'react';

/**
 * One shared scroll loop for every scroll-driven section. Each registered element
 * gets a `--p` CSS variable (0 → 1 while it scrolls through the viewport) so the
 * animation itself stays in CSS, and an optional callback for discrete state.
 */
type Entry = { el: HTMLElement; cb: RefObject<((p: number) => void) | undefined>; enter: boolean; vars: boolean; last: number };

const entries = new Set<Entry>();
let frame = 0;

const clamp = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

function tick() {
  frame = 0;
  const vh = window.innerHeight;
  for (const e of entries) {
    const r = e.el.getBoundingClientRect();
    const span = r.height - vh;
    // Tall (sticky) sections: progress across the pinned distance. Short ones: entry → exit.
    // `enter` mode always measures entry → exit, even for sections taller than the viewport.
    const p = span > 1 && !e.enter ? clamp(-r.top / span) : clamp((vh - r.top) / (vh + r.height));
    // Skip unchanged values: writing an inherited custom property restyles the whole subtree.
    if (Math.abs(p - e.last) < 0.0005) continue;
    e.last = p;
    if (e.vars) e.el.style.setProperty('--p', p.toFixed(4));
    e.cb.current?.(p);
  }
}

const schedule = () => {
  if (!frame) frame = requestAnimationFrame(tick);
};

/** `vars: false` skips the --p CSS variable for sections that only use the callback. */
export function useScrollProgress<T extends HTMLElement>(onProgress?: (p: number) => void, opts: { enter?: boolean; vars?: boolean } = {}) {
  const enter = Boolean(opts.enter);
  const vars = opts.vars !== false;
  const ref = useRef<T>(null);
  const cb = useRef(onProgress);
  useEffect(() => {
    cb.current = onProgress;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const entry: Entry = { el, cb, enter, vars, last: -1 };
    entries.add(entry);
    if (entries.size === 1) {
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', schedule);
    }
    schedule();
    return () => {
      entries.delete(entry);
      if (!entries.size) {
        window.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', schedule);
      }
    };
  }, [enter, vars]);

  return ref;
}

/** Adds `data-in` to every `[data-reveal]` inside the root once it scrolls into view. */
export function useReveal(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          if (e.isIntersecting) {
            e.target.setAttribute('data-in', '');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.12 },
    );
    el.querySelectorAll('[data-reveal]').forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [root]);
}

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
