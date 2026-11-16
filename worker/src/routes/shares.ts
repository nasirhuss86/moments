import { Hono } from 'hono';
import { body, fail, membership, now, requireAuth, safeEqual, sha256Hex, str, type App, type Ctx } from '../lib';
import { streamBlob } from './items';
import { recordSecurityEvent } from '../security';
import { notifyOnce, SHARE_DOWNLOAD_THROTTLE_MS, SHARE_VIEW_THROTTLE_MS, viewerIsOwner } from '../notifications';
import { emitWebhook } from '../webhooks';
import { checkStepUp } from '../stepup';

interface ShareRow {
  id: string;
  owner_id: string;
  kind: 'items' | 'album';
  album_id: string | null;
  enc_title: string;
  wrapped_album_key: string | null;
  password_salt: string | null;
  access_hash: string | null;
  wrapped_share_key: string | null;
  allow_download: number;
  expires_at: number | null;
  created_at: number;
  views: number;
  failed_attempts: number;
  revoked: number;
  owner_meta: string | null;
  key_scope: 'vault' | 'secure';
  one_time: number;
  consumed_at: number | null;
  watermark: number;
  view_token_hash: string | null;
}

const MAX_FAILED = 30;

/** Signed-in management of the user's share links. */
export const shares = new Hono<App>();
shares.use('/shares/*', requireAuth);
shares.use('/shares', requireAuth);
shares.use('/secure-documents/shares', requireAuth);
shares.use('/secure-documents/shares/*', requireAuth);

