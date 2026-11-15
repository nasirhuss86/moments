import { create } from 'zustand';
import type { ItemMeta, Parts, UploadItem } from '../types';
import { applyMetadataOverride } from '../services/upload-metadata.mjs';
import { api, post } from '../services/api';
import { PART_SIZE, seedMedia } from '../services/media';
import { keyring } from '../services/keyring';
import { prepareFile, type Prepared } from '../services/processing';
import { encryptBytes, encryptJson, keystore, newKey, wrapRaw } from '../services/vault';
import { useLibrary, type ItemRow } from './library';
import { useProcessing } from './processing';

const MAX_PARALLEL = 3;
const PART_RETRIES = 4;

interface Job {
  file: File;
  albumId?: string;
  /** Folder the file came from (folder uploads), e.g. "Trip/Receipts". */
  folder?: string;
  metadataOverride?: Partial<ItemMeta>;
  force?: boolean;
  controller?: AbortController;
  prepared?: Prepared;
  itemId?: string;
  key?: CryptoKey;
  parts?: Parts;
  row?: ItemRow;
}
const jobs = new Map<string, Job>();

interface UploadState {
  items: UploadItem[];
  enqueue: (files: File[], albumId?: string, folders?: (string | undefined)[], metadataOverrides?: (Partial<ItemMeta> | undefined)[]) => void;
  /** Uploads a folder: photos/videos go into a new album named after it, other files keep their folders. */
  enqueueFolder: (entries: { file: File; path: string }[]) => Promise<void>;
  cancel: (id: string) => void;
  retry: (id: string) => void;
  uploadAnyway: (id: string) => void;
  dismiss: (id: string) => void;
  clearFinished: () => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const useUploads = create<UploadState>()((set, get) => {
  const patch = (id: string, p: Partial<UploadItem>) => set((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, ...p } : it)) }));

  const pump = () => {
    const { items } = get();
    const active = items.filter((i) => i.status === 'preparing' || i.status === 'uploading').length;
    items
      .filter((i) => i.status === 'queued')
      .slice(0, Math.max(0, MAX_PARALLEL - active))
      .forEach((i) => void run(i.id));
  };

  async function putPart(itemId: string, variant: keyof Parts, part: number, data: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
    // Checksum of the encrypted bytes lets the server verify every stored copy later.
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
    for (let attempt = 0; ; attempt++) {
      try {
        await api(`/items/${itemId}/blob/${variant}/${part}`, { method: 'PUT', raw: data, signal, headers: { 'x-content-sha256': sha } });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError' || attempt >= PART_RETRIES) throw e;
        await sleep(1500 * 2 ** attempt);
      }
    }
  }

  const run = async (id: string) => {
    const job = jobs.get(id);
    if (!job) return;
    const controller = new AbortController();
    job.controller = controller;
    const { signal } = controller;

    try {
      // 1. On-device processing: EXIF, thumbnail, preview, fingerprint.
      patch(id, { status: 'preparing', error: undefined });
      const prepared = job.prepared ?? await prepareFile(job.file, job.folder);
      const prep = applyMetadataOverride(prepared, job.metadataOverride);
      job.prepared = prep;
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      // 2. Skip exact duplicates unless the user insists.
      if (!job.force && !job.itemId) {
        const { found } = await post<{ found: Record<string, string> }>('/items/check-hashes', { hashes: [prep.contentHash] });
        if (found[prep.contentHash]) {
          patch(id, { status: 'duplicate', error: 'Already in your library' });
          return;
        }
      }

      // 3. Encrypt metadata with a fresh per-file key and register the item.
      if (!job.itemId) {
        const { key, raw } = await newKey();
        const parts: Parts = { thumb: prep.thumb ? 1 : 0, preview: prep.preview ? 1 : 0, orig: Math.max(1, Math.ceil(job.file.size / PART_SIZE)) };
        const encMeta = await encryptJson(key, prep.meta);
        const wrappedKey = await wrapRaw(raw, keystore.vault());
        const res = await post<{ id: string }>('/items', { kind: prep.kind, encMeta, wrappedKey, size: job.file.size, contentHash: prep.contentHash, parts });
        job.itemId = res.id;
        job.key = key;
        job.parts = parts;
        job.row = { id: res.id, kind: prep.kind, encMeta, wrappedKey, size: job.file.size, contentHash: prep.contentHash, parts, status: 'ready', favorite: false, deletedAt: null, createdAt: Date.now() };
        keyring.setItem({ type: 'own' }, res.id, key);
      }
      const itemId = job.itemId!;
      const key = job.key!;
      const parts = job.parts!;

      // 4. Upload encrypted chunks. Already-stored parts are skipped, so retries resume.
      const { parts: done } = await api<{ parts: string[] }>(`/items/${itemId}/parts`);
      const have = new Set(done);
      patch(id, { status: 'uploading' });
      const total = (prep.thumb?.size ?? 0) + (prep.preview?.size ?? 0) + job.file.size;
      let sent = 0;
      const step = async (variant: keyof Parts, part: number, blob: Blob) => {
        if (!have.has(`${variant}:${part}`)) {
          const enc = await encryptBytes(key, await blob.arrayBuffer(), `${variant}:${part}`);
          await putPart(itemId, variant, part, enc, signal);
        }
        sent += blob.size;
        patch(id, { progress: Math.min(0.99, sent / total) });
      };
      if (prep.thumb) await step('thumb', 0, prep.thumb);
      if (prep.preview) await step('preview', 0, prep.preview);
      for (let i = 0; i < parts.orig; i++) await step('orig', i, job.file.slice(i * PART_SIZE, (i + 1) * PART_SIZE));

      // 5. Seal the item and show it straight away (from the local copy).
      await post(`/items/${itemId}/complete`);
      if (prep.thumb) seedMedia(itemId, 'thumb', prep.thumb);
      if (prep.preview) seedMedia(itemId, 'preview', prep.preview);
      if (prep.kind !== 'file') seedMedia(itemId, 'orig', job.file);
      useLibrary.getState().addUploaded(job.row!, prep.meta);
      useProcessing.getState().track(itemId, parts.thumb + parts.preview + parts.orig);
      if (job.albumId) await useLibrary.getState().addToAlbum(job.albumId, [itemId]);
      patch(id, { status: 'done', progress: 1 });
      jobs.delete(id);
    } catch (err) {
      if ((err as Error).name === 'AbortError') patch(id, { status: 'cancelled' });
      else patch(id, { status: 'error', error: (err as Error).message || 'Upload failed' });
    } finally {
      pump();
    }
  };

  return {
    items: [],

    enqueue: (files, albumId, folders, metadataOverrides) => {
      const added: UploadItem[] = files.map((file, i) => {
        const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
        jobs.set(id, { file, albumId, folder: folders?.[i], metadataOverride: metadataOverrides?.[i] });
        return {
          id,
          fileName: file.name,
          bytes: file.size,
          mimeType: file.type,
          previewUrl: file.type.startsWith('image/') && file.size < 40 * 1024 * 1024 ? URL.createObjectURL(file) : undefined,
          status: 'queued',
          progress: 0,
          albumId,
        };
      });
      set((s) => ({ items: [...s.items, ...added] }));
      pump();
    },

    enqueueFolder: async (entries) => {
      if (!entries.length) return;
      const tops = [...new Set(entries.map((e) => (e.path.includes('/') ? e.path.split('/')[0] : '')))].filter(Boolean);
      const hasMedia = entries.some((e) => e.file.type.startsWith('image/') || e.file.type.startsWith('video/') || /\.(heic|heif|dng|arw|cr2|cr3|nef|raf|orf|rw2)$/i.test(e.file.name));
      let albumId: string | undefined;
      // One album per uploaded folder (named after it) when it contains photos or videos.
      if (hasMedia && tops.length === 1) {
        try {
          albumId = await useLibrary.getState().createAlbum(tops[0]);
        } catch {
          /* upload still goes ahead without the album */
        }
      }
      const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : undefined);
      get().enqueue(
        entries.map((e) => e.file),
        albumId,
        entries.map((e) => dirOf(e.path)),
      );
    },

    cancel: (id) => {
      const item = get().items.find((i) => i.id === id);
      if (item?.status === 'queued') patch(id, { status: 'cancelled' });
      jobs.get(id)?.controller?.abort();
    },

    retry: (id) => {
      if (!jobs.has(id)) return;
      patch(id, { status: 'queued', error: undefined });
      pump();
    },

    uploadAnyway: (id) => {
      const job = jobs.get(id);
      if (!job) return;
      job.force = true;
      patch(id, { status: 'queued', error: undefined });
      pump();
    },

    dismiss: (id) => {
      const item = get().items.find((i) => i.id === id);
      const job = jobs.get(id);
      if (item && item.status !== 'done') job?.controller?.abort();
      // Abandoned server-side records are cleaned up.
      if (job?.itemId && item?.status !== 'done') void post('/items/purge', { ids: [job.itemId] }).catch(() => {});
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
      jobs.delete(id);
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    },

    clearFinished: () => {
      const finished = get().items.filter((i) => i.status === 'done' || i.status === 'cancelled' || i.status === 'duplicate');
      finished.forEach((i) => get().dismiss(i.id));
    },
  };
});
