import assert from 'node:assert/strict';
import { generateRecoveryCodes, hashRecoveryCode } from '../../src/services/totp.ts';
import { totpCode } from './totp.ts';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to a local Wrangler test Worker URL.');

const api = `${origin.replace(/\/$/, '')}/api`;
const username = `vaulttest${Date.now().toString(36)}${process.pid.toString(36)}`.slice(0, 24);
const authKey = 'example-not-real-auth-key-for-session-tests';
const totpSeed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const appHeaders = { 'content-type': 'application/json', 'x-moments': '1' };

const stepUps = new Map(); // Phase 6.4 step-up tokens by session cookie
async function request(path, { method = 'GET', body, cookie, authorization } = {}) {
  const headers = new Headers(appHeaders);
  if (cookie) headers.set('cookie', cookie);
  if (authorization) headers.set('authorization', authorization);
  if (cookie && stepUps.has(cookie)) headers.set('x-step-up', stepUps.get(cookie));
  const response = await fetch(`${api}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}

function assertStatus(result, expected, label) {
  assert.equal(result.response.status, expected, label);
}

const denied = await request('/me/secure-key', { authorization: 'Bearer example-not-real-api-key' });
assertStatus(denied, 401, 'API bearer credentials must not access Secure Vault session endpoints');

const signup = await request('/auth/signup', {
  method: 'POST',
  body: {
    username,
    kdfSalt: Buffer.from('example-not-real-kdf-salt').toString('base64url'),
    kdfIterations: 310_000,
    authKey,
    wrappedVaultKey: 'example-not-real-vault-wrapper',
    wrappedHashKey: 'example-not-real-hash-wrapper',
  },
});
assertStatus(signup, 200, 'test account signup');
let cookie = signup.cookie;
assert.ok(cookie, 'signup must issue a session cookie');

const emptyKey = await request('/me/secure-key', { cookie });
assertStatus(emptyKey, 200, 'signed-in session can read its Secure Vault wrapper');
assert.equal(emptyKey.data.wrappedSecureKey, null);

const createKey = await request('/me/secure-key', {
  method: 'POST', cookie,
  body: { authKey, wrappedSecureKey: 'example-not-real-secure-wrapper' },
});
assertStatus(createKey, 200, 'password-verified session can create the Secure Vault wrapper');

const omittedRewrap = await request('/me/password', {
  method: 'POST', cookie,
  body: {
    authKey,
    newAuthKey: 'example-not-real-new-auth-key',
    newKdfSalt: Buffer.from('example-not-real-new-salt').toString('base64url'),
    newKdfIterations: 310_000,
    newWrappedVaultKey: 'example-not-real-new-vault-wrapper',
  },
});
assertStatus(omittedRewrap, 400, 'password change must not omit the Secure Vault rewrap');

const recoveryCodes = generateRecoveryCodes();
const recoveryCodeHashes = await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(signup.data.id, code)));
const setupCode = await totpCode(totpSeed);
const enable = await request('/me/totp/enable', {
  method: 'POST', cookie,
  body: { authKey, seed: totpSeed, code: setupCode, recoveryCodeHashes },
});
assertStatus(enable, 200, 'valid authenticator code enables two-factor sign-in');

await request('/auth/logout', { method: 'POST', cookie });
const login = await request('/auth/login', { method: 'POST', body: { username, authKey } });
assertStatus(login, 200, 'valid password starts sign-in');
assert.equal(login.data.requiresTwoFactor, true);
assert.equal(typeof login.data.challengeToken, 'string');

const firstFactor = await request('/auth/2fa/verify', {
  method: 'POST',
  body: { challengeToken: login.data.challengeToken, code: recoveryCodes[0] },
});
assertStatus(firstFactor, 200, 'one-time recovery code completes sign-in');
cookie = firstFactor.cookie;
assert.ok(cookie, 'completed two-factor sign-in must issue a session cookie');

const security = await request('/me/security', { cookie });
assertStatus(security, 200, 'authenticated session reads security status');
assert.equal(security.data.twoFactorEnabled, true);
assert.equal(security.data.recoveryCodesRemaining, 9);

await request('/auth/logout', { method: 'POST', cookie });
const nextLogin = await request('/auth/login', { method: 'POST', body: { username, authKey } });
assertStatus(nextLogin, 200, 'password starts a second two-factor challenge');
const reusedRecovery = await request('/auth/2fa/verify', {
  method: 'POST',
  body: { challengeToken: nextLogin.data.challengeToken, code: recoveryCodes[0] },
});
assertStatus(reusedRecovery, 401, 'a recovery code cannot be used twice');

const currentCode = await totpCode(totpSeed);
const secondFactor = await request('/auth/2fa/verify', {
  method: 'POST',
  body: { challengeToken: nextLogin.data.challengeToken, code: currentCode },
});
assertStatus(secondFactor, 200, 'authenticator code completes sign-in after a rejected recovery code');
cookie = secondFactor.cookie;

async function stepUp(cookie, key = authKey, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}
const noStepUp = await request('/me/totp/disable', { method: 'POST', cookie, body: { authKey, code: await totpCode(totpSeed) } });
assertStatus(noStepUp, 403, 'disabling two-factor needs a step-up');
const noCode = await request('/me/reauth', { method: 'POST', cookie, body: { authKey } });
assertStatus(noCode, 401, 'with two-factor on, step-up needs a code');
assert.equal(noCode.data.code, 'totp_required');
await stepUp(cookie, authKey, await totpCode(totpSeed));
const disable = await request('/me/totp/disable', {
  method: 'POST', cookie,
  body: { authKey, code: await totpCode(totpSeed) },
});
assertStatus(disable, 200, 'password and current authenticator code disable two-factor sign-in');
const finalSecurity = await request('/me/security', { cookie });
assert.equal(finalSecurity.data.twoFactorEnabled, false);

const nextAuthKey = 'example-not-real-next-auth-key';
const rewrap = await request('/me/password', {
  method: 'POST', cookie,
  body: {
    authKey,
    newAuthKey: nextAuthKey,
    newKdfSalt: Buffer.from('example-not-real-next-salt').toString('base64url'),
    newKdfIterations: 310_000,
    newWrappedVaultKey: 'example-not-real-rewrapped-vault',
    newWrappedSecureKey: 'example-not-real-rewrapped-secure',
  },
});
assertStatus(rewrap, 200, 'password change atomically accepts both wrapped keys');

const oldPasswordLogin = await request('/auth/login', { method: 'POST', body: { username, authKey } });
assertStatus(oldPasswordLogin, 401, 'old password verifier stops working after password change');
const newPasswordLogin = await request('/auth/login', { method: 'POST', body: { username, authKey: nextAuthKey } });
assertStatus(newPasswordLogin, 200, 'new password can sign in on another device');
const rewrappedKey = await request('/me/secure-key', { cookie: newPasswordLogin.cookie });
assertStatus(rewrappedKey, 200, 'new session can load the rewrapped Secure Vault key');
assert.equal(rewrappedKey.data.wrappedSecureKey, 'example-not-real-rewrapped-secure');

console.log('Session-only Secure Vault access, password rewrap enforcement, and TOTP/recovery flows passed.');
