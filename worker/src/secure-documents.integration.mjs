import assert from 'node:assert/strict';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to a local Wrangler test Worker URL.');

const headersBase = { 'content-type': 'application/json', 'x-moments': '1' };
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const randomId = (prefix, n = 20) => prefix + crypto.randomUUID().replaceAll('-', '').slice(0, n).toLowerCase();
const authKey = 'example-not-real-auth-key-for-secure-documents-test';

async function request(path, { method = 'GET', body, cookie, authorization, binary = false, headers: extraHeaders = {} } = {}) {
  const headers = new Headers(headersBase);
  if (cookie) headers.set('cookie', cookie);
  if (authorization) headers.set('authorization', authorization);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  if (cookie && stepUps.has(cookie)) headers.set('x-step-up', stepUps.get(cookie));
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: binary ? Buffer.from(body) : JSON.stringify(body) }),
  });
  const data = binary ? null : await response.json().catch(() => null);
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}

// Phase 6.4: dangerous actions need a step-up token from /me/reauth, sent as x-step-up.
const stepUps = new Map();
async function stepUp(cookie, key = authKey, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}


function status(result, expected, message) {
  assert.equal(result.response.status, expected, `${message}: ${result.response.status} ${JSON.stringify(result.data)}`);
}

async function signup(label) {
  const result = await request('/auth/signup', {
    method: 'POST',
    body: {
      username: `docvault${label}${Date.now().toString(36)}`.slice(0, 24),
      kdfSalt: b64u(enc.encode('example-not-real-salt')),
      kdfIterations: 310_000,
      authKey,
      wrappedVaultKey: 'example-not-real-vault-wrap',
      wrappedHashKey: 'example-not-real-hash-wrap',
    },
  });
  status(result, 200, 'test account signup');
  assert.ok(result.cookie, 'signup creates a session cookie');
  return { cookie: result.cookie, id: result.data.id };
}

async function makeApiKey(cookie) {
  const rawKey = 'mom_live_' + b64u(crypto.getRandomValues(new Uint8Array(32)));
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(rawKey), 'HKDF', false, ['deriveKey']);
  const wrappingKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('moments-api-vault-wrap') },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const vaultKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, vaultKey);
  const vaultKeyEnc = b64u(Buffer.concat([Buffer.from(iv), Buffer.from(ciphertext)]));
  const keyHash = hex(await crypto.subtle.digest('SHA-256', enc.encode(rawKey)));
  const keyPrefix = rawKey.slice(0, 14);
  await stepUp(cookie);
  const created = await request('/developer/keys', {
    method: 'POST',
    cookie,
    body: { name: 'example-not-real scope test', permissions: 'full', vaultKeyEnc, keyHash, keyPrefix },
  });
  status(created, 200, 'create API key fixture');
  return rawKey;
}

const owner = await signup('owner');
const other = await signup('other');
const itemId = randomId('i_');
const created = await request('/secure-documents', {
  method: 'POST',
  cookie: owner.cookie,
  body: {
    id: itemId,
    kind: 'file',
    encMeta: b64u(enc.encode('example-not-real encrypted document metadata')),
    wrappedKey: b64u(enc.encode('example-not-real wrapped secure key')),
    size: 16,
    parts: { thumb: 0, preview: 0, orig: 1 },
  },
});
status(created, 201, 'create an encrypted secure document');
assert.equal(created.data.id, itemId);

