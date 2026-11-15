import { create } from 'zustand';
import type { Access, Album, ItemMeta, LibraryFile, Parts, Photo } from '../types';
import { del, get, patch, post } from '../services/api';
import { keyring } from '../services/keyring';
import { decryptJson, encryptJson, exportRaw, keystore, newKey, unwrapKey, wrapRaw } from '../services/vault';
import { fileKind } from '../services/processing';
import { useUi } from './ui';
import { useSession } from './session';
import { useMaintenance } from './maintenance';

// --- Server shapes ------------------------------------------------------------------

export interface ItemRow {
  id: string;
  kind: 'photo' | 'video' | 'file';
  encMeta: string;
  wrappedKey: string;
  size: number;
  contentHash?: string | null;
  parts: Parts;
  status?: string;
  favorite?: boolean;
  deletedAt?: number | null;
  createdAt: number;
  updatedAt?: number;
}

interface AlbumRow {
  id: string;
  ownerId: string;
  ownerName: string;
  role: Album['role'];
  encMeta: string;
  wrappedAlbumKey: string;
  coverItemId: string | null;
  memberCount: number;
  itemCount: number;
  createdAt: number;
  updatedAt: number;
  cover: { id: string; kind: 'photo' | 'video'; encMeta: string; parts: Parts; wrappedItemKey: string } | null;
}

const iso = (t: number) => new Date(t).toISOString();
/** Decrypted metadata by item id, kept so edits can be re-encrypted. */
const metaById = new Map<string, ItemMeta>();
let libraryCursor = '0:';
let libraryGeneration = 0;
let changesInFlight: Promise<void> | null = null;
let changesRequested = false;
const libraryChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('moments-library');

function rowCursor(row: Pick<ItemRow, 'id' | 'createdAt' | 'updatedAt'>) {
  return String(row.updatedAt ?? row.createdAt) + ':';
}

function compareCursor(a: string, b: string) {
  return (Number(a.split(':')[0]) || 0) - (Number(b.split(':')[0]) || 0);
}

function mergeById<T extends { id: string }>(current: T[], changed: T[]) {
  if (!changed.length) return current;
  const byId = new Map(changed.map((item) => [item.id, item]));
  const existingIds = new Set(current.map((item) => item.id));
  return [...changed.filter((item) => !existingIds.has(item.id)), ...current.map((item) => byId.get(item.id) ?? item)];
}


export function toPhoto(row: Pick<ItemRow, 'id' | 'kind' | 'size' | 'parts' | 'createdAt'> & Partial<ItemRow>, meta: ItemMeta, access: Access): Photo {
  return {
    id: row.id,
    title: meta.title,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    width: meta.width || 1600,
    height: meta.height || 1200,
    takenAt: meta.takenAt ?? iso(row.createdAt),
    addedAt: iso(row.createdAt),
    sourceModifiedAt: meta.sourceModifiedAt,
    bytes: row.size,
    category: /screen ?shot|screenshot/i.test(meta.fileName) ? 'screenshots' : 'other',
    tags: [],
    isFavorite: Boolean(row.favorite),
    isVideo: row.kind === 'video',
    durationSec: meta.durationSec ?? (meta as ItemMeta & { duration?: number }).duration,
    deletedAt: row.deletedAt ? iso(row.deletedAt) : null,
    location: meta.location,
    gps: meta.gps,
    camera: meta.camera,
    lens: meta.lens,
    exposure: meta.exposure,
    dhash: meta.dhash,
    contentHash: row.contentHash ?? null,
    parts: row.parts,
    thumbType: meta.thumbType,
    previewType: meta.previewType,
    access,
  };
}

function toFile(row: ItemRow, meta: ItemMeta): LibraryFile {
  return {
    id: row.id,
    name: meta.fileName,
    kind: fileKind(meta.mimeType, meta.fileName),
    mimeType: meta.mimeType,
    bytes: row.size,
    folder: meta.folder || 'Uploads',
    updatedAt: iso(row.updatedAt ?? row.createdAt),
    sourceModifiedAt: meta.sourceModifiedAt,
    parts: row.parts,
    deletedAt: row.deletedAt ? iso(row.deletedAt) : null,
  };
}

