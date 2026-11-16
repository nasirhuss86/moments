import { Hono } from 'hono';
import { body, fail, newId, now, requireAuth, sha256Hex, str, webSessionOnly, type App, type Ctx } from '../lib';
import { loadAccounts, providerFor, randomId, readReplica, replicate } from '../storage';
import { emitWebhook } from '../webhooks';
import { checkStepUp } from '../stepup';

export const apiV1 = new Hono<App>();

const enc = new TextEncoder();
const dec = new TextDecoder();
const API_MEDIA_PART_SIZE = 16 * 1024 * 1024;

// Base64url utilities
function b64u(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64u(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

// Derive AES wrapping key from API key
async function deriveApiKeyWrappingKey(apiKey: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(apiKey), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('moments-api-vault-wrap') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Decrypt vault key from stored encrypted vault key and provided API key
async function unwrapVaultKey(vaultKeyEnc: string, apiKey: string): Promise<CryptoKey> {
  const wrappingKey = await deriveApiKeyWrappingKey(apiKey);
  const data = fromB64u(vaultKeyEnc);
  const iv = data.subarray(0, 12);
  const ciphertext = data.subarray(12);
  const rawVaultKey = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrappingKey, ciphertext);
  return crypto.subtle.importKey('raw', rawVaultKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// Decrypt item key with vault key
async function unwrapItemKey(wrappedItemKey: string, vaultKey: CryptoKey): Promise<CryptoKey> {
  const data = fromB64u(wrappedItemKey);
  const iv = data.subarray(0, 12);
  const ciphertext = data.subarray(12);
  const rawItemKey = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('key') }, vaultKey, ciphertext);
  return crypto.subtle.importKey('raw', rawItemKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// Decrypt item metadata JSON with item key
async function decryptMeta(encMeta: string, itemKey: CryptoKey): Promise<{ name?: string; title?: string; mimeType?: string; size?: number }> {
  try {
    const data = fromB64u(encMeta);
    const iv = data.subarray(0, 12);
    const ciphertext = data.subarray(12);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('meta') }, itemKey, ciphertext);
    return JSON.parse(dec.decode(decrypted));
  } catch {
    return {};
  }
}

// Decrypt single chunk with item key
async function decryptChunk(encryptedChunk: ArrayBuffer, itemKey: CryptoKey, aad: string): Promise<ArrayBuffer> {
  const u = new Uint8Array(encryptedChunk);
  const iv = u.subarray(0, 12);
  const ciphertext = u.subarray(12);
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, itemKey, ciphertext);
  } catch {
    // Older API uploads encrypted file bytes without chunk AAD.
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, itemKey, ciphertext);
  }
}

interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  vault_key_enc: string;
  permissions: 'full' | 'read' | 'write';
  created_at: number;
  last_used_at: number | null;
  revoked: number;
  expires_at?: number | null;
  purpose?: string | null;
  transfer_id?: string | null;
}

