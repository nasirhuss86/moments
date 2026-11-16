/**
 * Guest upload links ("Collect photos"): owner-side management and review, plus the guest upload
 * flow. Crypto lives in drop-crypto.mjs; see that file for the key design.
 */
import type { ItemMeta, Parts } from '../types';
import { api, ApiError, post } from './api';
import {
  createDropKeys, decryptDropTitle, dropFragment, encryptDropTitle, importDropPrivateKey, unwrapFromDrop, wrapForDrop,
} from './drop-crypto.mjs';
import { keyring } from './keyring';
import { PART_SIZE } from './media';
import { keyFingerprint, prepareFile } from './processing';
import { b64u, decryptBytes, decryptJson, derivePasswordKeys, encryptBytes, encryptJson, importAes, keystore, newKey, randomBytes, SHARE_KDF_ITERATIONS, unwrapRaw, wrapRaw } from './vault';

const PRIVATE_KEY_AAD = 'drop-private-key';
const TITLE_KEY_AAD = 'drop-title-key';
const PASSWORD_LABEL = 'moments-drop';

export interface DropLink {
  id: string;
  albumId: string;
  url: string;
  title: string;
  expiresAt: number;
  maxFiles: number;
  maxBytes: number;
  hasPassword: boolean;
  requireName: boolean;
  autoAccept: boolean;
  state: 'ok' | 'revoked' | 'expired';
  pending: number;
  createdAt: number;
  publicKey: string;
  wrappedPrivateKey: string;
}

export interface CreateDropOptions {
  albumId: string;
  albumTitle: string;
  expiresInDays: 1 | 7 | 30;
  maxFiles: number;
  maxBytes: number;
  password: string | null;
  requireName: boolean;
  autoAccept: boolean;
}

const linkUrl = (id: string, fragment: string) => `${location.origin}/u/${id}#${fragment}`;

// --- Owner: links ----------------------------------------------------------------------

export async function createDropLink(o: CreateDropOptions): Promise<string> {
  const vault = keystore.vault();
  const keys = await createDropKeys();
  const body: Record<string, unknown> = {
    albumId: o.albumId,
    encTitle: await encryptDropTitle(keys.titleKey, o.albumTitle),
    publicKey: keys.publicKey,
    wrappedPrivateKey: await wrapRaw(keys.privatePkcs8, vault, PRIVATE_KEY_AAD),
    wrappedTitleKey: await wrapRaw(keys.titleKey, vault, TITLE_KEY_AAD),
    expiresInDays: o.expiresInDays,
    maxFiles: o.maxFiles,
    maxBytes: o.maxBytes,
    requireName: o.requireName,
    autoAccept: o.autoAccept,
    password: null,
  };
  if (o.password) {
    const salt = b64u(randomBytes(16));
    const { authKey } = await derivePasswordKeys(o.password, salt, SHARE_KDF_ITERATIONS, PASSWORD_LABEL);
    body.password = { salt, accessToken: authKey };
  }
  keys.privatePkcs8.fill(0);
  const { id } = await post<{ id: string }>('/drops', body);
  return linkUrl(id, dropFragment(keys.publicKey, keys.titleKey));
}

interface DropRowJson extends Omit<DropLink, 'url' | 'title'> { encTitle: string; wrappedTitleKey: string }

export async function listDropLinks(albumId: string): Promise<DropLink[]> {
  const { drops } = await api<{ drops: DropRowJson[] }>(`/drops?albumId=${encodeURIComponent(albumId)}`);
  const vault = keystore.vault();
  return Promise.all(drops.map(async (d) => {
    const titleKey = await unwrapRaw(d.wrappedTitleKey, vault, TITLE_KEY_AAD);
    const title = await decryptDropTitle(titleKey, d.encTitle).catch(() => 'Album');
    return { ...d, title, url: linkUrl(d.id, dropFragment(d.publicKey, titleKey)) };
  }));
}

export const revokeDropLink = (id: string) => post(`/drops/${id}/revoke`);

// --- Owner: review queue -----------------------------------------------------------------

interface PendingJson {
  id: string; dropId: string; kind: 'photo' | 'video' | 'file'; encMeta: string; ephemeralPublicKey: string;
  wrappedItemKey: string; uploaderNameEnc: string | null; size: number; parts: Parts; createdAt: number;
}
export interface PendingUpload {
  id: string;
  dropId: string;
  kind: 'photo' | 'video' | 'file';
  size: number;
  parts: Parts;
  createdAt: number;
  meta: ItemMeta & { dropFingerprint?: string };
  uploaderName: string | null;
  key: CryptoKey;
  rawKey: Uint8Array<ArrayBuffer>;
}

