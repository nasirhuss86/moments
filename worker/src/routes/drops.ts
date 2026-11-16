import { Hono } from 'hono';
import { body, fail, hmacHex, membership, newId, now, requireAuth, safeEqual, sha256Hex, str, type App, type Ctx } from '../lib';
import { purgeDropUploadStatements } from '../storage';
import { storePart, streamBlob, VARIANTS, type Variant } from './items';
import { emitWebhook } from '../webhooks';

/**
 * Guest upload links ("Collect photos"). See migrations/0017_guest_drops.sql for the model.
 *
 * Public routes (no account): /public/drops/:id, /public/drops/:id/open,
 * /public/drops/:id/uploads, /public/drops/:id/uploads/:uploadId/{parts,blob,complete}.
 * Guests can only start uploads and add parts to uploads they started (upload token). Nothing a
 * guest can call lists or returns any file, name or other guest's upload.
 */

const PART_SIZE = 16 * 1024 * 1024;
const DAY = 86_400_000;
const EXPIRY_DAYS = [1, 7, 30];
const DEFAULT_MAX_FILES = 200;
const MAX_FILES_CAP = 1000;
const DEFAULT_MAX_BYTES = 5 * 1024 ** 3;
const MAX_BYTES_CAP = 20 * 1024 ** 3;
const MAX_FAILED = 30; // same lockout as password shares
const RATE_WINDOW = 10 * 60_000;
const RATE_MAX_STARTS = 120; // upload starts per hashed IP, per link, per window
const KEEP_AFTER_DECISION = 30 * DAY;
const PUBLIC_KEY = /^[A-Za-z0-9_-]{87}$/; // raw uncompressed P-256 point (65 bytes)
const B64U = /^[A-Za-z0-9_-]+$/;

interface DropRow {
  id: string; owner_id: string; album_id: string; enc_title: string; public_key: string;
  wrapped_private_key: string; wrapped_title_key: string; expires_at: number; max_files: number;
  max_bytes: number; password_salt: string | null; access_hash: string | null; failed_attempts: number;
  require_name: number; auto_accept: number; revoked: number; created_at: number;
}
interface UploadRow {
  id: string; drop_id: string; owner_id: string; kind: 'photo' | 'video' | 'file'; enc_meta: string;
  ephemeral_public_key: string; wrapped_item_key: string; uploader_name_enc: string | null; size: number;
  parts: string; upload_token_hash: string; status: 'uploading' | 'pending' | 'rejected'; created_at: number; decided_at: number | null;
}

const b64u = (value: unknown, name: string, max: number) => {
  const text = str(value, name, max);
  if (!B64U.test(text)) fail(400, `Invalid ${name}`);
  return text;
};
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

function dropState(d: DropRow) {
  if (d.revoked) return 'revoked' as const;
  if (d.expires_at <= now()) return 'expired' as const;
  return 'ok' as const;
}

async function openDrop(c: Ctx, id: string) {
  const d = await c.env.DB.prepare('SELECT * FROM drops WHERE id = ?').bind(id).first<DropRow>();
  if (!d) fail(404, 'This upload link does not exist');
  const state = dropState(d!);
  if (state === 'revoked') fail(410, 'The owner turned this upload link off');
  if (state === 'expired') fail(410, 'This upload link has expired');
  return d!;
}

async function checkDropAccess(c: Ctx, d: DropRow, token: string | null | undefined) {
  if (!d.access_hash) return;
  if (d.failed_attempts >= MAX_FAILED) fail(429, 'Too many wrong passwords. Ask the owner for a new link.');
  if (!token || token.length > 200 || !safeEqual(await sha256Hex(token), d.access_hash)) {
    await c.env.DB.prepare('UPDATE drops SET failed_attempts = failed_attempts + 1 WHERE id = ?').bind(d.id).run();
    fail(401, 'Wrong password');
  }
}

/** Fixed-window limit on upload starts per hashed client IP and link. The IP itself is never stored. */
async function rateLimit(c: Ctx, dropId: string) {
  const address = c.req.header('cf-connecting-ip') || 'unknown';
  const key = await hmacHex(c.env.SERVER_SECRET, `drop-ip:${dropId}:${address}`);
  const t = now();
  const row = await c.env.DB.prepare(
    `INSERT INTO drop_rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN drop_rate_limits.window_start <= ? THEN 1 ELSE drop_rate_limits.count + 1 END,
       window_start = CASE WHEN drop_rate_limits.window_start <= ? THEN excluded.window_start ELSE drop_rate_limits.window_start END
     RETURNING count`,
  ).bind(key, t, t - RATE_WINDOW, t - RATE_WINDOW).first<{ count: number }>();
  if ((row?.count ?? 0) > RATE_MAX_STARTS) fail(429, 'Too many uploads from this connection. Try again in a few minutes.');
}

