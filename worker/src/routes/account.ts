import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { b64url, body, createSession, destroySession, fail, hexToBytes, hmacHex, now, newId, requireAuth, safeEqual, sha256Hex, str, SESSION_COOKIE, type App, type Ctx } from '../lib';
import { randomId } from '../storage';

const MIN_ITERATIONS = 310_000;

interface UserRow {
  id: string;
  username: string;
  kdf_salt: string;
  kdf_iterations: number;
  auth_hash: string;
  auth_salt: string;
  wrapped_vault_key: string;
  wrapped_hash_key: string;
  is_admin: number;
  created_at: number;
}

/** 3–24 characters: letters, numbers, dots and underscores. Stored lowercase, so names are unique regardless of case. */
export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._]{1,22})[a-z0-9]$/;
const normUsername = (u: unknown) => str(u, 'username', 64).trim().toLowerCase();

function checkUsername(u: string) {
  if (!USERNAME_RE.test(u)) fail(400, 'Usernames are 3–24 characters: letters, numbers, dots or underscores');
  if (/[._]{2}/.test(u)) fail(400, 'Usernames can’t have two dots or underscores in a row');
}

async function userPayload(c: Ctx, u: UserRow) {
  const usage = await c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM items WHERE owner_id = ? AND status = 'ready'`)
    .bind(u.id)
    .first<{ n: number; bytes: number }>();
  const canPublish = Boolean(await c.env.DB.prepare(`SELECT 1 FROM storage_accounts WHERE provider = 'internet-archive' AND enabled = 1 LIMIT 1`).first());
  return {
    id: u.id,
    username: u.username,
    name: u.username,
    isAdmin: Boolean(u.is_admin),
    createdAt: u.created_at,
    usage: { items: usage?.n ?? 0, bytes: usage?.bytes ?? 0 },
    wrappedVaultKey: u.wrapped_vault_key,
    wrappedHashKey: u.wrapped_hash_key,
    canPublish,
  };
}

export const account = new Hono<App>();

/** KDF parameters for a username. Unknown names get a stable fake salt, so sign-in doesn't reveal which accounts exist. */
account.post('/auth/prelogin', async (c) => {
  const { username } = await body<{ username: string }>(c);
  const name = normUsername(username);
  const u = await c.env.DB.prepare(`SELECT kdf_salt, kdf_iterations FROM users WHERE username = ?`).bind(name).first<UserRow>();
  if (u) return c.json({ kdfSalt: u.kdf_salt, kdfIterations: u.kdf_iterations });
  const fake = (await hmacHex(c.env.SERVER_SECRET, `salt:${name}`)).slice(0, 32);
  return c.json({ kdfSalt: b64url(hexToBytes(fake)), kdfIterations: 600_000 });
});

/** Live check while choosing a username at sign-up. */
account.get('/auth/username', async (c) => {
  const name = (c.req.query('u') ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(name) || /[._]{2}/.test(name)) return c.json({ valid: false, available: false });
  const taken = await c.env.DB.prepare(`SELECT 1 FROM users WHERE username = ?`).bind(name).first();
  return c.json({ valid: true, available: !taken });
});

account.post('/auth/signup', async (c) => {
  const b = await body<{ username: string; kdfSalt: string; kdfIterations: number; authKey: string; wrappedVaultKey: string; wrappedHashKey: string }>(c);
  const username = normUsername(b.username);
  checkUsername(username);
  if (!Number.isInteger(b.kdfIterations) || b.kdfIterations < MIN_ITERATIONS) fail(400, 'Weak key derivation');
  if (await c.env.DB.prepare(`SELECT 1 FROM users WHERE username = ?`).bind(username).first()) fail(409, 'That username is taken');

  // The very first account on a new server becomes its admin.
  const first = !(await c.env.DB.prepare(`SELECT 1 FROM users LIMIT 1`).first());
  const id = newId('u');
  const authSalt = randomId(24);
  await c.env.DB.prepare(
    `INSERT INTO users (id, username, kdf_salt, kdf_iterations, auth_hash, auth_salt, wrapped_vault_key, wrapped_hash_key, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      username,
      str(b.kdfSalt, 'salt', 64),
      b.kdfIterations,
      await sha256Hex(str(b.authKey, 'authKey', 128), authSalt),
      authSalt,
      str(b.wrappedVaultKey, 'wrappedVaultKey', 512),
      str(b.wrappedHashKey, 'wrappedHashKey', 512),
      first ? 1 : 0,
      now(),
    )
    .run();
  await createSession(c, id);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(id).first<UserRow>();
  return c.json(await userPayload(c, u!));
});

account.post('/auth/login', async (c) => {
  const b = await body<{ username: string; authKey: string }>(c);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE username = ?`).bind(normUsername(b.username)).first<UserRow>();
  const hash = await sha256Hex(str(b.authKey, 'authKey', 128), u?.auth_salt ?? 'x');
  if (!u || !safeEqual(hash, u.auth_hash)) fail(401, 'Wrong username or password');
  await createSession(c, u!.id);
  return c.json(await userPayload(c, u!));
});

/** Current session, or null. Never 401s, so signed-out visitors don't see console errors. */
account.get('/auth/session', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json(null);
  const s = await c.env.DB.prepare(`SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).first<{ user_id: string; expires_at: number }>();
  if (!s || s.expires_at < now()) return c.json(null);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(s.user_id).first<UserRow>();
  return c.json(u ? await userPayload(c, u) : null);
});

