/**
 * Turns image formats browsers can't display (HEIC/HEIF, camera RAW) into a
 * displayable image, entirely on this device. Heavy decoders load on demand.
 */

const RAW_EXT = /\.(arw|cr2|cr3|nef|nrw|dng|raf|orf|rw2|pef|srw|3fr|erf|kdc|mrw|x3f)$/i;
const HEIC_EXT = /\.(heic|heif)$/i;

export const isHeic = (name: string, type = '') => HEIC_EXT.test(name) || /image\/hei[cf]/.test(type);
export const isRaw = (name: string) => RAW_EXT.test(name);
const TIFF_EXT = /\.(tif|tiff)$/i;
export const isTiff = (name: string, type = '') => TIFF_EXT.test(name) || /image\/x?-tiff/.test(type);

/** Returns a JPEG/PNG blob the browser can draw, or null if the format can't be converted. */
export async function toDisplayable(blob: Blob, name: string): Promise<Blob | null> {
  if (isHeic(name, blob.type)) {
    try {
      const { default: heic2any } = await import('heic2any');
      const out = await heic2any({ blob, toType: 'image/jpeg', quality: 0.9 });
      return Array.isArray(out) ? out[0] : out;
    } catch {
      return null;
    }
  }
  if (isRaw(name)) {
    try {
      const exifr = (await import('exifr')).default;
      const thumb = await exifr.thumbnail(blob);
      if (thumb) return new Blob([thumb as BlobPart], { type: 'image/jpeg' });
    } catch {
      return null;
    }
  }
  if (isTiff(name, blob.type)) {
    try {
      const exifr = (await import('exifr')).default;
      const thumb = await exifr.thumbnail(blob);
      if (thumb) return new Blob([thumb as BlobPart], { type: 'image/jpeg' });
    } catch {
      // Fall through to the browser decoder when the TIFF has no EXIF thumbnail.
    }
    try {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) {
        bitmap.close();
        return null;
      }
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    } catch {
      return null;
    }
  }
  return null;
}