// Helper to authenticate requests with API key
async function authenticateApiKey(c: Ctx, requiredPerm: 'read' | 'write' | 'full' = 'read') {
  // Extract key from query param (?key=...), Authorization header (Bearer ...), or X-API-Key
  const queryKey = c.req.query('key') || c.req.query('api_key');
  const authHeader = c.req.header('authorization') || '';
  const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const xApiKey = c.req.header('x-api-key');

  const rawKey = queryKey || bearerKey || xApiKey;
  if (!rawKey) {
    fail(401, 'API key required. Supply it as ?key=YOUR_API_KEY query parameter or Authorization: Bearer YOUR_API_KEY header.');
  }

  const keyHash = await sha256Hex(rawKey!);
  const record = await c.env.DB.prepare(`SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0`)
    .bind(keyHash)
    .first<ApiKeyRow>();

  if (!record) {
    fail(403, 'Invalid or revoked API key.');
  }

  if (record.expires_at !== null && record.expires_at !== undefined && record.expires_at <= now()) fail(403, 'This API key has expired.');
  if (record.permissions !== 'full' && record.permissions !== requiredPerm) {
    fail(403, 'API key has ' + record.permissions + ' permission; ' + requiredPerm + ' permission is required.');
  }

  // Update last_used_at asynchronously
  c.executionCtx.waitUntil(
    c.env.DB.prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`).bind(now(), record.id).run()
  );

  return { record, rawKey: rawKey! };
}

// -----------------------------------------------------------------------------
// 1. API Keys Management (for logged-in user in Settings)
// -----------------------------------------------------------------------------

apiV1.get('/developer/keys', requireAuth, webSessionOnly, async (c) => {
  const userId = c.get('userId');
  const rows = await c.env.DB.prepare(
    `SELECT id, name, key_prefix, permissions, created_at, last_used_at, revoked FROM api_keys WHERE user_id = ? AND COALESCE(purpose, '') != 'transfer' ORDER BY created_at DESC`
  )
    .bind(userId)
    .all<Omit<ApiKeyRow, 'key_hash' | 'vault_key_enc' | 'user_id'>>();

  return c.json({
    keys: rows.results.map((k) => ({
      id: k.id,
      name: k.name,
      prefix: k.key_prefix,
      permissions: k.permissions,
      createdAt: k.created_at,
      lastUsedAt: k.last_used_at,
      revoked: Boolean(k.revoked),
    })),
  });
});

apiV1.post('/developer/keys', requireAuth, webSessionOnly, async (c) => {
  await checkStepUp(c);
  const userId = c.get('userId');
  const b = await body<{ name: string; permissions?: 'full' | 'read' | 'write'; vaultKeyEnc: string; keyHash: string; keyPrefix: string }>(c);
  const name = str(b.name, 'name', 100).trim() || 'My API Key';
  const permissions = b.permissions && ['full', 'read', 'write'].includes(b.permissions) ? b.permissions : 'full';
  const vaultKeyEnc = str(b.vaultKeyEnc, 'vaultKeyEnc', 500);

  const keyHash = str(b.keyHash, 'keyHash', 64);
  if (!/^[a-f0-9]{64}$/.test(keyHash)) fail(400, 'Invalid API key hash');
  const keyPrefix = str(b.keyPrefix, 'keyPrefix', 14);
  if (keyPrefix.length !== 14 || !keyPrefix.startsWith('mom_live_')) fail(400, 'Invalid API key prefix');
  const id = newId('key');
  const t = now();

  await c.env.DB.prepare(
    `INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, vault_key_enc, permissions, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, userId, name, keyHash, keyPrefix, vaultKeyEnc, permissions, t)
    .run();

  return c.json({
    ok: true,
    key: {
      id,
      name,
      prefix: keyPrefix,
      permissions,
      createdAt: t,
    },
  });
});

apiV1.delete('/developer/keys/:id', requireAuth, webSessionOnly, async (c) => {
  const userId = c.get('userId');
  const keyId = c.req.param('id');
  await c.env.DB.prepare(`UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?`)
    .bind(keyId, userId)
    .run();
  return c.json({ ok: true });
});

// -----------------------------------------------------------------------------
// 2. Public / Authenticated Media Embedding & Decryption Engine
//    GET /api/v1/media/:id?key=mom_live_...
// -----------------------------------------------------------------------------

apiV1.options('/v1/media/:id', (c) => {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Range, Content-Type, X-API-Key',
      'Access-Control-Max-Age': '86400',
    },
  });
});

