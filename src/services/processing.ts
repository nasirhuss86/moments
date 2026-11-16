import exifr from 'exifr';
import type { FileKind, ItemMeta } from '../types';
import { b64u, fromB64u, hmacB64, keystore } from './vault';
import { isHeic, isRaw, toDisplayable } from './convert';

export interface Prepared {
  kind: 'photo' | 'video' | 'file';
  meta: ItemMeta;
  thumb?: Blob;
  preview?: Blob;
  contentHash: string;
  /** Guest uploads only: the unkeyed fingerprint digest; the owner keys it on accept. */
  fingerprintDigest?: string;
}

const THUMB_EDGE = 720;
const PREVIEW_EDGE = 2048;

async function encodeImage(source: CanvasImageSource, w: number, h: number, maxEdge: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(cw, ch) : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, cw, ch);
  if (canvas instanceof HTMLCanvasElement) {
    return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/webp', quality));
  }
  return (canvas as OffscreenCanvas).convertToBlob({ type: 'image/webp', quality });
}

/** 64-bit difference hash for "looks the same" detection. */
function dHash(source: CanvasImageSource): string {
  const c = document.createElement('canvas');
  c.width = 9;
  c.height = 8;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, 9, 8);
  const d = ctx.getImageData(0, 0, 9, 8).data;
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * 4;
      const a = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const b = d[i + 4] * 0.299 + d[i + 5] * 0.587 + d[i + 6] * 0.114;
      bits += a > b ? '1' : '0';
    }
  }
  return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
}

/**
 * Keyed fingerprint for duplicate detection. Uses the whole file when small,
 * otherwise the first and last 8 MB plus the size — fast and unique in practice.
 * HMAC'd with the account's hash key, so the server can't link it to content.
 */
async function fingerprintDigest(file: File): Promise<ArrayBuffer> {
  const span = 8 * 1024 * 1024;
  const parts: BlobPart[] = file.size <= span * 2 ? [file] : [file.slice(0, span), file.slice(file.size - span)];
  const data = await new Blob([...parts, String(file.size)]).arrayBuffer();
  return crypto.subtle.digest('SHA-256', data);
}

/** Turns a guest upload's digest into the owner's keyed fingerprint (same value a direct upload gets). */
export const keyFingerprint = (digestB64u: string) => hmacB64(keystore.hashKey(), fromB64u(digestB64u));

function videoFrame(file: File): Promise<{ el: HTMLVideoElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.src = url;
    el.onloadedmetadata = () => {
      el.currentTime = Math.min(0.5, (el.duration || 1) / 3);
    };
    el.onseeked = () => resolve({ el, url });
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unsupported video'));
    };
  });
}

function round(n: number | undefined, d = 1) {
  return n === undefined ? undefined : Math.round(n * 10 ** d) / 10 ** d;
}

function exposureText(e: Record<string, number | undefined>): string | undefined {
  const bits = [
    e.FNumber ? `ƒ/${round(e.FNumber)}` : '',
    e.ExposureTime ? (e.ExposureTime >= 1 ? `${round(e.ExposureTime)}s` : `1/${Math.round(1 / e.ExposureTime)}s`) : '',
    e.ISO ? `ISO ${e.ISO}` : '',
    e.FocalLength ? `${Math.round(e.FocalLength)}mm` : '',
  ].filter(Boolean);
  return bits.length ? bits.join(' · ') : undefined;
}

export function fileKind(type: string, name: string): FileKind {
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('audio/')) return 'audio';
  if (/zip|rar|7z|tar|gzip/.test(type) || /\.(zip|rar|7z|tar|gz)$/i.test(name)) return 'archive';
  if (/pdf|word|sheet|presentation|text|document|json|csv/.test(type) || /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv)$/i.test(name)) return 'document';
  return 'other';
}

