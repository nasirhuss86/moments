import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { byTakenDesc, useLibrary } from '../stores/library';
import type { Filter, Photo } from '../types';

export const RECENT_DAYS = 30;

export function useActivePhotos(): Photo[] {
  const photos = useLibrary((s) => s.photos);
  return useMemo(() => photos.filter((p) => !p.deletedAt).sort(byTakenDesc), [photos]);
}

export function applyFilter(photos: Photo[], filter: Filter): Photo[] {
  switch (filter) {
    case 'all':
      return photos;
    case 'recent': {
      const cutoff = Date.now() - RECENT_DAYS * 86_400_000;
      return [...photos]
        .filter((p) => new Date(p.addedAt).getTime() >= cutoff)
        .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    }
    case 'favorites':
      return photos.filter((p) => p.isFavorite);
    case 'videos':
      return photos.filter((p) => p.isVideo);
    case 'screenshots':
      return photos.filter((p) => p.category === 'screenshots');
    case 'located':
      return photos.filter((p) => p.gps || p.location);
    default: {
      const year = Number(filter.slice(5));
      return photos.filter((p) => new Date(p.takenAt).getFullYear() === year);
    }
  }
}

export function usePhotosById(ids: string[]): Photo[] {
  const photos = useLibrary(useShallow((s) => s.photos));
  return useMemo(() => {
    const map = new Map(photos.map((p) => [p.id, p]));
    return ids.map((id) => map.get(id)).filter((p): p is Photo => Boolean(p && !p.deletedAt));
  }, [photos, ids]);
}

/** Client-side search over decrypted metadata. Nothing is sent to a server. */
export function matchesQuery(photo: Photo, q: string, albumTitles: string[] = []): boolean {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return false;
  const d = new Date(photo.takenAt);
  const haystack = [
    photo.title,
    photo.fileName,
    photo.location ?? '',
    photo.camera ?? '',
    photo.lens ?? '',
    photo.mimeType,
    photo.category,
    photo.gps ? 'located location places map' : '',
    photo.isVideo ? 'video videos' : 'photo photos',
    photo.isFavorite ? 'favorite favorites' : '',
    ...photo.tags,
    ...albumTitles,
    d.toLocaleString(undefined, { month: 'long' }),
    String(d.getFullYear()),
  ]
    .join(' ')
    .toLowerCase();
  return terms.every((t) => haystack.includes(t));
}
