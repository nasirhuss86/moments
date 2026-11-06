import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { GalleryLayout, Photo } from '../../../types';
import { dayKey, monthKey } from '../../../utils/format';

export type Granularity = 'month' | 'day' | 'none';

export interface Section {
  key: string;
  granularity: Granularity;
  /** Timestamp of the first photo, used by headers to format their label. */
  iso: string;
  photos: Photo[];
}

export interface PlacedTile {
  photo: Photo;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedHeader {
  section: Section;
  y: number;
  h: number;
  /** Horizontal extent for headers that sit above one block in a row; full width when omitted. */
  x?: number;
  w?: number;
}

export interface Geometry {
  tiles: PlacedTile[];
  headers: PlacedHeader[];
  height: number;
}

/** Lets a newly mounted layout scroll back to the photo the user was looking at. */
export interface Anchor {
  id: string;
  /** Distance from the top of the viewport to the photo's top edge. */
  offset: number;
}
export type AnchorRef = { current: Anchor | null };

/** The contract every gallery layout implements. Data, selection and actions all come from the host. */
export interface GalleryLayoutProps {
  sections: Section[];
  width: number;
  selection: Set<string>;
  selecting: boolean;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string) => void;
  onToggleGroup: (ids: string[]) => void;
  anchor?: AnchorRef;
  /** Preview mode (Settings cards): render only the top `maxHeight` px, no virtualization. */
  maxHeight?: number;
}

export interface GalleryLayoutDefinition {
  id: GalleryLayout;
  name: string;
  description: string;
  icon: LucideIcon;
  /** How the timeline is grouped when a page doesn't ask for something specific. */
  timeline: Granularity;
  /** False for layouts that are always one continuous feed (no date breaks). */
  dateSections: boolean;
  /** Extends to the screen edges on phones. */
  bleedOnMobile: boolean;
  Component: ComponentType<GalleryLayoutProps>;
}

export function buildSections(photos: Photo[], granularity: Granularity, dateField: 'takenAt' | 'addedAt'): Section[] {
  if (granularity === 'none' || photos.length === 0) {
    return photos.length ? [{ key: 'all', granularity: 'none', iso: photos[0][dateField], photos }] : [];
  }
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const p of photos) {
    const iso = p[dateField];
    const key = granularity === 'month' ? monthKey(iso) : dayKey(iso);
    if (!cur || cur.key !== key) {
      cur = { key, granularity, iso, photos: [] };
      out.push(cur);
    }
    cur.photos.push(p);
  }
  return out;
}

/** Uniform grid placement shared by the Timeline and Studio layouts. */
export function placeGrid(
  sections: Section[],
  o: { width: number; cols: number; gap: number; headerH: (s: Section) => number; sectionGap: number },
): Geometry {
  const size = (o.width - o.gap * (o.cols - 1)) / o.cols;
  const tiles: PlacedTile[] = [];
  const headers: PlacedHeader[] = [];
  let y = 0;
  sections.forEach((s, si) => {
    const hh = s.granularity === 'none' ? 0 : o.headerH(s);
    if (hh) headers.push({ section: s, y, h: hh });
    y += hh;
    s.photos.forEach((photo, i) => {
      const col = i % o.cols;
      const row = Math.floor(i / o.cols);
      tiles.push({ photo, x: col * (size + o.gap), y: y + row * (size + o.gap), w: size, h: size });
    });
    const rows = Math.ceil(s.photos.length / o.cols);
    y += rows * size + Math.max(0, rows - 1) * o.gap;
    if (si < sections.length - 1) y += o.sectionGap;
  });
  return { tiles, headers, height: y };
}

/**
 * Flowing day groups: consecutive small groups share a row, each with its
 * own heading above its photos. A group that doesn't fit in the remaining
 * columns starts a new row; groups wider than a row wrap across full rows.
 */
export function placeFlowingGrid(
  sections: Section[],
  o: { width: number; cols: number; gap: number; headerH: number; rowGap: number },
): Geometry {
  const size = (o.width - o.gap * (o.cols - 1)) / o.cols;
  const tiles: PlacedTile[] = [];
  const headers: PlacedHeader[] = [];
  let bandTop = 0;
  let col = 0;
  let bandRows = 0;

  const closeBand = () => {
    if (bandRows === 0) return;
    bandTop += o.headerH + bandRows * size + (bandRows - 1) * o.gap + o.rowGap;
    col = 0;
    bandRows = 0;
  };

  for (const s of sections) {
    const n = s.photos.length;
    if (n > o.cols - col) closeBand();
    const span = Math.min(n, o.cols);
    const x = col * (size + o.gap);
    const w = span * size + (span - 1) * o.gap;
    headers.push({ section: s, y: bandTop, h: o.headerH, x, w });
    s.photos.forEach((photo, i) => {
      const c = col + (i % span);
      const r = Math.floor(i / span);
      tiles.push({ photo, x: c * (size + o.gap), y: bandTop + o.headerH + r * (size + o.gap), w: size, h: size });
    });
    const rows = Math.ceil(n / span);
    bandRows = Math.max(bandRows, rows);
    col += span;
    if (rows > 1 || col >= o.cols) closeBand();
  }
  closeBand();
  return { tiles, headers, height: Math.max(0, bandTop - o.rowGap) };
}

/** Short place summary for a section, e.g. "Kyoto, Santorini & 2 more". */
export function placesSummary(photos: Photo[]): string | null {
  const places: string[] = [];
  for (const p of photos) {
    const city = p.location?.split(',')[0].trim();
    if (city && city !== 'Home' && city !== 'Garden' && !places.includes(city)) places.push(city);
  }
  if (!places.length) return null;
  if (places.length <= 2) return places.join(' & ');
  return `${places.slice(0, 2).join(', ')} & ${places.length - 2} more`;
}