/** Decrypts every finished guest upload for this album in the browser. Uploads that fail to open are skipped. */
export async function listPendingUploads(albumId: string, links: DropLink[]): Promise<PendingUpload[]> {
  const { uploads } = await api<{ uploads: PendingJson[] }>(`/drops/pending?albumId=${encodeURIComponent(albumId)}`);
  if (!uploads.length) return [];
  const vault = keystore.vault();
  const privateKeys = new Map<string, Promise<CryptoKey>>();
  const privateKey = (link: DropLink) => {
    let key = privateKeys.get(link.id);
    if (!key) {
      key = unwrapRaw(link.wrappedPrivateKey, vault, PRIVATE_KEY_AAD).then(async (pkcs8) => {
        const imported = await importDropPrivateKey(pkcs8);
        pkcs8.fill(0);
        return imported;
      });
      privateKeys.set(link.id, key);
    }
    return key;
  };
  const byId = new Map(links.map((l) => [l.id, l]));
  const opened = await Promise.all(uploads.map(async (u): Promise<PendingUpload | null> => {
    const link = byId.get(u.dropId);
    if (!link) return null;
    try {
      const { rawItemKey, uploaderName } = await unwrapFromDrop(await privateKey(link), link.publicKey, u);
      const key = await importAes(rawItemKey);
      const meta = await decryptJson<PendingUpload['meta']>(key, u.encMeta);
      return { id: u.id, dropId: u.dropId, kind: u.kind, size: u.size, parts: u.parts, createdAt: u.createdAt, meta, uploaderName, key, rawKey: rawItemKey };
    } catch {
      return null;
    }
  }));
  return opened.filter((u): u is PendingUpload => Boolean(u));
}

/** Object URL for a pending upload's thumbnail. The caller revokes it. */
export async function pendingThumbUrl(u: PendingUpload): Promise<string | null> {
  if (!u.parts.thumb) return null;
  const res = await fetch(`/api/drops/uploads/${u.id}/blob/thumb/0`, { credentials: 'same-origin' });
  if (!res.ok) return null;
  const clear = await decryptBytes(u.key, await res.arrayBuffer(), 'thumb:0');
  return URL.createObjectURL(new Blob([clear], { type: u.meta.thumbType || 'image/webp' }));
}

/** Re-wraps each item key under the vault and album keys and moves the uploads into the library and album. */
export async function acceptUploads(albumId: string, uploads: PendingUpload[]): Promise<{ id: string; row: import('../stores/library').ItemRow; meta: ItemMeta }[]> {
  if (!uploads.length) return [];
  const vault = keystore.vault();
  const albumKey = keyring.album(albumId);
  const prepared = await Promise.all(uploads.map(async (u) => {
    const { dropFingerprint, ...rest } = u.meta;
    const meta: ItemMeta = { ...rest, ...(u.uploaderName ? { uploadedBy: u.uploaderName } : {}) };
    const contentHash = dropFingerprint ? await keyFingerprint(dropFingerprint).catch(() => null) : null;
    return {
      upload: u, meta, contentHash,
      encMeta: await encryptJson(u.key, meta),
      wrappedKey: await wrapRaw(u.rawKey, vault),
      wrappedAlbumItemKey: await wrapRaw(u.rawKey, albumKey),
    };
  }));
  const res = await post<{ accepted: number; updatedAt: number }>('/drops/uploads/accept', {
    items: prepared.map((p) => ({ id: p.upload.id, encMeta: p.encMeta, wrappedKey: p.wrappedKey, wrappedAlbumItemKey: p.wrappedAlbumItemKey, contentHash: p.contentHash })),
  });
  return prepared.map((p) => {
    keyring.setItem({ type: 'own' }, p.upload.id, p.upload.key);
    return {
      id: p.upload.id,
      meta: p.meta,
      row: { id: p.upload.id, kind: p.upload.kind, encMeta: p.encMeta, wrappedKey: p.wrappedKey, size: p.upload.size, contentHash: p.contentHash, parts: p.upload.parts, status: 'ready', favorite: false, deletedAt: null, createdAt: res.updatedAt, updatedAt: res.updatedAt },
    };
  });
}

export const rejectUploads = (ids: string[]) => post<{ rejected: number }>('/drops/uploads/reject', { ids });

// --- Guest ---------------------------------------------------------------------------------

export interface GuestDrop {
  title: string;
  requireName: boolean;
  maxFiles: number;
  maxBytes: number;
  expiresAt: number;
  access: string | null;
}

export type DropStatus = { status: 'ok'; needsPassword: boolean; passwordSalt: string | null } | { status: 'missing' | 'revoked' | 'expired' };

