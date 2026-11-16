import { Hono } from 'hono';
import { body, fail, membership, newId, now, requireAuth, sha256Hex, str, type App } from '../lib';
import { dropAlbumCleanupStatements } from './drops';
import { emitWebhook } from '../webhooks';
import { checkStepUp } from '../stepup';

export const albums = new Hono<App>();
for (const p of ['/albums', '/albums/*', '/invites/*']) albums.use(p, requireAuth);

albums.get('/albums', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT a.id, a.owner_id, a.enc_meta, a.cover_item_id, a.created_at, a.updated_at, m.role, m.wrapped_album_key,
            o.username AS owner_name,
            (SELECT COUNT(*) FROM album_members x WHERE x.album_id = a.id) AS member_count,
            (SELECT COUNT(*) FROM album_items ai JOIN items i ON i.id = ai.item_id
               WHERE ai.album_id = a.id AND i.key_scope = 'vault' AND i.status = 'ready' AND i.deleted_at IS NULL) AS item_count
     FROM albums a
     JOIN album_members m ON m.album_id = a.id AND m.user_id = ?
     JOIN users o ON o.id = a.owner_id
     ORDER BY a.updated_at DESC`,
  )
    .bind(c.get('userId'))
    .all<Record<string, unknown>>();
  // One cover per album: the chosen cover if it's still there, otherwise the latest photo.
  const covers = await c.env.DB.prepare(
    `SELECT * FROM (
       SELECT ai.album_id, i.id, i.kind, i.enc_meta, i.parts, ai.wrapped_item_key,
              ROW_NUMBER() OVER (PARTITION BY ai.album_id ORDER BY (i.id = a.cover_item_id) DESC, ai.added_at DESC) AS rn
       FROM album_items ai
       JOIN items i ON i.id = ai.item_id
       JOIN albums a ON a.id = ai.album_id
       JOIN album_members m ON m.album_id = a.id AND m.user_id = ?
       WHERE i.key_scope = 'vault' AND i.status = 'ready' AND i.deleted_at IS NULL AND i.kind != 'file'
     ) WHERE rn = 1`,
  )
    .bind(c.get('userId'))
    .all<Record<string, unknown>>();
  const coverOf = new Map(covers.results.map((r) => [r.album_id, r]));
  return c.json({
    albums: rows.results.map((r) => ({
      id: r.id,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      role: r.role,
      encMeta: r.enc_meta,
      wrappedAlbumKey: r.wrapped_album_key,
      coverItemId: r.cover_item_id,
      memberCount: r.member_count,
      itemCount: r.item_count,
      cover: coverOf.has(r.id)
        ? (({ id, kind, enc_meta, parts, wrapped_item_key }) => ({ id, kind, encMeta: enc_meta, parts: JSON.parse(parts as string), wrappedItemKey: wrapped_item_key }))(
            coverOf.get(r.id) as Record<string, unknown>,
          )
        : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

albums.post('/albums', async (c) => {
  const b = await body<{ id?: string; encMeta: string; wrappedAlbumKey: string }>(c);
  const id = b.id && /^a_[a-z0-9]{20}$/.test(b.id) ? b.id : newId('a');
  const t = now();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO albums (id, owner_id, enc_meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).bind(id, c.get('userId'), str(b.encMeta, 'encMeta', 8000), t, t),
    c.env.DB.prepare(`INSERT INTO album_members (album_id, user_id, role, wrapped_album_key, joined_at) VALUES (?, ?, 'owner', ?, ?)`).bind(id, c.get('userId'), str(b.wrappedAlbumKey, 'key', 512), t),
  ]);
  return c.json({ id });
});

albums.get('/albums/:id', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m) fail(404, 'Album not found');
  const [album, members, items] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM albums WHERE id = ?`).bind(id).first<Record<string, unknown>>(),
    c.env.DB.prepare(`SELECT m.user_id, m.role, m.joined_at, u.username AS name FROM album_members m JOIN users u ON u.id = m.user_id WHERE m.album_id = ? ORDER BY m.joined_at`)
      .bind(id)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT i.id, i.kind, i.enc_meta, i.size, i.parts, i.owner_id, i.created_at, i.favorite, ai.wrapped_item_key, ai.added_by, ai.added_at, u.username AS added_by_name
       FROM album_items ai JOIN items i ON i.id = ai.item_id JOIN users u ON u.id = ai.added_by
       WHERE ai.album_id = ? AND i.key_scope = 'vault' AND i.status = 'ready' AND i.deleted_at IS NULL ORDER BY ai.added_at`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
  ]);
  return c.json({
    album: {
      id,
      ownerId: album!.owner_id,
      encMeta: album!.enc_meta,
      coverItemId: album!.cover_item_id,
      createdAt: album!.created_at,
      role: m!.role,
      wrappedAlbumKey: m!.wrapped_album_key,
    },
    members: members.results.map((r) => ({ userId: r.user_id, name: r.name, role: r.role, joinedAt: r.joined_at })),
    items: items.results.map((r) => ({
      id: r.id,
      kind: r.kind,
      encMeta: r.enc_meta,
      size: r.size,
      parts: JSON.parse(r.parts as string),
      ownerId: r.owner_id,
      createdAt: r.created_at,
      wrappedItemKey: r.wrapped_item_key,
      addedBy: r.added_by,
      addedByName: r.added_by_name,
      addedAt: r.added_at,
    })),
  });
});

albums.patch('/albums/:id', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role !== 'owner') fail(403, 'Only the owner can edit this album');
  const b = await body<{ encMeta?: string; coverItemId?: string | null }>(c);
  if (b.encMeta !== undefined) await c.env.DB.prepare(`UPDATE albums SET enc_meta = ?, updated_at = ? WHERE id = ?`).bind(str(b.encMeta, 'encMeta', 8000), now(), id).run();
  if (b.coverItemId !== undefined) await c.env.DB.prepare(`UPDATE albums SET cover_item_id = ?, updated_at = ? WHERE id = ?`).bind(b.coverItemId, now(), id).run();
  return c.json({ ok: true });
});

albums.delete('/albums/:id', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role !== 'owner') fail(403, 'Only the owner can delete this album');
  await checkStepUp(c);
  const db = c.env.DB;
  await db.batch([
    // Guest uploads waiting on this album's upload links have no items row; purge their blobs first.
    ...dropAlbumCleanupStatements(c, id),
    db.prepare(`DELETE FROM album_items WHERE album_id = ?`).bind(id),
    db.prepare(`DELETE FROM album_members WHERE album_id = ?`).bind(id),
    db.prepare(`DELETE FROM invites WHERE album_id = ?`).bind(id),
    db.prepare(`DELETE FROM comments WHERE album_id = ?`).bind(id),
    db.prepare(`UPDATE shares SET revoked = 1 WHERE album_id = ?`).bind(id),
    db.prepare(`DELETE FROM albums WHERE id = ?`).bind(id),
  ]);
  return c.json({ ok: true });
});

/** Adds the caller's own photos. The item key arrives wrapped with the album key. */
albums.post('/albums/:id/items', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role === 'viewer') fail(403, 'You can’t add photos to this album');
  const { items } = await body<{ items: { itemId: string; wrappedItemKey: string }[] }>(c);
  const list = (items ?? []).slice(0, 1000);
  if (!list.length) return c.json({ ok: true, added: 0 });
  const owned = await c.env.DB.prepare(`SELECT id FROM items WHERE owner_id = ? AND key_scope = 'vault' AND status = 'ready' AND id IN (${list.map(() => '?').join(',')})`)
    .bind(c.get('userId'), ...list.map((i) => i.itemId))
    .all<{ id: string }>();
  if (owned.results.length !== list.length) fail(403, 'Secure documents cannot be added to albums');
  const ok = new Set(owned.results.map((r) => r.id));
  const t = now();
  const stmts = list
    .filter((i) => ok.has(i.itemId))
    .map((i) =>
      c.env.DB.prepare(`INSERT OR IGNORE INTO album_items (album_id, item_id, wrapped_item_key, added_by, added_at) VALUES (?, ?, ?, ?, ?)`).bind(
        id,
        i.itemId,
        str(i.wrappedItemKey, 'key', 512),
        c.get('userId'),
        t,
      ),
    );
  if (stmts.length) {
    const kept = list.filter((i) => ok.has(i.itemId));
    const results = await c.env.DB.batch([...stmts, c.env.DB.prepare(`UPDATE albums SET updated_at = ? WHERE id = ?`).bind(t, id)]);
    const added = kept.filter((_, n) => results[n]?.meta.changes).map((i) => i.itemId);
    const owner = await c.env.DB.prepare('SELECT owner_id FROM albums WHERE id = ?').bind(id).first<{ owner_id: string }>();
    // Goes to the album owner, whoever added the photos.
    if (added.length && owner) emitWebhook(c, owner.owner_id, 'album.item_added', { albumId: id, itemIds: added.slice(0, 100), count: added.length, addedBy: c.get('userId') });
  }
  return c.json({ ok: true, added: stmts.length });
});

albums.post('/albums/:id/items/remove', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m) fail(404, 'Album not found');
  const { itemIds } = await body<{ itemIds: string[] }>(c);
  const list = (itemIds ?? []).slice(0, 1000);
  if (!list.length) return c.json({ ok: true });
  const marks = list.map(() => '?').join(',');
  // Owners can remove anything; others only what they added.
  if (m!.role === 'owner') {
    await c.env.DB.prepare(`DELETE FROM album_items WHERE album_id = ? AND item_id IN (${marks})`).bind(id, ...list).run();
  } else {
    await c.env.DB.prepare(`DELETE FROM album_items WHERE album_id = ? AND added_by = ? AND item_id IN (${marks})`).bind(id, c.get('userId'), ...list).run();
  }
  return c.json({ ok: true });
});

albums.post('/albums/:id/leave', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m) fail(404, 'Album not found');
  if (m!.role === 'owner') fail(400, 'Owners delete the album instead of leaving');
  await c.env.DB.prepare(`DELETE FROM album_members WHERE album_id = ? AND user_id = ?`).bind(id, c.get('userId')).run();
  return c.json({ ok: true });
});

albums.delete('/albums/:id/members/:userId', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role !== 'owner') fail(403, 'Only the owner can remove members');
  if (c.req.param('userId') === c.get('userId')) fail(400, 'You can’t remove yourself');
  await c.env.DB.prepare(`DELETE FROM album_members WHERE album_id = ? AND user_id = ?`).bind(id, c.req.param('userId')).run();
  return c.json({ ok: true });
});

/** Invite links: /invite/<token>#<album key>. The server only stores a hash of the token and never sees the key. */
albums.post('/albums/:id/invites', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role !== 'owner') fail(403, 'Only the owner can invite people');
  const b = await body<{ token: string; role: 'editor' | 'viewer'; expiresAt?: number | null }>(c);
  if (!['editor', 'viewer'].includes(b.role)) fail(400, 'Invalid role');
  await c.env.DB.prepare(`INSERT INTO invites (token_hash, album_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(await sha256Hex(str(b.token, 'token', 128)), id, b.role, c.get('userId'), now(), b.expiresAt ?? null)
    .run();
  return c.json({ ok: true });
});

