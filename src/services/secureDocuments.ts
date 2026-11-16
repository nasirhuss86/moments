import type { FileKind, ItemMeta, LibraryFile, Parts } from '../types';
import { api, del, get, patch, post } from './api';
import { PART_SIZE } from './media';
import { keyring } from './keyring';
import { secureVaultKey } from './secureVault';
import { b64u, decryptJson, derivePasswordKeys, encryptBytes, encryptJson, exportRaw, importAes, newKey, randomBytes, randomToken, SHARE_KDF_ITERATIONS, unwrapKey, wrapRaw } from './vault';

export type SecureDocumentType = 'passport' | 'national_id' | 'driving_licence' | 'contract' | 'tax' | 'medical' | 'insurance' | 'bank_statement' | 'certificate' | 'receipt' | 'warranty' | 'other';

export interface SecureDocumentMeta extends ItemMeta {
  documentType: SecureDocumentType;
  issuer?: string;
  documentNumber?: string;
  issueDate?: string;
  expiryDate?: string;
  tags: string[];
  notes?: string;
  linkedSecretIds: string[];
  ocrText?: string;
  groupId: string;
  version: number;
  current: boolean;
}

export interface SecureDocumentRow {
  id: string;
  kind: 'file';
  encMeta: string;
  wrappedKey: string;
  size: number;
  parts: Parts;
  status: string;
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SecureDocument {
  row: SecureDocumentRow;
  meta: SecureDocumentMeta;
}

export type SecureDocumentInput = Pick<SecureDocumentMeta, 'groupId' | 'version' | 'current'> & Partial<Omit<SecureDocumentMeta, 'fileName' | 'mimeType' | 'groupId' | 'version' | 'current'>>;

export interface SecureShareRecord {
  id: string;
  expiresAt: number;
  createdAt: number;
  views: number;
  revoked: boolean;
  allowDownload: boolean;
  oneTime: boolean;
  watermark: boolean;
  consumed: boolean;
  itemCount: number;
  url: string;
}

function guessKind(mime: string, fileName: string): FileKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|md|csv)$/i.test(fileName) || /pdf|word|sheet|presentation|text|document/.test(mime)) return 'document';
  if (/\.(zip|rar|7z|tar|gz)$/i.test(fileName) || /zip|rar|7z|tar|gzip/.test(mime)) return 'archive';
  return 'other';
}

export function secureDocumentFile(doc: SecureDocument): LibraryFile {
  return {
    id: doc.row.id,
    name: doc.meta.fileName,
    kind: guessKind(doc.meta.mimeType, doc.meta.fileName),
    mimeType: doc.meta.mimeType,
    bytes: doc.row.size,
    folder: doc.meta.folder || 'Secure documents',
    updatedAt: new Date(doc.row.updatedAt).toISOString(),
    parts: doc.row.parts,
    access: { type: 'secure' },
    deletedAt: doc.row.deletedAt ? new Date(doc.row.deletedAt).toISOString() : null,
  };
}

