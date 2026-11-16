import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Device sessions for the browser extension (Phase 7.0) against a local test Worker:
//   wrangler d1 migrations apply moments-test --local --env test --persist-to <fresh dir>
//   wrangler dev --env test --port 8788 --persist-to <same dir> --var SERVER_SECRET:example-not-real-server-secret
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<same dir> npm run test:api:devices
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
if (!origin || !persistDir) throw new Error('Set MOMENTS_API_TEST_ORIGIN and MOMENTS_TEST_PERSIST_DIR.');
const api = origin.replace(/\/$/, '') + '/api';
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const AUTH_KEY = 'example-not-real-device-auth-key';

async function request(path, { method = 'GET', body, cookie, bearer, headers = {} } = {}) {
  const h = new Headers({ 'x-moments': '1', ...headers });
  if (cookie) h.set('cookie', cookie);
  if (bearer) h.set('authorization', `Bearer ${bearer}`);
  if (body !== undefined) h.set('content-type', 'application/json');
  const response = await fetch(api + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null, setCookie: response.headers.get('set-cookie') };
}
const expect = (result, status, message) => assert.equal(result.status, status, `${message}: ${result.status} ${JSON.stringify(result.data)}`);

const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-devices-sql-')), 'query.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    'wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile),
  ], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}

// RFC 6238 TOTP (SHA-1, 6 digits) from a base32 seed, for the 2FA path.
function totp(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}