async function guestUpload(c: Ctx, dropId: string, uploadId: string) {
  const d = await openDrop(c, dropId);
  const u = await c.env.DB.prepare('SELECT * FROM drop_uploads WHERE id = ? AND drop_id = ?').bind(uploadId, d.id).first<UploadRow>();
  const token = c.req.header('x-drop-upload') || '';
  // Same answer for a missing upload and a wrong token, so ids can't be probed.
  if (!u || !token || token.length > 128 || !safeEqual(await sha256Hex(token), u.upload_token_hash)) fail(404, 'Upload not found');
  return { d, u: u! };
}

/** Purge statements for every upload on links of this album, plus the links. Run before deleting an album. */
export function dropAlbumCleanupStatements(c: Ctx, albumId: string) {
  return [
    ...purgeDropUploadStatements(c.env, 'SELECT u.id FROM drop_uploads u JOIN drops d ON d.id = u.drop_id WHERE d.album_id = ?', [albumId]),
    c.env.DB.prepare('DELETE FROM drops WHERE album_id = ?').bind(albumId),
  ];
}

/** Cron: hard-delete rejected uploads, uploads left on long-expired links, and abandoned partial uploads. */
export async function sweepDrops(env: App['Bindings']) {
  const t = now();
  const tables = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('drops', 'drop_uploads', 'drop_rate_limits')`).all();
  if (tables.results.length !== 3) return;
  const select = `SELECT u.id FROM drop_uploads u JOIN drops d ON d.id = u.drop_id
    WHERE (u.status = 'rejected' AND u.decided_at < ?)
       OR (u.status IN ('uploading', 'pending') AND d.expires_at < ?)
       OR (u.status = 'uploading' AND u.created_at < ?)
    LIMIT 200`;
  await env.DB.batch([
    ...purgeDropUploadStatements(env, select, [t - KEEP_AFTER_DECISION, t - KEEP_AFTER_DECISION, t - 2 * DAY]),
    env.DB.prepare(`DELETE FROM drops WHERE expires_at < ? AND NOT EXISTS (SELECT 1 FROM drop_uploads u WHERE u.drop_id = drops.id)`).bind(t - KEEP_AFTER_DECISION),
    env.DB.prepare('DELETE FROM drop_rate_limits WHERE window_start < ?').bind(t - RATE_WINDOW),
  ]);
}

export const drops = new Hono<App>();

// --- Owner -------------------------------------------------------------------------------

for (const path of ['/drops', '/drops/*']) drops.use(path, requireAuth);

drops.post('/drops', async (c) => {
  const b = await body<{
    albumId: string; encTitle: string; publicKey: string; wrappedPrivateKey: string; wrappedTitleKey: string;
    expiresInDays: number; maxFiles?: number; maxBytes?: number; password?: { salt: string; accessToken: string } | null;
    requireName?: boolean; autoAccept?: boolean;
  }>(c);
  const albumId = str(b.albumId, 'albumId', 64);
  const m = await membership(c, albumId);
  if (!m || m.role !== 'owner') fail(403, 'Only the album owner can collect photos into it');
  if (!EXPIRY_DAYS.includes(Number(b.expiresInDays))) fail(400, 'Choose an expiry of 1, 7 or 30 days');
  const publicKey = str(b.publicKey, 'publicKey', 87);
  if (!PUBLIC_KEY.test(publicKey)) fail(400, 'Invalid publicKey');
  const maxFiles = b.maxFiles === undefined ? DEFAULT_MAX_FILES : Number(b.maxFiles);
  const maxBytes = b.maxBytes === undefined ? DEFAULT_MAX_BYTES : Number(b.maxBytes);
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > MAX_FILES_CAP) fail(400, `Max files must be 1–${MAX_FILES_CAP}`);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 * 1024 || maxBytes > MAX_BYTES_CAP) fail(400, 'Max size must be between 1 MB and 20 GB');
  let salt: string | null = null;
  let accessHash: string | null = null;
  if (b.password) {
    salt = b64u(b.password.salt, 'password salt', 128);
    accessHash = await sha256Hex(str(b.password.accessToken, 'access', 200));
  }
  const id = newId('d');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO drops (id, owner_id, album_id, enc_title, public_key, wrapped_private_key, wrapped_title_key, expires_at, max_files, max_bytes,
       password_salt, access_hash, require_name, auto_accept, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, c.get('userId'), albumId, b64u(b.encTitle, 'encTitle', 4000), publicKey,
    b64u(b.wrappedPrivateKey, 'wrappedPrivateKey', 1024), b64u(b.wrappedTitleKey, 'wrappedTitleKey', 512),
    t + Number(b.expiresInDays) * DAY, maxFiles, maxBytes, salt, accessHash, b.requireName ? 1 : 0, b.autoAccept ? 1 : 0, t,
  ).run();
  return c.json({ id, expiresAt: t + Number(b.expiresInDays) * DAY }, 201);
});

drops.get('/drops', async (c) => {
  const albumId = str(c.req.query('albumId'), 'albumId', 64);
  const rows = await c.env.DB.prepare(
    `SELECT d.*, (SELECT COUNT(*) FROM drop_uploads u WHERE u.drop_id = d.id AND u.status = 'pending') AS pending
     FROM drops d WHERE d.owner_id = ? AND d.album_id = ? ORDER BY d.created_at DESC`,
  ).bind(c.get('userId'), albumId).all<DropRow & { pending: number }>();
  return c.json({
    drops: rows.results.map((d) => ({
      id: d.id, albumId: d.album_id, encTitle: d.enc_title, publicKey: d.public_key, wrappedPrivateKey: d.wrapped_private_key,
      wrappedTitleKey: d.wrapped_title_key, expiresAt: d.expires_at, maxFiles: d.max_files, maxBytes: d.max_bytes,
      hasPassword: Boolean(d.access_hash), requireName: Boolean(d.require_name), autoAccept: Boolean(d.auto_accept),
      state: dropState(d), pending: d.pending, createdAt: d.created_at,
    })),
  });
});

drops.post('/drops/:id/revoke', async (c) => {
  const result = await c.env.DB.prepare('UPDATE drops SET revoked = 1 WHERE id = ? AND owner_id = ?').bind(c.req.param('id'), c.get('userId')).run();
  if (!result.meta.changes) fail(404, 'Upload link not found');
  return c.json({ ok: true });
});

/** Finished guest uploads waiting for review, across this album's links. */
drops.get('/drops/pending', async (c) => {
  const albumId = str(c.req.query('albumId'), 'albumId', 64);
  const rows = await c.env.DB.prepare(
    `SELECT u.* FROM drop_uploads u JOIN drops d ON d.id = u.drop_id
     WHERE u.owner_id = ? AND d.album_id = ? AND u.status = 'pending' ORDER BY u.created_at LIMIT 1000`,
  ).bind(c.get('userId'), albumId).all<UploadRow>();
  return c.json({
    uploads: rows.results.map((u) => ({
      id: u.id, dropId: u.drop_id, kind: u.kind, encMeta: u.enc_meta, ephemeralPublicKey: u.ephemeral_public_key,
      wrappedItemKey: u.wrapped_item_key, uploaderNameEnc: u.uploader_name_enc, size: u.size, parts: JSON.parse(u.parts), createdAt: u.created_at,
    })),
  });
});

drops.get('/drops/uploads/:uploadId/blob/:variant/:part', async (c) => {
  const u = await c.env.DB.prepare(`SELECT id FROM drop_uploads WHERE id = ? AND owner_id = ? AND status = 'pending'`)
    .bind(c.req.param('uploadId'), c.get('userId')).first<{ id: string }>();
  if (!u) fail(404, 'Upload not found');
  return streamBlob(c, u!.id, c.req.param('variant'), Number(c.req.param('part')));
});

/** The owner's browser re-wrapped each item key under the vault and album keys; move the uploads into the library. */
drops.post('/drops/uploads/accept', async (c) => {
  const { items } = await body<{ items: { id: string; encMeta: string; wrappedKey: string; wrappedAlbumItemKey: string; contentHash?: string | null }[] }>(c);
  const list = (items ?? []).slice(0, 200);
  if (!list.length) return c.json({ ok: true, accepted: 0 });
  const ids = list.map((i) => str(i.id, 'upload id', 64));
  const rows = await c.env.DB.prepare(
    `SELECT u.*, d.album_id FROM drop_uploads u JOIN drops d ON d.id = u.drop_id
     WHERE u.owner_id = ? AND u.status = 'pending' AND u.id IN (${ids.map(() => '?').join(',')})`,
  ).bind(c.get('userId'), ...ids).all<UploadRow & { album_id: string }>();
  const byId = new Map(rows.results.map((r) => [r.id, r]));
  const t = now();
  const statements = [];
  const albums = new Set<string>();
  for (const input of list) {
    const u = byId.get(input.id);
    if (!u) continue;
    const contentHash = typeof input.contentHash === 'string' && input.contentHash.length <= 128 ? input.contentHash : null;
    albums.add(u.album_id);
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, content_hash, parts, status, created_at, updated_at, key_scope)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, 'vault')`,
      ).bind(u.id, u.owner_id, u.kind, b64u(input.encMeta, 'encMeta', 64_000), b64u(input.wrappedKey, 'wrappedKey', 512), u.size, contentHash, u.parts, t, t),
      c.env.DB.prepare(`INSERT OR IGNORE INTO album_items (album_id, item_id, wrapped_item_key, added_by, added_at) VALUES (?, ?, ?, ?, ?)`)
        .bind(u.album_id, u.id, b64u(input.wrappedAlbumItemKey, 'wrappedAlbumItemKey', 512), u.owner_id, t),
      c.env.DB.prepare('DELETE FROM drop_uploads WHERE id = ?').bind(u.id),
    );
  }
  if (!statements.length) return c.json({ ok: true, accepted: 0 });
  for (const albumId of albums) statements.push(c.env.DB.prepare('UPDATE albums SET updated_at = ? WHERE id = ?').bind(t, albumId));
  await c.env.DB.batch(statements);
  return c.json({ ok: true, accepted: byId.size, updatedAt: t });
});

