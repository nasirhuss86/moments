import { Hono } from 'hono';
import { body, fail, newId, now, requireAdmin, requireAuth, str, type App } from '../lib';
import { backfillAccount, encryptSecret, getSettings, InternetArchiveProvider, loadAccounts, maintenanceRound, processPurgeQueue, providerFor } from '../storage';

/** Admin operations require the regular Moments session and administrator role. */
export const admin = new Hono<App>();
admin.use('/admin/*', requireAuth, requireAdmin);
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
  const r = await maintenanceRound(c.env, { relocate: true, report: true });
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
  const [rows, unitRows] = await Promise.all([
    c.env.DB.prepare(
      "SELECT u.id, u.username, u.is_admin, u.created_at, (SELECT COUNT(*) FROM items i WHERE i.owner_id = u.id AND i.status = 'ready') AS items, (SELECT COALESCE(SUM(size), 0) FROM items i WHERE i.owner_id = u.id AND i.status = 'ready') AS bytes, (SELECT MAX(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen FROM users u ORDER BY u.created_at",
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      "SELECT si.owner_id, si.identifier, si.provider, si.shard_number, si.file_count, si.bytes, si.sealed, si.created_at, sa.label AS account_label FROM storage_items si JOIN users u ON u.id = si.owner_id LEFT JOIN storage_accounts sa ON sa.id = si.account_id ORDER BY si.owner_id, si.shard_number, si.created_at",
    ).all<Record<string, unknown>>(),
  ]);
  const unitsByUser = new Map<string, Array<{ identifier: string; accountLabel: string | null; provider: string; shardNumber: number; fileCount: number; bytes: number; sealed: boolean; createdAt: number }>>();
  for (const row of unitRows.results) {
    if (row.owner_id == null) continue;
    const ownerId = String(row.owner_id);
    const units = unitsByUser.get(ownerId) ?? [];
    units.push({
      identifier: String(row.identifier),
      accountLabel: row.account_label == null ? null : String(row.account_label),
      provider: String(row.provider),
      shardNumber: Number(row.shard_number ?? 1),
      fileCount: Number(row.file_count ?? 0),
      bytes: Number(row.bytes ?? 0),
      sealed: Boolean(row.sealed),
      createdAt: Number(row.created_at ?? 0),
    });
    unitsByUser.set(ownerId, units);
  }
  return c.json({
    users: rows.results.map((row) => {
      const id = String(row.id);
      return {
        id,
        username: row.username,
        isAdmin: Boolean(row.is_admin),
        createdAt: row.created_at,
        items: row.items,
        bytes: row.bytes,
        lastSeen: row.last_seen,
        storageUnits: unitsByUser.get(id) ?? [],
      };
    }),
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
