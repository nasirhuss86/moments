import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Step-up re-auth (Phase 6.4) against a local test Worker:
//   wrangler d1 migrations apply moments-test --local --env test --persist-to <fresh dir>
//   wrangler dev --env test --port 8788 --persist-to <same dir> --var SERVER_SECRET:example-not-real-server-secret
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<same dir> npm run test:api:stepup
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
if (!origin || !persistDir) throw new Error('Set MOMENTS_API_TEST_ORIGIN and MOMENTS_TEST_PERSIST_DIR.');
const api = origin.replace(/\/$/, '') + '/api';
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const AUTH_KEY = 'example-not-real-stepup-auth-key';

async function request(path, { method = 'GET', body, cookie, stepUp } = {}) {
  const h = new Headers({ 'x-moments': '1' });
  if (cookie) h.set('cookie', cookie);
  if (stepUp) h.set('x-step-up', stepUp);
  if (body !== undefined) h.set('content-type', 'application/json');
  const response = await fetch(api + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}
const expect = (result, status, message) => assert.equal(result.status, status, `${message}: ${result.status} ${JSON.stringify(result.data)}`);

const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-stepup-sql-')), 'query.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    'wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile),
  ], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}

async function signup(label) {
  const username = `su${label}${Date.now().toString(36)}`.slice(0, 24);
  const r = await request('/auth/signup', { method: 'POST', body: {
    username, kdfSalt: b64u(enc.encode('example-not-real-salt')), kdfIterations: 310_000,
    authKey: AUTH_KEY, wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  expect(r, 200, 'signup');
  return { username, cookie: r.cookie, id: (await request('/me', { cookie: r.cookie })).data.id };
}
const reauth = async (cookie, authKey = AUTH_KEY) => request('/me/reauth', { method: 'POST', cookie, body: { authKey } });
async function token(cookie) {
  const r = await reauth(cookie);
  expect(r, 200, 'reauth');
  assert.match(r.data.token, /^[0-9a-f]{64}$/);
  assert.ok(r.data.expiresAt - Date.now() > 4 * 60_000 && r.data.expiresAt - Date.now() <= 5 * 60_000, 'tokens last 5 minutes');
  return r.data.token;
}

const owner = await signup('own');
const other = await signup('oth');
const t = Date.now();

// Fixtures the protected endpoints act on.
const newAlbum = async () => (await request('/albums', { method: 'POST', cookie: owner.cookie, body: { encMeta: 'x', wrappedAlbumKey: 'x' } })).data.id;
sql(`INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, parts, status, key_scope, created_at, updated_at)
     VALUES ('i_susecure${t}', '${owner.id}', 'file', 'x', 'x', 1, '{"thumb":0,"preview":0,"orig":0}', 'ready', 'secure', ${t}, ${t});
     INSERT INTO cloud_connections (id, owner_id, provider, label_enc, token_enc, scopes, status, created_at, updated_at)
     VALUES ('cc_su${t}', '${owner.id}', 'dropbox', 'x', 'x', '[]', 'connected', ${t}, ${t});`);
const rawKey = 'mom_live_' + b64u(crypto.getRandomValues(new Uint8Array(24)));
const keyHash = Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode(rawKey))).toString('hex');

/**
 * Every protected endpoint. `ok` is the status once the step-up gate is passed; null means the request
 * goes on to fail for an unrelated reason (missing provider config, fake fixture), which still proves
 * the gate let it through.
 */
const protectedCalls = [
  { name: 'empty Trash / permanently delete', ok: 200, call: (s) => request('/items/purge', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { ids: [] } }) },
  { name: 'delete an album', ok: 200, fresh: true, call: async (s, album) => request(`/albums/${album}`, { method: 'DELETE', cookie: owner.cookie, stepUp: s }) },
  { name: 'create an API key', ok: 200, call: (s) => request('/developer/keys', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { name: 'example', permissions: 'read', vaultKeyEnc: b64u(new Uint8Array(60)), keyHash, keyPrefix: rawKey.slice(0, 14) } }) },
  { name: 'create a webhook', ok: 201, call: (s) => request('/webhooks', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { url: 'https://example.com/hook', events: ['item.deleted'] } }) },
  { name: 'disable 2FA', ok: 409, call: (s) => request('/me/totp/disable', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { authKey: AUTH_KEY, code: '000000' } }) },
  { name: 'export the Secure Vault', ok: 200, call: (s) => request('/me/security/events', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { type: 'secure_vault_export' } }) },
  { name: 'share a Secure Vault document', ok: null, call: (s) => request('/shares', { method: 'POST', cookie: owner.cookie, stepUp: s, body: { id: 's_' + b64u(crypto.getRandomValues(new Uint8Array(15))), kind: 'items', keyScope: 'secure', encTitle: 'x', items: [], ownerMeta: 'x', allowDownload: false } }) },
  { name: 'purge a Secure Vault document', ok: 200, call: (s) => request(`/secure-documents/i_susecure${t}?purge=1`, { method: 'DELETE', cookie: owner.cookie, stepUp: s }) },
  { name: 'connect a cloud account', ok: null, call: (s) => request('/cloud/dropbox/connect', { method: 'POST', cookie: owner.cookie, stepUp: s, body: {} }) },
  { name: 'disconnect a cloud account', ok: null, call: (s) => request(`/cloud/connections/cc_su${t}`, { method: 'DELETE', cookie: owner.cookie, stepUp: s }) },
];