drops.post('/drops/uploads/reject', async (c) => {
  const { ids } = await body<{ ids: string[] }>(c);
  const list = (ids ?? []).slice(0, 1000).map((id) => str(id, 'upload id', 64));
  if (!list.length) return c.json({ ok: true, rejected: 0 });
  const result = await c.env.DB.prepare(
    `UPDATE drop_uploads SET status = 'rejected', decided_at = ? WHERE owner_id = ? AND status = 'pending' AND id IN (${list.map(() => '?').join(',')})`,
  ).bind(now(), c.get('userId'), ...list).run();
  return c.json({ ok: true, rejected: result.meta.changes });
});

// --- Guests (no account) ----------------------------------------------------------------------

export const publicDrops = new Hono<App>();

publicDrops.get('/public/drops/:id', async (c) => {
  const d = await c.env.DB.prepare('SELECT * FROM drops WHERE id = ?').bind(c.req.param('id')).first<DropRow>();
  if (!d) return c.json({ status: 'missing' });
  const state = dropState(d);
  if (state !== 'ok') return c.json({ status: state });
  return c.json({ status: 'ok', needsPassword: Boolean(d.access_hash), passwordSalt: d.password_salt });
});

publicDrops.post('/public/drops/:id/open', async (c) => {
  const d = await openDrop(c, c.req.param('id'));
  const { access } = await body<{ access?: string | null }>(c);
  await checkDropAccess(c, d, access);
  if (d.access_hash) await c.env.DB.prepare('UPDATE drops SET failed_attempts = 0 WHERE id = ?').bind(d.id).run();
  return c.json({ encTitle: d.enc_title, requireName: Boolean(d.require_name), maxFiles: d.max_files, maxBytes: d.max_bytes, expiresAt: d.expires_at, partSize: PART_SIZE });
});

