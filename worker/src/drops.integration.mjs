import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDropKeys, encryptDropTitle, importDropPrivateKey, unwrapFromDrop, wrapForDrop } from '../../src/services/drop-crypto.mjs';

// Guest upload links (Phase 6.1) against a local test Worker:
//   wrangler d1 migrations apply moments-test --local --env test --persist-to <fresh dir>
//   wrangler dev --env test --port 8788 --persist-to <same dir> --var SERVER_SECRET:example-not-real-server-secret
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<same dir> npm run test:api:drops
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
if (!origin || !persistDir) throw new Error('Set MOMENTS_API_TEST_ORIGIN and MOMENTS_TEST_PERSIST_DIR (the Worker --persist-to dir).');
const api = origin.replace(/\/$/, '') + '/api';
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const PART = 16 * 1024 * 1024;
const GUEST_NAME = 'example-not-real Guest Person';
const FILE_NAME = 'example-not-real-holiday-photo.jpg';

async function request(path, { method = 'GET', body, cookie, headers = {}, raw } = {}) {
  const h = new Headers({ 'x-moments': '1', ...headers });
  if (cookie) h.set('cookie', cookie);
  if (cookie && stepUps.has(cookie)) h.set('x-step-up', stepUps.get(cookie));
  if (body !== undefined) h.set('content-type', 'application/json');
  const response = await fetch(api + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null, bytes: Buffer.from(text, 'latin1') };
}

// Phase 6.4: dangerous actions need a step-up token from /me/reauth, sent as x-step-up.
const stepUps = new Map();
async function stepUp(cookie, key, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}

const expect = (result, status, message) => assert.equal(result.status, status, `${message}: ${result.status} ${JSON.stringify(result.data)}`);

// SQL goes through a file: on Windows the npx shim needs a shell, which would split --command text.
const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-drops-sql-')), 'query.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    'wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile),
  ], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}

