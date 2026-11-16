import type { Env } from './env';

/**
 * Encrypted chunks are written to every enabled storage account (replication).
 * Reads fall back to another copy when one is missing or corrupt, and a repair
 * job re-creates lost copies. Only ciphertext under random names ever reaches
 * a provider.
 */

export interface StorageProvider {
  readonly immediate: boolean;
  put(container: string, path: string, data: ArrayBuffer, opts: { firstInContainer: boolean }): Promise<void>;
  get(container: string, path: string): Promise<Response>;
  delete(container: string, path: string): Promise<void>;
  isServed(container: string, path: string): Promise<boolean>;
}

export interface StorageAccount {
  id: string;
  label: string;
  provider: 'internet-archive' | 'r2';
  accessKey: string | null;
  secret: string | null;
  collection: string;
  enabled: boolean;
  status: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries the transient failures archive.org returns while an item is being created or the queue is busy. */
async function withRetry(run: () => Promise<Response>, attempts = 6): Promise<Response> {
  let last: Response | undefined;
  for (let i = 0; i < attempts; i++) {
    try {
      last = await run();
      if (last.ok || ![429, 500, 502, 503, 504].includes(last.status)) return last;
    } catch (e) {
      if (i === attempts - 1) throw e;
    }
    await sleep(Math.min(16_000, 1000 * 2 ** i) + Math.random() * 400);
  }
  return last!;
}

export class InternetArchiveProvider implements StorageProvider {
  readonly immediate = false;
  constructor(
    private accessKey: string,
    private secret: string,
    private collection: string,
    private sizeHint: number,
  ) {}

  private auth() {
    return `LOW ${this.accessKey}:${this.secret}`;
  }