apiV1.get('/v1/media/:id', async (c) => {
  const itemId = c.req.param('id');
  const variant = (c.req.query('variant') as 'orig' | 'preview' | 'thumb') || 'orig';
  const isDownload = c.req.query('download') === '1';

  // Strict API Key enforcement
  const { record, rawKey } = await authenticateApiKey(c, 'read');

  // Load item record
  const item = await c.env.DB.prepare(
    `SELECT * FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'vault' AND deleted_at IS NULL`
  )
    .bind(itemId, record.user_id)
    .first<{
      id: string;
      kind: string;
      enc_meta: string;
      wrapped_key: string;
      size: number;
      parts: string;
      status: string;
    }>();

  if (!item) {
    fail(404, 'Media item not found or does not belong to this API key account.');
  }

  // Parse parts
  const parts = JSON.parse(item.parts || '{}') as Record<string, number>;
  const totalParts = parts[variant] || (variant === 'orig' ? 1 : 0);

  // Unwrap vault key and item key
  const vaultKey = await unwrapVaultKey(record.vault_key_enc, rawKey);
  const itemKey = await unwrapItemKey(item.wrapped_key, vaultKey);
  const meta = await decryptMeta(item.enc_meta, itemKey);

  const fileName = meta.name || meta.title || `${item.id}.${item.kind === 'video' ? 'mp4' : item.kind === 'photo' ? 'jpg' : 'bin'}`;
  let mimeType = meta.mimeType;
  if (!mimeType) {
    if (item.kind === 'video') mimeType = 'video/mp4';
    else if (item.kind === 'photo') mimeType = 'image/jpeg';
    else mimeType = 'application/octet-stream';
  }

  // Fetch and decrypt chunk(s)
  // For standard media files (single part or preview/thumb)
  if (totalParts <= 1) {
    const replica = await readReplica(c.env, itemId, variant, 0, []);
    if (!replica.data) {
      fail(503, 'Media data temporarily unavailable on storage.');
    }

    const decryptedBuffer = await decryptChunk(replica.data!, itemKey, `${variant}:0`);
    const totalSize = decryptedBuffer.byteLength;

    // Check for HTTP Range request (essential for HTML5 <video> seeking and streaming)
    const rangeHeader = c.req.header('range');
    const headers: Record<string, string> = {
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Range, Content-Type, X-API-Key',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Cache-Control': 'private, max-age=86400',
    };

    if (isDownload) {
      headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(fileName)}"`;
    }

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const partsRange = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(partsRange[0], 10);
      const end = partsRange[1] ? parseInt(partsRange[1], 10) : totalSize - 1;

      if (start >= totalSize || end >= totalSize || start > end) {
        return new Response('Requested range not satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalSize}` },
        });
      }

      const chunk = decryptedBuffer.slice(start, end + 1);
      headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
      headers['Content-Length'] = String(chunk.byteLength);

      return new Response(chunk, { status: 206, headers });
    }

    headers['Content-Length'] = String(totalSize);
    return new Response(decryptedBuffer, { status: 200, headers });
  }

  // Stream one decrypted part at a time. Assembling the whole file here can exceed
  // a Workers isolate's memory limit for large videos.
  const totalLength = item.size;
  const rangeHeader = c.req.header('range');
  let rangeStart = 0;
  let rangeEnd = totalLength - 1;
  const partial = Boolean(rangeHeader);
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    let start = match?.[1] ? Number.parseInt(match[1], 10) : NaN;
    let end = match?.[2] ? Number.parseInt(match[2], 10) : NaN;
    if (match && !match[1] && match[2]) {
      const suffixLength = Number.parseInt(match[2], 10);
      start = Math.max(0, totalLength - suffixLength);
      end = totalLength - 1;
    } else if (match && match[1] && !match[2]) {
      end = totalLength - 1;
    }
    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= totalLength) {
      return new Response('Requested range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${totalLength}` } });
    }
    rangeStart = start;
    rangeEnd = Math.min(end, totalLength - 1);
  }
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Range, Content-Type, X-API-Key',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    'Cache-Control': 'private, max-age=86400',
  };
  if (isDownload) headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(fileName)}"`;
  headers['Content-Length'] = String(rangeEnd - rangeStart + 1);
  if (partial) headers['Content-Range'] = `bytes ${rangeStart}-${rangeEnd}/${totalLength}`;

  let nextOffset = rangeStart;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (nextOffset > rangeEnd) {
        controller.close();
        return;
      }
      try {
        const part = Math.floor(nextOffset / API_MEDIA_PART_SIZE);
        if (part >= totalParts) throw new Error(`Media part ${part} is missing.`);
        const replica = await readReplica(c.env, itemId, variant, part, []);
        if (!replica.data) throw new Error(`Media part ${part} unavailable on storage.`);
        const plaintext = new Uint8Array(await decryptChunk(replica.data, itemKey, `${variant}:${part}`));
        const partStart = part * API_MEDIA_PART_SIZE;
        const localStart = nextOffset - partStart;
        const localEnd = Math.min(plaintext.byteLength, rangeEnd - partStart + 1);
        if (localStart >= localEnd) throw new Error(`Media part ${part} has an unexpected size.`);
        controller.enqueue(plaintext.subarray(localStart, localEnd));
        nextOffset = partStart + localEnd;
        if (nextOffset > rangeEnd) controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, { status: partial ? 206 : 200, headers });
});

