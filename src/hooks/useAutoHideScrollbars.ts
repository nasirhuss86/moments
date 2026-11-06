import { useEffect } from 'react';

const HIDE_AFTER_MS = 900;

/** Shows an element's scrollbar while it scrolls, then hides it again. */
export function useAutoHideScrollbars() {
  useEffect(() => {
    const timers = new WeakMap<Element, number>();
    const onScroll = (e: Event) => {
      const t = e.target;
      const el = t === document || t === window ? document.documentElement : (t as Element);
      if (!(el instanceof Element)) return;
      el.classList.add('is-scrolling');
      window.clearTimeout(timers.get(el));
      timers.set(
        el,
        window.setTimeout(() => el.classList.remove('is-scrolling'), HIDE_AFTER_MS),
      );
    };
    // Scroll events don't bubble, so listen in the capture phase to see every scroller.
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
}
