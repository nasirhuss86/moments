import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AnchorRef, Geometry, PlacedHeader, PlacedTile } from './types';
import { scrollTarget, scrollViewport, useScrollRoot } from '../../../hooks/useScrollRoot';

const OVERSCAN = 900;

interface CanvasProps {
  geometry: Geometry;
  renderTile: (t: PlacedTile) => ReactNode;
  renderHeader: (h: PlacedHeader) => ReactNode;
  anchor?: AnchorRef;
  maxHeight?: number;
}

/**
 * Absolute-positioned canvas shared by every layout. Only tiles near the
 * viewport are mounted, so thousands of photos cost the same as a few dozen.
 */
export function GalleryCanvas({ geometry, renderTile, renderHeader, anchor, maxHeight }: CanvasProps) {
  const ref = useRef<HTMLDivElement>(null);
  const root = useScrollRoot();
  const [range, setRange] = useState({ top: -OVERSCAN, bottom: 3000 });
  const geo = useRef(geometry);
  geo.current = geometry;

  // Restore the anchor photo when this layout mounts (e.g. after switching layouts).
  useLayoutEffect(() => {
    const a = anchor?.current;
    const el = ref.current;
    if (!a || !el || maxHeight !== undefined) return;
    const tile = geometry.tiles.find((t) => t.photo.id === a.id);
    if (!tile) return;
    // Distance to scroll so the anchor photo lands `a.offset` px below the top of the scroll area.
    const delta = el.getBoundingClientRect().top - scrollViewport(root).top + tile.y - a.offset;
    scrollTarget(root).scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (maxHeight !== undefined) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const vp = scrollViewport(root);
      const rel = el.getBoundingClientRect().top - vp.top; // canvas top relative to the visible area
      const top = -rel - OVERSCAN;
      const bottom = -rel + vp.height + OVERSCAN;
      setRange((prev) => (Math.abs(prev.top - top) < 120 && Math.abs(prev.bottom - bottom) < 120 ? prev : { top, bottom }));

      if (anchor) {
        // Remember the first photo whose top edge is visible (only once the user has scrolled).
        const viewTop = Math.max(0, -rel);
        const first = viewTop > 0 ? geo.current.tiles.find((t) => t.y + t.h * 0.5 >= viewTop) : undefined;
        anchor.current = first ? { id: first.photo.id, offset: rel + first.y } : null;
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    const target = scrollTarget(root);
    target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [geometry.height, anchor, maxHeight, root]);

  const top = maxHeight !== undefined ? 0 : range.top;
  const bottom = maxHeight !== undefined ? maxHeight : range.bottom;
  const tiles = geometry.tiles.filter((t) => t.y + t.h > top && t.y < bottom);
  const headers = geometry.headers.filter((h) => h.y + h.h > top && h.y < bottom);

  return (
    <div ref={ref} className="relative w-full" style={{ height: maxHeight !== undefined ? Math.min(maxHeight, geometry.height) : geometry.height }}>
      {headers.map((h) => (
        <div
          key={`h-${h.section.key}`}
          className="absolute min-w-0"
          style={{ top: h.y, height: h.h, left: h.x ?? 0, width: h.w ?? '100%' }}
        >
          {renderHeader(h)}
        </div>
      ))}
      {tiles.map(renderTile)}
    </div>
  );
}
