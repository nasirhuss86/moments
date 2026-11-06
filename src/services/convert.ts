/**
 * Turns image formats browsers can't display (HEIC/HEIF, camera RAW) into a
 * displayable image, entirely on this device. Heavy decoders load on demand.
 */

const RAW_EXT = /\.(arw|cr2|cr3|nef|nrw|dng|raf|orf|rw2|pef|srw|3fr|erf|kdc|mrw|x3f)$/i;
const HEIC_EXT = /\.(heic|heif)$/i;

export const isHeic = (name: string, type = '') => HEIC_EXT.test(name) || /image\/hei[cf]/.test(type);
export const isRaw = (name: string) => RAW_EXT.test(name);

/** Returns a JPEG/PNG blob the browser can draw, or null if the format can't be converted. */
export async function toDisplayable(blob: Blob, name: string): Promise<Blob | null> {
  try {
    if (isHeic(name, blob.type)) {
      const { default: heic2any } = await import('heic2any');
      const out = await heic2any({ blob, toType: 'image/jpeg', quality: 0.9 });
      return Array.isArray(out) ? out[0] : out;
    }
    if (isRaw(name)) {
      // RAW files carry a full-size JPEG preview made by the camera.
      const exifr = (await import('exifr')).default;
      const thumb = await exifr.thumbnail(blob);
      if (thumb) return new Blob([thumb as BlobPart], { type: 'image/jpeg' });
    }
  } catch {
    /* unsupported variant */
  }
  return null;
}
