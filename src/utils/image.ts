import type { Photo } from '../types';

export function aspect(photo: Pick<Photo, 'width' | 'height'>): number {
  return photo.width / photo.height;
}