// -----------------------------------------------------------------------------
apiV1.post('/v1/albums', async (c) => {
  const { record, rawKey } = await authenticateApiKey(c, 'write');
  const input = await body<{ name: string; description?: string }>(c);
  const name = str(input.name, 'album name', 160).trim();
  if (!name) fail(400, 'Album name is required');
  const description = typeof input.description === 'string' ? input.description.slice(0, 1000) : '';
  const vaultKey = await unwrapVaultKey(record.vault_key_enc, rawKey);
  const rawAlbumKey = crypto.getRandomValues(new Uint8Array(32));
  const albumKey = await crypto.subtle.importKey('raw', rawAlbumKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const encMetaIv = crypto.getRandomValues(new Uint8Array(12));
  const encMetaCipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: encMetaIv, additionalData: enc.encode('meta') },
    albumKey, enc.encode(JSON.stringify({ title: name, description })),
  );
  const encMetaBytes = new Uint8Array(12 + encMetaCipher.byteLength);
  encMetaBytes.set(encMetaIv);
  encMetaBytes.set(new Uint8Array(encMetaCipher), 12);
  const encMeta = b64u(encMetaBytes);
  const albumKeyIv = crypto.getRandomValues(new Uint8Array(12));
  const albumKeyCipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: albumKeyIv, additionalData: enc.encode('key') }, vaultKey, rawAlbumKey,
  );
  const wrappedKeyBytes = new Uint8Array(12 + albumKeyCipher.byteLength);
  wrappedKeyBytes.set(albumKeyIv);
  wrappedKeyBytes.set(new Uint8Array(albumKeyCipher), 12);
  const wrappedAlbumKey = b64u(wrappedKeyBytes);
  const id = newId('a');
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO albums (id, owner_id, enc_meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, record.user_id, encMeta, timestamp, timestamp),
    c.env.DB.prepare("INSERT INTO album_members (album_id, user_id, role, wrapped_album_key, joined_at) VALUES (?, ?, 'owner', ?, ?)")
      .bind(id, record.user_id, wrappedAlbumKey, timestamp),
  ]);
  return c.json({ id });
});
// 3. Programmatic Upload API
//    POST /api/v1/upload and chunked /api/v1/uploads/*
// -----------------------------------------------------------------------------

const MAX_API_PART_BYTES = 20 * 1024 * 1024;

