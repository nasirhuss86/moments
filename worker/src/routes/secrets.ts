import { Hono } from 'hono';
import { fail, now, requireAuth, type App, type Ctx } from '../lib';

const MAX_BODY_BYTES = 100_000;
const MAX_CIPHERTEXT_BYTES = 65_536;
const MAX_WRAPPED_KEY_CHARS = 512;
const TRASH_MS = 30 * 86_400_000;
const ID_RE = /^s_[A-Za-z0-9_-]{12,64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

interface SecretRow {
  id: string;
  owner_id: string;
  enc_data: string;
  wrapped_key: string;
  revision: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}
interface SecretVersionRow { revision: number; enc_data: string; created_at: number }

async function boundedBody<T>(c: Ctx): Promise<T> {
  const announced = Number(c.req.header('content-length') ?? 0);
  if (announced > MAX_BODY_BYTES) fail(413, 'Secure entry payload is too large');
  const text = await c.req.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) fail(413, 'Secure entry payload is too large');
  try { return JSON.parse(text) as T; } catch { fail(400, 'Invalid JSON body'); }
}
function checkedId(value: unknown) {
  if (typeof value !== 'string' || value.length > 66 || !ID_RE.test(value)) fail(400, 'Invalid secure entry id');
  return value;
}
function checkedCiphertext(value: unknown) {
  if (typeof value !== 'string' || value.length < 38 || value.length % 4 === 1 || !B64URL_RE.test(value)) fail(400, 'Invalid encrypted entry data');
  if (value.length > 87_382 || Math.floor(value.length * 3 / 4) > MAX_CIPHERTEXT_BYTES) fail(413, 'Encrypted entries are limited to 64 KB');
  return value;
}
function checkedWrappedKey(value: unknown) {
  if (typeof value !== 'string' || value.length < 32 || value.length > MAX_WRAPPED_KEY_CHARS || value.length % 4 === 1 || !B64URL_RE.test(value)) fail(400, 'Invalid wrapped entry key');
  return value;
}
function checkedRevision(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 1) fail(400, 'Invalid entry revision');
  return value as number;
}
function secretJson(row: SecretRow) {
  return { id: row.id, encData: row.enc_data, wrappedKey: row.wrapped_key, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at };
}
async function ownerSecret(c: Ctx, id: string) {
  const row = await c.env.DB.prepare('SELECT * FROM secrets WHERE id = ? AND owner_id = ?')
    .bind(id, c.get('userId')).first<SecretRow>();
  if (!row) fail(404, 'Secure entry not found');
  return row;
}
function conflict(row: SecretRow) {
  return { error: 'This entry changed on another device.', current: secretJson(row) };
}

export const secrets = new Hono<App>();
secrets.use('/secrets', requireAuth);
secrets.use('/secrets/*', requireAuth);

/** Opaque entries are listed only for the signed-in owner; decrypted search stays in the browser. */
secrets.get('/secrets', async (c) => {
  const ownerId = c.get('userId');
  const trash = c.req.query('trash') === '1';
  const limit = Math.max(1, Math.min(200, Number(c.req.query('limit')) || 200));
  const rawCursor = c.req.query('cursor') ?? '';
  if (rawCursor.length > 100) fail(400, 'Invalid cursor');
  let cursorTime = 0; let cursorId = '';
  if (rawCursor) {
    const split = rawCursor.indexOf(':');
    cursorTime = Number(rawCursor.slice(0, split)); cursorId = rawCursor.slice(split + 1);
    if (split < 1 || !Number.isSafeInteger(cursorTime) || cursorTime < 0 || cursorId.length > 66) fail(400, 'Invalid cursor');
  }
  const deletedFilter = trash ? 'deleted_at IS NOT NULL AND deleted_at >= ?' : 'deleted_at IS NULL';
  const rows = rawCursor
    ? await c.env.DB.prepare(`SELECT * FROM secrets WHERE owner_id = ? AND ${deletedFilter} AND (updated_at < ? OR (updated_at = ? AND id < ?)) ORDER BY updated_at DESC, id DESC LIMIT ?`)
        .bind(...(trash ? [ownerId, now() - TRASH_MS, cursorTime, cursorTime, cursorId, limit + 1] : [ownerId, cursorTime, cursorTime, cursorId, limit + 1])).all<SecretRow>()
    : await c.env.DB.prepare(`SELECT * FROM secrets WHERE owner_id = ? AND ${deletedFilter} ORDER BY updated_at DESC, id DESC LIMIT ?`)
        .bind(...(trash ? [ownerId, now() - TRASH_MS, limit + 1] : [ownerId, limit + 1])).all<SecretRow>();
  const more = rows.results.length > limit;
  const page = rows.results.slice(0, limit);
  const last = page.at(-1);
  return c.json({ secrets: page.map(secretJson), next: more && last ? `${last.updated_at}:${last.id}` : null });
});

