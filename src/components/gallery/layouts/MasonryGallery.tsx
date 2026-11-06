import { useMemo } from 'react';
import type { Geometry, GalleryLayoutProps, PlacedHeader, PlacedTile } from './types';
import { aspect } from '../../../utils/image';
import { GalleryCanvas } from './GalleryCanvas';
import { MosaicHeader } from './headers';
import { PhotoTile } from '../PhotoTile';

/** Column count grows with width: 2 on phones, 3 on large phones, 4 → 7 from laptop to ultrawide. */
function columns(width: number) {
  const target = 150 + Math.min(100, Math.max(0, (width - 400) * 0.16));
  const gap = width < 640 ? 5 : width < 1000 ? 8 : 10;
  const cols = Math.floor((width + gap) / (target + gap));
  return { cols: Math.min(7, Math.max(2, cols)), gap };
}

function layoutMasonry(sections: GalleryLayoutProps['sections'], width: number): Geometry {
  const { cols, gap } = columns(width);
  const colW = (width - gap * (cols - 1)) / cols;
  const headerH = width < 640 ? 40 : 46;
  const sectionGap = width < 640 ? 18 : 28;
  const tiles: PlacedTile[] = [];
  const headers: PlacedHeader[] = [];
  let y = 0;
  sections.forEach((s, si) => {
    if (s.granularity !== 'none') {
      headers.push({ section: s, y, h: headerH });
      y += headerH;
    }
    const colY = new Array<number>(cols).fill(y);
    for (const photo of s.photos) {
      // Shortest column first keeps the columns balanced.
      let c = 0;
      for (let i = 1; i < cols; i++) if (colY[i] < colY[c] - 1) c = i;
      const h = Math.round(colW / Math.min(2.4, Math.max(0.42, aspect(photo))));
      tiles.push({ photo, x: c * (colW + gap), y: colY[c], w: colW, h });
      colY[c] += h + gap;
    }
    y = Math.max(...colY) - gap + (si < sections.length - 1 ? sectionGap : 0);
  });
  return { tiles, headers, height: Math.max(0, y) };
}

export function MasonryGallery(props: GalleryLayoutProps) {
  const { sections, width, selection, selecting, onOpen, onToggleSelect, onToggleGroup, anchor, maxHeight } = props;
  const geometry = useMemo(() => layoutMasonry(sections, width), [sections, width]);
  const radius = width < 640 ? 12 : 14;

  return (
    <GalleryCanvas
      geometry={geometry}
      anchor={anchor}
      maxHeight={maxHeight}
      renderHeader={(h) => <MosaicHeader section={h.section} selection={selection} selecting={selecting} onToggleGroup={onToggleGroup} />}
      renderTile={(t) => (
        <PhotoTile
          key={t.photo.id}
          variant="mosaic"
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
