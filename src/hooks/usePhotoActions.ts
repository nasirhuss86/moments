import { useMemo } from 'react';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import type { Photo } from '../types';
import { loadVariant } from '../services/media';
import { downloadZip } from '../services/zip';
import { saveBlob } from '../utils/download';
import { reportShareDownload } from '../services/notifications';
import { pluralize } from '../utils/format';

export function usePhotoActions() {
  return useMemo(() => {
    const ui = () => useUi.getState();
    const lib = () => useLibrary.getState();

    return {
      async trash(ids: string[]) {
        if (!ids.length) return;
        ui().clearSelection();
        try {
          await lib().trashPhotos(ids);
          ui().toast(`${pluralize(ids.length, 'item')} moved to Trash`, { label: 'Undo', run: () => void lib().restorePhotos(ids) });
        } catch {
          /* store already reported it */
        }
      },

      async favorite(ids: string[], value: boolean) {
        ui().clearSelection();
        try {
          await lib().setFavorite(ids, value);
          ui().toast(value ? 'Added to Favorites' : 'Removed from Favorites');
        } catch {
          /* reported */
        }
      },

      /** One photo saves as-is; several are bundled into a .zip. Decryption happens on this device. */
      async download(photos: Photo[], zipName = 'Moments') {
        if (!photos.length) return;
        try {
          if (photos.length === 1) {
            ui().toast('Decrypting original…');
            saveBlob(await loadVariant(photos[0], 'orig'), photos[0].fileName);
          } else {
            ui().toast(`Preparing ${photos.length} originals…`);
            await downloadZip(zipName, photos);
            ui().toast(`Downloaded ${pluralize(photos.length, 'item')}`);
          }
          reportShareDownload(photos);
        } catch (e) {
          ui().toast((e as Error).message || 'Download failed');
        }
      },

      share(ids: string[]) {
        if (ids.length) ui().openShare({ type: 'items', ids });
      },

      addToAlbum(ids: string[]) {
        ui().openAlbumPicker(ids);
      },
    };
  }, []);
}