shares.post('/shares', async (c) => {
  const b = await body<{
    id: string;
    kind: 'items' | 'album';
    albumId?: string;
    encTitle: string;
    wrappedAlbumKey?: string;
    items?: { itemId: string; wrappedItemKey: string }[];
    password?: { salt: string; accessToken: string; wrappedShareKey: string } | null;
    ownerMeta: string;
    allowDownload: boolean;
    expiresAt?: number | null;
    keyScope?: 'vault' | 'secure';
    oneTime?: boolean;
    watermark?: boolean;
  }>(c);
  if (b.kind !== 'items' && b.kind !== 'album') fail(400, 'Invalid share kind');
  if (b.keyScope && b.keyScope !== 'vault' && b.keyScope !== 'secure') fail(400, 'Invalid share scope');
  if (b.password && (!b.password.salt || b.password.salt.length > 128 || !b.password.wrappedShareKey || b.password.wrappedShareKey.length > 512)) fail(400, 'Invalid share password wrapper');
  if (!/^s_[A-Za-z0-9_-]{16,40}$/.test(b.id)) fail(400, 'Invalid share id');
  const userId = c.get('userId');
  const db = c.env.DB;
  const keyScope = b.keyScope === 'secure' ? 'secure' : 'vault';
  if (keyScope === 'secure') await checkStepUp(c);

  if (b.kind === 'album') {
    if (keyScope !== 'vault' || b.oneTime || b.watermark) fail(400, 'Album links use regular library sharing');
    const m = await membership(c, str(b.albumId, 'albumId', 64));
    if (!m || m.role !== 'owner') fail(403, 'Only the owner can share this album');
    str(b.wrappedAlbumKey, 'wrappedAlbumKey', 512);
  } else {
    const list = (b.items ?? []).slice(0, 5000);
    if (!list.length) fail(400, 'Nothing to share');
    if (keyScope === 'secure' && (list.length !== 1 || !b.expiresAt || b.expiresAt < now() + 3_600_000 || b.expiresAt > now() + 7 * 86_400_000)) {
      fail(400, 'Secure document links must contain one document and expire within 1 hour to 7 days');
    }
    const owned = await db
      .prepare(`SELECT COUNT(*) AS n FROM items WHERE owner_id = ? AND key_scope = ? AND status = 'ready' AND deleted_at IS NULL AND id IN (${list.map(() => '?').join(',')})`)
      .bind(userId, keyScope, ...list.map((i) => i.itemId))
      .first<{ n: number }>();
    if ((owned?.n ?? 0) !== list.length) fail(403, keyScope === 'secure' ? 'Secure document not found' : 'You can only share your own library items');
  }

  const stmts = [
    db
      .prepare(
        `INSERT INTO shares (id, owner_id, kind, album_id, enc_title, wrapped_album_key, password_salt, access_hash, wrapped_share_key, allow_download, expires_at, created_at, owner_meta, key_scope, one_time, watermark)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        b.id,
        userId,
        b.kind,
        b.kind === 'album' ? b.albumId : null,
        str(b.encTitle, 'title', 4000),
        b.kind === 'album' ? b.wrappedAlbumKey : null,
        b.password?.salt ?? null,
        b.password ? await sha256Hex(str(b.password.accessToken, 'access', 200)) : null,
        b.password?.wrappedShareKey ?? null,
        b.allowDownload ? 1 : 0,
        b.expiresAt ?? null,
        now(),
        str(b.ownerMeta, 'ownerMeta', 4000),
        keyScope,
        keyScope === 'secure' && b.oneTime ? 1 : 0,
        keyScope === 'secure' && b.watermark ? 1 : 0,
      ),
    ...(b.items ?? []).map((i, pos) =>
      db.prepare(`INSERT INTO share_items (share_id, item_id, wrapped_item_key, position) VALUES (?, ?, ?, ?)`).bind(b.id, i.itemId, str(i.wrappedItemKey, 'key', 512), pos),
    ),
  ];
  await db.batch(stmts);
  if (keyScope === 'secure') await recordSecurityEvent(c, userId, 'secure_share_created');
  return c.json({ id: b.id });
});

shares.get('/shares', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT s.*, (SELECT COUNT(*) FROM share_items si WHERE si.share_id = s.id) AS item_count FROM shares s WHERE s.owner_id = ? AND s.key_scope = 'vault' ORDER BY s.created_at DESC`,
  )
    .bind(c.get('userId'))
    .all<ShareRow & { item_count: number }>();
  return c.json({
    shares: rows.results.map((s) => ({
      id: s.id,
      kind: s.kind,
      albumId: s.album_id,
      encTitle: s.enc_title,
      hasPassword: Boolean(s.access_hash),
      allowDownload: Boolean(s.allow_download),
      expiresAt: s.expires_at,
      createdAt: s.created_at,
      views: s.views,
      revoked: Boolean(s.revoked),
      itemCount: s.item_count,
      ownerMeta: s.owner_meta,
    })),
  });
});

shares.delete('/shares/:id', async (c) => {
  await c.env.DB.prepare(`UPDATE shares SET revoked = 1 WHERE id = ? AND owner_id = ? AND key_scope = 'vault'`).bind(c.req.param('id'), c.get('userId')).run();
  return c.json({ ok: true });
});

shares.get('/secure-documents/shares', async (c) => {
  const rows = await c.env.DB.prepare(`SELECT id, expires_at, created_at, views, revoked, allow_download, one_time, watermark, consumed_at, owner_meta, (SELECT COUNT(*) FROM share_items si WHERE si.share_id = shares.id) AS item_count FROM shares WHERE owner_id = ? AND key_scope = 'secure' ORDER BY created_at DESC LIMIT 100`)
    .bind(c.get('userId')).all<Record<string, unknown>>();
  return c.json({ shares: rows.results.map((row) => ({ id: row.id, expiresAt: row.expires_at, createdAt: row.created_at, views: row.views, revoked: Boolean(row.revoked), allowDownload: Boolean(row.allow_download), oneTime: Boolean(row.one_time), watermark: Boolean(row.watermark), consumed: Boolean(row.consumed_at), ownerMeta: row.owner_meta, itemCount: row.item_count })) });
});

shares.delete('/secure-documents/shares/:id', async (c) => {
  await c.env.DB.prepare(`UPDATE shares SET revoked = 1 WHERE id = ? AND owner_id = ? AND key_scope = 'secure'`).bind(c.req.param('id'), c.get('userId')).run();
  return c.json({ ok: true });
});

// --- Public (no account) ----------------------------------------------------------

async function loadShare(c: Ctx, id: string) {
  const s = await c.env.DB.prepare(`SELECT * FROM shares WHERE id = ?`).bind(id).first<ShareRow>();
  if (!s || s.revoked) fail(404, 'This link has been turned off');
  if (s!.expires_at !== null && s!.expires_at < now()) fail(410, 'This link has expired');
  return s!;
}

async function checkAccess(c: Ctx, s: ShareRow, token: string | undefined | null) {
  if (!s.access_hash) return;
  if (s.failed_attempts >= MAX_FAILED) fail(429, 'Too many wrong passwords. Ask the owner for a new link.');
  if (!token || !safeEqual(await sha256Hex(token), s.access_hash)) {
    await c.env.DB.prepare(`UPDATE shares SET failed_attempts = failed_attempts + 1 WHERE id = ?`).bind(s.id).run();
    fail(401, 'Wrong password');
  }
}

export const publicShares = new Hono<App>();

publicShares.get('/public/shares/:id', async (c) => {
  const s = await c.env.DB.prepare(`SELECT s.*, u.username AS owner_name FROM shares s JOIN users u ON u.id = s.owner_id WHERE s.id = ?`)
    .bind(c.req.param('id'))
    .first<ShareRow & { owner_name: string }>();
  if (!s || s.revoked) return c.json({ status: 'revoked' });
  if (s.expires_at !== null && s.expires_at < now()) return c.json({ status: 'expired' });
  if (s.one_time && s.consumed_at) return c.json({ status: 'consumed' });
  return c.json({ status: 'ok', needsPassword: Boolean(s.access_hash), passwordSalt: s.password_salt, ownerName: s.owner_name, secure: s.key_scope === 'secure' });
});

publicShares.post('/public/shares/:id/open', async (c) => {
  const s = await loadShare(c, c.req.param('id'));
  const { access } = await body<{ access?: string | null }>(c);
  await checkAccess(c, s, access);
  if (s.one_time && s.consumed_at) fail(410, 'This one-time link has already been opened');
  const owner = await c.env.DB.prepare(`SELECT username AS name FROM users WHERE id = ?`).bind(s.owner_id).first<{ name: string }>();

  const items =
    s.kind === 'album'
      ? await c.env.DB.prepare(
          `SELECT i.id, i.kind, i.enc_meta, i.size, i.parts, ai.wrapped_item_key AS wrapped FROM album_items ai JOIN items i ON i.id = ai.item_id
           WHERE ai.album_id = ? AND i.key_scope = 'vault' AND i.status = 'ready' AND i.deleted_at IS NULL ORDER BY ai.added_at`,
        )
          .bind(s.album_id)
          .all<Record<string, unknown>>()
      : await c.env.DB.prepare(
          `SELECT i.id, i.kind, i.enc_meta, i.size, i.parts, si.wrapped_item_key AS wrapped FROM share_items si JOIN items i ON i.id = si.item_id
           WHERE si.share_id = ? AND i.key_scope = ? AND i.status = 'ready' AND i.deleted_at IS NULL ORDER BY si.position`,
        )
          .bind(s.id, s.key_scope)
          .all<Record<string, unknown>>();

  let viewToken: string | null = null;
  if (s.one_time) {
    if (!items.results.length) fail(404, 'This shared document is no longer available');
    viewToken = [...crypto.getRandomValues(new Uint8Array(32))].map((n) => n.toString(16).padStart(2, '0')).join('');
    const claimed = await c.env.DB.prepare(`UPDATE shares SET consumed_at = ?, view_token_hash = ?, views = views + 1, failed_attempts = 0 WHERE id = ? AND consumed_at IS NULL AND revoked = 0`)
      .bind(now(), await sha256Hex(viewToken), s.id).run();
    if (claimed.meta.changes !== 1) fail(410, 'This one-time link has already been opened');
    c.executionCtx.waitUntil(noteView(c, s));
  } else {
    c.executionCtx.waitUntil(Promise.all([
      c.env.DB.prepare(`UPDATE shares SET views = views + 1, failed_attempts = 0 WHERE id = ?`).bind(s.id).run(),
      noteView(c, s),
    ]));
  }
  return c.json({
    id: s.id,
    kind: s.kind,
    encTitle: s.enc_title,
    wrappedShareKey: s.wrapped_share_key,
    wrappedAlbumKey: s.wrapped_album_key,
    allowDownload: Boolean(s.allow_download),
    ownerName: owner?.name ?? 'Someone',
    createdAt: s.created_at,
    expiresAt: s.expires_at,
    keyScope: s.key_scope,
    oneTime: Boolean(s.one_time),
    watermark: Boolean(s.watermark),
    viewToken,
    items: items.results.map((r) => ({ id: r.id, kind: r.kind, encMeta: r.enc_meta, size: r.size, parts: JSON.parse(r.parts as string), wrappedKey: r.wrapped })),
  });
});

/** "Someone opened your link", at most once per share per hour; the owner opening it doesn't count. */
async function noteView(c: Ctx, s: ShareRow) {
  if (await viewerIsOwner(c, s.owner_id)) return;
  const noted = await notifyOnce(c.env, s.owner_id, 'share_viewed', s.id, { views: s.views + 1 }, SHARE_VIEW_THROTTLE_MS).run();
  // Webhooks follow the same hourly throttle; Secure Vault links stay out of webhooks.
  if (noted.meta.changes && s.key_scope === 'vault') emitWebhook(c, s.owner_id, 'share.viewed', { shareId: s.id, views: s.views + 1 });
}

/**
 * The share page calls this when a visitor saves originals (single file or "Download all").
 * Fetching originals alone can't be counted, because videos stream from the original too.
 */
publicShares.post('/public/shares/:id/downloaded', async (c) => {
  const s = await loadShare(c, c.req.param('id'));
  await checkAccess(c, s, c.req.header('x-share-access'));
  if (!s.allow_download) fail(403, 'Downloads are turned off for this link');
  if (s.one_time) {
    const token = c.req.header('x-share-view') ?? '';
    if (!s.consumed_at || !s.view_token_hash || !safeEqual(await sha256Hex(token), s.view_token_hash)) fail(410, 'This one-time link has expired or was already used');
  }
  if (!(await viewerIsOwner(c, s.owner_id))) await notifyOnce(c.env, s.owner_id, 'share_downloaded', s.id, {}, SHARE_DOWNLOAD_THROTTLE_MS).run();
  return c.json({ ok: true });
});

publicShares.get('/public/shares/:id/blob/:item/:variant/:part', async (c) => {
  const s = await loadShare(c, c.req.param('id'));
  await checkAccess(c, s, c.req.header('x-share-access'));
  if (s.one_time) {
    const token = c.req.header('x-share-view') ?? '';
    if (!s.consumed_at || !s.view_token_hash || !safeEqual(await sha256Hex(token), s.view_token_hash)) fail(410, 'This one-time link has expired or was already used');
  }
  const itemId = c.req.param('item');
  const variant = c.req.param('variant');
  const item = await c.env.DB.prepare(
    s.kind === 'album'
      ? `SELECT i.kind FROM album_items ai JOIN items i ON i.id = ai.item_id WHERE ai.album_id = ? AND ai.item_id = ? AND i.key_scope = 'vault' AND i.deleted_at IS NULL`
      : `SELECT i.kind FROM share_items si JOIN items i ON i.id = si.item_id WHERE si.share_id = ? AND si.item_id = ? AND i.key_scope = ? AND i.deleted_at IS NULL`,
  )
    .bind(...(s.kind === 'album' ? [s.album_id, itemId] : [s.id, itemId, s.key_scope]))
    .first<{ kind: string }>();
  if (!item) fail(404, 'Not part of this share');
  // Videos need the original to play; photos only expose originals when downloads are allowed.
  if (variant === 'orig' && !s.allow_download && item!.kind === 'photo') fail(403, 'Downloads are turned off for this link');
  return streamBlob(c, itemId, variant, Number(c.req.param('part')));
});