apiV1.post('/v1/uploads/init', async (c) => {
  const { record, rawKey } = await authenticateApiKey(c, 'write');
  const b = await body<{
    name: string;
    mimeType: string;
    size: number;
    rawItemKey: string;
    encMeta: string;
    parts: number | { thumb?: number; preview?: number; orig: number };
    albumId?: string;
  }>(c);
  const name = str(b.name, 'name', 500);
  const mimeType = str(b.mimeType, 'mimeType', 200);
  const size = Number(b.size);
  const parts = typeof b.parts === 'number'
    ? { thumb: 0, preview: 0, orig: Number(b.parts) }
    : { thumb: Number(b.parts?.thumb) || 0, preview: Number(b.parts?.preview) || 0, orig: Number(b.parts?.orig) };
  if (!Number.isSafeInteger(size) || size <= 0 || !Number.isInteger(parts.orig) || parts.orig < 1 || parts.orig > 100_000 ||
      !Number.isInteger(parts.thumb) || parts.thumb < 0 || parts.thumb > 1 ||
      !Number.isInteger(parts.preview) || parts.preview < 0 || parts.preview > 1) fail(400, 'Invalid upload size or part count');
  const rawItemKey = fromB64u(str(b.rawItemKey, 'rawItemKey', 200));
  if (rawItemKey.byteLength !== 32) fail(400, 'Invalid item key');
  const encMeta = str(b.encMeta, 'encMeta', 64_000);
  const albumId = b.albumId ? str(b.albumId, 'albumId', 100) : null;

  const vaultKey = await unwrapVaultKey(record.vault_key_enc, rawKey);
  const keyIv = crypto.getRandomValues(new Uint8Array(12));
  const keyCt = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: keyIv, additionalData: enc.encode('key') }, vaultKey, rawItemKey);
  const wrappedKeyBytes = new Uint8Array(12 + keyCt.byteLength);
  wrappedKeyBytes.set(keyIv);
  wrappedKeyBytes.set(new Uint8Array(keyCt), 12);
  const wrappedKey = b64u(wrappedKeyBytes);
  const kind = mimeType.startsWith('video/') ? 'video' : mimeType.startsWith('image/') ? 'photo' : 'file';
  const itemId = newId('i');
  const t = now();
  const partsJson = JSON.stringify(parts);

  let albumWrappedItemKey: string | null = null;
  if (albumId) {
    const album = await c.env.DB.prepare(
      "SELECT m.wrapped_album_key FROM albums a JOIN album_members m ON m.album_id = a.id AND m.user_id = ? WHERE a.id = ? AND a.owner_id = ?",
    ).bind(record.user_id, albumId, record.user_id).first<{ wrapped_album_key: string }>();
    if (!album) fail(404, 'Album not found');
    const albumKey = await unwrapItemKey(album!.wrapped_album_key, vaultKey);
    const albumKeyIv = crypto.getRandomValues(new Uint8Array(12));
    const albumKeyCiphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: albumKeyIv, additionalData: enc.encode('key') }, albumKey, rawItemKey,
    );
    const albumWrappedBytes = new Uint8Array(12 + albumKeyCiphertext.byteLength);
    albumWrappedBytes.set(albumKeyIv);
    albumWrappedBytes.set(new Uint8Array(albumKeyCiphertext), 12);
    albumWrappedItemKey = b64u(albumWrappedBytes);
  }
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, parts, status, favorite, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading', 0, ?, ?)`,
    ).bind(itemId, record.user_id, kind, encMeta, wrappedKey, size, partsJson, t, t),
  ];
  if (albumId) statements.push(c.env.DB.prepare(
    `INSERT OR IGNORE INTO album_items (album_id, item_id, wrapped_item_key, added_by, added_at) VALUES (?, ?, ?, ?, ?)`,
  ).bind(albumId, itemId, albumWrappedItemKey, record.user_id, t));
  await c.env.DB.batch(statements);
  return c.json({ ok: true, id: itemId, name, mimeType, size, parts });
});