async function inBatches<T, R>(list: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map(fn))));
  return out;
}

/** Unwraps an item key and decrypts its metadata; returns null when the item can't be opened. */
export async function openItem(row: Pick<ItemRow, 'id' | 'encMeta'>, wrapped: string, wrappingKey: CryptoKey, access: Access) {
  try {
    const key = await unwrapKey(wrapped, wrappingKey);
    keyring.setItem(access, row.id, key);
    const meta = await decryptJson<Partial<ItemMeta> & { name?: string }>(key, row.encMeta);
    const fileName = meta.fileName || meta.name || meta.title || 'Untitled';
    return { ...meta, title: meta.title || fileName, fileName, mimeType: meta.mimeType || 'application/octet-stream' } as ItemMeta;
  } catch {
    return null;
  }
}

async function openAlbum(r: AlbumRow): Promise<Album | null> {
  try {
    const key = await unwrapKey(r.wrappedAlbumKey, keystore.vault());
    keyring.setAlbum(r.id, key);
    const meta = await decryptJson<{ title: string; description?: string }>(key, r.encMeta);
    let cover: Photo | undefined;
    if (r.cover) {
      const access: Access = { type: 'album', albumId: r.id };
      const cm = await openItem(r.cover, r.cover.wrappedItemKey, key, access);
      if (cm) cover = toPhoto({ ...r.cover, size: 0, createdAt: r.createdAt }, cm, access);
    }
    return {
      id: r.id,
      title: meta.title,
      description: meta.description,
      coverPhotoId: r.coverItemId ?? undefined,
      cover,
      photoIds: [],
      createdAt: iso(r.createdAt),
      role: r.role,
      ownerId: r.ownerId,
      ownerName: r.ownerName,
      memberCount: r.memberCount,
      itemCount: r.itemCount,
    };
  } catch {
    return null;
  }
}

// --- Store ---------------------------------------------------------------------------

interface LibraryState {
  loaded: boolean;
  error: string | null;
  photos: Photo[];
  files: LibraryFile[];
  albums: Album[];

  load: () => Promise<void>;
  refreshChanges: () => Promise<void>;
  reset: () => void;
  refreshAlbums: () => Promise<void>;
  addUploaded: (row: ItemRow, meta: ItemMeta) => void;

  toggleFavorite: (id: string) => void;
  setFavorite: (ids: string[], value: boolean) => Promise<void>;
  trashPhotos: (ids: string[]) => Promise<void>;
  restorePhotos: (ids: string[]) => Promise<void>;
  purgePhotos: (ids: string[]) => Promise<void>;
  updateDetails: (id: string, patch: Partial<Pick<ItemMeta, 'title' | 'location'>>) => Promise<void>;

  createAlbum: (title: string, description?: string, photoIds?: string[]) => Promise<string>;
  updateAlbum: (id: string, patch: Partial<Pick<Album, 'title' | 'description' | 'coverPhotoId'>>) => Promise<void>;
  deleteAlbum: (id: string) => Promise<void>;
  addToAlbum: (albumId: string, itemIds: string[]) => Promise<number>;
  removeFromAlbum: (albumId: string, itemIds: string[]) => Promise<void>;
  leaveAlbum: (albumId: string) => Promise<void>;

  renameFile: (id: string, name: string) => Promise<void>;
  trashFiles: (ids: string[]) => Promise<void>;
  restoreFiles: (ids: string[]) => Promise<void>;
  purgeFiles: (ids: string[]) => Promise<void>;
  emptyTrash: () => Promise<void>;
}

const failed = (e: unknown) => useUi.getState().toast((e as Error).message || 'Something went wrong');

