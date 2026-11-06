import { createContext, useContext } from 'react';

/**
 * The element that scrolls the page content. On desktop that's the rounded
 * content card; on phones it's the window (null).
 */
export const ScrollRootContext = createContext<HTMLElement | null>(null);
export const useScrollRoot = () => useContext(ScrollRootContext);

/** Viewport-relative top of the scroll area and its visible height. */
export function scrollViewport(root: HTMLElement | null) {
  if (!root) return { top: 0, height: window.innerHeight };
  const r = root.getBoundingClientRect();
  return { top: r.top, height: root.clientHeight };
}

export function scrollTarget(root: HTMLElement | null): HTMLElement | Window {
  return root ?? window;
}
