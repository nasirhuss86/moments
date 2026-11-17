// Phase 7.5 end-to-end: fingerprint/face unlock (WebAuthn PRF) with Chrome's virtual authenticator.
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/prf.e2e.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { createSecretEnvelope } from '../../src/services/secrets.ts';
import { launch, typeInto } from './cdp.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

const username = `prf${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const { cookie } = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const id0 = `s_${b64u(randomBytes(12))}`;
await call('/secrets', { cookie, body: { id: id0, ...(await createSecretEnvelope(id0, { type: 'login', name: 'Example Bank', folder: '', tags: [], favorite: false, notes: '', usernames: ['jane@example.com'], password: 'example-not-real-pw', urls: [{ url: 'https://bank.example.com', matchRule: 'domain' }], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] }, await importAes(secureRaw, false))) } });

const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  let popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Example Bank')`, 'unlocked', 60_000);
  const bg = (msg) => popup.eval(`chrome.runtime.sendMessage(${JSON.stringify({ v: 1, ...msg })})`);
  const status = async () => (await bg({ type: 'state.get' })).state.status;

  // The option shows only when the browser reports a platform authenticator (Windows Hello / Touch ID).
  const platform = await popup.eval(`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await popup.eval(`document.body.textContent`)).includes('Fingerprint or face unlock'), platform, `shown exactly when available (available: ${platform})`);

  // 0. With a platform authenticator, the lock screen offers fingerprint setup; unlocking with the
  //    switch on opens the setup window (it needs the unlocked keys).
  await browser.send('WebAuthn.enable', {}, popup.sessionId);
  await browser.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } }, popup.sessionId);
  await bg({ type: 'vault.lock' });
  await popup.navigate(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`document.body.textContent.includes('Use fingerprint or face next time')`, 'setup offer on the lock screen');
  await popup.eval(`document.querySelector('[role=switch][aria-label="Use fingerprint or face next time"]').click(), true`);
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await browser.waitForTarget((t) => t.url.includes('unlock.html?mode=setup'), 'setup window opened after a password unlock');
  // The popup closes itself so the system dialog can take focus; reopen it.
  await new Promise((r) => setTimeout(r, 300));
  popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await browser.send('WebAuthn.enable', {}, popup.sessionId);
  await browser.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } }, popup.sessionId);
  assert.equal(await status(), 'unlocked');

  const page = await browser.open(`chrome-extension://${id}/unlock.html?mode=setup`);
  await browser.send('WebAuthn.enable', {}, page.sessionId);
  const addAuthenticator = async (hasPrf) => (await browser.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf, automaticPresenceSimulation: true } }, page.sessionId)).authenticatorId;
  const clickMain = async () => {
    await page.waitFor(`!!document.querySelector('button') && !document.querySelector('button').disabled`, 'button ready');
    await page.eval(`document.querySelector('button').click(), true`);
  };

  // 1. A platform authenticator without PRF: setup is refused and nothing is stored.
  let auth = await addAuthenticator(false);
  await clickMain();
  await page.waitFor(`!!document.querySelector('[role=alert]')`, 'no-PRF error');
  assert.match(await page.eval(`document.querySelector('[role=alert]').textContent`), /PRF|password/i);
  assert.equal(await popup.eval(`chrome.storage.local.get('prf').then((s) => 'prf' in s)`), false, 'nothing stored without PRF');
  await browser.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: auth }, page.sessionId);

  // 2. With PRF: setup wraps the keys; only the wrapped blob is stored.
  auth = await addAuthenticator(true);
  await page.navigate(`chrome-extension://${id}/unlock.html?mode=setup`);
  await clickMain();
  await page.waitFor(`document.body.textContent.includes('ready')`, 'setup done', 30_000);
  const blob = await popup.eval(`chrome.storage.local.get('prf').then((s) => JSON.stringify(s.prf))`);
  const session = JSON.parse(await popup.eval(`chrome.storage.session.get('keys').then((s) => JSON.stringify(s.keys))`));
  for (const k of [session.vault, session.hash, session.secure]) assert.ok(!blob.includes(k), 'raw keys never stored in storage.local');
  assert.ok(JSON.parse(blob).wrapped.length > 100, 'wrapped keys are stored');

  // 3. Lock, then unlock with the authenticator only. The lock screen now offers it.
  await bg({ type: 'vault.lock' });
  assert.equal(await status(), 'locked');
  await popup.navigate(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`document.body.textContent.includes('Unlock with fingerprint or face')`, 'fingerprint button on the lock screen');
  await page.navigate(`chrome-extension://${id}/unlock.html?mode=unlock`);
  await clickMain();
  await page.waitFor(`document.body.textContent.includes('Unlocked')`, 'unlocked with PRF', 30_000);
  assert.equal(await status(), 'unlocked');
  const list = await bg({ type: 'entries.list' });
  assert.deepEqual(list.entries.map((e) => e.name), ['Example Bank'], 'the vault decrypts with the PRF-unwrapped keys');

  // 4. A different authenticator (no matching credential) can't unlock.
  await bg({ type: 'vault.lock' });
  await browser.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: auth }, page.sessionId);
  auth = await addAuthenticator(true);
  await page.navigate(`chrome-extension://${id}/unlock.html?mode=unlock`);
  await clickMain();
  await page.waitFor(`!!document.querySelector('[role=alert]')`, 'refused');
  assert.equal(await status(), 'locked', 'still locked');
  // A forged PRF output sent straight to the background is refused too.
  const forged = await bg({ type: 'prf.unlock', output: b64u(randomBytes(32)) });
  assert.equal(forged.ok, false, 'a wrong PRF output cannot unwrap the keys');

  // 5. Revoking the device (as a password change does) makes the old blob useless; it's deleted.
  const devices = (await call('/me/devices', { method: 'GET', cookie })).data.devices;
  await call(`/me/devices/${devices[0].id}`, { method: 'DELETE', cookie });
  const afterRevoke = await bg({ type: 'prf.unlock', output: b64u(randomBytes(32)) });
  assert.equal(afterRevoke.ok, false);
  assert.match(afterRevoke.error, /signed out/i);
  assert.equal(await status(), 'signedOut');
  assert.equal(await popup.eval(`chrome.storage.local.get('prf').then((s) => 'prf' in s)`), false, 'the PRF blob is deleted with the device');

  console.log('Extension PRF E2E passed: option shown only with a platform authenticator, lock screen offers setup then the fingerprint button, refused without PRF, setup stores only wrapped keys, unlock with PRF, other authenticator and forged output refused, revocation deletes the blob.');
} finally {
  await browser.close();
}