// --- Without a token, with junk, with an expired one, another session's or another user's --------
const expired = await token(owner.cookie);
sql(`UPDATE step_up_tokens SET expires_at = ${Date.now() - 1000} WHERE user_id = '${owner.id}'`);
const secondSession = (await request('/auth/login', { method: 'POST', body: { username: owner.username, authKey: AUTH_KEY } })).cookie;
assert.ok(secondSession && secondSession !== owner.cookie);
const otherSessionToken = await token(secondSession);
const otherUserToken = await token(other.cookie);
const album = await newAlbum();
for (const p of protectedCalls) {
  for (const [label, s] of [['no token', undefined], ['a malformed token', 'nope'], ['an expired token', expired], ['a token from another session', otherSessionToken], ['another user’s token', otherUserToken]]) {
    const r = await p.call(s, album);
    expect(r, 403, `${p.name} with ${label}`);
    assert.equal(r.data.code, 'step_up_required', `${p.name} with ${label} asks for a step-up`);
  }
}
assert.equal(sql(`SELECT COUNT(*) AS n FROM albums WHERE id = '${album}'`)[0].n, 1, 'nothing happened without a valid token');
assert.equal(sql(`SELECT COUNT(*) AS n FROM items WHERE id = 'i_susecure${t}'`)[0].n, 1);

// --- One valid token covers every action for 5 minutes ----------------------------------------
const valid = await token(owner.cookie);
for (const p of protectedCalls) {
  const r = await p.call(valid, p.fresh ? await newAlbum() : album);
  if (p.ok === null) assert.notEqual(r.status, 403, `${p.name} passes the gate: ${JSON.stringify(r.data)}`);
  else expect(r, p.ok, `${p.name} with a valid token`);
}
assert.equal(sql(`SELECT COUNT(*) AS n FROM items WHERE id = 'i_susecure${t}'`)[0].n, 0, 'the secure document was purged');
const uses = sql(`SELECT COUNT(*) AS n FROM security_events WHERE user_id = '${owner.id}' AND type = 'step_up_used'`)[0].n;
assert.ok(uses >= protectedCalls.length, `each use is logged (${uses})`);
assert.ok(sql(`SELECT COUNT(*) AS n FROM security_events WHERE user_id = '${owner.id}' AND type = 'step_up_granted'`)[0].n >= 3, 'grants are logged');
assert.ok(!JSON.stringify(sql(`SELECT * FROM step_up_tokens WHERE user_id = '${owner.id}'`)).includes(valid), 'tokens are stored hashed');

// The token stops working after sign-out (its session is gone).
expect(await request('/auth/logout', { method: 'POST', cookie: secondSession }), 200, 'sign out the second session');
expect(await request('/items/purge', { method: 'POST', cookie: secondSession, stepUp: otherSessionToken, body: { ids: [] } }), 401, 'signed-out session is refused');

// --- Wrong passwords are counted and locked out --------------------------------------------------
const victim = await signup('lck');
for (let i = 0; i < 10; i++) expect(await reauth(victim.cookie, 'example-not-real-wrong-key-' + i), 401, `wrong password ${i + 1}`);
expect(await reauth(victim.cookie), 429, 'after 10 wrong passwords in 15 minutes step-up locks');
assert.equal(sql(`SELECT COUNT(*) AS n FROM security_events WHERE user_id = '${victim.id}' AND type = 'step_up_failed'`)[0].n, 10);

console.log(`Step-up checks passed: ${protectedCalls.length} protected endpoints refuse missing, malformed, expired, cross-session and cross-user tokens; one token covers them all; uses are logged; tokens are hashed and die with the session; wrong passwords lock out.`);
