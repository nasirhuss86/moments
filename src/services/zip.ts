import { zip } from 'fflate';
import type { Photo } from '../types';
import { loadVariant } from './media';
import { saveBlob } from '../utils/download';

/** Unique, filesystem-safe names inside the archive. */
function uniqueName(name: string, used: Set<string>) {
  const clean = name.replace(/[\\/:*?"<>|]+/g, '_') || 'file';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  const dot = clean.lastIndexOf('.');
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  for (let i = 2; ; i++) {
    const n = `${base} (${i})${ext}`;
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
}

/** Decrypts originals on this device and saves them as one .zip (stored, not recompressed). */
export async function downloadZip(name: string, photos: Photo[], onProgress?: (done: number, total: number) => void): Promise<void> {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  let done = 0;
  for (const p of photos) {
    const blob = await loadVariant(p, 'orig');
    files[uniqueName(p.fileName, used)] = new Uint8Array(await blob.arrayBuffer());
    onProgress?.(++done, photos.length);
  }
  const data = await new Promise<Uint8Array>((resolve, reject) => zip(files, { level: 0 }, (err, out) => (err ? reject(err) : resolve(out))));
  saveBlob(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${name.replace(/[\\/:*?"<>|]+/g, '_') || 'Moments'}.zip`);
}