publicDrops.post('/public/drops/:id/uploads', async (c) => {
  const d = await openDrop(c, c.req.param('id'));
  await checkDropAccess(c, d, c.req.header('x-drop-access'));
  await rateLimit(c, d.id);
  const b = await body<{ kind: string; encMeta: string; ephemeralPublicKey: string; wrappedItemKey: string; uploaderNameEnc?: string | null; size: number; parts: Record<string, number> }>(c);
  if (!['photo', 'video', 'file'].includes(b.kind)) fail(400, 'Invalid kind');
  const size = Number(b.size);
  if (!Number.isSafeInteger(size) || size < 1) fail(400, 'Invalid size');
  if (size > d.max_bytes) fail(413, 'This file is larger than the link allows');
  const parts = { thumb: Number(b.parts?.thumb) || 0, preview: Number(b.parts?.preview) || 0, orig: Number(b.parts?.orig) || 0 };
  if (parts.thumb > 1 || parts.preview > 1 || parts.thumb < 0 || parts.preview < 0 || parts.orig !== Math.ceil(size / PART_SIZE)) fail(400, 'Invalid parts');
  const ephemeralPublicKey = str(b.ephemeralPublicKey, 'ephemeralPublicKey', 87);
  if (!PUBLIC_KEY.test(ephemeralPublicKey)) fail(400, 'Invalid ephemeralPublicKey');
  const uploaderNameEnc = b.uploaderNameEnc ? b64u(b.uploaderNameEnc, 'uploaderNameEnc', 1000) : null;
  if (d.require_name && !uploaderNameEnc) fail(400, 'Add your name before uploading');

  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const id = newId('i');
  const t = now();
  // Insert only while the link still has room; counted in the same statement so parallel starts can't overshoot.
  const inserted = await c.env.DB.prepare(
    `INSERT INTO drop_uploads (id, drop_id, owner_id, kind, enc_meta, ephemeral_public_key, wrapped_item_key, uploader_name_enc, size, parts, upload_token_hash, status, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?
     WHERE (SELECT COUNT(*) FROM drop_uploads WHERE drop_id = ? AND status != 'rejected') < ?
       AND (SELECT COALESCE(SUM(size), 0) FROM drop_uploads WHERE drop_id = ? AND status != 'rejected') + ? <= ?`,
  ).bind(
    id, d.id, d.owner_id, b.kind, b64u(b.encMeta, 'encMeta', 64_000), ephemeralPublicKey, b64u(b.wrappedItemKey, 'wrappedItemKey', 512),
    uploaderNameEnc, size, JSON.stringify(parts), await sha256Hex(token), t, d.id, d.max_files, d.id, size, d.max_bytes,
  ).run();
  if (!inserted.meta.changes) fail(409, 'This link has reached its upload limit');
  return c.json({ id, uploadToken: token }, 201);
});

