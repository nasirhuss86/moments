import { useEffect, useState } from 'react';
import type { Photo } from '../types';
import { ApiError } from './api';
import { blobStore } from './blobStore';
import { keyring } from './keyring';
import { decryptBytes } from './vault';

export type Variant = 'thumb' | 'preview' | 'orig';

/** Large parts so each file is a few objects on storage. */
export const PART_SIZE = 16 * 1024 * 1024;

const MAX_PARALLEL = 6;
const PROCESSING_RETRY_MS = 8000;
const PROCESSING_RETRIES = 40;

type Target = Pick<Photo, 'id' | 'access' | 'parts' | 'mimeType' | 'thumbType' | 'previewType'>;

function partUrl(t: Target, variant: Variant, part: number) {
  if (t.access.type === 'share') return `/api/public/shares/${t.access.shareId}/blob/${t.id}/${variant}/${part}`;
  return `/api/items/${t.id}/blob/${variant}/${part}`;
}

// Simple concurrency limiter so a fast scroll doesn't open hundreds of requests.
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await run();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchPart(t: Target, variant: Variant, part: number, signal?: AbortSignal, exclude: string[] = []): Promise<{ data: ArrayBuffer; replica: string | null }> {
  const headers: Record<string, string> = {};
  if (t.access.type === 'share' && t.access.access) headers['x-share-access'] = t.access.access;
  if (exclude.length) headers['x-exclude-replicas'] = exclude.join(',');
  for (let attempt = 0; ; attempt++) {
    const res = await slot(() => fetch(partUrl(t, variant, part), { headers, credentials: 'same-origin', signal }));
    if (res.ok) return { data: await res.arrayBuffer(), replica: res.headers.get('x-replica') };
    let msg = 'Couldn’t load this file';
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* ignore */
    }
    // Brand-new files can take a minute or two to appear on storage.
    const transient = res.status === 503 || (res.status === 404 && /processing|not uploaded/i.test(msg));
    if (transient && attempt < PROCESSING_RETRIES) {
      await sleep(PROCESSING_RETRY_MS);
      continue;
    }
    throw new ApiError(res.status, msg);
  }
}

function typeOf(t: Target, variant: Variant) {
  if (variant === 'thumb') return t.thumbType || 'image/webp';
  if (variant === 'preview') return t.previewType || 'image/webp';
  return t.mimeType || 'application/octet-stream';
}

/**
 * AES-GCM refuses to decrypt damaged data, so a failed decrypt means that copy
 * is corrupt: report it (the server re-creates it) and read another copy.
 */
async function fetchVerified(t: Target, key: CryptoKey, variant: Variant, part: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const exclude: string[] = [];
  for (;;) {
    const { data, replica } = await fetchPart(t, variant, part, signal, exclude);
    try {
      return await decryptBytes(key, data, variant + ':' + part);
    } catch {
      // Older API uploads did not authenticate the variant/part as AES-GCM AAD.
      // Match the API decryptor's compatibility path before treating a copy as corrupt.
      try {
        return await decryptBytes(key, data);
      } catch (e) {
        if (!replica || exclude.length >= 5) {
          const reason = e instanceof Error ? e.message : String(e);
          throw new Error('Could not decrypt ' + variant + ' part ' + part + ': ' + reason);
        }
        exclude.push(replica);
        if (t.access.type !== 'share') {
          void fetch('/api/items/' + t.id + '/corrupt', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'x-moments': '1', 'content-type': 'application/json' },
            body: JSON.stringify({ variant, part, replica }),
          }).catch(() => {});
        }
      }
    }
  }
}
/** Downloads and decrypts one variant of an item. */
export async function loadVariant(t: Target, variant: Variant, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Blob> {
  const count = t.parts[variant];
  if (!count) throw new Error(`No ${variant} for this item`);
  const key = keyring.item(t);
  const chunks: ArrayBuffer[] = [];
  for (let i = 0; i < count; i++) {
    chunks.push(await fetchVerified(t, key, variant, i, signal));
    onProgress?.((i + 1) / count);
  }
  return new Blob(chunks, { type: typeOf(t, variant) });
}

// --- URL cache -------------------------------------------------------------------------

const urls = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
const listeners = new Map<string, Set<(url: string) => void>>();
const cacheKey = (id: string, variant: Variant) => `${id}:${variant}`;
// Originals/previews are big; keep the most recent ones only.
const MEMORY_LIMIT = 40;
const lru: string[] = [];

function remember(k: string, url: string, persistent: boolean) {
  urls.set(k, url);
  if (!persistent) {
    lru.push(k);
    while (lru.length > MEMORY_LIMIT) {
      const old = lru.shift()!;
      const u = urls.get(old);
      if (u) URL.revokeObjectURL(u);
      urls.delete(old);
    }
  }
  listeners.get(k)?.forEach((fn) => fn(url));
}

/** Pre-fills the cache from local data (e.g. right after uploading). */
export function seedMedia(id: string, variant: Variant, blob: Blob) {
  const k = cacheKey(id, variant);
  if (urls.has(k)) return;
  remember(k, URL.createObjectURL(blob), variant === 'thumb');
  if (variant === 'thumb') void blobStore.put(k, blob);
}

export function mediaUrl(t: Target, variant: Variant): Promise<string> {
  const k = cacheKey(t.id, variant);
  const hit = urls.get(k);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(k);
  if (!p) {
    p = (async () => {
      if (variant === 'thumb') {
        const cached = await blobStore.get(k);
        if (cached) {
          const u = URL.createObjectURL(cached);
          remember(k, u, true);
          return u;
        }
      }
      const blob = await loadVariant(t, variant);
      if (variant === 'thumb') void blobStore.put(k, blob);
      const u = URL.createObjectURL(blob);
      remember(k, u, variant === 'thumb');
      return u;
    })().finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  return p;
}

export function cachedMediaUrl(id: string, variant: Variant) {
  return urls.get(cacheKey(id, variant)) ?? null;
}

export function clearMediaCache() {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
  lru.length = 0;
  void blobStore.clear();
}

/** Picks the best available variant for display. */
export function displayVariant(t: Target, want: Variant): Variant | null {
  if (want === 'preview') {
    if (t.parts.preview) return 'preview';
    if (t.parts.thumb) return 'thumb';
    return null;
  }
  if (t.parts[want]) return want;
  return t.parts.thumb ? 'thumb' : null;
}

/** React hook: object URL of a decrypted variant, or null while it loads. */
export function useMediaUrl(t: Target | null | undefined, want: Variant): { url: string | null; error: string | null } {
  const variant = t ? displayVariant(t, want) : null;
  const k = t && variant ? cacheKey(t.id, variant) : '';
  const [state, setState] = useState<{ k: string; url: string | null; error: string | null }>(() => ({ k, url: k ? (urls.get(k) ?? null) : null, error: null }));

  useEffect(() => {
    if (!t || !variant) return;
    let alive = true;
    const existing = urls.get(k);
    if (existing) {
      setState({ k, url: existing, error: null });
      return;
    }
    setState({ k, url: null, error: null });
    const onUrl = (u: string) => alive && setState({ k, url: u, error: null });
    if (!listeners.has(k)) listeners.set(k, new Set());
    listeners.get(k)!.add(onUrl);
    mediaUrl(t, variant).then(
      onUrl,
      (e: unknown) => alive && setState({ k, url: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
      listeners.get(k)?.delete(onUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  return state.k === k ? { url: state.url, error: state.error } : { url: urls.get(k) ?? null, error: null };
}
