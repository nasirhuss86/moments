import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GalleryLayout, Photo } from '../../types';
import { useUi } from '../../stores/ui';
import { useGalleryLayout } from '../../stores/preferences';
import { useOpenPhoto } from '../../hooks/useOpenPhoto';
import { useLibrary } from '../../stores/library';
import { GallerySkeleton } from '../ui/Skeletons';
import { cn } from '../../utils/format';
import { GALLERY_LAYOUTS } from './layouts/registry';
import { buildSections, type Anchor, type Granularity } from './layouts/types';

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

interface FeedProps {
  photos: Photo[];
  /** 'auto' lets the active layout choose (month or day). */
  groupBy?: 'auto' | Granularity;
  dateField?: 'takenAt' | 'addedAt';
  empty?: ReactNode;
  /** Forces a layout (e.g. public share pages) instead of the user's preference. */
  layout?: GalleryLayout;
}

/**
 * The single gallery host used by every page. It owns data, selection and
 * viewer wiring; the user's chosen layout only decides how tiles are placed
 * and drawn. Switching layouts keeps the scroll position on the same photo.
 */
export function PhotoFeed({ photos, groupBy = 'auto', dateField = 'takenAt', empty, layout: forced }: FeedProps) {
  const preferred = useGalleryLayout();
  const layoutId = forced ?? preferred;
  const layout = GALLERY_LAYOUTS[layoutId];
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const anchor = useRef<Anchor | null>(null);
  const selection = useUi((s) => s.selection);
  const selecting = useUi((s) => s.selecting) || selection.size > 0;
  const toggleSelect = useUi((s) => s.toggleSelect);
  const setSelection = useUi((s) => s.setSelection);
  const open = useOpenPhoto();
  const libLoaded = useLibrary((s) => s.loaded);

  const granularity = !layout.dateSections ? 'none' : groupBy === 'auto' ? layout.timeline : groupBy;
  const sections = useMemo(() => buildSections(photos, granularity, dateField), [photos, granularity, dateField]);
  const ids = useMemo(() => photos.map((p) => p.id), [photos]);
  const onOpen = useCallback((id: string) => open(id, ids), [open, ids]);

  const onToggleGroup = useCallback(
    (groupIds: string[]) => {
      const all = groupIds.every((id) => selection.has(id));
      const next = new Set(selection);
      groupIds.forEach((id) => (all ? next.delete(id) : next.add(id)));
      setSelection([...next]);
    },
    [selection, setSelection],
  );

  if (!libLoaded && !forced) return <GallerySkeleton />;
  if (!photos.length && empty) return <>{empty}</>;

  const Layout = layout.Component;
  return (
    <div ref={ref} className={cn('w-full', layout.bleedOnMobile && 'max-sm:-mx-4 max-sm:w-auto')}>
      {width > 0 && (
        <div key={layoutId} className="anim-layout-in">
          <Layout
            sections={sections}
            width={width}
            selection={selection}
            selecting={selecting}
            onOpen={onOpen}
            onToggleSelect={toggleSelect}
            onToggleGroup={onToggleGroup}
            anchor={anchor}
          />
        </div>
      )}
    </div>
  );
}

const noop = () => {};
const EMPTY_SELECTION = new Set<string>();

/** Static, non-interactive render of a real layout, used for the Settings preview cards. */
export function LayoutPreview({ layout, photos, width = 1100, height = 640 }: { layout: GalleryLayout; photos: Photo[]; width?: number; height?: number }) {
  const def = GALLERY_LAYOUTS[layout];
  const sections = useMemo(() => buildSections(photos, def.timeline, 'takenAt'), [photos, def.timeline]);
  const Layout = def.Component;
  return (
    <div inert style={{ width }}>
      <Layout
        sections={sections}
        width={width}
        selection={EMPTY_SELECTION}
        selecting={false}
        onOpen={noop}
        onToggleSelect={noop}
        onToggleGroup={noop}
        maxHeight={height}
      />
    </div>
  );
}
