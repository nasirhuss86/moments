import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { body, fail, newId, now, requireAdmin, requireAuth, sha256Hex, str, type App, type Ctx } from '../lib';
import { backfillAccount, encryptSecret, getSettings, InternetArchiveProvider, loadAccounts, maintenanceRound, processPurgeQueue, providerFor, randomId } from '../storage';

export const ADMIN_COOKIE = 'moments_admin_token';
const ADMIN_SESSION_DAYS = 7;

async function hashAdminPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(salt + ':' + password);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getAdminCredentials(env: any) {
  const rows = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN ('admin_username', 'admin_password_hash', 'admin_salt')`
  ).all();
  const m = Object.fromEntries(rows.results.map((r: any) => [r.key, r.value]));

  if (!m.admin_username || !m.admin_password_hash || !m.admin_salt) {
    const defaultUser = 'admin';
    const defaultPass = 'admin';
    const salt = randomId(16);
    const hash = await hashAdminPassword(defaultPass, salt);
    await env.DB.batch([
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_username', ?)`).bind(defaultUser),
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_password_hash', ?)`).bind(hash),
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_salt', ?)`).bind(salt),
    ]);
    return { username: defaultUser, passwordHash: hash, salt };
  }

  return { username: m.admin_username, passwordHash: m.admin_password_hash, salt: m.admin_salt };
}

async function requireAdminSession(c: Ctx, next: () => Promise<void>) {
  const token = c.req.header('x-admin-token') || getCookie(c, ADMIN_COOKIE);
  if (!token) fail(401, 'Admin authentication required');
  const tokenHash = await sha256Hex(token);
  const session = await c.env.DB.prepare(`SELECT * FROM admin_sessions WHERE token_hash = ? AND expires_at > ?`)
    .bind(tokenHash, now())
    .first();
  if (!session) fail(401, 'Admin session expired or invalid');
  await next();
}

/**
 * Admin dashboard API: storage accounts (replication targets), health of every
 * copy, repair, users and server settings. Secret keys never leave the server.
 */
export const admin = new Hono<App>();

admin.use('/admin/*', async (c, next) => {
  if (c.req.path.includes('/admin/auth/')) {
    await next();
    return;
  }
  await requireAdminSession(c, next);
});

// Admin authentication endpoints
admin.post('/admin/auth/login', async (c) => {
  const { username, password } = await body<{ username?: string; password?: string }>(c);
  if (!username || !password) fail(400, 'Username and password required');
  const creds = await getAdminCredentials(c.env);
  const inputHash = await hashAdminPassword(password, creds.salt);
  if (username !== creds.username || inputHash !== creds.passwordHash) {
    fail(401, 'Invalid admin username or password');
  }

  const token = randomId(40);
  const tokenHash = await sha256Hex(token);
  const expiresAt = now() + ADMIN_SESSION_DAYS * 86_400_000;

  await c.env.DB.prepare(`INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)`)
    .bind(tokenHash, now(), expiresAt)
    .run();

  setCookie(c, ADMIN_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    path: '/',
    maxAge: ADMIN_SESSION_DAYS * 86_400,
  });

  return c.json({ ok: true, token, username: creds.username });
});

admin.get('/admin/auth/check', async (c) => {
  const token = c.req.header('x-admin-token') || getCookie(c, ADMIN_COOKIE);
  if (!token) return c.json({ authenticated: false });
  const tokenHash = await sha256Hex(token);
  const session = await c.env.DB.prepare(`SELECT * FROM admin_sessions WHERE token_hash = ? AND expires_at > ?`)
    .bind(tokenHash, now())
    .first();
  if (!session) return c.json({ authenticated: false });
  const creds = await getAdminCredentials(c.env);
  return c.json({ authenticated: true, username: creds.username });
});