albums.post('/albums/:id/invites/revoke', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m || m.role !== 'owner') fail(403, 'Only the owner can manage invites');
  await c.env.DB.prepare(`UPDATE invites SET revoked = 1 WHERE album_id = ?`).bind(id).run();
  return c.json({ ok: true });
});

albums.get('/invites/:token', async (c) => {
  const inv = await c.env.DB.prepare(
    `SELECT i.*, a.enc_meta, u.username AS inviter FROM invites i JOIN albums a ON a.id = i.album_id JOIN users u ON u.id = i.created_by WHERE i.token_hash = ?`,
  )
    .bind(await sha256Hex(c.req.param('token')))
    .first<Record<string, unknown>>();
  if (!inv || inv.revoked) fail(404, 'This invite link is no longer valid');
  const expired = inv!.expires_at !== null && (inv!.expires_at as number) < now();
  const member = await membership(c, inv!.album_id as string);
  return c.json({ albumId: inv!.album_id, encMeta: inv!.enc_meta, role: inv!.role, inviterName: inv!.inviter, expired, alreadyMember: Boolean(member) });
});

albums.post('/invites/:token/accept', async (c) => {
  const inv = await c.env.DB.prepare(`SELECT * FROM invites WHERE token_hash = ?`).bind(await sha256Hex(c.req.param('token'))).first<Record<string, unknown>>();
  if (!inv || inv.revoked) fail(404, 'This invite link is no longer valid');
  if (inv!.expires_at !== null && (inv!.expires_at as number) < now()) fail(410, 'This invite link has expired');
  const { wrappedAlbumKey } = await body<{ wrappedAlbumKey: string }>(c);
  await c.env.DB.prepare(`INSERT OR IGNORE INTO album_members (album_id, user_id, role, wrapped_album_key, joined_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(inv!.album_id, c.get('userId'), inv!.role, str(wrappedAlbumKey, 'key', 512), now())
    .run();
  return c.json({ albumId: inv!.album_id });
});

albums.get('/albums/:id/comments', async (c) => {
  const id = c.req.param('id');
  if (!(await membership(c, id))) fail(404, 'Album not found');
  const rows = await c.env.DB.prepare(
    `SELECT cm.id, cm.item_id, cm.user_id, cm.enc_body, cm.created_at, u.username AS name FROM comments cm JOIN users u ON u.id = cm.user_id
     WHERE cm.album_id = ? ORDER BY cm.created_at LIMIT 2000`,
  )
    .bind(id)
    .all<Record<string, unknown>>();
  return c.json({
    comments: rows.results.map((r) => ({ id: r.id, itemId: r.item_id, userId: r.user_id, userName: r.name, encBody: r.enc_body, createdAt: r.created_at })),
  });
});

albums.post('/albums/:id/comments', async (c) => {
  const id = c.req.param('id');
  if (!(await membership(c, id))) fail(404, 'Album not found');
  const b = await body<{ itemId?: string | null; encBody: string }>(c);
  const cid = newId('c');
  await c.env.DB.prepare(`INSERT INTO comments (id, album_id, item_id, user_id, enc_body, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(cid, id, b.itemId ?? null, c.get('userId'), str(b.encBody, 'comment', 12_000), now())
    .run();
  return c.json({ id: cid });
});

albums.delete('/albums/:id/comments/:cid', async (c) => {
  const id = c.req.param('id');
  const m = await membership(c, id);
  if (!m) fail(404, 'Album not found');
  await c.env.DB.prepare(`DELETE FROM comments WHERE id = ? AND album_id = ? AND (user_id = ? OR ? = 'owner')`)
    .bind(c.req.param('cid'), id, c.get('userId'), m!.role)
    .run();
  return c.json({ ok: true });
});