  async put(container: string, path: string, data: ArrayBuffer, { firstInContainer }: { firstInContainer: boolean }) {
    const headers: Record<string, string> = {
      authorization: this.auth(),
      'content-type': 'application/octet-stream',
      'x-archive-auto-make-bucket': '1',
      'x-archive-queue-derive': '0',
      'x-archive-keep-old-version': '0',
      'x-archive-interactive-priority': '1',
    };
    if (firstInContainer) {
      // Item metadata is only applied when the item is created.
      Object.assign(headers, {
        'x-archive-meta-mediatype': 'data',
        'x-archive-meta-collection': this.collection,
        'x-archive-meta-title': 'Encrypted storage container',
        'x-archive-meta-description': 'Encrypted data. Contents are ciphertext.',
        'x-archive-meta-noindex': 'true',
        'x-archive-size-hint': String(this.sizeHint),
      });
    }
    const res = await withRetry(() => fetch(`https://s3.us.archive.org/${container}/${path}`, { method: 'PUT', headers, body: data }));
    if (!res.ok) throw new Error(`upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  async get(container: string, path: string) {
    let res = await fetch(`https://archive.org/download/${container}/${path}`, { redirect: 'follow' });
    if (res.status === 404) {
      // Fresh files can lag on the public path; the S3 endpoint sees them sooner.
      res = await fetch(`https://s3.us.archive.org/${container}/${path}`, { headers: { authorization: this.auth() }, redirect: 'follow' });
    }
    return res;
  }

  async isServed(container: string, path: string) {
    let res = await fetch(`https://archive.org/download/${container}/${path}`, { method: 'HEAD', redirect: 'follow' });
    if (!res.ok) {
      try {
        res = await fetch(`https://s3.us.archive.org/${container}/${path}`, { method: 'HEAD', headers: { authorization: this.auth() }, redirect: 'follow' });
      } catch {
        // ignore
      }
    }
    return res.ok;
  }

  async delete(container: string, path: string) {
    const res = await withRetry(() =>
      fetch(`https://s3.us.archive.org/${container}/${path}`, { method: 'DELETE', headers: { authorization: this.auth(), 'x-archive-cascade-delete': '1' } }),
    );
    if (!res.ok && res.status !== 404) throw new Error(`delete failed (${res.status})`);
  }

  /** Uploads a plaintext file to a public item (Publish). */
  async publishFile(identifier: string, name: string, data: ArrayBuffer, contentType: string, meta: Record<string, string> | null) {
    const headers: Record<string, string> = {
      authorization: this.auth(),
      'content-type': contentType || 'application/octet-stream',
      'x-archive-auto-make-bucket': '1',
      'x-archive-interactive-priority': '1',
    };
    if (meta) for (const [k, v] of Object.entries(meta)) headers[`x-archive-meta-${k}`] = /^[\x20-\x7e]*$/.test(v) ? v : `uri(${encodeURIComponent(v)})`;
    const res = await withRetry(() => fetch(`https://s3.us.archive.org/${identifier}/${encodeURIComponent(name)}`, { method: 'PUT', headers, body: data }));
    if (!res.ok) throw new Error(`publish failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  /** Validates keys; returns the account's display name. */
  static async check(accessKey: string, secret: string): Promise<{ ok: boolean; screenname?: string; error?: string }> {
    try {
      const res = await fetch('https://s3.us.archive.org/?check_auth=1', { headers: { authorization: `LOW ${accessKey}:${secret}` } });
      const j = (await res.json()) as { authorized?: boolean; screenname?: string; error?: string };
      return j.authorized ? { ok: true, screenname: j.screenname } : { ok: false, error: j.error ?? 'Keys were rejected' };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

/** Cloudflare R2 (local testing, or as an extra backup target). Each account gets its own key prefix. */
export class R2Provider implements StorageProvider {
  readonly immediate = true;
  constructor(
    private bucket: R2Bucket,
    private prefix: string,
  ) {}
  private key(container: string, path: string) {
    return `${this.prefix}/${container}/${path}`;
  }
  async put(container: string, path: string, data: ArrayBuffer) {
    await this.bucket.put(this.key(container, path), data);
  }
  async get(container: string, path: string) {
    const obj = await this.bucket.get(this.key(container, path));
    if (!obj) return new Response('Not found', { status: 404 });
    return new Response(obj.body, { headers: { 'content-length': String(obj.size) } });
  }
  async delete(container: string, path: string) {
    await this.bucket.delete(this.key(container, path));
  }
  async isServed(container: string, path: string) {
    return Boolean(await this.bucket.head(this.key(container, path)));
  }
}

// --- Settings ------------------------------------------------------------------------

export interface StorageSettings {
  /** Copies that must succeed before an upload is accepted. */
  minCopies: number;
  maxFilesPerItem: number;
  maxBytesPerItem: number;
}

export async function getSettings(env: Env): Promise<StorageSettings> {
  const rows = await env.DB.prepare(`SELECT key, value FROM settings`).all<{ key: string; value: string }>();
  const m = Object.fromEntries(rows.results.map((r) => [r.key, r.value]));
  return {
    minCopies: Math.max(1, Number(m.minCopies) || 1),
    maxFilesPerItem: Number(m.maxFilesPerItem) || Number(env.IA_MAX_FILES_PER_ITEM) || 9000,
    maxBytesPerItem: Number(m.maxBytesPerItem) || Number(env.IA_MAX_BYTES_PER_ITEM) || 900e9,
  };
}

// --- Accounts ------------------------------------------------------------------------

async function secretKey(env: Env) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('storage-account-secrets') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encryptSecret(env: Env, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(env), new TextEncoder().encode(plain)));
  return `${b64(iv)}.${b64(ct)}`;
}

async function decryptSecret(env: Env, enc: string) {
  const [iv, ct] = enc.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await secretKey(env), unb64(ct)));
}

/** The first run seeds one account from the keys in the environment. */
async function bootstrap(env: Env) {
  const any = await env.DB.prepare(`SELECT 1 FROM storage_accounts LIMIT 1`).first();
  if (any) return;
  if (env.STORAGE_PROVIDER === 'r2' && env.BUCKET) {
    await env.DB.prepare(`INSERT OR IGNORE INTO storage_accounts (id, label, provider, collection, status, created_at) VALUES ('acc_env', 'Primary', 'r2', '', 'ok', ?)`)
      .bind(Date.now())
      .run();
  } else if (env.IA_ACCESS_KEY && env.IA_SECRET_KEY) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO storage_accounts (id, label, provider, access_key, secret_enc, collection, status, created_at) VALUES ('acc_env', 'Primary', 'internet-archive', ?, ?, ?, 'unknown', ?)`,
    )
      .bind(env.IA_ACCESS_KEY, await encryptSecret(env, env.IA_SECRET_KEY), env.IA_COLLECTION, Date.now())
      .run();
  }
}

interface AccountRow {
  id: string;
  label: string;
  provider: 'internet-archive' | 'r2';
  access_key: string | null;
  secret_enc: string | null;
  collection: string | null;
  enabled: number;
  status: string;
}

export async function loadAccounts(env: Env, includeDisabled = false): Promise<StorageAccount[]> {
  await bootstrap(env);
  const rows = await env.DB.prepare(`SELECT * FROM storage_accounts ${includeDisabled ? '' : 'WHERE enabled = 1'} ORDER BY created_at`).all<AccountRow>();
  return Promise.all(
    rows.results.map(async (r) => ({
      id: r.id,
      label: r.label,
      provider: r.provider,
      accessKey: r.access_key,
      secret: r.secret_enc ? await decryptSecret(env, r.secret_enc) : null,
      collection: r.collection || env.IA_COLLECTION,
      enabled: Boolean(r.enabled),
      status: r.status,
    })),
  );
}

export function providerFor(env: Env, a: StorageAccount, sizeHint = Number(env.IA_MAX_BYTES_PER_ITEM)): StorageProvider {
  if (a.provider === 'r2') {
    if (!env.BUCKET) throw new Error('R2 bucket binding missing');
    return new R2Provider(env.BUCKET, a.id);
  }
  if (!a.accessKey || !a.secret) throw new Error(`Storage account “${a.label}” has no keys`);
  return new InternetArchiveProvider(a.accessKey, a.secret, a.collection, sizeHint);
}

// --- Smart uploader (per account) ---------------------------------------------------------

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function randomId(len = 12) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/**
 * Reserves room for one more object in this account. Containers (archive.org
 * items) fill up to the file and byte limits, then a new identifier is opened.
 */
export async function allocate(env: Env, account: StorageAccount, ownerId: string, size: number, s?: StorageSettings): Promise<{ container: string; first: boolean }> {
  const { maxFilesPerItem: maxFiles, maxBytesPerItem: maxBytes } = s ?? (await getSettings(env));
  if (maxFiles < 1 || size > maxBytes) throw new Error('This chunk exceeds the configured storage item capacity');
  for (let attempt = 0; attempt < 8; attempt++) {
    const open = await env.DB.prepare(
      `SELECT identifier, file_count FROM storage_items
       WHERE account_id = ? AND owner_id = ? AND sealed = 0 AND file_count + 1 <= ? AND bytes + ? <= ?
       ORDER BY shard_number DESC, created_at DESC LIMIT 1`,
    )
      .bind(account.id, ownerId, maxFiles, size, maxBytes)
      .first<{ identifier: string; file_count: number }>();
    if (open) {
      const reserved = await env.DB.prepare(
        `UPDATE storage_items SET file_count = file_count + 1, bytes = bytes + ?
         WHERE identifier = ? AND account_id = ? AND owner_id = ? AND sealed = 0 AND file_count + 1 <= ? AND bytes + ? <= ?
         RETURNING file_count`,
      )
        .bind(size, open.identifier, account.id, ownerId, maxFiles, size, maxBytes)
        .first<{ file_count: number }>();
      if (reserved) return { container: open.identifier, first: reserved.file_count === 1 };
      continue;
    }

    await env.DB.prepare(
      `UPDATE storage_items SET sealed = 1 WHERE account_id = ? AND owner_id = ? AND sealed = 0
       AND (file_count >= ? OR bytes + ? > ?)`,
    ).bind(account.id, ownerId, maxFiles, size, maxBytes).run();

    // Derive the next shard in SQL and insert it idempotently. Concurrent first
    // chunks for the same user/account converge on the same shard instead of
    // creating one Archive.org item per upload request.
    const shardRow = await env.DB.prepare(
      `SELECT COALESCE(MAX(shard_number), 0) + 1 AS shard FROM storage_items WHERE account_id = ? AND owner_id = ?`,
    ).bind(account.id, ownerId).first<{ shard: number }>();
    const shard = Number(shardRow?.shard) || 1;
    const accountSuffix = account.id === 'acc_env' ? '' : `-${account.id}`;
    const identifier = `${ownerId}${accountSuffix}${shard > 1 ? `-${shard}` : ''}`;
    if (!/^[A-Za-z0-9_-]{5,80}$/.test(identifier)) throw new Error('The user storage identifier is not valid for Archive.org');
    await env.DB.prepare(
      `INSERT OR IGNORE INTO storage_items (identifier, provider, account_id, owner_id, shard_number, file_count, bytes, sealed, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)`,
    )
      .bind(identifier, account.provider, account.id, ownerId, shard, Date.now())
      .run();
    const reserved = await env.DB.prepare(
      `UPDATE storage_items SET file_count = file_count + 1, bytes = bytes + ?
       WHERE identifier = ? AND account_id = ? AND owner_id = ? AND shard_number = ? AND sealed = 0
         AND file_count + 1 <= ? AND bytes + ? <= ?
       RETURNING file_count`,
    )
      .bind(size, identifier, account.id, ownerId, shard, maxFiles, size, maxBytes)
      .first<{ file_count: number }>();
    if (reserved) return { container: identifier, first: reserved.file_count === 1 };
  }
  throw new Error('Could not allocate storage');
}

export async function release(env: Env, container: string, size: number) {
  await env.DB.prepare(`UPDATE storage_items SET file_count = MAX(0, file_count - 1), bytes = MAX(0, bytes - ?) WHERE identifier = ?`).bind(size, container).run();
}

async function discardWrittenObject(env: Env, account: StorageAccount, container: string, path: string, size: number, item?: { id: string; ownerId: string; keyScope: 'vault' | 'secure' }) {
  try {
    await providerFor(env, account).delete(container, path);
    await release(env, container, size);
  } catch {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(container, path, account.provider, account.id, Date.now(), size, item?.id ?? null, item?.ownerId ?? null, item?.keyScope ?? null).run().catch(() => {});
  }
}

/** Writes one chunk to an account: reserve room, upload, give the room back on failure. */
async function writeTo(env: Env, a: StorageAccount, ownerId: string, path: string, data: ArrayBuffer, s: StorageSettings) {
  const { container, first } = await allocate(env, a, ownerId, data.byteLength, s);
  try {
    await providerFor(env, a, s.maxBytesPerItem).put(container, path, data, { firstInContainer: first });
    return container;
  } catch (e) {
    await release(env, container, data.byteLength);
    throw e;
  }
}

/** Uploads one encrypted chunk to every enabled account using the item's owner namespace. */
export async function replicate(env: Env, ownerId: string, path: string, data: ArrayBuffer) {
  const accounts = await loadAccounts(env);
  if (!accounts.length) throw new Error('No storage is configured');
  const s = await getSettings(env);
  const results = await Promise.allSettled(accounts.map((a) => writeTo(env, a, ownerId, path, data, s)));
  const copies = results.map((r, i) => ({ account: accounts[i], container: r.status === 'fulfilled' ? r.value : null, error: r.status === 'rejected' ? String(r.reason) : null }));
  const ok = copies.filter((c) => c.container).length;
  return { copies, ok, required: Math.min(s.minCopies, accounts.length) };
}

// --- Reading with failover -----------------------------------------------------------------

export interface ReplicaRow {
  account_id: string;
  storage_item: string;
  path: string;
  confirmed: number;
}

/** Returns the bytes from the first copy that answers, skipping any the caller asked to avoid. */
export async function readReplica(env: Env, itemId: string, variant: string, part: number, exclude: string[]) {
  const got = await firstReplica(env, itemId, variant, part, exclude, (res) => res.arrayBuffer());
  return got.value ? { data: got.value, accountId: got.accountId } : { data: null, processing: got.processing };
}

/**
 * Like readReplica, but hands back the open storage response so its body can be streamed to the
 * client as it arrives instead of being buffered first.
 */
export async function openReplica(env: Env, itemId: string, variant: string, part: number, exclude: string[]) {
  return firstReplica(env, itemId, variant, part, exclude, (res) => res);
}

async function firstReplica<T>(
  env: Env, itemId: string, variant: string, part: number, exclude: string[], take: (res: Response) => T | Promise<T>,
): Promise<{ value: T; accountId: string; processing: false } | { value: null; accountId: null; processing: boolean }> {
  const accounts = new Map((await loadAccounts(env, true)).map((a) => [a.id, a]));
  const rows = await env.DB.prepare(
    `SELECT account_id, storage_item, path, confirmed FROM replicas WHERE item_id = ? AND variant = ? AND part = ? AND status = 'ok' ORDER BY confirmed DESC, stored_at`,
  )
    .bind(itemId, variant, part)
    .all<ReplicaRow>();
  let processing = false;
  for (const r of rows.results) {
    const a = accounts.get(r.account_id);
    if (!a || exclude.includes(r.account_id)) continue;
    try {
      const res = await providerFor(env, a).get(r.storage_item, r.path);
      if (res.ok) {
        const value = await take(res);
        if (!r.confirmed) {
          await env.DB.batch([
            env.DB.prepare(`UPDATE replicas SET confirmed = 1 WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ?`).bind(itemId, variant, part, r.account_id),
            env.DB.prepare(`UPDATE blobs SET confirmed = 1 WHERE item_id = ? AND variant = ? AND part = ?`).bind(itemId, variant, part),
          ]);
        }
        return { value, accountId: r.account_id, processing: false };
      }
      if (res.status === 404) {
        if (!r.confirmed) processing = true;
        // A confirmed copy that disappeared needs repairing.
        else await markReplica(env, itemId, variant, part, r.account_id, 'pending');
      }
    } catch {
      /* try the next copy */
    }
  }
  return { value: null, accountId: null, processing };
}

export async function markReplica(env: Env, itemId: string, variant: string, part: number, accountId: string, status: 'pending' | 'corrupt') {
  await env.DB.prepare(`UPDATE replicas SET status = ?, checked_at = ? WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ?`)
    .bind(status, Date.now(), itemId, variant, part, accountId)
    .run();
}

/** Checks unconfirmed copies against storage and marks the ones now being served. */
export async function verifyReplicas(env: Env, ownerId: string | null, limit = 20) {
  const accounts = new Map((await loadAccounts(env, true)).map((a) => [a.id, a]));
  const rows = await env.DB.prepare(
    `SELECT r.item_id, r.variant, r.part, r.account_id, r.storage_item, r.path FROM replicas r
     ${ownerId ? "JOIN items i ON i.id = r.item_id AND i.owner_id = ? AND i.key_scope = 'vault'" : ''}
     WHERE r.confirmed = 0 AND r.status = 'ok' ORDER BY r.stored_at LIMIT ?`,
  )
    .bind(...(ownerId ? [ownerId, limit] : [limit]))
    .all<{ item_id: string; variant: string; part: number; account_id: string; storage_item: string; path: string }>();

  const served = await Promise.all(
    rows.results.map(async (r) => {
      const a = accounts.get(r.account_id);
      if (!a) return null;
      try {
        return (await providerFor(env, a).isServed(r.storage_item, r.path)) ? r : null;
      } catch {
        return null;
      }
    }),
  );
  const ok = served.filter((r): r is NonNullable<typeof r> => Boolean(r));
  if (ok.length) {
    await env.DB.batch([
      ...ok.map((r) => env.DB.prepare(`UPDATE replicas SET confirmed = 1, checked_at = ? WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ?`).bind(Date.now(), r.item_id, r.variant, r.part, r.account_id)),
      ...ok.map((r) => env.DB.prepare(`UPDATE blobs SET confirmed = 1 WHERE item_id = ? AND variant = ? AND part = ?`).bind(r.item_id, r.variant, r.part)),
    ]);
  }
  return ok.length;
}

/**
 * Re-creates missing or corrupt copies from a healthy one. Also backfills new
 * accounts with existing data. Small batches: Workers limit subrequests per run.
 */
export async function repairReplicas(env: Env, limit = 6) {
  const accounts = new Map((await loadAccounts(env)).map((a) => [a.id, a]));
  const s = await getSettings(env);
  const todo = await env.DB.prepare(
    `SELECT r.item_id, r.variant, r.part, r.account_id, r.status, r.storage_item, r.path, b.size, b.sha256, i.owner_id, i.key_scope
     FROM replicas r JOIN items i ON i.id = r.item_id
     JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
     WHERE r.status IN ('pending', 'corrupt') ORDER BY r.status = 'corrupt' DESC, r.stored_at LIMIT ?`,
  )
    .bind(limit)
    .all<{ item_id: string; variant: string; part: number; account_id: string; status: string; storage_item: string | null; path: string | null; size: number; sha256: string | null; owner_id: string; key_scope: 'vault' | 'secure' }>();

  let repaired = 0;
  let failed = 0;
  for (const t of todo.results) {
    const target = accounts.get(t.account_id);
    if (!target) continue; // disabled account: skip until it's enabled again
    const src = await readReplica(env, t.item_id, t.variant, t.part, [t.account_id]);
    if (!src.data || src.data.byteLength !== t.size) {
      failed++;
      continue;
    }
    // Checksums are cheap for small chunks; large ones are verified by size (and by AES-GCM when read).
    if (t.sha256 && src.data.byteLength <= 2 * 1024 * 1024) {
      const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', src.data))].map((x) => x.toString(16).padStart(2, '0')).join('');
      if (sum !== t.sha256) {
        await markReplica(env, t.item_id, t.variant, t.part, src.accountId!, 'corrupt');
        failed++;
        continue;
      }
    }
    try {
      const path = `${randomId(26)}.bin`;
      const container = await writeTo(env, target, t.owner_id, path, src.data, s);
      const stmts = [
        env.DB.prepare(
          `UPDATE replicas SET storage_item = ?, path = ?, status = 'ok', confirmed = ?, stored_at = ?, checked_at = ? WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ?`,
        ).bind(container, path, target.provider === 'r2' ? 1 : 0, Date.now(), Date.now(), t.item_id, t.variant, t.part, t.account_id),
      ];
      if (t.storage_item && t.path) {
        stmts.push(env.DB.prepare(
          `UPDATE blobs SET storage_item = ?, path = ? WHERE item_id = ? AND variant = ? AND part = ? AND storage_item = ? AND path = ?`,
        ).bind(container, path, t.item_id, t.variant, t.part, t.storage_item, t.path));
      }
      // The bad copy is deleted from storage.
      if (t.status === 'corrupt' && t.storage_item && t.path) {
        stmts.push(
          env.DB.prepare(`INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(t.storage_item, t.path, target.provider, target.id, Date.now(), t.size, t.item_id, t.owner_id, t.key_scope),
        );
      }
      await env.DB.batch(stmts);
      repaired++;
    } catch {
      failed++;
    }
  }
  return { repaired, failed, checked: todo.results.length };
}

/**
 * Moves shared or marked containers into per-user containers before deleting
 * the old copy. The replica mapping changes only after the destination upload
 * succeeds, so interrupted moves remain readable and retry on the next round.
 */
export async function relocateBatch(env: Env, limit = 4) {
  const accounts = new Map((await loadAccounts(env, true)).map((a) => [a.id, a]));
  const s = await getSettings(env);
  const rows = await env.DB.prepare(
    `SELECT r.item_id, r.variant, r.part, r.account_id, r.storage_item, r.path, b.size, i.owner_id, i.key_scope
     FROM replicas r JOIN storage_items si ON si.identifier = r.storage_item
     JOIN items i ON i.id = r.item_id
     JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
     WHERE r.status = 'ok' AND (si.relocate = 1 OR si.owner_id IS NULL OR si.owner_id != i.owner_id) LIMIT ?`,
  )
    .bind(limit)
    .all<{ item_id: string; variant: string; part: number; account_id: string; storage_item: string; path: string; size: number; owner_id: string; key_scope: 'vault' | 'secure' }>();
  let moved = 0;
  for (const r of rows.results) {
    const a = accounts.get(r.account_id);
    if (!a) continue;
    let destination: string | null = null;
    let destinationPath: string | null = null;
    try {
      const res = await providerFor(env, a).get(r.storage_item, r.path);
      if (!res.ok) continue;
      const data = await res.arrayBuffer();
      if (data.byteLength !== r.size) continue;
      const path = `${randomId(26)}.bin`;
      destination = await writeTo(env, a, r.owner_id, path, data, s);
      destinationPath = path;
      const updated = await env.DB.batch([
        env.DB.prepare(
          `UPDATE replicas SET storage_item = ?, path = ?, confirmed = ?, stored_at = ?
           WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ? AND storage_item = ? AND path = ? AND status = 'ok'`,
        ).bind(destination, path, a.provider === 'r2' ? 1 : 0, Date.now(), r.item_id, r.variant, r.part, r.account_id, r.storage_item, r.path),
        env.DB.prepare(
          `UPDATE blobs SET storage_item = ?, path = ? WHERE item_id = ? AND variant = ? AND part = ? AND storage_item = ? AND path = ?
           AND EXISTS (SELECT 1 FROM replicas WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ? AND storage_item = ? AND path = ? AND status = 'ok')`,
        ).bind(destination, path, r.item_id, r.variant, r.part, r.storage_item, r.path, r.item_id, r.variant, r.part, r.account_id, destination, path),
        env.DB.prepare(
          `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (
             SELECT 1 FROM replicas WHERE item_id = ? AND variant = ? AND part = ? AND account_id = ? AND storage_item = ? AND path = ? AND status = 'ok'
           )`,
        ).bind(r.storage_item, r.path, a.provider, a.id, Date.now(), data.byteLength, r.item_id, r.owner_id, r.key_scope, r.item_id, r.variant, r.part, r.account_id, destination, path),
      ]);
      if (!updated[0].meta.changes) {
        await discardWrittenObject(env, a, destination, path, data.byteLength, { id: r.item_id, ownerId: r.owner_id, keyScope: r.key_scope });
        destination = null;
        destinationPath = null;
        continue;
      }
      destination = null;
      destinationPath = null;
      moved++;
    } catch {
      if (destination && destinationPath) {
        await discardWrittenObject(env, a, destination, destinationPath, r.size, { id: r.item_id, ownerId: r.owner_id, keyScope: r.key_scope });
      }
      /* retried next round */
    }
  }
  const left = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM replicas r JOIN storage_items si ON si.identifier = r.storage_item
     JOIN items i ON i.id = r.item_id
     WHERE r.status = 'ok' AND (si.relocate = 1 OR si.owner_id IS NULL OR si.owner_id != i.owner_id)`,
  ).first<{ n: number }>();
  return { moved, remaining: left?.n ?? 0 };
}

/** Pending work counts, used to decide whether another maintenance round is needed. */
export async function pendingWork(env: Env) {
  const [purge, repair, relocate] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM purge_queue`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM replicas WHERE status IN ('pending', 'corrupt')`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM replicas r JOIN storage_items si ON si.identifier = r.storage_item JOIN items i ON i.id = r.item_id
       WHERE r.status = 'ok' AND (si.relocate = 1 OR si.owner_id IS NULL OR si.owner_id != i.owner_id)`).first<{ n: number }>(),
  ]);
  return { purge: purge?.n ?? 0, repair: repair?.n ?? 0, relocate: relocate?.n ?? 0 };
}

/** Counts regular-library maintenance work for one owner, never secure-vault state. */
export async function pendingWorkForOwner(env: Env, ownerId: string) {
  const [purge, repair, relocate] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM purge_queue WHERE owner_id = ? AND key_scope = 'vault'`).bind(ownerId).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM replicas r JOIN items i ON i.id = r.item_id WHERE i.owner_id = ? AND i.key_scope = 'vault' AND r.status IN ('pending', 'corrupt')`).bind(ownerId).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM replicas r JOIN storage_items si ON si.identifier = r.storage_item JOIN items i ON i.id = r.item_id
      WHERE i.owner_id = ? AND i.key_scope = 'vault' AND r.status = 'ok' AND (si.relocate = 1 OR si.owner_id IS NULL OR si.owner_id != i.owner_id)`).bind(ownerId).first<{ n: number }>(),
  ]);
  return { purge: purge?.n ?? 0, repair: repair?.n ?? 0, relocate: relocate?.n ?? 0 };
}

/**
 * One bounded round of background work. Runs from the cron trigger, and from
 * the app while it's open (local dev servers don't run cron at all).
 */
export async function maintenanceRound(env: Env) {
  // Deletions first: when a user empties Trash, those copies should go quickly.
  const purge = await processPurgeQueue(env, 25);
  const relocated = await relocateBatch(env, 3);
  const confirmed = await verifyReplicas(env, null, 8);
  const repair = await repairReplicas(env, 3);
  return { purged: purge.done, relocated: relocated.moved, confirmed, repaired: repair.repaired, remaining: await pendingWork(env) };
}

/** Queues every chunk that this account doesn't have a copy of yet. */
export async function backfillAccount(env: Env, accountId: string) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO replicas (item_id, variant, part, account_id, status, confirmed, stored_at)
     SELECT b.item_id, b.variant, b.part, ?, 'pending', 0, 0 FROM blobs b`,
  )
    .bind(accountId)
    .run();
}

/** Deletes queued objects in small batches. */
export async function processPurgeQueue(env: Env, limit = 30) {
  const accounts = new Map((await loadAccounts(env, true)).map((a) => [a.id, a]));
  const rows = await env.DB.prepare(`SELECT storage_item, path, account_id, size FROM purge_queue ORDER BY queued_at LIMIT ?`).bind(limit).all<{ storage_item: string; path: string; account_id: string | null; size: number }>();
  let done = 0;
  for (const r of rows.results) {
    const a = accounts.get(r.account_id ?? 'acc_env');
    if (!a) continue; // unknown account: leave it for an admin to sort out
    try {
      await providerFor(env, a).delete(r.storage_item, r.path);
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM purge_queue WHERE storage_item = ? AND path = ?`).bind(r.storage_item, r.path),
        env.DB.prepare(`UPDATE storage_items SET file_count = MAX(0, file_count - 1), bytes = MAX(0, bytes - ?) WHERE identifier = ? AND account_id = ?`).bind(r.size, r.storage_item, a.id),
      ]);
      done++;
    } catch {
      /* retried next run */
    }
  }
  return { done, remaining: rows.results.length - done };
}

