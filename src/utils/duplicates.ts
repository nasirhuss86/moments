import type { Photo } from '../types';

export interface DuplicateGroup {
  id: string;
  kind: 'exact' | 'similar';
  photos: Photo[];
  /** Suggested photo to keep: largest resolution, then favorite, then oldest. */
  keep: string;
}

const SIMILAR_BITS = 5;

function popcount(n: bigint) {
  let c = 0;
  while (n) {
    n &= n - 1n;
    c++;
  }
  return c;
}

function best(list: Photo[]) {
  return [...list].sort((a, b) => b.width * b.height - a.width * a.height || Number(b.isFavorite) - Number(a.isFavorite) || a.addedAt.localeCompare(b.addedAt))[0];
}

/**
 * Exact copies share a keyed content fingerprint. "Looks the same" uses the
 * 64-bit difference hash computed at upload (resized or recompressed copies).
 */
export function findDuplicates(all: Photo[]): DuplicateGroup[] {
  const photos = all.filter((p) => !p.deletedAt);
  const groups: DuplicateGroup[] = [];
  const grouped = new Set<string>();

  const byHash = new Map<string, Photo[]>();
  for (const p of photos) if (p.contentHash) byHash.set(p.contentHash, [...(byHash.get(p.contentHash) ?? []), p]);
  for (const [h, list] of byHash) {
    if (list.length < 2) continue;
    list.forEach((p) => grouped.add(p.id));
    groups.push({ id: `x-${h}`, kind: 'exact', photos: list, keep: best(list).id });
  }

  const hashed = photos.filter((p) => p.dhash && !grouped.has(p.id) && !p.isVideo).map((p) => ({ p, h: BigInt(`0x${p.dhash}`) }));
  // Bucket by the first byte of each half to avoid an all-pairs scan on large libraries.
  const buckets = new Map<string, typeof hashed>();
  for (const e of hashed) {
    for (const k of [`a${e.p.dhash!.slice(0, 2)}`, `b${e.p.dhash!.slice(8, 10)}`]) buckets.set(k, [...(buckets.get(k) ?? []), e]);
  }
  const parent = new Map<string, string>();
  const find = (x: string): string => (parent.get(x) === x || !parent.has(x) ? x : find(parent.get(x)!));
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (popcount(list[i].h ^ list[j].h) <= SIMILAR_BITS) {
          const a = find(list[i].p.id);
          const b = find(list[j].p.id);
          if (!parent.has(a)) parent.set(a, a);
          parent.set(b, a);
        }
      }
    }
  }
  const clusters = new Map<string, Photo[]>();
  for (const e of hashed) {
    if (!parent.has(e.p.id)) continue;
    const root = find(e.p.id);
    clusters.set(root, [...(clusters.get(root) ?? []), e.p]);
  }
  for (const [root, list] of clusters) {
    if (list.length < 2) continue;
    groups.push({ id: `s-${root}`, kind: 'similar', photos: list, keep: best(list).id });
  }
  return groups.sort((a, b) => b.photos.length - a.photos.length);
}