/** Everything computed on-device before a file is encrypted and uploaded. */
export async function prepareFile(file: File, folderPath?: string, options: { guest?: boolean } = {}): Promise<Prepared> {
  const title = file.name.replace(/\.[^.]+$/, '');
  const base: ItemMeta = { title, fileName: file.name, mimeType: file.type || 'application/octet-stream', sourceModifiedAt: new Date(file.lastModified || Date.now()).toISOString() };
  // Guests have no hash key: they send the raw digest (inside the encrypted meta) instead.
  const digest = await fingerprintDigest(file);
  if (options.guest) return withDigest(await describe(file, base, folderPath, ''), b64u(digest));
  return describe(file, base, folderPath, await hmacB64(keystore.hashKey(), digest));
}

const withDigest = (prepared: Prepared, fingerprint: string): Prepared => ({ ...prepared, fingerprintDigest: fingerprint });

async function describe(file: File, base: ItemMeta, folderPath: string | undefined, contentHash: string): Promise<Prepared> {

  if (file.type.startsWith('image/') || isRaw(file.name) || isHeic(file.name)) {
    const meta: ItemMeta = { ...base, takenAt: new Date(file.lastModified || Date.now()).toISOString() };
    try {
      const x = await exifr.parse(file, { gps: true, tiff: true, exif: true, translateValues: true, reviveValues: true });
      if (x) {
        const taken = x.DateTimeOriginal ?? x.CreateDate;
        if (taken instanceof Date && !Number.isNaN(taken.getTime())) meta.takenAt = taken.toISOString();
        if (typeof x.latitude === 'number' && typeof x.longitude === 'number' && (x.latitude || x.longitude)) meta.gps = { lat: x.latitude, lng: x.longitude };
        const camera = [x.Make, x.Model].filter(Boolean).join(' ').replace(/^(\w+) \1 /i, '$1 ').trim();
        if (camera) meta.camera = camera;
        if (x.LensModel) meta.lens = String(x.LensModel);
        meta.exposure = exposureText(x);
      }
    } catch {
      /* no EXIF */
    }
    try {
      // HEIC and RAW are converted on this device so they get real thumbnails too.
      let source: Blob = file;
      if (isHeic(file.name, file.type) || isRaw(file.name)) source = (await toDisplayable(file, file.name)) ?? file;
      const bmp = await createImageBitmap(source);
      meta.width = bmp.width;
      meta.height = bmp.height;
      meta.dhash = dHash(bmp);
      const thumb = await encodeImage(bmp, bmp.width, bmp.height, THUMB_EDGE, 0.8);
      const preview = Math.max(bmp.width, bmp.height) > THUMB_EDGE ? await encodeImage(bmp, bmp.width, bmp.height, PREVIEW_EDGE, 0.86) : undefined;
      bmp.close();
      meta.thumbType = 'image/webp';
      if (preview) meta.previewType = 'image/webp';
      return { kind: 'photo', meta, thumb, preview, contentHash };
    } catch {
      // Formats the browser can't decode (e.g. HEIC/RAW in Chrome) are stored as-is without a thumbnail.
      return { kind: 'photo', meta, contentHash };
    }
  }

  if (file.type.startsWith('video/')) {
    const meta: ItemMeta = { ...base, takenAt: new Date(file.lastModified || Date.now()).toISOString() };
    try {
      const { el, url } = await videoFrame(file);
      meta.width = el.videoWidth || 1600;
      meta.height = el.videoHeight || 900;
      meta.durationSec = Number.isFinite(el.duration) ? el.duration : undefined;
      meta.dhash = dHash(el);
      const thumb = await encodeImage(el, meta.width, meta.height, THUMB_EDGE, 0.8);
      URL.revokeObjectURL(url);
      meta.thumbType = 'image/webp';
      return { kind: 'video', meta, thumb, contentHash };
    } catch {
      return { kind: 'video', meta: { ...meta, width: 1600, height: 900 }, contentHash };
    }
  }

  return { kind: 'file', meta: { ...base, folder: folderPath || 'Uploads' }, contentHash };
}
