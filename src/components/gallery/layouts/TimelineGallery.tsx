import { useMemo } from 'react';
import type { GalleryLayoutProps } from './types';
import { placeFlowingGrid, placeGrid } from './types';
import { GalleryCanvas } from './GalleryCanvas';
import { TimelineHeader } from './headers';
import { PhotoTile } from '../PhotoTile';

/** Dense square grid: 3 columns on phones, 4 on large phones, 5 → 9 on wider screens. */
function columns(width: number) {
  const gap = width < 640 ? 2 : 4;
  if (width < 480) return { cols: 3, gap };
  if (width < 640) return { cols: 4, gap };
  const cols = Math.floor((width + gap) / (150 + gap));
  return { cols: Math.min(9, Math.max(5, cols)), gap };
}

export function TimelineGallery(props: GalleryLayoutProps) {
  const { sections, width, selection, selecting, onOpen, onToggleSelect, onToggleGroup, anchor, maxHeight } = props;
  const geometry = useMemo(() => {
    const { cols, gap } = columns(width);
    const headerH = width < 640 ? 40 : 46;
    // Days flow side by side; month (or ungrouped) sections get full-width rows.
    if (sections[0]?.granularity === 'day') return placeFlowingGrid(sections, { width, cols, gap, headerH, rowGap: width < 640 ? 6 : 10 });
    return placeGrid(sections, { width, cols, gap, headerH: () => headerH, sectionGap: width < 640 ? 8 : 12 });
  }, [sections, width]);
  const radius = width < 640 ? 2 : 4;

  return (
    <GalleryCanvas
      geometry={geometry}
      anchor={anchor}
      maxHeight={maxHeight}
      renderHeader={(h) => <TimelineHeader section={h.section} selection={selection} selecting={selecting} onToggleGroup={onToggleGroup} />}
      renderTile={(t) => (
        <PhotoTile
          key={t.photo.id}
          variant="timeline"
          photo={t.photo}
          x={t.x}
          y={t.y}
          width={t.w}
          height={t.h}
          radius={radius}
          selected={selection.has(t.photo.id)}
          selecting={selecting}
          onOpen={onOpen}
          onToggleSelect={onToggleSelect}
        />
      )}
    />
  );
}
