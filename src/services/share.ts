import type { Access, ItemMeta, LibraryFile, Photo } from '../types';
import { get, post } from './api';
import { keyring } from './keyring';
import { b64u, decryptJson, derivePasswordKeys, encryptJson, exportRaw, fromB64u, importAes, keystore, randomBytes, randomToken, SHARE_KDF_ITERATIONS, unwrapKey, unwrapRaw, wrapRaw } from './vault';
import { openItem, toPhoto, type ItemRow } from '../stores/library';

export interface ShareOptions {
  title: string;
  allowDownload: boolean;
  expiresInDays: number | null;
  password: string | null;
}

export interface OwnerShare {
  id: string;
  kind: 'items' | 'album';
  albumId: string | null;
  title: string;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt: number | null;
  createdAt: number;
  views: number;
  revoked: boolean;
  itemCount: number;
  url: string;
}

const origin = () => window.location.origin;
export const shareUrl = (id: string, keyB64: string | null) => `${origin()}/s/${id}${keyB64 ? `#${keyB64}` : ''}`;

/**
 * Creates a link. The share key travels in the URL fragment (never sent to the
 * server); password links instead wrap it with a key derived from the password.
 */
export async function createShare(target: { type: 'items'; ids: string[] } | { type: 'album'; albumId: string }, o: ShareOptions): Promise<string> {
  const raw = randomBytes(32);
  const shareKey = await importAes(raw);
  const id = `s_${randomToken(18)}`;
  const body: Record<string, unknown> = {
    id,
    kind: target.type,
    encTitle: await encryptJson(shareKey, { title: o.title }),
    allowDownload: o.allowDownload,
    expiresAt: o.expiresInDays ? Date.now() + o.expiresInDays * 86_400_000 : null,
    ownerMeta: await encryptJson(keystore.vault(), { title: o.title, key: b64u(raw), password: Boolean(o.password) }),
  };

  if (target.type === 'album') {
    body.albumId = target.albumId;
    body.wrappedAlbumKey = await wrapRaw(await exportRaw(keyring.album(target.albumId)), shareKey);
  } else {
    body.items = await Promise.all(
      target.ids.map(async (itemId) => ({ itemId, wrappedItemKey: await wrapRaw(await exportRaw(keyring.item({ id: itemId, access: { type: 'own' } })), shareKey) })),
    );
  }

  if (o.password) {
    const salt = b64u(randomBytes(16));
    const { authKey, encKey } = await derivePasswordKeys(o.password, salt, SHARE_KDF_ITERATIONS, 'moments-share');
    body.password = { salt, accessToken: authKey, wrappedShareKey: await wrapRaw(raw, encKey) };
  }

  await post('/shares', body);
  return shareUrl(id, o.password ? null : b64u(raw));
}

export async function listShares(): Promise<OwnerShare[]> {
  const { shares } = await get<{ shares: (Omit<OwnerShare, 'title' | 'url'> & { ownerMeta: string | null })[] }>('/shares');
  const vault = keystore.vault();
  return Promise.all(
    shares.map(async (s) => {
      let title = 'Shared link';
      let key: string | null = null;
      let password = s.hasPassword;
      try {
        if (s.ownerMeta) ({ title, key, password } = await decryptJson<{ title: string; key: string; password: boolean }>(vault, s.ownerMeta));
      } catch {
        /* unreadable */
      }
      return { ...s, title, url: shareUrl(s.id, password ? null : key) };
    }),
  );
}

// --- Opening a share (no account needed) -----------------------------------------

export interface ShareStatus {
  status: 'ok' | 'expired' | 'revoked' | 'consumed';
  needsPassword?: boolean;
  passwordSalt?: string | null;
  ownerName?: string;
  secure?: boolean;
}

export interface OpenedShare {
  id: string;
  title: string;
  ownerName: string;
  allowDownload: boolean;
  kind: 'items' | 'album';
  expiresAt: number | null;
  photos: Photo[];
  files: LibraryFile[];
  watermark: boolean;
  oneTime: boolean;
}

interface Manifest {
  id: string;
  kind: 'items' | 'album';
  encTitle: string;
  wrappedShareKey: string | null;
  wrappedAlbumKey: string | null;
  allowDownload: boolean;
  keyScope: 'vault' | 'secure';
  oneTime: boolean;
  watermark: boolean;
  viewToken: string | null;
  ownerName: string;
  createdAt: number;
  expiresAt: number | null;
  items: (Pick<ItemRow, 'id' | 'kind' | 'encMeta' | 'size' | 'parts'> & { wrappedKey: string })[];
}

export const shareStatus = (id: string) => get<ShareStatus>(`/public/shares/${id}`);

export async function openShare(id: string, fragmentKey: string | null, password: string | null, salt: string | null): Promise<OpenedShare> {
  let access: string | null = null;
  let passKey: CryptoKey | null = null;
  if (password && salt) {
    const d = await derivePasswordKeys(password, salt, SHARE_KDF_ITERATIONS, 'moments-share');
    access = d.authKey;
    passKey = d.encKey;
  }
  const m = await post<Manifest>(`/public/shares/${id}/open`, { access });

  let shareKey: CryptoKey;
  if (m.wrappedShareKey && passKey) shareKey = await importAes(await unwrapRaw(m.wrappedShareKey, passKey));
  else if (fragmentKey) shareKey = await importAes(fromB64u(fragmentKey));
  else throw new Error('This link is missing its key. Ask the owner to send it again.');

  let title = 'Shared photos';
  try {
    title = (await decryptJson<{ title: string }>(shareKey, m.encTitle)).title;
  } catch {
    throw new Error('This link’s key doesn’t match. It may have been copied incompletely.');
  }

  const itemWrapKey = m.kind === 'album' && m.wrappedAlbumKey ? await unwrapKey(m.wrappedAlbumKey, shareKey) : shareKey;
  const accessInfo: Access = { type: 'share', shareId: id, access, allowDownload: m.allowDownload, secure: m.keyScope === 'secure', viewToken: m.viewToken, watermark: m.watermark };
  const photos = (
    await Promise.all(
      m.items
        .filter((i) => i.kind !== 'file')
        .map(async (i) => {
          const meta = await openItem(i, i.wrappedKey, itemWrapKey, accessInfo);
          return meta ? toPhoto({ ...i, createdAt: m.createdAt }, meta as ItemMeta, accessInfo) : null;
        }),
    )
  ).filter((p): p is Photo => Boolean(p));

  const files = (
    await Promise.all(m.items.filter((item) => item.kind === 'file').map(async (item): Promise<LibraryFile | null> => {
      const meta = await openItem(item, item.wrappedKey, itemWrapKey, accessInfo);
      if (!meta) return null;
      const fileName = meta.fileName || meta.title || 'Shared document';
      const mime = meta.mimeType || 'application/octet-stream';
      const kind: LibraryFile['kind'] = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : /\.(zip|rar|7z|tar|gz)$/i.test(fileName) || /zip|rar|7z|tar|gzip/.test(mime) ? 'archive' : /pdf|word|sheet|presentation|text|document/.test(mime) || /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv)$/i.test(fileName) ? 'document' : 'other';
      return { id: item.id, name: fileName, kind, mimeType: mime, bytes: item.size, folder: meta.folder || 'Shared files', updatedAt: new Date(m.createdAt).toISOString(), parts: item.parts, access: accessInfo };
    }))
  ).filter((file): file is LibraryFile => Boolean(file));

  return { id, title, ownerName: m.ownerName, allowDownload: m.allowDownload, kind: m.kind, expiresAt: m.expiresAt, photos, files, watermark: m.watermark, oneTime: m.oneTime };
}