admin.post('/admin/auth/logout', async (c) => {
  const token = c.req.header('x-admin-token') || getCookie(c, ADMIN_COOKIE);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await c.env.DB.prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  deleteCookie(c, ADMIN_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

admin.post('/admin/auth/credentials', async (c) => {
  await requireAdminSession(c, async () => {});
  const { currentPassword, newUsername, newPassword } = await body<{ currentPassword?: string; newUsername?: string; newPassword?: string }>(c);
  if (!currentPassword || !newUsername || !newPassword) fail(400, 'Current password, new username, and new password are required');
  const creds = await getAdminCredentials(c.env);
  const currentHash = await hashAdminPassword(currentPassword, creds.salt);
  if (currentHash !== creds.passwordHash) fail(401, 'Current password is incorrect');

  const newSalt = randomId(16);
  const newHash = await hashAdminPassword(newPassword, newSalt);
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_username', ?)`).bind(newUsername.trim()),
    c.env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_password_hash', ?)`).bind(newHash),
    c.env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_salt', ?)`).bind(newSalt),
  ]);

  return c.json({ ok: true, username: newUsername.trim() });
});

const mask = (k: string | null) => (k ? `${k.slice(0, 4)}••••${k.slice(-2)}` : null);

admin.get('/admin/overview', async (c) => {
  const db = c.env.DB;
  const accounts = await loadAccounts(c.env, true);
  const enabled = accounts.filter((a) => a.enabled).length;
  const [users, items, chunks, health, queue] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM users`).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM items WHERE status = 'ready'`).first<{ n: number; bytes: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM blobs`).first<{ n: number }>(),
    // Per chunk: how many healthy copies exist.
    db
      .prepare(
        `SELECT SUM(ok >= ?1) AS full, SUM(ok > 0 AND ok < ?1) AS degraded, SUM(ok = 0) AS lost, SUM(confirmed = 0 AND ok > 0) AS processing FROM (
           SELECT b.item_id, (SELECT COUNT(*) FROM replicas r JOIN storage_accounts a ON a.id = r.account_id AND a.enabled = 1
                               WHERE r.item_id = b.item_id AND r.variant = b.variant AND r.part = b.part AND r.status = 'ok') AS ok,
                  (SELECT COUNT(*) FROM replicas r WHERE r.item_id = b.item_id AND r.variant = b.variant AND r.part = b.part AND r.status = 'ok' AND r.confirmed = 1) AS confirmed
           FROM blobs b)`,
      )
      .bind(Math.max(1, enabled))
      .first<{ full: number | null; degraded: number | null; lost: number | null; processing: number | null }>(),
    db.prepare(`SELECT SUM(status = 'pending') AS pending, SUM(status = 'corrupt') AS corrupt FROM replicas`).first<{ pending: number | null; corrupt: number | null }>(),
  ]);
  const purge = await db.prepare(`SELECT COUNT(*) AS n FROM purge_queue`).first<{ n: number }>();
  return c.json({
    users: users?.n ?? 0,
    items: items?.n ?? 0,
    bytes: items?.bytes ?? 0,
    chunks: chunks?.n ?? 0,
    accounts: { total: accounts.length, enabled },
    health: { full: health?.full ?? 0, degraded: health?.degraded ?? 0, lost: health?.lost ?? 0, processing: health?.processing ?? 0 },
    queue: { pending: queue?.pending ?? 0, corrupt: queue?.corrupt ?? 0, purge: purge?.n ?? 0 },
    settings: await getSettings(c.env),
    // Test servers can add extra R2-backed accounts to try out replication.
    canAddTestStorage: c.env.STORAGE_PROVIDER === 'r2' && Boolean(c.env.BUCKET),
  });
});

admin.get('/admin/accounts', async (c) => {
  await loadAccounts(c.env); // seeds the first account from the environment if needed
  const rows = await c.env.DB.prepare(
    `SELECT a.*,
       (SELECT COUNT(*) FROM replicas r WHERE r.account_id = a.id AND r.status = 'ok') AS copies,
       (SELECT COUNT(*) FROM replicas r WHERE r.account_id = a.id AND r.status = 'pending') AS pending,
       (SELECT COUNT(*) FROM replicas r WHERE r.account_id = a.id AND r.status = 'corrupt') AS corrupt,
       (SELECT COALESCE(SUM(b.size), 0) FROM replicas r JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part WHERE r.account_id = a.id AND r.status = 'ok') AS bytes,
       (SELECT COUNT(*) FROM storage_items s WHERE s.account_id = a.id) AS containers,
       (SELECT s.identifier FROM storage_items s WHERE s.account_id = a.id AND s.sealed = 0 ORDER BY s.created_at DESC LIMIT 1) AS open_container,
       (SELECT s.file_count FROM storage_items s WHERE s.account_id = a.id AND s.sealed = 0 ORDER BY s.created_at DESC LIMIT 1) AS open_files
     FROM storage_accounts a ORDER BY a.created_at`,
  ).all<Record<string, unknown>>();
  return c.json({
    accounts: rows.results.map((r) => ({
      id: r.id,
      label: r.label,
      provider: r.provider,
      accessKey: mask(r.access_key as string | null),
      collection: r.collection,
      screenname: r.screenname,
      enabled: Boolean(r.enabled),
      status: r.status,
      lastError: r.last_error,
      lastCheckedAt: r.last_checked_at,
      createdAt: r.created_at,
      copies: r.copies,
      pending: r.pending,
      corrupt: r.corrupt,
      bytes: r.bytes,
      containers: r.containers,
      openContainer: r.open_container,
      openFiles: r.open_files ?? 0,
    })),
  });
});

/** Adds an archive.org account after checking its keys, then starts copying existing data to it. */
admin.post('/admin/accounts', async (c) => {
  const b = await body<{ label: string; accessKey?: string; secretKey?: string; collection?: string; provider?: 'internet-archive' | 'r2' }>(c);
  const label = str(b.label, 'label', 60).trim();
  const provider = b.provider === 'r2' && c.env.BUCKET ? 'r2' : 'internet-archive';
  const id = newId('acc');
  if (provider === 'internet-archive') {
    const accessKey = str(b.accessKey, 'access key', 64).trim();
    const secret = str(b.secretKey, 'secret key', 64).trim();
    const dupe = await c.env.DB.prepare(`SELECT 1 FROM storage_accounts WHERE access_key = ?`).bind(accessKey).first();
    if (dupe) fail(409, 'This account is already added');
    const check = await InternetArchiveProvider.check(accessKey, secret);
    if (!check.ok) fail(400, `Keys rejected: ${check.error}`);
    await c.env.DB.prepare(
      `INSERT INTO storage_accounts (id, label, provider, access_key, secret_enc, collection, screenname, enabled, status, last_checked_at, created_at) VALUES (?, ?, 'internet-archive', ?, ?, ?, ?, 1, 'ok', ?, ?)`,
    )
      .bind(id, label, accessKey, await encryptSecret(c.env, secret), b.collection?.trim() || c.env.IA_COLLECTION, check.screenname ?? null, now(), now())
      .run();
  } else {
    await c.env.DB.prepare(`INSERT INTO storage_accounts (id, label, provider, collection, enabled, status, created_at) VALUES (?, ?, 'r2', '', 1, 'ok', ?)`).bind(id, label, now()).run();
  }
  await backfillAccount(c.env, id);
  return c.json({ id });
});

admin.patch('/admin/accounts/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body<{ label?: string; enabled?: boolean; collection?: string; accessKey?: string; secretKey?: string }>(c);
  const row = await c.env.DB.prepare(`SELECT * FROM storage_accounts WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  if (!row) fail(404, 'Account not found');
  if (b.enabled === false) {
    const others = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM storage_accounts WHERE enabled = 1 AND id != ?`).bind(id).first<{ n: number }>();
    if (!others?.n) fail(400, 'At least one storage account must stay enabled');
  }
  if (b.accessKey || b.secretKey) {
    const accessKey = str(b.accessKey, 'access key', 64).trim();
    const secret = str(b.secretKey, 'secret key', 64).trim();
    const check = await InternetArchiveProvider.check(accessKey, secret);
    if (!check.ok) fail(400, `Keys rejected: ${check.error}`);
    await c.env.DB.prepare(`UPDATE storage_accounts SET access_key = ?, secret_enc = ?, screenname = ?, status = 'ok', last_error = NULL, last_checked_at = ? WHERE id = ?`)
      .bind(accessKey, await encryptSecret(c.env, secret), check.screenname ?? null, now(), id)
      .run();
  }
  await c.env.DB.prepare(`UPDATE storage_accounts SET label = ?, enabled = ?, collection = ? WHERE id = ?`)
    .bind(b.label?.trim() || row!.label, b.enabled === undefined ? row!.enabled : b.enabled ? 1 : 0, b.collection?.trim() || row!.collection, id)
    .run();
  // Re-enabled accounts catch up on anything they missed.
  if (b.enabled) await backfillAccount(c.env, id);
  return c.json({ ok: true });
});

/** Checks the keys and that a random stored copy is really there. */
admin.post('/admin/accounts/:id/test', async (c) => {
  const id = c.req.param('id');
  const a = (await loadAccounts(c.env, true)).find((x) => x.id === id);
  if (!a) fail(404, 'Account not found');
  let ok = true;
  let error: string | null = null;
  if (a!.provider === 'internet-archive') {
    const check = await InternetArchiveProvider.check(a!.accessKey ?? '', a!.secret ?? '');
    ok = check.ok;
    error = check.error ?? null;
  }
  if (ok) {
    const sample = await c.env.DB.prepare(`SELECT storage_item, path FROM replicas WHERE account_id = ? AND status = 'ok' AND confirmed = 1 ORDER BY RANDOM() LIMIT 1`)
      .bind(id)
      .first<{ storage_item: string; path: string }>();
    if (sample && !(await providerFor(c.env, a!).isServed(sample.storage_item, sample.path))) {
      ok = false;
      error = 'A stored file could not be found on this account';
    }
  }
  await c.env.DB.prepare(`UPDATE storage_accounts SET status = ?, last_error = ?, last_checked_at = ? WHERE id = ?`).bind(ok ? 'ok' : 'error', error, now(), id).run();
  return c.json({ ok, error });
});

/**
 * Removes an account. Refused if it holds the only copy of anything, unless
 * `force`. With `deleteFiles`, its stored copies are deleted too.
 */
admin.delete('/admin/accounts/:id', async (c) => {
  const id = c.req.param('id');
  const force = c.req.query('force') === '1';
  const deleteFiles = c.req.query('deleteFiles') === '1';
  const only = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM replicas r WHERE r.account_id = ? AND r.status = 'ok'
       AND NOT EXISTS (SELECT 1 FROM replicas o WHERE o.item_id = r.item_id AND o.variant = r.variant AND o.part = r.part AND o.account_id != r.account_id AND o.status = 'ok')`,
  )
    .bind(id)
    .first<{ n: number }>();
  if ((only?.n ?? 0) > 0 && !force) fail(409, `This account holds the only copy of ${only!.n} chunks. Add another account and let it finish syncing first.`);
  const remaining = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM storage_accounts WHERE id != ? AND enabled = 1`).bind(id).first<{ n: number }>();
  if (!remaining?.n) fail(400, 'Add another storage account before removing this one');
  const stmts = [];
  if (deleteFiles) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size)
         SELECT r.storage_item, r.path, a.provider, r.account_id, ?, b.size FROM replicas r
         JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
         JOIN storage_accounts a ON a.id = r.account_id
         WHERE r.account_id = ? AND r.storage_item IS NOT NULL`,
      ).bind(now(), id),
    );
  } else {
    stmts.push(c.env.DB.prepare(`DELETE FROM purge_queue WHERE account_id = ?`).bind(id));
  }
  stmts.push(c.env.DB.prepare(`DELETE FROM replicas WHERE account_id = ?`).bind(id));
  if (!deleteFiles) stmts.push(c.env.DB.prepare(`DELETE FROM storage_accounts WHERE id = ?`).bind(id));
  else stmts.push(c.env.DB.prepare(`UPDATE storage_accounts SET enabled = 0, label = label || ' (removing)' WHERE id = ?`).bind(id));
  await c.env.DB.batch(stmts);
  if (deleteFiles) c.executionCtx.waitUntil(processPurgeQueue(c.env, 30));
  return c.json({ ok: true });
});