async function putApiUploadPart(c: Ctx, variant: 'orig' | 'thumb' | 'preview', part: number) {
  const { record } = await authenticateApiKey(c, 'write');
  const itemId = c.req.param('id');
  const item = await c.env.DB.prepare(`SELECT parts, status, owner_id FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'vault' AND deleted_at IS NULL`)
    .bind(itemId, record.user_id).first<{ parts: string; status: string; owner_id: string }>();
  if (!item || item.status !== 'uploading') fail(404, 'Upload not found');
  const expected = Number((JSON.parse(item.parts) as { orig?: number; thumb?: number; preview?: number })[variant] || 0);
  if (!Number.isInteger(part) || part < 0 || part >= expected) fail(400, 'Invalid upload part');
  const length = Number(c.req.header('content-length') || 0);
  if (length > MAX_API_PART_BYTES) fail(413, 'Upload part too large');
  const data = await c.req.arrayBuffer();
  if (!data.byteLength || data.byteLength > MAX_API_PART_BYTES) fail(413, 'Upload part is empty or too large');
  const existing = await c.env.DB.prepare(`SELECT 1 FROM blobs WHERE item_id = ? AND variant = ? AND part = ?`)
    .bind(itemId, variant, part).first();
  if (existing) return c.json({ ok: true, existed: true });

  const path = `${randomId(26)}.bin`;
  const result = await replicate(c.env, item.owner_id, path, data);
  if (result.ok < result.required) {
    const landed = result.copies.filter((copy) => copy.container);
    if (landed.length) await c.env.DB.batch(landed.map((copy) => c.env.DB.prepare(
      `INSERT OR IGNORE INTO purge_queue (storage_item, path, provider, account_id, queued_at, size) VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(copy.container, path, copy.account.provider, copy.account.id, now(), data.byteLength)));
    fail(503, 'Storage is busy; retry this upload part');
  }
  const t = now();
  const first = result.copies.find((copy) => copy.container)!;
  const sha = c.req.header('x-content-sha256');
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO blobs (item_id, variant, part, storage_item, path, size, stored_at, confirmed, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).bind(itemId, variant, part, first.container, path, data.byteLength, t, sha && /^[0-9a-f]{64}$/.test(sha) ? sha : null),
    ...result.copies.map((copy) => c.env.DB.prepare(
      `INSERT OR REPLACE INTO replicas (item_id, variant, part, account_id, storage_item, path, status, confirmed, stored_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(itemId, variant, part, copy.account.id, copy.container, copy.container ? path : null, copy.container ? 'ok' : 'pending', copy.container && copy.account.provider === 'r2' ? 1 : 0, t)),
  ]);
  return c.json({ ok: true, copies: result.ok });
}

apiV1.put('/v1/uploads/:id/:part', (c) => putApiUploadPart(c, 'orig', Number(c.req.param('part'))));
apiV1.put('/v1/uploads/:id/:variant/:part', (c) => {
  const variant = c.req.param('variant');
  if (variant !== 'orig' && variant !== 'thumb' && variant !== 'preview') fail(400, 'Invalid upload variant');
  return putApiUploadPart(c, variant, Number(c.req.param('part')));
});

apiV1.get('/v1/uploads/:id/parts', async (c) => {
  const { record } = await authenticateApiKey(c, 'write');
  const itemId = c.req.param('id');
  const item = await c.env.DB.prepare(`SELECT status, parts FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'vault' AND deleted_at IS NULL`)
    .bind(itemId, record.user_id).first<{ status: string; parts: string }>();
  if (!item) fail(404, 'Upload not found');
  const rows = await c.env.DB.prepare(`SELECT variant, part FROM blobs WHERE item_id = ? ORDER BY part`)
    .bind(itemId).all<{ variant: 'orig' | 'thumb' | 'preview'; part: number }>();
  const variants = { thumb: [] as number[], preview: [] as number[], orig: [] as number[] };
  for (const row of rows.results) variants[row.variant]?.push(row.part);
  return c.json({ parts: variants.orig, variants, expected: JSON.parse(item.parts), ready: item.status === 'ready' });
});

apiV1.post('/v1/uploads/:id/complete', async (c) => {
  const { record } = await authenticateApiKey(c, 'write');
  const itemId = c.req.param('id');
  const item = await c.env.DB.prepare(`SELECT parts, status, size FROM items WHERE id = ? AND owner_id = ? AND key_scope = 'vault' AND deleted_at IS NULL`)
    .bind(itemId, record.user_id).first<{ parts: string; status: string; size: number }>();
  if (!item) fail(404, 'Upload not found');
  if (item.status === 'ready') return c.json({ ok: true, id: itemId });
  const expected = JSON.parse(item.parts) as { orig?: number; thumb?: number; preview?: number };
  const have = await c.env.DB.prepare(`SELECT variant, COUNT(*) AS n FROM blobs WHERE item_id = ? GROUP BY variant`)
    .bind(itemId).all<{ variant: 'orig' | 'thumb' | 'preview'; n: number }>();
  const counts = new Map(have.results.map((row) => [row.variant, row.n]));
  for (const variant of ['thumb', 'preview', 'orig'] as const) {
    const wanted = Number(expected[variant] || 0);
    const uploaded = counts.get(variant) || 0;
    if (uploaded !== wanted) fail(409, `Missing upload parts for ${variant} (${uploaded}/${wanted})`);
  }
  await c.env.DB.prepare(`UPDATE items SET status = 'ready', updated_at = ? WHERE id = ? AND owner_id = ? AND key_scope = 'vault'`)
    .bind(now(), itemId, record.user_id).run();
  emitWebhook(c, record.user_id, 'item.uploaded', { itemId, size: item!.size });
  return c.json({ ok: true, id: itemId });
});

apiV1.post('/v1/upload', async (c) => {
  const { record, rawKey } = await authenticateApiKey(c, 'write');

  const contentType = c.req.header('content-type') || '';
  let fileBuffer: ArrayBuffer | null = null;
  let fileName = 'upload.bin';
  let fileType = 'application/octet-stream';
  let albumId: string | null = null;

  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string') {
      fail(400, 'Missing "file" field in multipart form data.');
    }
    const blob = file as File;
    fileBuffer = await blob.arrayBuffer();
    fileName = blob.name || fileName;
    fileType = blob.type || fileType;
    albumId = (formData.get('albumId') as string) || null;
  } else {
    fileBuffer = await c.req.arrayBuffer();
    fileName = c.req.query('name') || fileName;
    fileType = contentType || fileType;
    albumId = c.req.query('albumId') || null;
  }

  if (!fileBuffer || fileBuffer.byteLength === 0) {
    fail(400, 'Empty file payload.');
  }

  // Determine kind
  let kind = 'file';
  if (fileType.startsWith('image/')) kind = 'photo';
  else if (fileType.startsWith('video/')) kind = 'video';
  else if (fileType.startsWith('audio/')) kind = 'file';

  // Unwrap vault key
  const vaultKey = await unwrapVaultKey(record.vault_key_enc, rawKey);

  // Generate random 32-byte item key
  const rawItemKey = crypto.getRandomValues(new Uint8Array(32));
  const itemKey = await crypto.subtle.importKey('raw', rawItemKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

  // Encrypt item key with vault key
  const keyIv = crypto.getRandomValues(new Uint8Array(12));
  const keyCt = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: keyIv, additionalData: enc.encode('key') }, vaultKey, rawItemKey);
  const wrappedKeyBytes = new Uint8Array(12 + keyCt.byteLength);
  wrappedKeyBytes.set(keyIv);
  wrappedKeyBytes.set(new Uint8Array(keyCt), 12);
  const wrappedKey = b64u(wrappedKeyBytes);

  // Encrypt metadata with item key
  const metaObj = {
    name: fileName,
    title: fileName,
    size: fileBuffer.byteLength,
    mimeType: fileType,
    createdAt: now(),
  };
  const metaIv = crypto.getRandomValues(new Uint8Array(12));
  const metaCt = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: metaIv, additionalData: enc.encode('meta') },
    itemKey,
    enc.encode(JSON.stringify(metaObj))
  );
  const encMetaBytes = new Uint8Array(12 + metaCt.byteLength);
  encMetaBytes.set(metaIv);
  encMetaBytes.set(new Uint8Array(metaCt), 12);
  const encMeta = b64u(encMetaBytes);

  // Encrypt file bytes with item key
  const fileIv = crypto.getRandomValues(new Uint8Array(12));
  const fileCt = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: fileIv, additionalData: enc.encode('orig:0') }, itemKey, fileBuffer);
  const encryptedPayload = new Uint8Array(12 + fileCt.byteLength);
  encryptedPayload.set(fileIv);
  encryptedPayload.set(new Uint8Array(fileCt), 12);

  // Store encrypted payload
  const accounts = await loadAccounts(c.env);
  const enabledAccounts = accounts.filter((a) => a.enabled);
  if (!enabledAccounts.length) {
    fail(503, 'No storage account available.');
  }

  const targetAccount = enabledAccounts[0];
  const itemId = newId('i');
  const path = `${randomId(26)}.bin`;
  const storageItem = `${c.env.IA_ITEM_PREFIX || 'moments-vault'}-${randomId(14)}`;

  const provider = providerFor(c.env, targetAccount);
  await provider.put(storageItem, path, encryptedPayload.buffer, { firstInContainer: true });

  const t = now();
  const partsJson = JSON.stringify({ thumb: 0, preview: 0, orig: 1 });

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, parts, status, favorite, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', 0, ?, ?)`
    ).bind(itemId, record.user_id, kind, encMeta, wrappedKey, fileBuffer.byteLength, partsJson, t, t),

    c.env.DB.prepare(
      `INSERT INTO blobs (item_id, variant, part, storage_item, path, size, stored_at, confirmed)
       VALUES (?, 'orig', 0, ?, ?, ?, ?, 1)`
    ).bind(itemId, storageItem, path, encryptedPayload.byteLength, t),

    c.env.DB.prepare(
      `INSERT INTO replicas (item_id, variant, part, account_id, storage_item, path, status, confirmed, stored_at)
       VALUES (?, 'orig', 0, ?, ?, ?, 'ok', 1, ?)`
    ).bind(itemId, targetAccount.id, storageItem, path, t),
  ]);

  if (albumId) {
    try {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO album_items (album_id, item_id, wrapped_item_key, added_by, added_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(albumId, itemId, wrappedKey, record.user_id, t).run();
    } catch {
      // ignore
    }
  }

  emitWebhook(c, record.user_id, 'item.uploaded', { itemId, size: fileBuffer.byteLength });
  const origin = new URL(c.req.url).origin;
  const mediaUrl = `${origin}/api/v1/media/${itemId}?key=${rawKey}`;

  return c.json({
    ok: true,
    item: {
      id: itemId,
      title: fileName,
      kind,
      size: fileBuffer.byteLength,
      mimeType: fileType,
      mediaUrl,
      embed: {
        htmlVideo: kind === 'video' ? `<video controls autoplay playsinline src="${mediaUrl}"></video>` : undefined,
        htmlImage: kind === 'photo' ? `<img src="${mediaUrl}" alt="${encodeURIComponent(fileName)}" />` : undefined,
        direct: mediaUrl,
      },
    },
  });
});