/**
 * Moves every stored copy of guest drop uploads (which have no items row) to the purge queue and
 * removes the uploads. `selectIds` is a SQL query returning drop_uploads ids, bound with `binds`.
 */
export function purgeDropUploadStatements(env: Env, selectIds: string, binds: unknown[]) {
  return [
    env.DB.prepare(
      `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope)
       SELECT r.storage_item, r.path, a.provider, r.account_id, ?, b.size, d.id, d.owner_id, 'vault' FROM replicas r
       JOIN drop_uploads d ON d.id = r.item_id
       JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
       JOIN storage_accounts a ON a.id = r.account_id
       WHERE r.item_id IN (${selectIds}) AND r.storage_item IS NOT NULL`,
    ).bind(Date.now(), ...binds),
    env.DB.prepare(`DELETE FROM replicas WHERE item_id IN (${selectIds})`).bind(...binds),
    env.DB.prepare(`DELETE FROM blobs WHERE item_id IN (${selectIds})`).bind(...binds),
    env.DB.prepare(`DELETE FROM drop_uploads WHERE id IN (${selectIds})`).bind(...binds),
  ];
}

/** Moves every copy of these items to the purge queue. */
export function purgeStatements(env: Env, ids: string[]) {
  const marks = ids.map(() => '?').join(',');
  return [
    env.DB.prepare(
      `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size, item_id, owner_id, key_scope)
       SELECT r.storage_item, r.path, a.provider, r.account_id, ?, b.size, i.id, i.owner_id, i.key_scope FROM replicas r
       JOIN items i ON i.id = r.item_id
       JOIN blobs b ON b.item_id = r.item_id AND b.variant = r.variant AND b.part = r.part
       JOIN storage_accounts a ON a.id = r.account_id
       WHERE r.item_id IN (${marks}) AND r.storage_item IS NOT NULL`,
    ).bind(Date.now(), ...ids),
    env.DB.prepare(`DELETE FROM replicas WHERE item_id IN (${marks})`).bind(...ids),
    env.DB.prepare(`DELETE FROM blobs WHERE item_id IN (${marks})`).bind(...ids),
  ];
}