account.post('/auth/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

account.use('/me/*', requireAuth);
account.use('/me', requireAuth);
account.use('/notifications/*', requireAuth);
account.use('/notifications', requireAuth);

account.get('/me', async (c) => {
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(c.get('userId')).first<UserRow>();
  if (!u) fail(401, 'Account not found');
  return c.json(await userPayload(c, u!));
});

/** Re-wraps the vault key under a new password. Files never need re-encrypting. */
account.post('/me/password', async (c) => {
  const b = await body<{ authKey: string; newAuthKey: string; newKdfSalt: string; newKdfIterations: number; newWrappedVaultKey: string }>(c);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(c.get('userId')).first<UserRow>();
  if (!u || !safeEqual(await sha256Hex(str(b.authKey, 'authKey', 128), u.auth_salt), u.auth_hash)) fail(401, 'Current password is wrong');
  if (!Number.isInteger(b.newKdfIterations) || b.newKdfIterations < MIN_ITERATIONS) fail(400, 'Weak key derivation');
  const authSalt = randomId(24);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, auth_salt = ?, wrapped_vault_key = ? WHERE id = ?`).bind(
      str(b.newKdfSalt, 'salt', 64),
      b.newKdfIterations,
      await sha256Hex(str(b.newAuthKey, 'authKey', 128), authSalt),
      authSalt,
      str(b.newWrappedVaultKey, 'wrappedVaultKey', 512),
      u!.id,
    ),
    // Other devices must sign in again with the new password.
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(u!.id),
  ]);
  await createSession(c, u!.id);
  return c.json({ ok: true });
});

account.post('/me/sessions/revoke-others', async (c) => {
  const userId = c.get('userId');
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId).run();
  await createSession(c, userId);
  return c.json({ ok: true });
});

account.get('/me/preferences', async (c) => {
  const row = await c.env.DB.prepare(`SELECT preferences, preferences_updated_at FROM users WHERE id = ?`)
    .bind(c.get('userId'))
    .first<{ preferences: string | null; preferences_updated_at: number }>();
  return c.json(row?.preferences ? { preferences: JSON.parse(row.preferences), updatedAt: row.preferences_updated_at } : null);
});

account.put('/me/preferences', async (c) => {
  const b = await body<{ preferences: unknown; updatedAt: number }>(c);
  const json = JSON.stringify(b.preferences ?? {});
  if (json.length > 4000) fail(413, 'Preferences too large');
  // Newest write wins across devices.
  await c.env.DB.prepare(`UPDATE users SET preferences = ?, preferences_updated_at = ? WHERE id = ? AND preferences_updated_at <= ?`)
    .bind(json, Number(b.updatedAt) || now(), c.get('userId'), Number(b.updatedAt) || now())
    .run();
  return c.json({ ok: true });
});

/** Activity in shared albums: new members, photos and comments from other people. */
account.get('/notifications', async (c) => {
  const userId = c.get('userId');
  const since = now() - 30 * 86_400_000;
  const seen = await c.env.DB.prepare(`SELECT notifications_seen_at AS t FROM users WHERE id = ?`).bind(userId).first<{ t: number }>();
  const [joins, adds, comments] = await Promise.all([
    c.env.DB.prepare(
      `SELECT m.album_id, m.joined_at AS at, u.username AS name FROM album_members m
       JOIN album_members me ON me.album_id = m.album_id AND me.user_id = ?
       JOIN users u ON u.id = m.user_id
       WHERE m.user_id != ? AND m.role != 'owner' AND m.joined_at > ? ORDER BY m.joined_at DESC LIMIT 20`,
    )
      .bind(userId, userId, since)
      .all<{ album_id: string; at: number; name: string }>(),
    c.env.DB.prepare(
      `SELECT ai.album_id, MAX(ai.added_at) AS at, COUNT(*) AS n, u.username AS name FROM album_items ai
       JOIN album_members me ON me.album_id = ai.album_id AND me.user_id = ?
       JOIN users u ON u.id = ai.added_by
       WHERE ai.added_by != ? AND ai.added_at > ? GROUP BY ai.album_id, ai.added_by ORDER BY at DESC LIMIT 20`,
    )
      .bind(userId, userId, since)
      .all<{ album_id: string; at: number; n: number; name: string }>(),
    c.env.DB.prepare(
      `SELECT cm.album_id, cm.item_id, cm.created_at AS at, u.username AS name FROM comments cm
       JOIN album_members me ON me.album_id = cm.album_id AND me.user_id = ?
       JOIN users u ON u.id = cm.user_id
       WHERE cm.user_id != ? AND cm.created_at > ? ORDER BY cm.created_at DESC LIMIT 20`,
    )
      .bind(userId, userId, since)
      .all<{ album_id: string; item_id: string | null; at: number; name: string }>(),
  ]);
  const list = [
    ...joins.results.map((r) => ({ type: 'joined', albumId: r.album_id, name: r.name, at: r.at })),
    ...adds.results.map((r) => ({ type: 'added', albumId: r.album_id, name: r.name, count: r.n, at: r.at })),
    ...comments.results.map((r) => ({ type: 'comment', albumId: r.album_id, itemId: r.item_id, name: r.name, at: r.at })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 30);
  return c.json({ items: list, seenAt: seen?.t ?? 0 });
});

account.post('/notifications/seen', async (c) => {
  await c.env.DB.prepare(`UPDATE users SET notifications_seen_at = ? WHERE id = ?`).bind(now(), c.get('userId')).run();
  return c.json({ ok: true });
});
