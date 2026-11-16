/**
 * The encrypted upload protocol, shared by the web app (stores/uploads.ts) and the browser extension
 * ("Save to Moments"). It has no app state, so any context with a transport can use it: a per-file key
 * encrypts the metadata and every part; the key is wrapped with the vault key; parts carry the AAD
 * `variant:part` and a SHA-256 the server uses to verify stored copies. Pure functions plus WebCrypto.
 */
import type { ItemMeta, Parts } from '../types';
import { encryptBytes, encryptJson, newKey, wrapRaw } from './vault';

/** Size of each encrypted original part. */
export const PART_SIZE = 16 * 1024 * 1024;
const PART_RETRIES = 4;

/** What the server needs to register and fill an item (the output of processing.prepareFile). */
export interface PreparedUpload {
  kind: 'photo' | 'video' | 'file';
  meta: ItemMeta;
  thumb?: Blob;
  preview?: Blob;
  contentHash: string;
}

/** How to reach the Moments API from the calling context (cookie session or device token). */
export interface UploadTransport {
  json<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T>;
  putPart(path: string, data: Uint8Array<ArrayBuffer>, headers: Record<string, string>, signal?: AbortSignal): Promise<void>;
}

export interface RegisteredItem {
  itemId: string;
  key: CryptoKey;
  parts: Parts;
  encMeta: string;
  wrappedKey: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Creates the item with a fresh per-file key (wrapped by the vault key) and encrypted metadata. */
export async function registerItem(t: UploadTransport, prep: PreparedUpload, size: number, vaultKey: CryptoKey): Promise<RegisteredItem> {
  const { key, raw } = await newKey();
  const parts: Parts = { thumb: prep.thumb ? 1 : 0, preview: prep.preview ? 1 : 0, orig: Math.max(1, Math.ceil(size / PART_SIZE)) };
  const encMeta = await encryptJson(key, prep.meta);
  const wrappedKey = await wrapRaw(raw, vaultKey);
  const res = await t.json<{ id: string }>('POST', '/items', { kind: prep.kind, encMeta, wrappedKey, size, contentHash: prep.contentHash, parts });
  return { itemId: res.id, key, parts, encMeta, wrappedKey };
}

async function putPart(t: UploadTransport, itemId: string, variant: keyof Parts, part: number, data: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
  // Checksum of the encrypted bytes lets the server verify every stored copy later.
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
  for (let attempt = 0; ; attempt++) {
    try {
      await t.putPart(`/items/${itemId}/blob/${variant}/${part}`, data, { 'x-content-sha256': sha }, signal);
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || attempt >= PART_RETRIES) throw e;
      await sleep(1500 * 2 ** attempt);
    }
  }
}

/**
 * Encrypts and uploads the thumbnail, preview and original parts. Parts the server already has are
 * skipped, so calling it again resumes an interrupted upload. Only one part is in memory at a time.
 */
export async function uploadItemParts(
  t: UploadTransport,
  item: { itemId: string; key: CryptoKey; parts: Parts },
  prep: PreparedUpload,
  file: Blob,
  opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
) {
  const { parts: done } = await t.json<{ parts: string[] }>('GET', `/items/${item.itemId}/parts`);
  const have = new Set(done);
  const total = (prep.thumb?.size ?? 0) + (prep.preview?.size ?? 0) + file.size;
  let sent = 0;
  const step = async (variant: keyof Parts, part: number, blob: Blob) => {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!have.has(`${variant}:${part}`)) {
      const enc = await encryptBytes(item.key, await blob.arrayBuffer(), `${variant}:${part}`);
      await putPart(t, item.itemId, variant, part, enc, opts.signal);
    }
    sent += blob.size;
    opts.onProgress?.(Math.min(0.99, sent / Math.max(1, total)));
  };
  if (prep.thumb) await step('thumb', 0, prep.thumb);
  if (prep.preview) await step('preview', 0, prep.preview);
  for (let i = 0; i < item.parts.orig; i++) await step('orig', i, file.slice(i * PART_SIZE, (i + 1) * PART_SIZE));
}

export const completeItem = (t: UploadTransport, itemId: string) => t.json('POST', `/items/${itemId}/complete`, {});
