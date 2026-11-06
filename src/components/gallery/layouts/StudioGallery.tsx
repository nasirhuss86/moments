import { useMemo } from 'react';
import type { GalleryLayoutProps } from './types';
import { placeGrid } from './types';
import { GalleryCanvas } from './GalleryCanvas';
import { StudioHeader } from './headers';
import { PhotoTile } from '../PhotoTile';

/**
 * Calm, uniform grid. Phones: 3 columns edge to edge with hairline gaps.
 * Larger screens: 4 → 6 roomy columns with generous gutters.
 */
function columns(width: number) {
  if (width < 640) return { cols: 3, gap: 2 };
  if (width < 1000) return { cols: 4, gap: 10 };
  const gap = 18;
  const cols = Math.floor((width + gap) / (240 + gap));
  return { cols: Math.min(6, Math.max(4, cols)), gap };
}

export function StudioGallery(props: GalleryLayoutProps) {
  const { sections, width, selection, selecting, onOpen, onToggleSelect, onToggleGroup, anchor, maxHeight } = props;
  const phone = width < 640;
  const geometry = useMemo(() => {
    const { cols, gap } = columns(width);
    return placeGrid(sections, {
      width,
      cols,
      gap,
      headerH: (s) => {
        const first = s === sections[0];
        if (phone) return first ? 64 : 84;
        return first ? 76 : 112;
      },
      sectionGap: 0,
    });
  }, [sections, width, phone]);
  const radius = phone ? 0 : 12;

  return (
    <GalleryCanvas
      geometry={geometry}
      anchor={anchor}
      maxHeight={maxHeight}
      renderHeader={(h) => (
        <StudioHeader
          section={h.section}
          selection={selection}
          selecting={selecting}
          onToggleGroup={onToggleGroup}
          // Headers stay aligned with the page text when the grid runs edge to edge.
          className={phone ? 'px-4 sm:px-6' : undefined}
        />
      )}
      renderTile={(t) => (
        <PhotoTile
          key={t.photo.id}
          variant="studio"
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
