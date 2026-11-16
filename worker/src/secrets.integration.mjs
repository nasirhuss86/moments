import assert from 'node:assert/strict';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to a local Wrangler test Worker URL.');
const api = `${origin.replace(/\/$/, '')}/api`;
const appHeaders = { 'content-type': 'application/json', 'x-moments': '1' };
const authKey = 'example-not-real-auth-key-for-secrets-test';
const makeUser = () => `secretstest${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.slice(0, 24);
const stepUps = new Map(); // Phase 6.4 step-up tokens by session cookie
async function request(path, { method = 'GET', body, cookie, authorization } = {}) {
  const headers = new Headers(appHeaders);
  if (cookie) headers.set('cookie', cookie);
  if (authorization) headers.set('authorization', authorization);
  if (cookie && stepUps.has(cookie)) headers.set('x-step-up', stepUps.get(cookie));
  const response = await fetch(`${api}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}
function status(result, expected, message) { assert.equal(result.response.status, expected, message); }
async function signup() {
  const response = await request('/auth/signup', { method: 'POST', body: {
    username: makeUser(), kdfSalt: Buffer.from('example-not-real-salt').toString('base64url'),
    kdfIterations: 310_000, authKey, wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  status(response, 200, 'test account signup');
  assert.ok(response.cookie, 'signup creates a session cookie');
  return { cookie: response.cookie, id: response.data.id };
}
const owner = await signup();
const other = await signup();
async function stepUp(cookie, key = authKey, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}
assert.equal((await request('/me/security/events', { method: 'POST', cookie: owner.cookie, body: { type: 'secure_vault_export' } })).response.status, 403, 'export needs a step-up');
await stepUp(owner.cookie);
const auditWrite = await request('/me/security/events', { method: 'POST', cookie: owner.cookie, body: { type: 'secure_vault_export' } });
status(auditWrite, 200, 'session can record an allowlisted export event');
const auditRead = await request('/me/security/events', { cookie: owner.cookie });
status(auditRead, 200, 'owner can read security events');
assert.equal(auditRead.data.events.some((event) => event.type === 'secure_vault_export'), true);
const otherAudit = await request('/me/security/events', { cookie: other.cookie });
assert.equal(otherAudit.data.events.some((event) => event.type === 'secure_vault_export'), false);
status(await request('/me/security/events', { method: 'POST', cookie: owner.cookie, body: { type: 'sign_in' } }), 400, 'clients cannot forge server-owned sign-in events');
const id = 's_' + crypto.randomUUID();
const oversizedId = 's_' + crypto.randomUUID();
const ciphertext1 = Buffer.from('example-not-real-ciphertext-one').toString('base64url');
const ciphertext2 = Buffer.from('example-not-real-ciphertext-two').toString('base64url');
const ciphertext3 = Buffer.from('example-not-real-ciphertext-three').toString('base64url');
const wrapped = Buffer.from('example-not-real-wrapped-key').toString('base64url');

status(await request('/secrets', { authorization: 'Bearer example-not-real-api-key' }), 401, 'API keys cannot access Secure Vault entries');
const created = await request('/secrets', { method: 'POST', cookie: owner.cookie, body: { id, encData: ciphertext1, wrappedKey: wrapped } });
status(created, 201, 'session can create an encrypted secret');
assert.equal(created.data.secret.encData === ciphertext1 && created.data.secret.revision === 1, true);
assert.equal(JSON.stringify(created.data).includes('example-not-real-password'), false);

const list = await request('/secrets', { cookie: owner.cookie });
status(list, 200, 'owner can list encrypted entries');
assert.equal(list.data.secrets.some((row) => row.id === id), true);
status(await request(`/secrets/${id}`, { cookie: other.cookie }), 404, 'another account cannot read the entry');

const updated = await request(`/secrets/${id}`, { method: 'PATCH', cookie: owner.cookie, body: { revision: 1, encData: ciphertext2, wrappedKey: wrapped } });
status(updated, 200, 'owner can update at the current revision');
assert.equal(updated.data.secret.revision, 2);
const versions = await request(`/secrets/${id}/versions`, { cookie: owner.cookie });
status(versions, 200, 'owner can fetch encrypted history');
assert.equal(versions.data.versions.some((row) => row.revision === 1 && row.encData === ciphertext1), true);

const contenders = await Promise.all([
  request(`/secrets/${id}`, { method: 'PATCH', cookie: owner.cookie, body: { revision: 2, encData: ciphertext3, wrappedKey: wrapped } }),
  request(`/secrets/${id}`, { method: 'PATCH', cookie: owner.cookie, body: { revision: 2, encData: ciphertext1, wrappedKey: wrapped } }),
]);
assert.equal(contenders.filter((r) => r.response.status === 200).length === 1 && contenders.filter((r) => r.response.status === 409).length === 1, true);
const latest = await request(`/secrets/${id}`, { cookie: owner.cookie });
status(latest, 200, 'owner can fetch current ciphertext');
assert.equal(latest.data.secret.revision, 3);
const stale = await request(`/secrets/${id}`, { method: 'PATCH', cookie: owner.cookie, body: { revision: 1, encData: ciphertext1, wrappedKey: wrapped } });
status(stale, 409, 'stale edit receives conflict');
assert.equal(stale.data.current.revision, 3);

const deleted = await request(`/secrets/${id}`, { method: 'DELETE', cookie: owner.cookie, body: { revision: 3 } });
status(deleted, 200, 'owner can move entry to trash');
assert.equal(Boolean(deleted.data.secret.deletedAt), true);
assert.equal((await request('/secrets', { cookie: owner.cookie })).data.secrets.some((row) => row.id === id), false);
assert.equal((await request('/secrets?trash=1', { cookie: owner.cookie })).data.secrets.some((row) => row.id === id), true);
status(await request(`/secrets/${id}/restore`, { method: 'POST', cookie: other.cookie, body: { revision: 4 } }), 404, 'another account cannot restore the entry');
const restored = await request(`/secrets/${id}/restore`, { method: 'POST', cookie: owner.cookie, body: { revision: 4 } });
status(restored, 200, 'owner can restore an entry within the trash window');
assert.equal(restored.data.secret.revision, 5);

const oversize = await request('/secrets', { method: 'POST', cookie: owner.cookie, body: { id: oversizedId, encData: 'A'.repeat(90_000), wrappedKey: wrapped } });
status(oversize, 413, 'ciphertext has a strict size limit');
console.log('Secure secret API integration checks passed.');