status(await request(`/items/${itemId}/blob/orig/0`, {
  method: 'PUT', cookie: owner.cookie, binary: true, body: Buffer.from('example-not-real encrypted chunk'),
}), 200, 'upload the encrypted document chunk');
status(await request(`/items/${itemId}/complete`, { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'complete secure document upload');
status(await request(`/items/${itemId}/blob/orig/0`, { cookie: owner.cookie }), 404, 'regular media endpoint excludes secure documents');
status(await request(`/secure-documents/${itemId}/blob/orig/0`, { cookie: owner.cookie }), 200, 'secure media endpoint can fetch the owner document');

const regularItems = await request('/items', { cookie: owner.cookie });
status(regularItems, 200, 'regular library list');
assert.equal(regularItems.data.items.some((item) => item.id === itemId), false, 'secure document is absent from regular library');

const secureItems = await request('/secure-documents', { cookie: owner.cookie });
status(secureItems, 200, 'secure document list');
assert.equal(secureItems.data.items.some((item) => item.id === itemId), true, 'owner can list secure document ciphertext');
const otherSecureItems = await request('/secure-documents', { cookie: other.cookie });
status(otherSecureItems, 200, 'other account secure document list');
assert.equal(otherSecureItems.data.items.some((item) => item.id === itemId), false, 'secure document is private to its owner');

const album = await request('/albums', {
  method: 'POST', cookie: owner.cookie,
  body: { encMeta: 'example-not-real encrypted album metadata', wrappedAlbumKey: 'example-not-real wrapped album key' },
});
status(album, 200, 'create album fixture');
status(await request(`/albums/${album.data.id}/items`, {
  method: 'POST', cookie: owner.cookie,
  body: { items: [{ itemId, wrappedItemKey: 'example-not-real wrapped item key' }] },
}), 403, 'album add rejects secure documents');

status(await request('/shares', {
  method: 'POST', cookie: owner.cookie,
  body: {
    id: 's_' + b64u(crypto.getRandomValues(new Uint8Array(18))),
    kind: 'items',
    encTitle: 'example-not-real encrypted share title',
    items: [{ itemId, wrappedItemKey: 'example-not-real wrapped share item key' }],
    ownerMeta: 'example-not-real encrypted owner metadata',
    allowDownload: false,
    expiresAt: Date.now() + 3_600_000,
  },
}), 403, 'share creation rejects secure documents');

const secureShareId = 's_' + b64u(crypto.getRandomValues(new Uint8Array(18)));
await stepUp(owner.cookie);
status(await request('/shares', {
  method: 'POST', cookie: owner.cookie,
  body: {
    id: secureShareId,
    kind: 'items',
    keyScope: 'secure',
    encTitle: b64u(enc.encode('example-not-real encrypted title')),
    items: [{ itemId, wrappedItemKey: b64u(enc.encode('example-not-real wrapped share item key')) }],
    ownerMeta: b64u(enc.encode('example-not-real encrypted owner metadata')),
    allowDownload: false,
    expiresAt: Date.now() + 2 * 3_600_000,
    oneTime: true,
    watermark: true,
  },
}), 200, 'create an expiring one-time secure document link');
const normalShares = await request('/shares', { cookie: owner.cookie });
status(normalShares, 200, 'regular share list');
assert.equal(normalShares.data.shares.some((share) => share.id === secureShareId), false, 'secure share is absent from regular share management');
const secureShares = await request('/secure-documents/shares', { cookie: owner.cookie });
status(secureShares, 200, 'secure share list');
assert.equal(secureShares.data.shares.some((share) => share.id === secureShareId), true, 'owner can manage secure shares in the Secure Vault');
const firstStatus = await request(`/public/shares/${secureShareId}`);
status(firstStatus, 200, 'secure share status');
assert.equal(firstStatus.data.secure, true);
const opened = await request(`/public/shares/${secureShareId}/open`, { method: 'POST', body: { access: null } });
status(opened, 200, 'first one-time share open');
assert.equal(opened.data.oneTime, true);
assert.equal(typeof opened.data.viewToken, 'string');
assert.equal((await request(`/public/shares/${secureShareId}`)).data.status, 'consumed', 'successful open consumes one-time link');
status(await request(`/public/shares/${secureShareId}/open`, { method: 'POST', body: { access: null } }), 410, 'one-time link blocks a second key fetch');
status(await request(`/public/shares/${secureShareId}/blob/${itemId}/orig/0`, { headers: { 'x-share-view': opened.data.viewToken } }), 200, 'first viewer token can stream the encrypted document');

const rawApiKey = await makeApiKey(owner.cookie);
const apiList = await request('/v1/items', { authorization: `Bearer ${rawApiKey}` });
status(apiList, 200, 'API key item list');
assert.equal(apiList.data.items.some((item) => item.id === itemId), false, 'API key cannot list secure documents');
status(await request(`/v1/media/${itemId}?variant=orig`, { authorization: `Bearer ${rawApiKey}` }), 404, 'API key cannot fetch secure document media');
status(await request(`/v1/items/${itemId}`, { method: 'DELETE', authorization: `Bearer ${rawApiKey}` }), 404, 'API key cannot delete a secure document');
const afterApiDelete = await request('/secure-documents', { cookie: owner.cookie });
assert.equal(afterApiDelete.data.items.some((item) => item.id === itemId), true, 'API key delete attempt leaves the secure document intact');

const noSession = await request('/secure-documents');
status(noSession, 401, 'Secure Vault document endpoints require a session cookie');

console.log('Secure document isolation integration checks passed.');