export const dropStatus = (id: string) => api<DropStatus>(`/public/drops/${encodeURIComponent(id)}`);

export async function openGuestDrop(id: string, titleKey: Uint8Array<ArrayBuffer>, password: string | null, salt: string | null): Promise<GuestDrop> {
  const access = password && salt ? (await derivePasswordKeys(password, salt, SHARE_KDF_ITERATIONS, PASSWORD_LABEL)).authKey : null;
  const opened = await post<{ encTitle: string; requireName: boolean; maxFiles: number; maxBytes: number; expiresAt: number }>(
    `/public/drops/${encodeURIComponent(id)}/open`, { access },
  );
  return { ...opened, title: await decryptDropTitle(titleKey, opened.encTitle).catch(() => 'a shared album'), access };
}

/** In-progress guest upload, kept in memory so a retry resumes the same upload. */
export interface GuestUploadState { uploadId?: string; uploadToken?: string; key?: CryptoKey; parts?: Parts }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function guestApi<T>(path: string, init: RequestInit & { json?: unknown } = {}, headers: Record<string, string> = {}): Promise<T> {
  const h = new Headers(headers);
  h.set('x-moments', '1');
  let body = init.body;
  if (init.json !== undefined) {
    h.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`/api${path}`, { ...init, body, headers: h, credentials: 'omit' });
  if (!res.ok) {
    const message = await res.json().then((d: { error?: string }) => d.error).catch(() => null);
    throw new ApiError(res.status, message || 'Upload failed');
  }
  return res.json() as Promise<T>;
}

/** Encrypts one file in the browser and uploads it to the link. Never reads anything back. */
export async function guestUploadFile(
  dropId: string, linkPublicKey: string, drop: GuestDrop, file: File, uploaderName: string | null,
  state: GuestUploadState, onProgress: (fraction: number) => void, signal: AbortSignal,
) {
  const base = `/public/drops/${encodeURIComponent(dropId)}`;
  const prep = await prepareFile(file, undefined, { guest: true });
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!state.uploadId) {
    const { key, raw } = await newKey();
    const parts: Parts = { thumb: prep.thumb ? 1 : 0, preview: prep.preview ? 1 : 0, orig: Math.max(1, Math.ceil(file.size / PART_SIZE)) };
    const encMeta = await encryptJson(key, { ...prep.meta, dropFingerprint: prep.fingerprintDigest });
    const wrapped = await wrapForDrop(linkPublicKey, raw, uploaderName);
    raw.fill(0);
    const started = await guestApi<{ id: string; uploadToken: string }>(`${base}/uploads`, {
      method: 'POST', signal,
      json: { kind: prep.kind, encMeta, ephemeralPublicKey: wrapped.ephemeralPublicKey, wrappedItemKey: wrapped.wrappedItemKey, uploaderNameEnc: wrapped.uploaderNameEnc, size: file.size, parts },
    }, drop.access ? { 'x-drop-access': drop.access } : {});
    Object.assign(state, { uploadId: started.id, uploadToken: started.uploadToken, key, parts });
  }
  const auth = { 'x-drop-upload': state.uploadToken! };
  const upload = `${base}/uploads/${state.uploadId}`;
  const { parts: done } = await guestApi<{ parts: string[] }>(`${upload}/parts`, { signal }, auth);
  const have = new Set(done);
  const total = (prep.thumb?.size ?? 0) + (prep.preview?.size ?? 0) + file.size;
  let sent = 0;
  const step = async (variant: keyof Parts, part: number, blob: Blob) => {
    if (!have.has(`${variant}:${part}`)) {
      const data = await encryptBytes(state.key!, await blob.arrayBuffer(), `${variant}:${part}`);
      for (let attempt = 0; ; attempt++) {
        try {
          await guestApi(`${upload}/blob/${variant}/${part}`, { method: 'PUT', body: data, signal }, auth);
          break;
        } catch (e) {
          const status = e instanceof ApiError ? e.status : 0;
          if ((e as Error).name === 'AbortError' || attempt >= 4 || (status >= 400 && status < 500 && status !== 429)) throw e;
          await sleep(1500 * 2 ** attempt);
        }
      }
    }
    sent += blob.size;
    onProgress(Math.min(0.99, sent / total));
  };
  if (prep.thumb) await step('thumb', 0, prep.thumb);
  if (prep.preview) await step('preview', 0, prep.preview);
  for (let i = 0; i < state.parts!.orig; i++) await step('orig', i, file.slice(i * PART_SIZE, (i + 1) * PART_SIZE));
  await guestApi(`${upload}/complete`, { method: 'POST', json: {}, signal }, auth);
  onProgress(1);
}