secrets.post('/secrets', async (c) => {
  const b = await boundedBody<{ id: string; encData: string; wrappedKey: string }>(c);
  const id = checkedId(b.id);
  const encData = checkedCiphertext(b.encData);
  const wrappedKey = checkedWrappedKey(b.wrappedKey);
  const userId = c.get('userId');
  const t = now();
  try {
    await c.env.DB.prepare(`INSERT INTO secrets (id, owner_id, enc_data, wrapped_key, revision, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?, ?, NULL)`)
      .bind(id, userId, encData, wrappedKey, t, t).run();
  } catch {
    fail(409, 'Secure entry could not be created');
  }
  const row = await ownerSecret(c, id);
  return c.json({ secret: secretJson(row) }, 201);
});

secrets.get('/secrets/:id/versions', async (c) => {
  const id = checkedId(c.req.param('id'));
  await ownerSecret(c, id);
  const rows = await c.env.DB.prepare('SELECT revision, enc_data, created_at FROM secret_versions WHERE secret_id = ? ORDER BY revision DESC LIMIT 10')
    .bind(id).all<SecretVersionRow>();
  return c.json({ versions: rows.results.map((row) => ({ revision: row.revision, encData: row.enc_data, createdAt: row.created_at })) });
});

secrets.get('/secrets/:id', async (c) => {
  const row = await ownerSecret(c, checkedId(c.req.param('id')));
  return c.json({ secret: secretJson(row) });
});

/** The wrapped per-entry key stays stable so saved ciphertext versions remain decryptable. */
secrets.patch('/secrets/:id', async (c) => {
  const id = checkedId(c.req.param('id'));
  const b = await boundedBody<{ revision: number; encData: string }>(c);
  const revision = checkedRevision(b.revision);
  const encData = checkedCiphertext(b.encData);
  const userId = c.get('userId');
  const t = now();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT OR IGNORE INTO secret_versions (secret_id, revision, enc_data, created_at)
      SELECT id, revision, enc_data, updated_at FROM secrets WHERE id = ? AND owner_id = ? AND revision = ? AND deleted_at IS NULL`)
      .bind(id, userId, revision),
    c.env.DB.prepare(`UPDATE secrets SET enc_data = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND revision = ? AND deleted_at IS NULL`)
      .bind(encData, t, id, userId, revision),
    c.env.DB.prepare(`DELETE FROM secret_versions WHERE secret_id = ? AND revision NOT IN (SELECT revision FROM secret_versions WHERE secret_id = ? ORDER BY revision DESC LIMIT 10)`)
      .bind(id, id),
  ]);
  const current = await c.env.DB.prepare('SELECT * FROM secrets WHERE id = ? AND owner_id = ?').bind(id, userId).first<SecretRow>();
  if (!current) fail(404, 'Secure entry not found');
  if (results[1]?.meta.changes !== 1) return c.json(conflict(current), 409);
  return c.json({ secret: secretJson(current) });
});

secrets.delete('/secrets/:id', async (c) => {
  const id = checkedId(c.req.param('id'));
  const b = await boundedBody<{ revision: number }>(c);
  const revision = checkedRevision(b.revision);
  const userId = c.get('userId');
  const result = await c.env.DB.prepare(`UPDATE secrets SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND revision = ? AND deleted_at IS NULL`)
    .bind(now(), now(), id, userId, revision).run();
  const current = await c.env.DB.prepare('SELECT * FROM secrets WHERE id = ? AND owner_id = ?').bind(id, userId).first<SecretRow>();
  if (!current) fail(404, 'Secure entry not found');
  if (result.meta.changes !== 1) return c.json(conflict(current), 409);
  return c.json({ secret: secretJson(current) });
});

secrets.post('/secrets/:id/restore', async (c) => {
  const id = checkedId(c.req.param('id'));
  const b = await boundedBody<{ revision: number }>(c);
  const revision = checkedRevision(b.revision);
  const userId = c.get('userId');
  const t = now();
  const result = await c.env.DB.prepare(`UPDATE secrets SET deleted_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND revision = ? AND deleted_at IS NOT NULL AND deleted_at >= ?`)
    .bind(t, id, userId, revision, t - TRASH_MS).run();
  const current = await c.env.DB.prepare('SELECT * FROM secrets WHERE id = ? AND owner_id = ?').bind(id, userId).first<SecretRow>();
  if (!current) fail(404, 'Secure entry not found');
  if (result.meta.changes !== 1) return c.json(conflict(current), 409);
  return c.json({ secret: secretJson(current) });
});