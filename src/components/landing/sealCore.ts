/**
 * The real encryption behind the landing demos: AES-256-GCM via WebCrypto, with a
 * non-extractable key made in this tab. Nothing here talks to a server.
 */

/** Hero → demo: "load this file" (detail: File). */
export const PHOTO_EVENT = 'lp:photo';
/** Hero search field → hero drop zone: "open the file picker". */
export const PICK_EVENT = 'lp:pick';

let keyPromise: Promise<CryptoKey> | null = null;
/** One key per page view, shared by every demo on the page. It can't be exported. */
export const demoKey = () => (keyPromise ??= crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));

export type SealedImage = {
  w: number;
  h: number;
  plain: ImageData;
  /** The ciphertext bytes painted as pixels (what a server would hold, made visible). */
  noise: ImageData;
  iv: Uint8Array<ArrayBuffer>;
  ct: ArrayBuffer;
  ms: number;
};

/** Decodes a file or URL and scales it to fit maxW × maxH. */
export async function loadImageData(src: Blob | string, maxW: number, maxH: number): Promise<ImageData> {
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(maxW / bmp.width, maxH / bmp.height, 1);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return ctx.getImageData(0, 0, w, h);
}

export async function sealImageData(plain: ImageData): Promise<SealedImage> {
  const key = await demoKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const t0 = performance.now();
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain.data);
  const ms = performance.now() - t0;
  const bytes = new Uint8Array(ct);
  const noise = new ImageData(plain.width, plain.height);
  for (let i = 0; i < noise.data.length; i += 4) {
    noise.data[i] = bytes[i];
    noise.data[i + 1] = bytes[i + 1];
    noise.data[i + 2] = bytes[i + 2];
    noise.data[i + 3] = 255;
  }
  return { w: plain.width, h: plain.height, plain, noise, iv, ct, ms };
}

/**
 * Encrypts the file's own bytes, the way an upload is sealed, and reports what would be
 * stored (12-byte IV + ciphertext + 16-byte tag) and how long it took. The pixel version
 * above is only for showing the ciphertext as an image.
 */
export async function sealFileBytes(blob: Blob) {
  const key = await demoKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await blob.arrayBuffer();
  const t0 = performance.now();
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return { stored: iv.byteLength + ct.byteLength, ms: performance.now() - t0 };
}

/** Real decryption of a sealed image (throws if the bytes were tampered with). */
export async function openImage(s: SealedImage): Promise<ImageData> {
  const key = await demoKey();
  const pt = new Uint8ClampedArray(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, key, s.ct));
  return new ImageData(pt, s.w, s.h);
}

export async function sealText(text: string) {
  const key = await demoKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv, ct };
}

export async function openText(s: { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer }) {
  const key = await demoKey();
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, key, s.ct));
}

export const toHex = (bytes: Uint8Array, max = bytes.length) =>
  Array.from(bytes.subarray(0, max), (b) => b.toString(16).padStart(2, '0')).join('');

export const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

export const formatBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** Paints ImageData into a canvas, resizing it to match. */
export function paint(canvas: HTMLCanvasElement | null, data: ImageData | null | undefined) {
  if (!canvas || !data) return;
  if (canvas.width !== data.width) canvas.width = data.width;
  if (canvas.height !== data.height) canvas.height = data.height;
  canvas.getContext('2d')!.putImageData(data, 0, 0);
}
