import { useCallback, useEffect, useRef, useState } from 'react';
import type { Photo } from '../types';
import { ApiError } from './api';
import { blobStore } from './blobStore';
import { keyring } from './keyring';
import { decryptBytes, randomToken } from './vault';
import { registerSecureVaultClearer } from './secureVault';

export type Variant = 'thumb' | 'preview' | 'orig';

/** Large parts so each file is a few objects on storage. */
import { PART_SIZE } from './uploadCore';
export { PART_SIZE };

const MAX_PARALLEL = 6;
/** Parts of one file downloaded at the same time (each part is up to 16 MB). */
const PARTS_AHEAD = 3;
const PROCESSING_RETRY_MS = 8000;
const PROCESSING_RETRIES = 40;

type Target = Pick<Photo, 'id' | 'access' | 'parts' | 'mimeType' | 'thumbType' | 'previewType'> & { bytes?: number };

export interface MediaProgress {
  completedParts: number;
  totalParts: number;
  currentPart: number;
  fraction: number;
  phase: 'downloading' | 'decrypting';
}

function partUrl(t: Target, variant: Variant, part: number) {
  if (t.access.type === 'share') return `/api/public/shares/${t.access.shareId}/blob/${t.id}/${variant}/${part}`;
  if (t.access.type === 'secure') return `/api/secure-documents/${t.id}/blob/${variant}/${part}`;
  return `/api/items/${t.id}/blob/${variant}/${part}`;
}
const isSecureAccess = (access: Target['access']) => access.type === 'secure' || (access.type === 'share' && access.secure === true);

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
  if (t.access.type === 'share' && t.access.viewToken) headers['x-share-view'] = t.access.viewToken;
  if (exclude.length) headers['x-exclude-replicas'] = exclude.join(',');
  for (let attempt = 0, dropped = 0; ; attempt++) {
    // Hold the slot until the body is read: the server streams parts, so the download is not
    // over when the headers arrive.
    const got = await slot(async () => {
      const res = await fetch(partUrl(t, variant, part), { headers, credentials: 'same-origin', signal });
      if (!res.ok) return { res, data: null };
      try {
        return { res, data: await res.arrayBuffer() };
      } catch (e) {
        // A streamed body that breaks off mid-way is a network failure, not a corrupt copy.
        if (signal?.aborted || dropped >= 2) throw e;
        return { res, data: null, dropped: true };
      }
    });
    if (got.data) return { data: got.data, replica: got.res.headers.get('x-replica') };
    if ('dropped' in got) { dropped++; continue; }
    const res = got.res;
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
async function fetchVerified(t: Target, key: CryptoKey, variant: Variant, part: number, signal?: AbortSignal, onDecrypting?: () => void): Promise<ArrayBuffer> {
  const exclude: string[] = [];
  for (;;) {
    const { data, replica } = await fetchPart(t, variant, part, signal, exclude);
    try {
      onDecrypting?.();
      return await decryptBytes(key, data, variant + ':' + part);
    } catch {
      // Older API uploads did not authenticate the variant/part as AES-GCM AAD.
      // Match the API decryptor's compatibility path before treating a copy as corrupt.
      try {
        onDecrypting?.();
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
export async function loadVariant(t: Target, variant: Variant, onProgress?: (fraction: number, detail?: MediaProgress) => void, signal?: AbortSignal): Promise<Blob> {
  const count = t.parts[variant];
  if (!count) throw new Error(`No ${variant} for this item`);
  const key = keyring.item(t);
  const chunks = new Array<ArrayBuffer>(count);
  const totalBytes = variant === 'orig' ? t.bytes : undefined;
  const report = (completedParts: number, currentPart: number, phase: MediaProgress['phase']) => {
    const completedUnits = totalBytes ? Math.min(totalBytes, completedParts * PART_SIZE) : completedParts;
    const totalUnits = totalBytes || count;
    const fraction = Math.min(1, completedUnits / totalUnits);
    onProgress?.(fraction, { completedParts, totalParts: count, currentPart, fraction, phase });
  };
  // Several parts download at once (each is a separate storage round trip); they are
  // reassembled in order. The first failure stops the remaining downloads.
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  let next = 0;
  let done = 0;
  const lane = async () => {
    while (next < count && !stop.signal.aborted) {
      const i = next++;
      report(done, i + 1, 'downloading');
      chunks[i] = await fetchVerified(t, key, variant, i, stop.signal, () => report(done, i + 1, 'decrypting'));
      report(++done, i + 1, 'decrypting');
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(PARTS_AHEAD, count) }, () => lane().catch((e) => { stop.abort(); throw e; })));
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return new Blob(chunks, { type: typeOf(t, variant) });
}

// --- URL cache -------------------------------------------------------------------------

const urls = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
const listeners = new Map<string, Set<(url: string) => void>>();
const loadingProgress = new Map<string, MediaProgress>();
const progressListeners = new Map<string, Set<(progress: MediaProgress | null) => void>>();
const secureUrls = new Map<string, string>();
const secureControllers = new Set<AbortController>();
let secureMediaGeneration = 0;
const cacheKey = (id: string, variant: Variant, access?: Target['access']) => {
  const scope = access?.type === 'secure' ? 'secure' : access?.type === 'share' && access.secure ? `secure-share:${access.shareId}` : '';
  return `${id}:${variant}${scope ? `:${scope}` : ''}`;
};

function reportLoadingProgress(k: string, progress: MediaProgress | null) {
  if (progress) loadingProgress.set(k, progress);
  else loadingProgress.delete(k);
  progressListeners.get(k)?.forEach((fn) => fn(progress));
}
// Originals/previews are big; keep the most recent ones only.
const MEMORY_LIMIT = 40;
const lru: string[] = [];

function remember(k: string, url: string, persistent: boolean, secure = false) {
  urls.set(k, url);
  if (secure) secureUrls.set(k, url);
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
  const secure = keyring.hasItem({ id, access: { type: 'secure' } });
  const k = cacheKey(id, variant, secure ? { type: 'secure' } : undefined);
  if (urls.has(k)) return;
  remember(k, URL.createObjectURL(blob), !secure && variant === 'thumb', secure);
  if (!secure && variant === 'thumb') void blobStore.put(k, blob);
}

export function mediaUrl(t: Target, variant: Variant): Promise<string> {
  const secure = isSecureAccess(t.access);
  const k = cacheKey(t.id, variant, t.access);
  const generation = secureMediaGeneration;
  const hit = urls.get(k);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(k);
  if (!p) {
    p = (async () => {
      if (variant === 'thumb' && !secure) {
        const cached = await blobStore.get(k);
        if (cached) {
          const u = URL.createObjectURL(cached);
          remember(k, u, true);
          return u;
        }
      }
      const controller = secure ? new AbortController() : null;
      if (controller) secureControllers.add(controller);
      let blob: Blob;
      try {
        blob = await loadVariant(t, variant, (_fraction, progress) => {
          if (progress) reportLoadingProgress(k, progress);
        }, controller?.signal);
      } finally {
        if (controller) secureControllers.delete(controller);
      }
      if (secure && generation !== secureMediaGeneration) throw new DOMException('Secure Vault locked', 'AbortError');
      if (variant === 'thumb' && !secure) void blobStore.put(k, blob);
      const u = URL.createObjectURL(blob);
      remember(k, u, !secure && variant === 'thumb', secure);
      reportLoadingProgress(k, null);
      return u;
    })().finally(() => {
      inflight.delete(k);
      reportLoadingProgress(k, null);
    });
    inflight.set(k, p);
  }
  return p;
}

registerSecureVaultClearer(() => {
  secureMediaGeneration++;
  for (const controller of secureControllers) controller.abort();
  secureControllers.clear();
  for (const [key, url] of secureUrls) {
    URL.revokeObjectURL(url);
    urls.delete(key);
    listeners.get(key)?.forEach((listener) => listener(''));
  }
  secureUrls.clear();
  for (let i = lru.length - 1; i >= 0; i--) if (!urls.has(lru[i])) lru.splice(i, 1);
});

export function cachedMediaUrl(id: string, variant: Variant) {
  return urls.get(cacheKey(id, variant)) ?? null;
}

export function clearMediaCache() {
  secureMediaGeneration++;
  for (const controller of secureControllers) controller.abort();
  secureControllers.clear();
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
  secureUrls.clear();
  lru.length = 0;
  loadingProgress.clear();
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
export function useMediaUrl(t: Target | null | undefined, want: Variant): { url: string | null; error: string | null; progress: MediaProgress | null } {
  const variant = t ? displayVariant(t, want) : null;
  const k = t && variant ? cacheKey(t.id, variant, t.access) : '';
  const [state, setState] = useState<{ k: string; url: string | null; error: string | null; progress: MediaProgress | null }>(() => ({ k, url: k ? (urls.get(k) ?? null) : null, error: null, progress: k ? (loadingProgress.get(k) ?? null) : null }));

  useEffect(() => {
    if (!t || !variant) return;
    let alive = true;
    const existing = urls.get(k);
    if (existing) {
      setState({ k, url: existing, error: null, progress: null });
      return;
    }
    setState({ k, url: null, error: null, progress: loadingProgress.get(k) ?? null });
    const onUrl = (u: string) => alive && setState({ k, url: u, error: null, progress: null });
    const onProgress = (progress: MediaProgress | null) => alive && setState((current) => current.k === k ? { ...current, progress } : current);
    if (!listeners.has(k)) listeners.set(k, new Set());
    listeners.get(k)!.add(onUrl);
    if (!progressListeners.has(k)) progressListeners.set(k, new Set());
    progressListeners.get(k)!.add(onProgress);
    mediaUrl(t, variant).then(
      onUrl,
      (e: unknown) => alive && setState({ k, url: null, error: e instanceof Error ? e.message : String(e), progress: null }),
    );
    return () => {
      alive = false;
      listeners.get(k)?.delete(onUrl);
      progressListeners.get(k)?.delete(onProgress);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  return state.k === k ? { url: state.url, error: state.error, progress: state.progress } : { url: urls.get(k) ?? null, error: null, progress: loadingProgress.get(k) ?? null };
}

/** Streams original video byte ranges through a same-origin service worker. */
export function useStreamingMediaUrl(t: Target | null | undefined): {
  url: string | null;
  error: string | null;
  progress: MediaProgress | null;
  streaming: boolean;
  fallback: () => void;
} {
  const k = t ? cacheKey(t.id, 'orig') : '';
  const [state, setState] = useState<{ k: string; url: string | null; error: string | null; progress: MediaProgress | null; streaming: boolean }>(() => ({
    k,
    url: k ? urls.get(k) ?? null : null,
    error: null,
    progress: k ? loadingProgress.get(k) ?? null : null,
    streaming: false,
  }));
  const fallbackRef = useRef<() => void>(() => {});
  const fallback = useCallback(() => fallbackRef.current(), []);

  useEffect(() => {
    if (!t || !t.parts.orig) return;
    let alive = true;
    let fallbackStarted = false;
    let token = randomToken(24);
    let serviceWorker: ServiceWorker | null = null;
    const sessionData = () => ({
      id: t.id,
      bytes: t.bytes,
      parts: t.parts.orig,
      mimeType: typeOf(t, 'orig'),
      key: keyring.item(t),
      access: t.access,
    });
    const onStreamMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'provide-media-session' && data.token === token) {
        event.ports[0]?.postMessage({ type: 'media-session', media: sessionData() });
        return;
      }
      if (data?.type === 'media-progress' && data.token === token) {
        setState((current) => current.k === k ? { ...current, progress: data.progress as MediaProgress } : current);
      }
    };
    const onFullProgress = (progress: MediaProgress | null) => {
      if (alive) setState((current) => current.k === k ? { ...current, progress } : current);
    };
    const removeSession = () => {
      navigator.serviceWorker?.removeEventListener('message', onStreamMessage);
      serviceWorker?.postMessage({ type: 'remove-media', token });
      serviceWorker = null;
    };
    const startFullFallback = () => {
      if (!alive || fallbackStarted) return;
      fallbackStarted = true;
      removeSession();
      setState({ k, url: null, error: null, progress: loadingProgress.get(k) ?? null, streaming: false });
      if (!progressListeners.has(k)) progressListeners.set(k, new Set());
      progressListeners.get(k)!.add(onFullProgress);
      mediaUrl(t, 'orig').then(
        (url) => {
          progressListeners.get(k)?.delete(onFullProgress);
          if (alive) setState({ k, url, error: null, progress: null, streaming: false });
        },
        (error: unknown) => {
          progressListeners.get(k)?.delete(onFullProgress);
          if (alive) setState({ k, url: null, error: error instanceof Error ? error.message : String(error), progress: null, streaming: false });
        },
      );
    };
    fallbackRef.current = startFullFallback;

    const existing = urls.get(k);
    if (existing) {
      setState({ k, url: existing, error: null, progress: null, streaming: false });
      return () => {
        alive = false;
        fallbackRef.current = () => {};
      };
    }

    navigator.serviceWorker?.addEventListener('message', onStreamMessage);
    setState({ k, url: null, error: null, progress: null, streaming: false });

    const waitForController = async (registration: ServiceWorkerRegistration) => {
      if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
          reject(new Error('The secure video stream could not start'));
        }, 10_000);
        const onControllerChange = () => {
          if (!navigator.serviceWorker.controller) return;
          window.clearTimeout(timer);
          navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
          resolve();
        };
        navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
        if (navigator.serviceWorker.controller) onControllerChange();
        else if (registration.active?.state === 'activated') {
          // A newly activated worker claims this page; the controllerchange event follows.
        }
      });
      if (!navigator.serviceWorker.controller) throw new Error('The secure video stream could not start');
      return navigator.serviceWorker.controller;
    };

    void (async () => {
      try {
        if (!('serviceWorker' in navigator) || !t.bytes) throw new Error('Streaming is unavailable');
        const registration = await navigator.serviceWorker.register('/media-stream-sw.js', { scope: '/' });
        serviceWorker = await waitForController(registration);
        const channel = new MessageChannel();
        const accepted = await new Promise<boolean>((resolve) => {
          const timer = window.setTimeout(() => resolve(false), 5000);
          channel.port1.onmessage = (event) => {
            window.clearTimeout(timer);
            resolve(Boolean(event.data?.ok));
            channel.port1.close();
          };
          serviceWorker!.postMessage({
            type: 'register-media',
            token,
            media: sessionData(),
          }, [channel.port2]);
        });
        if (!accepted) throw new Error('The secure video stream could not start');
        if (!alive) {
          serviceWorker?.postMessage({ type: 'remove-media', token });
          return;
        }
        setState({ k, url: `/__moments_media/${token}`, error: null, progress: null, streaming: true });
      } catch {
        startFullFallback();
      }
    })();

    return () => {
      alive = false;
      fallbackRef.current = () => {};
      removeSession();
      progressListeners.get(k)?.delete(onFullProgress);
    };
    // Key and media metadata are stable for one item; restart only when its cache key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  return state.k === k
    ? { url: state.url, error: state.error, progress: state.progress, streaming: state.streaming, fallback }
    : { url: urls.get(k) ?? null, error: null, progress: loadingProgress.get(k) ?? null, streaming: false, fallback };
}
