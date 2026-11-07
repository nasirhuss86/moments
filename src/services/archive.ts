import { unzip } from 'fflate';

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 2000;

const MIME_TYPES: Record<string, string> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
  avi: 'video/x-msvideo',
  m4v: 'video/mp4',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  ogv: 'video/ogg',
  webm: 'video/webm',
  aac: 'audio/aac',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

function safePath(raw: string) {
  const normalized = raw.replace(/\\/g, '/');
  const directory = normalized.endsWith('/');
  const path = directory ? normalized.slice(0, -1) : normalized;
  const segments = path.split('/');
  if (
    !path ||
    path.startsWith('/') ||
    /^[a-z]:/i.test(path) ||
    /[\u0000-\u001f]/.test(path) ||
    segments.some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`Unsafe path in ZIP: ${raw}`);
  }
  return { path: segments.join('/'), directory };
}

function mimeType(name: string) {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

/** Decrypts and expands a ZIP locally, rejecting unsafe or oversized archives. */
export async function extractZip(blob: Blob): Promise<{ file: File; path: string }[]> {
  if (blob.size > MAX_ARCHIVE_BYTES) throw new Error('ZIP exceeds the 512 MB extraction limit.');

  const bytes = new Uint8Array(await blob.arrayBuffer());
  let filterError: Error | null = null;
  let count = 0;
  let totalBytes = 0;
  const paths = new Map<string, string>();

  const unpacked = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(
      bytes,
      {
        filter: (entry) => {
          if (filterError) return false;
          try {
            const safe = safePath(entry.name);
            if (safe.directory) return false;
            if (++count > MAX_ENTRIES) throw new Error('ZIP contains more than 2,000 files.');
            if (!Number.isFinite(entry.originalSize) || entry.originalSize < 0) throw new Error('ZIP contains an invalid file size.');
            totalBytes += entry.originalSize;
            if (totalBytes > MAX_EXTRACTED_BYTES) throw new Error('ZIP expands beyond the 512 MB extraction limit.');
            if (paths.has(entry.name)) throw new Error(`ZIP contains a duplicate path: ${entry.name}`);
            paths.set(entry.name, safe.path);
            return true;
          } catch (error) {
            filterError = error as Error;
            return false;
          }
        },
      },
      (error, files) => {
        if (filterError) reject(filterError);
        else if (error) reject(new Error(`Could not extract ZIP: ${error.message}`));
        else resolve(files);
      },
    );
  });

  const entries = Object.entries(unpacked).flatMap(([archivePath, data]) => {
    const path = paths.get(archivePath);
    if (!path) return [];
    const name = path.slice(path.lastIndexOf('/') + 1);
    const file = new File([data as Uint8Array<ArrayBuffer>], name, { type: mimeType(name), lastModified: Date.now() });
    return [{ file, path }];
  });
  if (!entries.length) throw new Error('This ZIP contains no files to extract.');
  return entries;
}