publicDrops.get('/public/drops/:id/uploads/:uploadId/parts', async (c) => {
  const { u } = await guestUpload(c, c.req.param('id'), c.req.param('uploadId'));
  const rows = await c.env.DB.prepare('SELECT variant, part FROM blobs WHERE item_id = ?').bind(u.id).all<{ variant: string; part: number }>();
  return c.json({ parts: rows.results.map((r) => `${r.variant}:${r.part}`) });
});

publicDrops.put('/public/drops/:id/uploads/:uploadId/blob/:variant/:part', async (c) => {
  const { u } = await guestUpload(c, c.req.param('id'), c.req.param('uploadId'));
  if (u.status !== 'uploading') fail(409, 'This upload is already finished');
  const variant = c.req.param('variant') as Variant;
  const part = Number(c.req.param('part'));
  const parts = JSON.parse(u.parts) as Record<Variant, number>;
  if (!VARIANTS.includes(variant)) fail(400, 'Invalid part');
  // Ciphertext is the plaintext plus a 12-byte IV and 16-byte tag; previews are bounded by the part limit.
  const len = Number(c.req.header('content-length') || 0);
  if (variant === 'orig') {
    const expected = Math.min(PART_SIZE, u.size - part * PART_SIZE) + 28;
    if (!len || len > expected) fail(413, 'Part is larger than the declared file');
  }
  return c.json(await storePart(c, { id: u.id, ownerId: u.owner_id, keyScope: 'vault', parts }, variant, part));
});

publicDrops.post('/public/drops/:id/uploads/:uploadId/complete', async (c) => {
  const { u } = await guestUpload(c, c.req.param('id'), c.req.param('uploadId'));
  if (u.status !== 'uploading') return c.json({ ok: true });
  const parts = JSON.parse(u.parts) as Record<Variant, number>;
  const expected = parts.thumb + parts.preview + parts.orig;
  const have = await c.env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN variant = \'orig\' THEN size ELSE 0 END), 0) AS orig FROM blobs WHERE item_id = ?')
    .bind(u.id).first<{ n: number; orig: number }>();
  if ((have?.n ?? 0) < expected) fail(409, `Missing parts (${have?.n ?? 0}/${expected})`);
  if ((have?.orig ?? 0) > u.size + 28 * parts.orig) fail(400, 'Uploaded data is larger than the declared file');
  const moved = await c.env.DB.prepare(`UPDATE drop_uploads SET status = 'pending' WHERE id = ? AND status = 'uploading'`).bind(u.id).run();
  if (moved.meta.changes) {
    const d = await c.env.DB.prepare(`SELECT d.album_id, (SELECT COUNT(*) FROM drop_uploads x WHERE x.drop_id = d.id AND x.status = 'pending') AS pending FROM drops d WHERE d.id = ?`)
      .bind(u.drop_id).first<{ album_id: string; pending: number }>();
    if (d) emitWebhook(c, u.owner_id, 'drop.upload_received', { dropId: u.drop_id, albumId: d.album_id, uploadId: u.id, pending: d.pending });
  }
  return c.json({ ok: true });
});
