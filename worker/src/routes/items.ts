import { Hono } from 'hono';
import { body, fail, newId, now, requireAuth, str, type App, type Ctx } from '../lib';
import { maintenanceRound, markReplica, pendingWorkForOwner, processPurgeQueue, purgeStatements, randomId, openReplica, repairReplicas, replicate, verifyReplicas } from '../storage';
import { emitWebhook } from '../webhooks';
import { checkStepUp } from '../stepup';

export const VARIANTS = ['thumb', 'preview', 'orig'] as const;
export type Variant = (typeof VARIANTS)[number];
const MAX_PART_BYTES = 20 * 1024 * 1024;

interface ItemRow {
  id: string;
  owner_id: string;
  kind: string;
  enc_meta: string;
  wrapped_key: string;
  size: number;
  content_hash: string | null;
  parts: string;
  status: string;
  favorite: number;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
  key_scope: 'vault' | 'secure';
}

export const itemJson = (r: ItemRow) => ({
  id: r.id,
  keyScope: r.key_scope,
  kind: r.kind,
  encMeta: r.enc_meta,
  wrappedKey: r.wrapped_key,
  size: r.size,
  contentHash: r.content_hash,
  parts: JSON.parse(r.parts),
  status: r.status,
  favorite: Boolean(r.favorite),
  deletedAt: r.deleted_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function ownItem(c: Ctx, id: string) {
  const row = await c.env.DB.prepare(`SELECT * FROM items WHERE id = ? AND owner_id = ?`).bind(id, c.get('userId')).first<ItemRow>();
  if (!row) fail(404, 'Item not found');
  return row!;
}

async function ownVaultItem(c: Ctx, id: string) {
  const row = await c.env.DB.prepare(`SELECT * FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'vault'`).bind(id, c.get('userId')).first<ItemRow>();
  if (!row) fail(404, 'Item not found');
  return row!;
}

/** Queues every stored copy of these items for deletion and removes all references. */
export async function purgeItems(c: Ctx, ids: string[]) {
  if (!ids.length) return;
  const db = c.env.DB;
  const marks = ids.map(() => '?').join(',');
  await db.batch([
    ...purgeStatements(c.env, ids),
    db.prepare(`DELETE FROM album_items WHERE item_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM share_items WHERE item_id IN (${marks})`).bind(...ids),
    db.prepare(`UPDATE albums SET cover_item_id = NULL WHERE cover_item_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM items WHERE id IN (${marks})`).bind(...ids),
  ]);
  c.executionCtx.waitUntil(processPurgeQueue(c.env));
}

const blobCache = () => (caches as unknown as { default: Cache }).default;
const blobCacheKey = (itemId: string, variant: string, part: number, accountId: string) =>
  new Request(`https://blob-cache.moments/${itemId}/${variant}/${part}/${accountId}`);
const cachedResponse = (data: BodyInit, accountId: string, length?: string | null) =>
  new Response(data, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable', 'x-replica': accountId, ...(length ? { 'content-length': length } : {}) } });
const blobHeaders = (accountId: string) => ({ 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=31536000, immutable', 'x-replica': accountId });

/**
 * Streams one encrypted chunk from the first healthy copy. The client sends
 * `x-exclude-replicas` to skip copies that failed to decrypt (corruption).
 */
export async function streamBlob(c: Ctx, itemId: string, variant: string, part: number) {
  const exclude = (c.req.header('x-exclude-replicas') ?? '').split(',').filter(Boolean);
  const cache = blobCache();
  // Copies already in the edge cache (e.g. just uploaded) are served first.
  const ok = await c.env.DB.prepare(`SELECT account_id FROM replicas WHERE item_id = ? AND variant = ? AND part = ? AND status = 'ok' ORDER BY confirmed DESC`)
    .bind(itemId, variant, part)
    .all<{ account_id: string }>();
  for (const r of ok.results) {
    if (exclude.includes(r.account_id)) continue;
    const hit = await cache.match(blobCacheKey(itemId, variant, part, r.account_id));
    if (hit) return new Response(hit.body, { headers: blobHeaders(r.account_id) });
  }
  const got = await openReplica(c.env, itemId, variant, part, exclude);
  if (!got.value) fail(got.processing ? 404 : 503, got.processing ? 'Still processing on storage' : 'No healthy copy available');
  const accountId = got.accountId!;
  const length = got.value!.headers.get('content-length');
  const key = blobCacheKey(itemId, variant, part, accountId);
  // Pass bytes on as storage delivers them (instead of buffering the whole 16 MB part first) and
  // fill the edge cache from a second branch of the same stream.
  const source = got.value!.body;
  if (!source) {
    const data = await got.value!.arrayBuffer();
    c.executionCtx.waitUntil(cache.put(key, cachedResponse(data, accountId)));
    return new Response(data, { headers: blobHeaders(accountId) });
  }
  const [toClient, toCache] = source.tee();
  c.executionCtx.waitUntil(cache.put(key, cachedResponse(toCache, accountId, length)).catch(() => {}));
  return new Response(toClient, { headers: { ...blobHeaders(accountId), ...(length ? { 'content-length': length } : {}) } });
}

/** Whether the signed-in user may read this item (owner, or member of an album containing it). */
async function canRead(c: Ctx, itemId: string) {
  const userId = c.get('userId');
  const row = await c.env.DB.prepare(
    `SELECT 1 FROM items i WHERE i.id = ?1 AND i.key_scope = 'vault' AND (i.owner_id = ?2 OR EXISTS (
       SELECT 1 FROM album_items ai JOIN album_members m ON m.album_id = ai.album_id
       WHERE ai.item_id = i.id AND m.user_id = ?2))`,
  )
    .bind(itemId, userId)
    .first();
  return Boolean(row);
}

export const items = new Hono<App>();
items.use('/items', requireAuth);
items.use('/items/*', requireAuth);

items.get('/items', async (c) => {
  const cursor = c.req.query('cursor') ?? '';
  const limit = Math.min(1000, Number(c.req.query('limit')) || 500);
  const [t, id] = cursor ? cursor.split(':') : ['0', ''];
  const rows = await c.env.DB.prepare(
    `SELECT * FROM items WHERE owner_id = ? AND key_scope = 'vault' AND (created_at > ? OR (created_at = ? AND id > ?))
     ORDER BY created_at, id LIMIT ?`,
  )
    .bind(c.get('userId'), Number(t), Number(t), id, limit)
    .all<ItemRow>();
  const list = rows.results;
  const last = list[list.length - 1];
  return c.json({ items: list.map(itemJson), next: list.length === limit && last ? `${last.created_at}:${last.id}` : null });
});

items.get('/items/changes', async (c) => {
  const cursor = c.req.query('cursor') ?? '';
  const limit = Math.max(1, Math.min(1000, Number(c.req.query('limit')) || 500));
  const [time, id] = cursor ? cursor.split(':') : ['0', ''];
  const updatedAt = Number(time) || 0;
  const rows = id
    ? await c.env.DB.prepare(
        `SELECT * FROM items WHERE owner_id = ? AND key_scope = 'vault' AND (updated_at > ? OR (updated_at = ? AND id > ?)) ORDER BY updated_at, id LIMIT ?`,
      )
        .bind(c.get('userId'), updatedAt, updatedAt, id, limit)
        .all<ItemRow>()
    : await c.env.DB.prepare(
        `SELECT * FROM items WHERE owner_id = ? AND key_scope = 'vault' AND updated_at >= ? ORDER BY updated_at, id LIMIT ?`,
      )
        .bind(c.get('userId'), updatedAt, limit)
        .all<ItemRow>();
  const list = rows.results;
  const last = list[list.length - 1];
  return c.json({ items: list.map(itemJson), next: list.length === limit && last ? String(last.updated_at) + ':' + last.id : null });
});
items.post('/items', async (c) => {
  const b = await body<{ id?: string; kind: string; encMeta: string; wrappedKey: string; size: number; contentHash?: string; parts: Record<Variant, number> }>(c);
  if (!['photo', 'video', 'file'].includes(b.kind)) fail(400, 'Invalid kind');
  const parts = { thumb: Number(b.parts?.thumb) || 0, preview: Number(b.parts?.preview) || 0, orig: Number(b.parts?.orig) || 0 };
  if (parts.orig < 1 || parts.orig > 100_000) fail(400, 'Invalid parts');
  const id = b.id && /^i_[a-z0-9]{20}$/.test(b.id) ? b.id : newId('i');
  const t = now();
  const duplicates = b.contentHash
    ? (
        await c.env.DB.prepare(`SELECT id FROM items WHERE owner_id = ? AND key_scope = 'vault' AND content_hash = ? AND deleted_at IS NULL AND status = 'ready'`)
          .bind(c.get('userId'), b.contentHash)
          .all<{ id: string }>()
      ).results.map((r) => r.id)
    : [];
  await c.env.DB.prepare(
    `INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, content_hash, parts, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?, ?)`,
  )
    .bind(id, c.get('userId'), b.kind, str(b.encMeta, 'encMeta', 64_000), str(b.wrappedKey, 'wrappedKey', 512), Math.max(0, Number(b.size) || 0), b.contentHash ?? null, JSON.stringify(parts), t, t)
    .run();
  return c.json({ id, duplicates });
});

items.post('/items/check-hashes', async (c) => {
  const { hashes } = await body<{ hashes: string[] }>(c);
  const list = (hashes ?? []).slice(0, 500);
  if (!list.length) return c.json({ found: {} });
  const rows = await c.env.DB.prepare(
    `SELECT id, content_hash FROM items WHERE owner_id = ? AND key_scope = 'vault' AND deleted_at IS NULL AND status = 'ready' AND content_hash IN (${list.map(() => '?').join(',')})`,
  )
    .bind(c.get('userId'), ...list)
    .all<{ id: string; content_hash: string }>();
  return c.json({ found: Object.fromEntries(rows.results.map((r) => [r.content_hash, r.id])) });
});

/**
 * Items whose chunks storage isn't serving yet. Each call also re-checks a batch
 * of them against archive.org, so polling this endpoint drives confirmation.
 */
items.get('/items/processing', async (c) => {
  const userId = c.get('userId');
  await verifyReplicas(c.env, userId, 20);
  // A chunk is "processing" until at least one copy is confirmed to be served.
  const rows = await c.env.DB.prepare(
    `SELECT b.item_id AS id, COUNT(*) AS total,
            SUM(EXISTS (SELECT 1 FROM replicas r WHERE r.item_id = b.item_id AND r.variant = b.variant AND r.part = b.part AND r.status = 'ok' AND r.confirmed = 1)) AS confirmed_count,
            MIN(b.stored_at) AS since
     FROM blobs b JOIN items i ON i.id = b.item_id
     WHERE i.owner_id = ? AND i.key_scope = 'vault' AND i.deleted_at IS NULL
     GROUP BY b.item_id HAVING confirmed_count < total ORDER BY since DESC LIMIT 500`,
  )
    .bind(userId)
    .all<{ id: string; total: number; confirmed_count: number; since: number }>();
  return c.json({
    items: rows.results.map((r) => ({
      id: r.id,
      total: r.total,
      confirmed: r.confirmed_count,
      since: r.since,
    })),
  });
});

/** Runs one round of background work (deletions, relocation, repair). The app calls it while open. */
items.post('/items/maintenance/tick', async (c) => {
  await maintenanceRound(c.env);
  return c.json({ remaining: await pendingWorkForOwner(c.env, c.get('userId')) });
});

/** The browser reports a copy that failed to decrypt; it gets re-created from a healthy one. */
items.post('/items/:id/corrupt', async (c) => {
  const id = c.req.param('id');
  if (!(await canRead(c, id))) fail(404, 'Item not found');
  const b = await body<{ variant: string; part: number; replica: string }>(c);
  await markReplica(c.env, id, str(b.variant, 'variant', 16), Number(b.part), str(b.replica, 'replica', 64), 'corrupt');
  c.executionCtx.waitUntil(repairReplicas(c.env, 2));
  return c.json({ ok: true });
});

items.get('/items/:id/parts', async (c) => {
  await ownVaultItem(c, c.req.param('id'));
  const rows = await c.env.DB.prepare(`SELECT variant, part FROM blobs WHERE item_id = ?`).bind(c.req.param('id')).all<{ variant: string; part: number }>();
  return c.json({ parts: rows.results.map((r) => `${r.variant}:${r.part}`) });
});

/**
 * Stores one encrypted part on every storage account at once. Idempotent, so retries resume
 * safely. Shared by library uploads and guest drop uploads (which have no items row yet).
 */
export async function storePart(
  c: Ctx,
  target: { id: string; ownerId: string; keyScope: 'vault' | 'secure'; parts: Record<Variant, number> },
  variant: Variant,
  part: number,
) {
  if (!VARIANTS.includes(variant) || !Number.isInteger(part) || part < 0 || part >= target.parts[variant]) fail(400, 'Invalid part');
  const existing = await c.env.DB.prepare(`SELECT 1 FROM blobs WHERE item_id = ? AND variant = ? AND part = ?`).bind(target.id, variant, part).first();
  if (existing) return { ok: true, existed: true };

  const len = Number(c.req.header('content-length') || 0);
  if (len > MAX_PART_BYTES) fail(413, 'Part too large');
  const data = await c.req.arrayBuffer();
  if (!data.byteLength || data.byteLength > MAX_PART_BYTES) fail(400, 'Empty or oversized part');
  const sha = c.req.header('x-content-sha256');

  const path = `${randomId(26)}.bin`;
  let result: Awaited<ReturnType<typeof replicate>> | undefined;
  try {
    result = await replicate(c.env, target.ownerId, path, data);
  } catch (e) {
    fail(503, (e as Error).message);
  }
  const r = result!;
  if (r.ok < r.required) {
    // Not enough copies landed: undo them and let the client retry.
    const landed = r.copies.filter((x) => x.container);
    if (landed.length) {
      await c.env.DB.batch(
        landed.map((x) =>
          c.env.DB.prepare(`INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(x.container, path, x.account.provider, x.account.id, now(), data.byteLength, target.id, target.ownerId, target.keyScope),
        ),
      );
    }
    fail(503, 'Storage is busy, retrying…');
  }
  const t = now();
  const first = r.copies.find((x) => x.container)!;
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT OR IGNORE INTO blobs (item_id, variant, part, storage_item, path, size, stored_at, confirmed, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`).bind(
      target.id,
      variant,
      part,
      first.container,
      path,
      data.byteLength,
      t,
      sha && /^[0-9a-f]{64}$/.test(sha) ? sha : null,
    ),
    // Accounts that failed get a "pending" copy; the repair job fills it in later.
    ...r.copies.map((x) =>
      c.env.DB.prepare(
        `INSERT OR REPLACE INTO replicas (item_id, variant, part, account_id, storage_item, path, status, confirmed, stored_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(target.id, variant, part, x.account.id, x.container, x.container ? path : null, x.container ? 'ok' : 'pending', x.container && x.account.provider === 'r2' ? 1 : 0, t),
    ),
  ]);
  // New files take a minute or two to be served; the edge cache covers the gap.
  const cache = blobCache();
  for (const x of r.copies) if (x.container) c.executionCtx.waitUntil(cache.put(blobCacheKey(target.id, variant, part, x.account.id), cachedResponse(data, x.account.id)));
  return { ok: true, copies: r.ok };
}

items.put('/items/:id/blob/:variant/:part', async (c) => {
  const item = await ownItem(c, c.req.param('id'));
  return c.json(await storePart(c, { id: item.id, ownerId: item.owner_id, keyScope: item.key_scope, parts: JSON.parse(item.parts) },
    c.req.param('variant') as Variant, Number(c.req.param('part'))));
});

items.post('/items/:id/complete', async (c) => {
  const item = await ownItem(c, c.req.param('id'));
  const parts = JSON.parse(item.parts) as Record<Variant, number>;
  const expected = parts.thumb + parts.preview + parts.orig;
  const have = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM blobs WHERE item_id = ?`).bind(item.id).first<{ n: number }>();
  if ((have?.n ?? 0) < expected) fail(409, `Missing parts (${have?.n ?? 0}/${expected})`);
  const updatedAt = now();
  await c.env.DB.prepare(`UPDATE items SET status = 'ready', updated_at = ? WHERE id = ?`).bind(updatedAt, item.id).run();
  // Secure Vault documents never reach webhooks.
  if (item.key_scope === 'vault' && item.status !== 'ready') emitWebhook(c, item.owner_id, 'item.uploaded', { itemId: item.id, size: item.size });
  return c.json({ ok: true, updatedAt });
});

items.get('/items/:id/blob/:variant/:part', async (c) => {
  const id = c.req.param('id');
  if (!(await canRead(c, id))) fail(404, 'Item not found');
  return streamBlob(c, id, c.req.param('variant'), Number(c.req.param('part')));
});

items.patch('/items/:id', async (c) => {
  const item = await ownVaultItem(c, c.req.param('id'));
  const b = await body<{ favorite?: boolean; encMeta?: string; deleted?: boolean }>(c);
  await c.env.DB.prepare(
    `UPDATE items SET favorite = ?, enc_meta = ?, deleted_at = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      b.favorite === undefined ? item.favorite : b.favorite ? 1 : 0,
      b.encMeta === undefined ? item.enc_meta : str(b.encMeta, 'encMeta', 64_000),
      b.deleted === undefined ? item.deleted_at : b.deleted ? now() : null,
      now(),
      item.id,
    )
    .run();
  if (b.deleted === true && !item.deleted_at) emitWebhook(c, item.owner_id, 'item.deleted', { itemIds: [item.id], count: 1, permanent: false });
  return c.json({ ok: true });
});

/** Bulk favorite / trash / restore. */
items.post('/items/batch', async (c) => {
  const b = await body<{ ids: string[]; favorite?: boolean; deleted?: boolean }>(c);
  const ids = (b.ids ?? []).slice(0, 2000);
  if (!ids.length) return c.json({ ok: true });
  const marks = ids.map(() => '?').join(',');
  const t = now();
  if (b.favorite !== undefined) {
    await c.env.DB.prepare(`UPDATE items SET favorite = ?, updated_at = ? WHERE owner_id = ? AND key_scope = 'vault' AND id IN (${marks})`).bind(b.favorite ? 1 : 0, t, c.get('userId'), ...ids).run();
  }
  if (b.deleted !== undefined) {
    const r = await c.env.DB.prepare(`UPDATE items SET deleted_at = ?, updated_at = ? WHERE owner_id = ? AND key_scope = 'vault' AND id IN (${marks})${b.deleted ? ' AND deleted_at IS NULL' : ''} RETURNING id`).bind(b.deleted ? t : null, t, c.get('userId'), ...ids).all<{ id: string }>();
    if (b.deleted && r.results.length) emitWebhook(c, c.get('userId'), 'item.deleted', { itemIds: r.results.slice(0, 100).map((x) => x.id), count: r.results.length, permanent: false });
  }
  return c.json({ ok: true });
});

/** Permanently deletes items (from Trash, or abandoned uploads). */
items.post('/items/purge', async (c) => {
  await checkStepUp(c);
  const { ids } = await body<{ ids: string[] }>(c);
  const list = (ids ?? []).slice(0, 500);
  if (!list.length) return c.json({ ok: true });
  const rows = await c.env.DB.prepare(`SELECT id FROM items WHERE owner_id = ? AND key_scope = 'vault' AND id IN (${list.map(() => '?').join(',')})`)
    .bind(c.get('userId'), ...list)
    .all<{ id: string }>();
  await purgeItems(c, rows.results.map((r) => r.id));
  if (rows.results.length) emitWebhook(c, c.get('userId'), 'item.deleted', { itemIds: rows.results.slice(0, 100).map((r) => r.id), count: rows.results.length, permanent: true });
  return c.json({ ok: true, purged: rows.results.length });
});