/** One step of maintenance: confirm, repair and clean up. The dashboard calls it repeatedly to show progress. */
admin.post('/admin/maintenance', async (c) => {
  const r = await maintenanceRound(c.env);
  return c.json({ ...r, failed: 0 });
});

/** Spot-checks random small copies by checksum and marks bad ones for repair. */
admin.post('/admin/verify', async (c) => {
  const accounts = new Map((await loadAccounts(c.env, true)).map((a) => [a.id, a]));
  const sample = await c.env.DB.prepare(
    `SELECT r.item_id, r.variant, r.part, r.account_id, r.storage_item, r.path, b.sha256, b.size FROM replicas r
     JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
     WHERE r.status = 'ok' AND r.confirmed = 1 AND b.sha256 IS NOT NULL AND b.size <= 2097152 ORDER BY RANDOM() LIMIT 12`,
  ).all<{ item_id: string; variant: string; part: number; account_id: string; storage_item: string; path: string; sha256: string; size: number }>();
  let good = 0;
  let bad = 0;
  for (const s of sample.results) {
    const a = accounts.get(s.account_id);
    if (!a) continue;
    try {
      const res = await providerFor(c.env, a).get(s.storage_item, s.path);
      const buf = res.ok ? await res.arrayBuffer() : null;
      const sum = buf ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join('') : '';
      const ok = sum === s.sha256;
      await c.env.DB.prepare(`UPDATE replicas SET status = ?, checked_at = ? WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ?`)
        .bind(ok ? 'ok' : res.status === 404 ? 'pending' : 'corrupt', now(), s.item_id, s.variant, s.part, s.account_id)
        .run();
      if (ok) good++;
      else bad++;
    } catch {
      bad++;
    }
  }
  return c.json({ checked: good + bad, good, bad });
});