async function signup(label) {
  const username = `dv${label}${Date.now().toString(36)}`.slice(0, 24);
  const r = await request('/auth/signup', { method: 'POST', body: {
    username, kdfSalt: b64u(enc.encode('example-not-real-salt')), kdfIterations: 310_000,
    authKey: AUTH_KEY, wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  expect(r, 200, 'signup');
  return { username, cookie: r.cookie, id: r.data.id };
}

const owner = await signup('own');

// --- Sign-in ------------------------------------------------------------------------------------
expect(await request('/auth/device', { method: 'POST', body: { username: owner.username, authKey: 'example-not-real-wrong', deviceName: 'x' } }), 401, 'wrong password');
const signedIn = await request('/auth/device', { method: 'POST', body: { username: owner.username, authKey: AUTH_KEY, deviceName: 'Chrome on Test\u0007' } });
expect(signedIn, 200, 'device sign-in');
assert.match(signedIn.data.token, /^mdt_[A-Za-z0-9_-]{40}$/);
assert.equal(signedIn.setCookie, null, 'device sign-in never sets a cookie');
assert.equal(signedIn.data.account.wrappedVaultKey, 'example-not-real-vault-wrap', 'returns the wrapped keys the extension needs');
const token = signedIn.data.token;
const row = sql(`SELECT * FROM device_sessions WHERE id = '${signedIn.data.deviceId}'`)[0];
assert.equal(row.name, 'Chrome on Test', 'control characters are stripped from the name');
assert.ok(!JSON.stringify(row).includes(token), 'only the token hash is stored');
assert.ok(row.expires_at - Date.now() > 29 * 86_400_000, '30-day expiry');

// --- Bearer works on normal routes ---------------------------------------------------------------
expect(await request('/me', { bearer: token }), 200, 'bearer reads /me');
expect(await request('/secrets', { bearer: token }), 200, 'bearer lists secrets');
expect(await request('/me/secure-key', { bearer: token }), 200, 'bearer reads the wrapped secure key');
expect(await request('/me/verify-password', { method: 'POST', bearer: token, body: { authKey: AUTH_KEY } }), 200, 'bearer verifies the password for unlock');
expect(await request('/items', { bearer: token }), 200, 'bearer lists items');
expect(await request('/me', { bearer: 'mdt_' + 'x'.repeat(40) }), 401, 'unknown token');
expect(await request('/me', { bearer: token, headers: {} , method: 'GET' }), 200, 'still fine');

// --- …but never on admin or account-changing routes --------------------------------------------
sql(`UPDATE users SET is_admin = 1 WHERE id = '${owner.id}'`);
const refused = [
  ['GET', '/admin/users', undefined],
  ['POST', '/me/password', { authKey: AUTH_KEY }],
  ['POST', '/me/totp/enable', { authKey: AUTH_KEY }],
  ['POST', '/me/totp/disable', { authKey: AUTH_KEY, code: '000000' }],
  ['POST', '/me/reauth', { authKey: AUTH_KEY }],
  ['POST', '/me/sessions/revoke-others', {}],
  ['GET', '/me/devices', undefined],
  ['DELETE', `/me/devices/${signedIn.data.deviceId}`, undefined],
  ['GET', '/developer/keys', undefined],
  ['POST', '/developer/keys', { name: 'x' }],
  ['GET', '/webhooks', undefined],
  ['POST', '/webhooks', { url: 'https://example.com/x', events: ['item.deleted'] }],
  ['POST', '/items/purge', { ids: [] }],
  ['POST', '/me/security/events', { type: 'secure_vault_export' }],
];
for (const [method, path, body] of refused) {
  const r = await request(path, { method, body, bearer: token });
  assert.equal(r.status, 403, `${method} ${path} must refuse a device token: ${r.status} ${JSON.stringify(r.data)}`);
}
sql(`UPDATE users SET is_admin = 0 WHERE id = '${owner.id}'`);
// The cookie session still can.
expect(await request('/me/devices', { cookie: owner.cookie }), 200, 'web session lists devices');

// --- Listing and revocation ----------------------------------------------------------------------
const second = await request('/auth/device', { method: 'POST', body: { username: owner.username, authKey: AUTH_KEY, deviceName: 'Edge on Test' } });
expect(second, 200, 'second device');
let devices = (await request('/me/devices', { cookie: owner.cookie })).data.devices;
assert.deepEqual(devices.map((d) => d.name).sort(), ['Chrome on Test', 'Edge on Test']);
assert.ok(devices.every((d) => !('token' in d) && !('tokenHash' in d)));
expect(await request(`/me/devices/${second.data.deviceId}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'revoke from the website');
expect(await request('/me', { bearer: second.data.token }), 401, 'revoked token stops working at once');
expect(await request('/me/device/logout', { method: 'POST', bearer: token, body: {} }), 200, 'extension signs itself out');
expect(await request('/me', { bearer: token }), 401, 'signed-out token stops working');
const events = sql(`SELECT type FROM security_events WHERE user_id = '${owner.id}' AND type LIKE 'device_%'`).map((r) => r.type);
assert.equal(events.filter((t) => t === 'device_signed_in').length, 2);
assert.equal(events.filter((t) => t === 'device_revoked').length, 2);

// Another account can't revoke your devices.
const other = await signup('oth');
const third = await request('/auth/device', { method: 'POST', body: { username: owner.username, authKey: AUTH_KEY, deviceName: 'Third' } });
expect(await request(`/me/devices/${third.data.deviceId}`, { method: 'DELETE', cookie: other.cookie }), 404, 'other accounts cannot revoke');

// "Sign out other devices" and password changes revoke every device token.
expect(await request('/me/sessions/revoke-others', { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'sign out other devices');
expect(await request('/me', { bearer: third.data.token }), 401, 'sign out other devices revokes extensions');

// Expiry slides and expired tokens are refused.
const fourth = await request('/auth/device', { method: 'POST', body: { username: owner.username, authKey: AUTH_KEY, deviceName: 'Fourth' } });
sql(`UPDATE device_sessions SET last_used_at = ${Date.now() - 3_600_000}, expires_at = ${Date.now() + 86_400_000} WHERE id = '${fourth.data.deviceId}'`);
expect(await request('/me', { bearer: fourth.data.token }), 200, 'use');
await new Promise((r) => setTimeout(r, 400));
assert.ok(sql(`SELECT expires_at FROM device_sessions WHERE id = '${fourth.data.deviceId}'`)[0].expires_at - Date.now() > 29 * 86_400_000, 'using a token slides its expiry to 30 days');
sql(`UPDATE device_sessions SET expires_at = ${Date.now() - 1000} WHERE id = '${fourth.data.deviceId}'`);
expect(await request('/me', { bearer: fourth.data.token }), 401, 'expired token is refused');

// --- 2FA accounts need the code -------------------------------------------------------------------
const tf = await signup('tfa');
const seed = 'JBSWY3DPEHPK3PXP';
const enable = await request('/me/totp/enable', { method: 'POST', cookie: tf.cookie, body: { authKey: AUTH_KEY, seed, code: totp(seed), recoveryCodeHashes: Array.from({ length: 10 }, (_, i) => 'a'.repeat(63) + i) } });
expect(enable, 200, 'enable 2FA');
const challenge = await request('/auth/device', { method: 'POST', body: { username: tf.username, authKey: AUTH_KEY, deviceName: 'Chrome' } });
expect(challenge, 200, 'password step');
assert.equal(challenge.data.requiresTwoFactor, true);
assert.ok(!('token' in challenge.data), 'no token before the code');
expect(await request('/auth/device/2fa', { method: 'POST', body: { challengeToken: challenge.data.challengeToken, code: '000000', deviceName: 'Chrome' } }), 401, 'wrong code');
const done = await request('/auth/device/2fa', { method: 'POST', body: { challengeToken: challenge.data.challengeToken, code: totp(seed), deviceName: 'Chrome' } });
expect(done, 200, 'right code');
assert.match(done.data.token, /^mdt_/);
expect(await request('/auth/device/2fa', { method: 'POST', body: { challengeToken: challenge.data.challengeToken, code: totp(seed), deviceName: 'Chrome' } }), 401, 'a challenge works once');

console.log('Device session checks passed: sign-in (+2FA), hashed tokens, bearer on normal routes, refused on 14 admin/account routes, list, revoke, self sign-out, sign-out-others, sliding expiry, expiry.');
