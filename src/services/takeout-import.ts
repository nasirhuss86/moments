import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import { findTakeoutSidecar, parseTakeoutSidecar } from './takeout-sidecars.mjs';
import type { ItemMeta } from '../types';

export interface ArchiveImportFile {
  file: File;
  path: string;
  metadata: Pick<ItemMeta, 'takenAt' | 'gps' | 'description'>;
}
export interface ArchiveImportResult { files: ArchiveImportFile[]; note: string }

type ArchiveMode = 'takeout' | 'apple';
type EntryData = { name: string; chunks: Uint8Array[]; size: number };
const MEDIA_EXTENSION = /\.(?:avif|bmp|gif|heic|heif|jpe?g|png|tiff?|webp|dng|arw|cr2|cr3|nef|raf|orf|rw2|mp4|mov|webm|mkv|m4v|3gp|avi|mts|m2ts|mp3|m4a|wav|aac|flac)$/i;
const SIDECAR_EXTENSION = /(?:\.supplemental-metadata)?\.json$/i;
const decoder = new TextDecoder();

function streamEntries(archive: File, include: (path: string) => boolean, consume: (entry: EntryData) => void | Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    const pending: Promise<void>[] = [];
    const unzip = new Unzip((entry) => {
      if (entry.name.endsWith('/') || !include(entry.name)) return;
      const chunks: Uint8Array[] = [];
      let size = 0;
      let settled = false;
      const task = new Promise<void>((done, fail) => {
        entry.ondata = (error, chunk, final) => {
          if (error) {
            if (!settled) { settled = true; fail(error); }
            return;
          }
          if (chunk?.byteLength) {
            size += chunk.byteLength;
            chunks.push(chunk.slice());
          }
          if (final && !settled) {
            settled = true;
            Promise.resolve(consume({ name: entry.name, chunks, size })).then(done, fail);
          }
        };
      });
      pending.push(task);
      try { entry.start(); } catch (error) { reject(error); }
    });
    unzip.register(UnzipPassThrough);
    unzip.register(UnzipInflate);
    const reader = archive.stream().getReader();
    void (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          unzip.push(value ?? new Uint8Array(), done);
          if (done) break;
        }
        await Promise.all(pending);
        resolve();
      } catch (error) {
        await reader.cancel().catch(() => {});
        reject(error);
      } finally {
        reader.releaseLock();
      }
    })();
  });
}

function basename(path: string) {
  return path.replaceAll('\\', '/').split('/').at(-1) || 'archive-file';
}
function mimeFor(name: string) {
  const extension = name.toLowerCase().split('.').at(-1);
  const types: Record<string, string> = {
    avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp',
    mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', m4v: 'video/mp4',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac',
  };
  return types[extension || ''] || 'application/octet-stream';
}

/** Reads ZIP contents as a byte stream, scans small sidecars first, then emits media files. */
export async function extractArchiveParts(archives: File[], mode: ArchiveMode, onProgress?: (done: number, total: number) => void): Promise<ArchiveImportResult> {
  if (!archives.length) return { files: [], note: mode === 'apple' ? 'Apple CSV metadata is not interpreted; EXIF dates are used where available.' : '' };
  const sidecars: string[] = [];
  const sidecarText = new Map<string, string>();
  const total = archives.reduce((sum, archive) => sum + archive.size, 0);
  let scanned = 0;
  for (const archive of archives) {
    const namespace = 'archive-set::';
    await streamEntries(archive, (path) => mode === 'takeout' && SIDECAR_EXTENSION.test(path), (entry) => {
      if (entry.size > 1_000_000) return;
      const key = namespace + entry.name;
      sidecars.push(key);
      const data = new Uint8Array(entry.size);
      let offset = 0;
      for (const chunk of entry.chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
      sidecarText.set(key, decoder.decode(data));
    });
    scanned += archive.size;
    onProgress?.(scanned, total);
  }

  const output: ArchiveImportFile[] = [];
  for (const archive of archives) {
    await streamEntries(archive, (path) => MEDIA_EXTENSION.test(path), (entry) => {
      const archivePath = 'archive-set::' + entry.name;
      const sidecar = mode === 'takeout' ? findTakeoutSidecar(archivePath, sidecars) : null;
      const metadata = sidecar ? parseTakeoutSidecar(sidecarText.get(sidecar) || '') : {};
      const name = basename(entry.name);
      output.push({
        file: new File(entry.chunks.map((chunk) => chunk.slice().buffer as ArrayBuffer), name, { type: mimeFor(name), lastModified: metadata.takenAt ? Date.parse(metadata.takenAt) : archive.lastModified }),
        path: entry.name,
        metadata,
      });
    });
  }
  return {
    files: output,
    note: mode === 'apple' ? 'Apple CSV metadata is not interpreted; EXIF dates are used where available.' : '',
  };
}