export const useLibrary = create<LibraryState>()((set, get_) => {
  /** Optimistic update with rollback if the server rejects it. */
  const optimistic = async (apply: (s: LibraryState) => Partial<LibraryState>, run: () => Promise<unknown>) => {
    const before = { photos: get_().photos, files: get_().files, albums: get_().albums };
    set(apply(get_()));
    try {
      await run();
    } catch (e) {
      set(before);
      failed(e);
      throw e;
    }
  };
  const mapPhotos = (ids: string[], fn: (p: Photo) => Photo) => {
    const s = new Set(ids);
    return (st: LibraryState) => ({ photos: st.photos.map((p) => (s.has(p.id) ? fn(p) : p)) });
  };
  const mapFiles = (ids: string[], fn: (f: LibraryFile) => LibraryFile) => {
    const s = new Set(ids);
    return (st: LibraryState) => ({ files: st.files.map((f) => (s.has(f.id) ? fn(f) : f)) });
  };
  const refreshUsage = () => void useSession.getState().refreshAccount();
  // Permanent deletes are finished on storage in the background; start right away.
  const finishDeletes = () => void useMaintenance.getState().kick();

  return {
    loaded: false,
    error: null,
    photos: [],
    files: [],
    albums: [],

    load: async () => {
      try {
        const vault = keystore.vault();
        const rows: ItemRow[] = [];
        let cursor: string | null = '';
        while (cursor !== null) {
          const page: { items: ItemRow[]; next: string | null } = await get(`/items?limit=1000${cursor ? `&cursor=${cursor}` : ''}`);
          rows.push(...page.items);
          cursor = page.next;
        }
        libraryCursor = rows.reduce((cursor, row) => {
          const next = rowCursor(row);
          return compareCursor(next, cursor) > 0 ? next : cursor;
        }, '0:');
        const ready = rows.filter((r) => r.status === 'ready');
        const opened = await inBatches(ready, 200, async (r) => [r, await openItem(r, r.wrappedKey, vault, { type: 'own' })] as const);
        const photos: Photo[] = [];
        const files: LibraryFile[] = [];
        for (const [r, meta] of opened) {
          if (!meta) continue;
          metaById.set(r.id, meta);
          if (r.kind === 'file') files.push(toFile(r, meta));
          else photos.push(toPhoto(r, meta, { type: 'own' }));
        }
        // Clean up uploads that never finished (e.g. the tab was closed mid-upload).
        const abandoned = rows.filter((r) => r.status !== 'ready' && Date.now() - r.createdAt > 3_600_000).map((r) => r.id);
        if (abandoned.length) void post('/items/purge', { ids: abandoned }).catch(() => {});
        set({ photos, files, loaded: true, error: null });
        await get_().refreshAlbums();
      } catch (e) {
        set({ loaded: true, error: (e as Error).message });
      }
    },

    refreshChanges: () => {
      if (!get_().loaded) return Promise.resolve();
      if (changesInFlight) {
        changesRequested = true;
        return changesInFlight;
      }
      const generation = libraryGeneration;
      changesInFlight = (async () => {
        do {
          changesRequested = false;
          let cursor = libraryCursor;
          let latestCursor = libraryCursor;
          while (generation === libraryGeneration) {
            const page = await get<{ items: ItemRow[]; next: string | null }>(
              '/items/changes?limit=1000&cursor=' + encodeURIComponent(cursor),
            );
            if (!page.items.length) break;
            const ready = page.items.filter((row) => row.status === 'ready');
            const opened = await inBatches(ready, 200, async (row) => [row, await openItem(row, row.wrappedKey, keystore.vault(), { type: 'own' })] as const);
            if (generation !== libraryGeneration) return;
            const photos: Photo[] = [];
            const files: LibraryFile[] = [];
            for (const [row, meta] of opened) {
              if (!meta) continue;
              metaById.set(row.id, meta);
              if (row.kind === 'file') files.push(toFile(row, meta));
              else photos.push(toPhoto(row, meta, { type: 'own' }));
            }
            const state = get_();
            set({ photos: mergeById(state.photos, photos), files: mergeById(state.files, files) });
            const last = page.items[page.items.length - 1];
            if (last) {
              cursor = String(last.updatedAt ?? last.createdAt) + ':' + last.id;
              const boundary = rowCursor(last);
              if (compareCursor(boundary, latestCursor) > 0) latestCursor = boundary;
            }
            if (!page.next) break;
            cursor = page.next;
          }
          if (compareCursor(latestCursor, libraryCursor) > 0) libraryCursor = latestCursor;
        } while (changesRequested && generation === libraryGeneration);
      })().finally(() => {
        if (generation === libraryGeneration) {
          changesInFlight = null;
          changesRequested = false;
        }
      });
      return changesInFlight;
    },
    reset: () => {
      metaById.clear();
      libraryCursor = '0:';
      libraryGeneration++;
      changesInFlight = null;
      changesRequested = false;
      set({ loaded: false, error: null, photos: [], files: [], albums: [] });
    },

    refreshAlbums: async () => {
      const { albums } = await get<{ albums: AlbumRow[] }>('/albums');
      const opened = (await Promise.all(albums.map(openAlbum))).filter((a): a is Album => Boolean(a));
      set({ albums: opened });
    },

    addUploaded: (row, meta) => {
      metaById.set(row.id, meta);
      const next = rowCursor(row);
      if (compareCursor(next, libraryCursor) > 0) libraryCursor = next;
      if (row.kind === 'file') set((s) => ({ files: [toFile(row, meta), ...s.files] }));
      else set((s) => ({ photos: [toPhoto(row, meta, { type: 'own' }), ...s.photos] }));
      refreshUsage();
      libraryChannel?.postMessage('changed');
    },
    toggleFavorite: (id) => {
      const p = get_().photos.find((x) => x.id === id);
      if (!p) return;
      void optimistic(mapPhotos([id], (x) => ({ ...x, isFavorite: !x.isFavorite })), () => patch(`/items/${id}`, { favorite: !p.isFavorite })).catch(() => {});
    },

    setFavorite: (ids, value) => optimistic(mapPhotos(ids, (p) => ({ ...p, isFavorite: value })), () => post('/items/batch', { ids, favorite: value })),

    trashPhotos: (ids) => {
      const t = new Date().toISOString();
      return optimistic(mapPhotos(ids, (p) => ({ ...p, deletedAt: t })), () => post('/items/batch', { ids, deleted: true }));
    },

    restorePhotos: (ids) => optimistic(mapPhotos(ids, (p) => ({ ...p, deletedAt: null })), () => post('/items/batch', { ids, deleted: false })),

    purgePhotos: async (ids) => {
      const s = new Set(ids);
      await optimistic((st) => ({ photos: st.photos.filter((p) => !s.has(p.id)) }), () => post('/items/purge', { ids }));
      refreshUsage();
      finishDeletes();
      void get_().refreshAlbums();
    },

    updateDetails: async (id, change) => {
      const meta = metaById.get(id);
      if (!meta) return;
      const next = { ...meta, ...change };
      const key = keyring.item({ id, access: { type: 'own' } });
      await optimistic(mapPhotos([id], (p) => ({ ...p, ...change })), async () => patch(`/items/${id}`, { encMeta: await encryptJson(key, next) }));
      metaById.set(id, next);
    },

    createAlbum: async (title, description, photoIds = []) => {
      const { key, raw } = await newKey();
      const id = `a_${crypto.getRandomValues(new Uint8Array(20)).reduce((s, b) => s + 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36], '')}`;
      await post('/albums', { id, encMeta: await encryptJson(key, { title, description }), wrappedAlbumKey: await wrapRaw(raw, keystore.vault()) });
      keyring.setAlbum(id, key);
      if (photoIds.length) await get_().addToAlbum(id, photoIds);
      await get_().refreshAlbums();
      return id;
    },

    updateAlbum: async (id, change) => {
      const a = get_().albums.find((x) => x.id === id);
      if (!a) return;
      await optimistic(
        (s) => ({ albums: s.albums.map((x) => (x.id === id ? { ...x, ...change } : x)) }),
        async () => {
          const body: Record<string, unknown> = {};
          if (change.title !== undefined || change.description !== undefined) {
            body.encMeta = await encryptJson(keyring.album(id), { title: change.title ?? a.title, description: change.description ?? a.description });
          }
          if (change.coverPhotoId !== undefined) body.coverItemId = change.coverPhotoId;
          await patch(`/albums/${id}`, body);
        },
      );
      if (change.coverPhotoId !== undefined) void get_().refreshAlbums();
    },

    deleteAlbum: (id) => optimistic((s) => ({ albums: s.albums.filter((a) => a.id !== id) }), () => del(`/albums/${id}`)),

    /** Wraps each of your item keys with the album key so other members can open them. */
    addToAlbum: async (albumId, itemIds) => {
      const albumKey = keyring.album(albumId);
      const items = await Promise.all(
        itemIds.map(async (itemId) => ({ itemId, wrappedItemKey: await wrapRaw(await exportRaw(keyring.item({ id: itemId, access: { type: 'own' } })), albumKey) })),
      );
      const res = await post<{ added: number }>(`/albums/${albumId}/items`, { items });
      void get_().refreshAlbums();
      return res.added;
    },

    removeFromAlbum: async (albumId, itemIds) => {
      await post(`/albums/${albumId}/items/remove`, { itemIds });
      void get_().refreshAlbums();
    },

    leaveAlbum: (albumId) => optimistic((s) => ({ albums: s.albums.filter((a) => a.id !== albumId) }), () => post(`/albums/${albumId}/leave`)),

    renameFile: async (id, name) => {
      const meta = metaById.get(id);
      if (!meta) return;
      const next = { ...meta, fileName: name, title: name.replace(/\.[^.]+$/, '') };
      const key = keyring.item({ id, access: { type: 'own' } });
      await optimistic(mapFiles([id], (f) => ({ ...f, name, updatedAt: new Date().toISOString() })), async () => patch(`/items/${id}`, { encMeta: await encryptJson(key, next) }));
      metaById.set(id, next);
    },

    trashFiles: (ids) => {
      const t = new Date().toISOString();
      return optimistic(mapFiles(ids, (f) => ({ ...f, deletedAt: t })), () => post('/items/batch', { ids, deleted: true }));
    },
    restoreFiles: (ids) => optimistic(mapFiles(ids, (f) => ({ ...f, deletedAt: null })), () => post('/items/batch', { ids, deleted: false })),
    purgeFiles: async (ids) => {
      const s = new Set(ids);
      await optimistic((st) => ({ files: st.files.filter((f) => !s.has(f.id)) }), () => post('/items/purge', { ids }));
      refreshUsage();
      finishDeletes();
    },

    emptyTrash: async () => {
      const ids = [...get_().photos.filter((p) => p.deletedAt).map((p) => p.id), ...get_().files.filter((f) => f.deletedAt).map((f) => f.id)];
      if (!ids.length) return;
      const s = new Set(ids);
      await optimistic(
        (st) => ({ photos: st.photos.filter((p) => !s.has(p.id)), files: st.files.filter((f) => !s.has(f.id)) }),
        async () => {
          for (let i = 0; i < ids.length; i += 500) await post('/items/purge', { ids: ids.slice(i, i + 500) });
        },
      );
      refreshUsage();
      finishDeletes();
    },
  };
});

export const byTakenDesc = (a: Photo, b: Photo) => b.takenAt.localeCompare(a.takenAt);

export function listenForLibraryChanges() {
  const refresh = () => {
    if (document.visibilityState === 'visible') void useLibrary.getState().refreshChanges().catch(() => {});
  };
  const onMessage = (event: MessageEvent) => {
    if (event.data === 'changed') refresh();
  };
  libraryChannel?.addEventListener('message', onMessage);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  return () => {
    libraryChannel?.removeEventListener('message', onMessage);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
  };
}