/** Days until an ISO date (YYYY-MM-DD) in local time; negative once past, null when unset or invalid. */
export function expiryDays(date: string) {
  if (!date) return null;
  const due = Date.parse(`${date}T00:00:00`);
  if (!Number.isFinite(due)) return null;
  return Math.ceil((due - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
}

/** Current (not older-version) documents that expire within 30 days or already expired. */
export const countExpiring = (docs: SecureDocument[]) =>
  docs.filter((doc) => { const days = doc.meta.current ? expiryDays(doc.meta.expiryDate ?? '') : null; return days !== null && days <= 30; }).length;

export async function loadSecureDocuments(trash = false): Promise<SecureDocument[]> {
  const { items } = await get<{ items: SecureDocumentRow[] }>(`/secure-documents${trash ? '?trash=1' : ''}`);
  const wrappingKey = secureVaultKey();
  return Promise.all(items.map(async (row) => {
    const key = await unwrapKey(row.wrappedKey, wrappingKey, false);
    keyring.setItem({ type: 'secure' }, row.id, key);
    const meta = await decryptJson<SecureDocumentMeta>(key, row.encMeta);
    return { row, meta };
  }));
}

export async function uploadSecureDocument(
  file: File,
  metadata: SecureDocumentInput,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
) {
  if (!file.size) throw new Error('Choose a document with content before uploading.');
  const { key, raw } = await newKey();
  let itemId: string | null = null;
  const parts: Parts = { thumb: 0, preview: 0, orig: Math.ceil(file.size / PART_SIZE) };
  const meta: SecureDocumentMeta = {
    title: metadata.title || file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    folder: metadata.folder || 'Secure documents',
    documentType: metadata.documentType || 'other',
    issuer: metadata.issuer || '',
    documentNumber: metadata.documentNumber || '',
    issueDate: metadata.issueDate || '',
    expiryDate: metadata.expiryDate || '',
    tags: metadata.tags || [],
    notes: metadata.notes || '',
    linkedSecretIds: metadata.linkedSecretIds || [],
    ocrText: metadata.ocrText,
    groupId: metadata.groupId,
    version: metadata.version,
    current: metadata.current,
  };
  try {
    const encMeta = await encryptJson(key, meta);
    const wrappedKey = await wrapRaw(raw, secureVaultKey());
    const created = await post<{ id: string; createdAt: number }>('/secure-documents', {
      kind: 'file', encMeta, wrappedKey, size: file.size, parts,
    });
    itemId = created.id;
    keyring.setItem({ type: 'secure' }, itemId, key);
    let sent = 0;
    for (let part = 0; part < parts.orig; part++) {
      if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
      const encrypted = await encryptBytes(key, await file.slice(part * PART_SIZE, (part + 1) * PART_SIZE).arrayBuffer(), `orig:${part}`);
      const checksum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', encrypted))].map((value) => value.toString(16).padStart(2, '0')).join('');
      await api(`/items/${itemId}/blob/orig/${part}`, { method: 'PUT', raw: encrypted, signal, headers: { 'x-content-sha256': checksum } });
      sent += Math.min(PART_SIZE, file.size - part * PART_SIZE);
      onProgress?.(sent / file.size);
    }
    const complete = await post<{ updatedAt: number }>(`/items/${itemId}/complete`);
    raw.fill(0);
    return { row: { id: itemId, kind: 'file' as const, encMeta, wrappedKey, size: file.size, parts, status: 'ready', deletedAt: null, createdAt: created.createdAt, updatedAt: complete.updatedAt }, meta } satisfies SecureDocument;
  } catch (error) {
    raw.fill(0);
    if (itemId) {
      keyring.deleteItem({ type: 'secure' }, itemId);
      await del(`/secure-documents/${itemId}?purge=1`).catch(() => undefined);
    }
    throw error;
  }
}

export async function updateSecureDocument(doc: SecureDocument, meta: SecureDocumentMeta) {
  const key = keyring.item({ id: doc.row.id, access: { type: 'secure' } });
  const encMeta = await encryptJson(key, meta);
  const updated = await patch<{ updatedAt: number }>(`/secure-documents/${doc.row.id}`, { encMeta, expectedUpdatedAt: doc.row.updatedAt });
  return { ...doc, meta, row: { ...doc.row, encMeta, updatedAt: updated.updatedAt } };
}

export async function trashSecureDocument(doc: SecureDocument) {
  await patch(`/secure-documents/${doc.row.id}`, { deleted: true, expectedUpdatedAt: doc.row.updatedAt });
}

export const restoreSecureDocument = (id: string) => post(`/secure-documents/${id}/restore`);
export const purgeSecureDocument = (id: string) => del(`/secure-documents/${id}?purge=1`);

export async function createSecureDocumentShare(doc: SecureDocument, options: { expiresInHours: number; password: string; oneTime: boolean; allowDownload: boolean; watermark: boolean }) {
  const raw = randomBytes(32);
  try {
    const shareKey = await importAes(raw);
    const shareId = `s_${randomToken(18)}`;
    const wrappingKey = keyring.item({ id: doc.row.id, access: { type: 'secure' } });
    const body: Record<string, unknown> = {
      id: shareId,
      kind: 'items',
      keyScope: 'secure',
      encTitle: await encryptJson(shareKey, { title: doc.meta.title }),
      ownerMeta: await encryptJson(secureVaultKey(), { title: doc.meta.title, key: b64u(raw), password: Boolean(options.password) }),
      allowDownload: options.allowDownload,
      expiresAt: Date.now() + options.expiresInHours * 3_600_000,
      oneTime: options.oneTime,
      watermark: options.watermark,
      items: [{ itemId: doc.row.id, wrappedItemKey: await wrapRaw(await exportRaw(wrappingKey), shareKey) }],
    };
    if (options.password) {
      const salt = b64u(randomBytes(16));
      const { authKey, encKey } = await derivePasswordKeys(options.password, salt, SHARE_KDF_ITERATIONS, 'moments-share');
      body.password = { salt, accessToken: authKey, wrappedShareKey: await wrapRaw(raw, encKey) };
    }
    const linkKey = options.password ? null : b64u(raw);
    await post('/shares', body);
    return `${window.location.origin}/s/${shareId}${linkKey ? `#${linkKey}` : ''}`;
  } finally {
    raw.fill(0);
  }
}

export async function listSecureDocumentShares() {
  const response = await get<{ shares: (Omit<SecureShareRecord, 'url'> & { ownerMeta: string | null })[] }>('/secure-documents/shares');
  const key = secureVaultKey();
  const shares = await Promise.all(response.shares.map(async (share) => {
    let linkKey: string | null = null;
    try {
      const metadata = await decryptJson<{ key: string | null; password: boolean }>(key, share.ownerMeta ?? '');
      linkKey = metadata.password ? null : metadata.key;
    } catch { /* A revoked or old link may no longer have metadata. */ }
    return { ...share, url: `${window.location.origin}/s/${share.id}${linkKey ? `#${linkKey}` : ''}` };
  }));
  return { shares };
}
export const revokeSecureDocumentShare = (id: string) => del(`/secure-documents/shares/${id}`);
