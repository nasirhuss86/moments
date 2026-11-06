import { BookImage } from 'lucide-react';
import type { Album, Photo } from '../../types';
import { cn } from '../../utils/format';
import { MediaImage } from '../ui/MediaImage';

export function albumCover(album: Album, photos: Map<string, Photo>): Photo | undefined {
  const own = album.coverPhotoId ? photos.get(album.coverPhotoId) : undefined;
  if (own && !own.deletedAt) return own;
  return album.cover;
}

export function AlbumCover({ photo, className }: { photo?: Photo; size?: number; className?: string }) {
  if (!photo) {
    return (
      <div className={cn('flex items-center justify-center bg-primary-soft text-primary-soft-fg', className)}>
        <BookImage size={26} strokeWidth={1.7} aria-hidden />
      </div>
    );
  }
  return (
    <div className={cn('skeleton overflow-hidden', className)}>
      <MediaImage photo={photo} variant="thumb" />
    </div>
  );
}