async function signup(label) {
  const r = await request('/auth/signup', { method: 'POST', body: {
    username: `drop${label}${Date.now().toString(36)}`.slice(0, 24), kdfSalt: b64u(enc.encode('example-not-real-salt')), kdfIterations: 310_000,
    authKey: 'example-not-real-drop-auth-key', wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  expect(r, 200, 'signup');
  return r.cookie;
}

async function newAlbum(cookie) {
  const r = await request('/albums', { method: 'POST', cookie, body: { encMeta: 'example-not-real-album-meta', wrappedAlbumKey: 'example-not-real-album-key' } });
  expect(r, 200, 'create album');
  return r.data.id;
}

async function newDrop(cookie, albumId, extra = {}) {
  const keys = await createDropKeys();
  const r = await request('/drops', { method: 'POST', cookie, body: {
    albumId, encTitle: await encryptDropTitle(keys.titleKey, 'example-not-real album title'), publicKey: keys.publicKey,
    wrappedPrivateKey: 'exampleNotRealWrappedPrivateKey', wrappedTitleKey: 'exampleNotRealWrappedTitleKey', expiresInDays: 7, ...extra,
  } });
  expect(r, 201, 'create drop');
  return { id: r.data.id, keys };
}

/** A guest starts an upload with real link crypto; returns ids, token and the raw item key. */
async function startUpload(drop, { size = 10, parts, headers = {}, name = GUEST_NAME } = {}) {
  const itemKey = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await wrapForDrop(drop.keys.publicKey, itemKey, name);
  const r = await request(`/public/drops/${drop.id}/uploads`, { method: 'POST', headers, body: {
    kind: 'photo', encMeta: 'exampleNotRealEncryptedMeta', ephemeralPublicKey: wrapped.ephemeralPublicKey, wrappedItemKey: wrapped.wrappedItemKey,
    uploaderNameEnc: wrapped.uploaderNameEnc, size, parts: parts ?? { thumb: 1, preview: 0, orig: Math.ceil(size / PART) },
  } });
  return { ...r, itemKey, wrapped };
}
const put = (dropId, upload, variant, part, bytes, token = upload.data.uploadToken) =>
  request(`/public/drops/${dropId}/uploads/${upload.data.id}/blob/${variant}/${part}`, { method: 'PUT', raw: bytes, headers: { 'x-drop-upload': token } });
const complete = (dropId, upload, token = upload.data.uploadToken) =>
  request(`/public/drops/${dropId}/uploads/${upload.data.id}/complete`, { method: 'POST', body: {}, headers: { 'x-drop-upload': token } });

async function fullUpload(drop) {
  const up = await startUpload(drop);
  expect(up, 201, 'guest starts an upload');
  const thumb = Buffer.from('example-not-real encrypted thumb');
  expect(await put(drop.id, up, 'thumb', 0, thumb), 200, 'guest uploads the thumbnail part');
  expect(await put(drop.id, up, 'orig', 0, Buffer.alloc(10 + 28, 7)), 200, 'guest uploads the original part');
  expect(await complete(drop.id, up), 200, 'guest completes the upload');
  return { ...up, thumb };
}

const owner = await signup('owner');
const other = await signup('other');
const albumId = await newAlbum(owner);

// --- Ownership and the public surface --------------------------------------------------------
expect(await request('/drops', { method: 'POST', cookie: other, body: { albumId, expiresInDays: 7 } }), 403, 'only the album owner can create a link');
expect(await request('/drops', { method: 'POST', cookie: owner, body: { albumId, expiresInDays: 3 } }), 400, 'expiry must be 1, 7 or 30 days');
const drop = await newDrop(owner, albumId);
const status = await request(`/public/drops/${drop.id}`);
expect(status, 200, 'anyone can read the link status');
assert.deepEqual(status.data, { status: 'ok', needsPassword: false, passwordSalt: null });
const opened = await request(`/public/drops/${drop.id}/open`, { method: 'POST', body: {} });
expect(opened, 200, 'guest opens the link');
assert.deepEqual(Object.keys(opened.data).sort(), ['encTitle', 'expiresAt', 'maxBytes', 'maxFiles', 'partSize', 'requireName']);

// --- A full guest upload stays out of every listing until accepted ---------------------------
const first = await fullUpload(drop);
for (const path of ['/items', '/items/changes', '/items/processing', `/albums/${albumId}`]) {
  const r = await request(path, { cookie: owner });
  expect(r, 200, path);
  assert.ok(!JSON.stringify(r.data).includes(first.data.id), `${path} must not include a pending guest upload`);
}
expect(await request(`/items/${first.data.id}/blob/thumb/0`, { cookie: owner }), 404, 'library blob route does not serve pending uploads');

// Guests can't read anything back, and an upload token only works for its own upload.
expect(await request(`/public/drops/${drop.id}/uploads/${first.data.id}/parts`), 404, 'parts need the upload token');
expect(await request(`/drops/uploads/${first.data.id}/blob/thumb/0`), 401, 'pending blobs need the owner session');
expect(await request(`/drops/uploads/${first.data.id}/blob/thumb/0`, { cookie: other }), 404, 'other accounts cannot read pending blobs');
const second = await startUpload(drop);
expect(second, 201, 'second guest upload starts');
expect(await put(drop.id, second, 'thumb', 0, Buffer.from('x'), first.data.uploadToken), 404, 'one upload token cannot write into another upload');
expect(await put(drop.id, first, 'thumb', 0, Buffer.from('again')), 409, 'a finished upload cannot be changed');
expect(await put(drop.id, second, 'orig', 0, Buffer.alloc(10 + 29, 1)), 413, 'an original part cannot exceed the declared size');

// --- Owner review: decrypt in the browser, then accept -----------------------------------------
const pending = await request(`/drops/pending?albumId=${albumId}`, { cookie: owner });
expect(pending, 200, 'owner lists pending uploads');
assert.deepEqual(pending.data.uploads.map((u) => u.id), [first.data.id], 'only finished uploads are pending');
const recovered = await unwrapFromDrop(await importDropPrivateKey(drop.keys.privatePkcs8), drop.keys.publicKey, pending.data.uploads[0]);
assert.deepEqual(recovered.rawItemKey, first.itemKey, 'owner re-derives the guest item key');
assert.equal(recovered.uploaderName, GUEST_NAME);
const ownerThumb = await request(`/drops/uploads/${first.data.id}/blob/thumb/0`, { cookie: owner });
expect(ownerThumb, 200, 'owner reads the pending thumbnail ciphertext');
assert.equal(ownerThumb.bytes.toString(), first.thumb.toString());
expect(await request('/drops/uploads/accept', { method: 'POST', cookie: other, body: { items: [{ id: first.data.id, encMeta: 'a', wrappedKey: 'b', wrappedAlbumItemKey: 'c' }] } }), 200, 'accept by another account is a no-op');
assert.equal((await request('/items', { cookie: other })).data.items.length, 0);
const accepted = await request('/drops/uploads/accept', { method: 'POST', cookie: owner, body: { items: [{ id: first.data.id, encMeta: 'exampleNotRealOwnerMeta', wrappedKey: 'exampleNotRealVaultWrap', wrappedAlbumItemKey: 'exampleNotRealAlbumWrap', contentHash: 'exampleNotRealHash' }] } });
expect(accepted, 200, 'owner accepts');
assert.equal(accepted.data.accepted, 1);
const library = await request('/items', { cookie: owner });
const item = library.data.items.find((i) => i.id === first.data.id);
assert.ok(item && item.status === 'ready' && item.wrappedKey === 'exampleNotRealVaultWrap', 'accepted upload is a ready library item');
assert.ok(JSON.stringify((await request(`/albums/${albumId}`, { cookie: owner })).data).includes(first.data.id), 'accepted upload is in the album');
expect(await request(`/items/${first.data.id}/blob/thumb/0`, { cookie: owner }), 200, 'accepted blobs are served from the library route');
assert.equal((await request(`/drops/pending?albumId=${albumId}`, { cookie: owner })).data.uploads.length, 0);

// --- No plaintext names anywhere in the database ----------------------------------------------
const dump = JSON.stringify(sql('SELECT * FROM drop_uploads')) + JSON.stringify(sql('SELECT * FROM drops')) + JSON.stringify(sql("SELECT * FROM items WHERE id LIKE 'i_%'"));
for (const secret of [GUEST_NAME, FILE_NAME, 'example-not-real album title']) assert.ok(!dump.includes(secret), `database must not contain ${secret}`);

// --- Reject, then the cron purges it after 30 days ------------------------------------------
expect(await put(drop.id, second, 'thumb', 0, Buffer.from('t')), 200, 'second upload thumb');
expect(await put(drop.id, second, 'orig', 0, Buffer.alloc(38, 2)), 200, 'second upload orig');
expect(await complete(drop.id, second), 200, 'second upload complete');
expect(await request('/drops/uploads/reject', { method: 'POST', cookie: owner, body: { ids: [second.data.id] } }), 200, 'owner rejects');
assert.equal((await request(`/drops/pending?albumId=${albumId}`, { cookie: owner })).data.uploads.length, 0, 'rejected uploads leave the queue');
assert.equal(sql(`SELECT COUNT(*) AS n FROM blobs WHERE item_id = '${second.data.id}'`)[0].n, 2, 'rejected blobs are kept for 30 days');
sql(`UPDATE drop_uploads SET decided_at = ${Date.now() - 31 * 86_400_000} WHERE id = '${second.data.id}'`);
// /__scheduled is answered by the static-asset layer here (only /api/* runs the Worker first), so
// use Wrangler's local explorer to dispatch the cron.
const cron = await fetch(origin.replace(/\/$/, '') + '/cdn-cgi/local/explorer/api/local/scheduled?worker=moments-test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cron: '*/5 * * * *' }),
});
assert.equal((await cron.json()).result?.outcome, 'ok', 'scheduled handler ran');
assert.equal(sql(`SELECT COUNT(*) AS n FROM drop_uploads WHERE id = '${second.data.id}'`)[0].n, 0, 'cron hard-deletes old rejected uploads');
assert.equal(sql(`SELECT COUNT(*) AS n FROM blobs WHERE item_id = '${second.data.id}'`)[0].n, 0, 'and their blobs');
assert.equal(sql(`SELECT COUNT(*) AS n FROM replicas WHERE item_id = '${second.data.id}'`)[0].n, 0, 'and their replicas');

// --- Limits ---------------------------------------------------------------------------------
const single = await newDrop(owner, albumId, { maxFiles: 1 });
expect(await startUpload(single), 201, 'first file fits');
expect(await startUpload(single), 409, 'max files is enforced');
const small = await newDrop(owner, albumId, { maxBytes: 1024 * 1024 });
expect(await startUpload(small, { size: 2 * 1024 * 1024 }), 413, 'a file larger than the link allows is refused');
expect(await startUpload(small, { size: 700 * 1024 }), 201, 'first file within max bytes');
expect(await startUpload(small, { size: 700 * 1024 }), 409, 'max total bytes is enforced');
expect(await startUpload(small, { size: 10, parts: { thumb: 0, preview: 0, orig: 5 } }), 400, 'part counts must match the size');
const named = await newDrop(owner, albumId, { requireName: true });
expect(await startUpload(named, { name: null }), 400, 'a required name is enforced');

// --- Password and lockout -------------------------------------------------------------------
const locked = await newDrop(owner, albumId, { password: { salt: 'exampleNotRealSalt', accessToken: 'example-not-real-access-token' } });
assert.equal((await request(`/public/drops/${locked.id}`)).data.needsPassword, true);
expect(await request(`/public/drops/${locked.id}/open`, { method: 'POST', body: {} }), 401, 'password links need the access token');
expect(await startUpload(locked), 401, 'uploads need the access token');
expect(await request(`/public/drops/${locked.id}/open`, { method: 'POST', body: { access: 'example-not-real-access-token' } }), 200, 'the right password opens it');
for (let i = 0; i < 30; i++) await request(`/public/drops/${locked.id}/open`, { method: 'POST', body: { access: 'wrong-' + i } });
expect(await request(`/public/drops/${locked.id}/open`, { method: 'POST', body: { access: 'example-not-real-access-token' } }), 429, 'after 30 wrong passwords the link locks');

// --- Revoke and expiry ----------------------------------------------------------------------
const revoked = await newDrop(owner, albumId);
const inFlight = await startUpload(revoked);
expect(inFlight, 201, 'upload started before revoke');
expect(await request(`/drops/${revoked.id}/revoke`, { method: 'POST', cookie: other }), 404, 'other accounts cannot revoke');
expect(await request(`/drops/${revoked.id}/revoke`, { method: 'POST', cookie: owner }), 200, 'owner revokes');
assert.equal((await request(`/public/drops/${revoked.id}`)).data.status, 'revoked');
expect(await startUpload(revoked), 410, 'revoked links refuse new uploads');
expect(await put(revoked.id, inFlight, 'thumb', 0, Buffer.from('late')), 410, 'revoked links refuse parts immediately');
const expiring = await newDrop(owner, albumId);
sql(`UPDATE drops SET expires_at = ${Date.now() - 1000} WHERE id = '${expiring.id}'`);
assert.equal((await request(`/public/drops/${expiring.id}`)).data.status, 'expired');
expect(await startUpload(expiring), 410, 'expired links refuse uploads');

// --- Deleting the album purges its pending uploads --------------------------------------------
const doomedAlbum = await newAlbum(owner);
const doomedDrop = await newDrop(owner, doomedAlbum);
const doomed = await fullUpload(doomedDrop);
expect(await request(`/albums/${doomedAlbum}`, { method: 'DELETE', cookie: owner }), 403, 'deleting an album needs a step-up');
await stepUp(owner, 'example-not-real-drop-auth-key');
expect(await request(`/albums/${doomedAlbum}`, { method: 'DELETE', cookie: owner }), 200, 'delete album');
assert.equal(sql(`SELECT COUNT(*) AS n FROM blobs WHERE item_id = '${doomed.data.id}'`)[0].n, 0, 'album delete purges pending guest blobs');
assert.equal(sql(`SELECT COUNT(*) AS n FROM drops WHERE id = '${doomedDrop.id}'`)[0].n, 0, 'and its links');
assert.ok(sql(`SELECT COUNT(*) AS n FROM purge_queue WHERE item_id = '${doomed.data.id}'`)[0].n >= 1, 'stored copies are queued for deletion');

console.log('Guest upload link checks passed: isolation, owner-only review, accept, reject + cron purge, limits, password lockout, revoke, expiry, album cleanup.');