// -----------------------------------------------------------------------------
// 4. List Items via API
//    GET /api/v1/items
// -----------------------------------------------------------------------------

apiV1.get('/v1/items', async (c) => {
  const { record, rawKey } = await authenticateApiKey(c, 'read');
  const limit = Math.min(100, Number(c.req.query('limit')) || 30);
  const kind = c.req.query('kind');

  const rows = await c.env.DB.prepare(
    `SELECT id, kind, size, created_at, enc_meta, wrapped_key FROM items
     WHERE owner_id = ? AND key_scope = 'vault' AND status = 'ready' AND deleted_at IS NULL
     ${kind ? 'AND kind = ?' : ''}
     ORDER BY created_at DESC LIMIT ?`
  )
    .bind(...(kind ? [record.user_id, kind, limit] : [record.user_id, limit]))
    .all<{ id: string; kind: string; size: number; created_at: number; enc_meta: string; wrapped_key: string }>();

  const origin = new URL(c.req.url).origin;
  const vaultKey = await unwrapVaultKey(record.vault_key_enc, rawKey);

  const results = await Promise.all(
    rows.results.map(async (r) => {
      let title = `${r.id}`;
      let mimeType = r.kind === 'video' ? 'video/mp4' : r.kind === 'photo' ? 'image/jpeg' : 'application/octet-stream';
      try {
        const itemKey = await unwrapItemKey(r.wrapped_key, vaultKey);
        const meta = await decryptMeta(r.enc_meta, itemKey);
        if (meta.name || meta.title) title = meta.name || meta.title!;
        if (meta.mimeType) mimeType = meta.mimeType;
      } catch {
        // fallback
      }

      const mediaUrl = `${origin}/api/v1/media/${r.id}?key=${rawKey}`;
      return {
        id: r.id,
        title,
        kind: r.kind,
        size: r.size,
        mimeType,
        createdAt: r.created_at,
        mediaUrl,
        embed: {
          htmlVideo: r.kind === 'video' ? `<video controls src="${mediaUrl}"></video>` : undefined,
          htmlImage: r.kind === 'photo' ? `<img src="${mediaUrl}" alt="${encodeURIComponent(title)}" />` : undefined,
          direct: mediaUrl,
        },
      };
    })
  );

  return c.json({ items: results });
});
