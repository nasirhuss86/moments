/** Real photos/clips for the hero, produced by `npm run landing:lens` (see scripts/landing-lens.mjs). w/h = pixel size. */
export type LensItem = ({ type: 'image'; src: string } | { type: 'video'; src: string; poster: string }) & { w?: number; h?: number };

/** Reads the real size of an item whose manifest entry has none (the poster has the clip's size). */
const withSize = (it: LensItem) =>
  new Promise<LensItem>((resolve) => {
    if (it.w && it.h) return resolve(it);
    const img = new Image();
    img.onload = () => resolve({ ...it, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(it);
    img.src = stillOf(it);
  });

let pending: Promise<LensItem[]> | null = null;

/** The media set, loaded once and shared by the lens, the seal strip and the demo. Empty if none was generated. */
export function loadLensItems(): Promise<LensItem[]> {
  pending ??= fetch('/landing/lens/manifest.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { items?: LensItem[] } | null) => (Array.isArray(m?.items) ? Promise.all(m.items.map(withSize)) : []))
    .catch(() => []);
  return pending;
}

/** A still image for any item (a clip's poster). */
export const stillOf = (it: LensItem) => (it.type === 'video' ? it.poster : it.src);

/** A believable camera-roll name for item n, e.g. IMG_2430.HEIC / VID_2819.MOV (stable per item). */
export const fileNameFor = (it: LensItem, n: number) =>
  `${it.type === 'video' ? 'VID' : 'IMG'}_${String(2041 + ((n * 389) % 7000)).padStart(4, '0')}.${it.type === 'video' ? 'MOV' : 'HEIC'}`;