admin.get('/admin/users', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.is_admin, u.created_at,
       (SELECT COUNT(*) FROM items i WHERE i.owner_id = u.id AND i.status = 'ready') AS items,
       (SELECT COALESCE(SUM(size), 0) FROM items i WHERE i.owner_id = u.id AND i.status = 'ready') AS bytes,
       (SELECT MAX(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen
     FROM users u ORDER BY u.created_at`,
  ).all<Record<string, unknown>>();
  return c.json({
    users: rows.results.map((r) => ({ id: r.id, username: r.username, isAdmin: Boolean(r.is_admin), createdAt: r.created_at, items: r.items, bytes: r.bytes, lastSeen: r.last_seen })),
  });
});

admin.patch('/admin/users/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body<{ isAdmin?: boolean }>(c);
  if (b.isAdmin === false) {
    if (id === c.get('userId')) fail(400, 'You can’t remove your own admin access');
    const admins = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE is_admin = 1`).first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) fail(400, 'There must be at least one admin');
  }
  if (b.isAdmin !== undefined) await c.env.DB.prepare(`UPDATE users SET is_admin = ? WHERE id = ?`).bind(b.isAdmin ? 1 : 0, id).run();
  return c.json({ ok: true });
});

admin.post('/admin/users/:id/signout', async (c) => {
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

admin.put('/admin/settings', async (c) => {
  const b = await body<{ minCopies?: number; maxFilesPerItem?: number; maxBytesPerItem?: number }>(c);
  const set = (k: string, v: number) => c.env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(k, String(v));
  const stmts = [];
  if (b.minCopies !== undefined) stmts.push(set('minCopies', Math.max(1, Math.min(10, Math.round(b.minCopies)))));
  if (b.maxFilesPerItem !== undefined) stmts.push(set('maxFilesPerItem', Math.max(100, Math.min(10_000, Math.round(b.maxFilesPerItem)))));
  if (b.maxBytesPerItem !== undefined) stmts.push(set('maxBytesPerItem', Math.max(1e9, Math.min(1e12, Math.round(b.maxBytesPerItem)))));
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json(await getSettings(c.env));
});
