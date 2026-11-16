import { Hono } from 'hono';
import { body, fail, newId, now, requireAuth, str, type App, type Ctx } from '../lib';
import { purgeItems, streamBlob } from './items';
import { checkStepUp } from '../stepup';

const ID_RE = /^i_[a-z0-9]{20}$/;
const VARIANTS = ['thumb', 'preview', 'orig'] as const;
interface SecureItemRow {
  id: string; owner_id: string; kind: string; enc_meta: string; wrapped_key: string; size: number;
  content_hash: string | null; parts: string; status: string; favorite: number; deleted_at: number | null;
  created_at: number; updated_at: number; key_scope: 'secure';
}
const secureItemJson = (row: SecureItemRow) => ({
  id: row.id, keyScope: row.key_scope, kind: row.kind, encMeta: row.enc_meta, wrappedKey: row.wrapped_key,
  size: row.size, contentHash: row.content_hash, parts: JSON.parse(row.parts), status: row.status,
  favorite: Boolean(row.favorite), deletedAt: row.deleted_at, createdAt: row.created_at, updatedAt: row.updated_at,
});

async function ownSecureItem(c: Ctx, id: string) {
  const item = await c.env.DB.prepare(`SELECT * FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'secure'`)
    .bind(id, c.get('userId')).first<SecureItemRow>();
  if (!item) fail(404, 'Secure document not found');
  return item;
}

export const secureDocuments = new Hono<App>();
secureDocuments.use('/secure-documents', requireAuth);
secureDocuments.use('/secure-documents/*', requireAuth);

secureDocuments.get('/secure-documents', async (c) => {
  const trash = c.req.query('trash') === '1';
  const limit = Math.max(1, Math.min(500, Number(c.req.query('limit')) || 300));
  const rows = await c.env.DB.prepare(
    `SELECT * FROM items WHERE owner_id = ? AND key_scope = 'secure' AND status = 'ready'
     AND ${trash ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'} ORDER BY updated_at DESC, id LIMIT ?`,
  ).bind(c.get('userId'), limit).all<SecureItemRow>();
  return c.json({ items: rows.results.map(secureItemJson) });
});

secureDocuments.post('/secure-documents', async (c) => {
  const b = await body<{ id?: string; kind: string; encMeta: string; wrappedKey: string; size: number; parts: Record<string, number> }>(c);
  if (b.kind !== 'file') fail(400, 'Secure documents must use file items');
  const id = b.id && ID_RE.test(b.id) ? b.id : newId('i');
  const size = Number(b.size);
  if (!Number.isSafeInteger(size) || size < 0 || size > 5 * 1024 * 1024 * 1024) fail(400, 'Invalid document size');
  const parts: Record<string, number> = Object.fromEntries(VARIANTS.map((variant) => [variant, Number(b.parts?.[variant]) || 0]));
  if (parts.orig < 1 || parts.orig > 100_000 || parts.thumb !== 0 || parts.preview !== 0) fail(400, 'Invalid document parts');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, content_hash, parts, status, favorite, key_scope, created_at, updated_at)
     VALUES (?, ?, 'file', ?, ?, ?, NULL, ?, 'uploading', 0, 'secure', ?, ?)`,
  ).bind(id, c.get('userId'), str(b.encMeta, 'encMeta', 96_000), str(b.wrappedKey, 'wrappedKey', 512), size, JSON.stringify(parts), t, t).run();
  return c.json({ id, createdAt: t }, 201);
});

secureDocuments.get('/secure-documents/:id/parts', async (c) => {
  const item = await ownSecureItem(c, c.req.param('id'));
  const rows = await c.env.DB.prepare(`SELECT variant, part FROM blobs WHERE item_id = ?`).bind(item.id).all<{ variant: string; part: number }>();
  return c.json({ parts: rows.results.map((row) => `${row.variant}:${row.part}`) });
});

secureDocuments.get('/secure-documents/:id/blob/:variant/:part', async (c) => {
  const item = await ownSecureItem(c, c.req.param('id'));
  const variant = c.req.param('variant');
  const part = Number(c.req.param('part'));
  const parts = JSON.parse(item.parts) as Record<string, number>;
  if (!['thumb', 'preview', 'orig'].includes(variant) || !Number.isInteger(part) || part < 0 || part >= (parts[variant] ?? 0) || item.status !== 'ready') {
    fail(404, 'Secure document part not found');
  }
  return streamBlob(c, item.id, variant, part);
});

secureDocuments.patch('/secure-documents/:id', async (c) => {
  const item = await ownSecureItem(c, c.req.param('id'));
  const b = await body<{ encMeta?: string; expectedUpdatedAt?: number; deleted?: boolean }>(c);
  const encMeta = b.encMeta === undefined ? item.enc_meta : str(b.encMeta, 'encMeta', 96_000);
  const deletedAt = b.deleted === undefined ? item.deleted_at : b.deleted ? now() : null;
  const updatedAt = now();
  const result = await c.env.DB.prepare(
    `UPDATE items SET enc_meta = ?, deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND key_scope = 'secure' AND updated_at = ?`,
  ).bind(encMeta, deletedAt, updatedAt, item.id, c.get('userId'), Number(b.expectedUpdatedAt ?? item.updated_at)).run();
  if (result.meta.changes !== 1) fail(409, 'This document changed in another tab. Refresh and try again.');
  return c.json({ ok: true, updatedAt });
});

secureDocuments.post('/secure-documents/:id/restore', async (c) => {
  const item = await ownSecureItem(c, c.req.param('id'));
  const result = await c.env.DB.prepare(`UPDATE items SET deleted_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ? AND key_scope = 'secure' AND deleted_at IS NOT NULL`)
    .bind(now(), item.id, c.get('userId')).run();
  if (!result.meta.changes) fail(409, 'This document is not in Secure Vault trash');
  return c.json({ ok: true });
});

secureDocuments.delete('/secure-documents/:id', async (c) => {
  const item = await ownSecureItem(c, c.req.param('id'));
  if (c.req.query('purge') === '1') {
    await checkStepUp(c);
    await purgeItems(c, [item.id]);
  } else {
    await c.env.DB.prepare(`UPDATE items SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND key_scope = 'secure'`)
      .bind(now(), now(), item.id, c.get('userId')).run();
  }
  return c.json({ ok: true });
});
