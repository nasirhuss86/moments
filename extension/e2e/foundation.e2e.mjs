// Phase 7.0 end-to-end: the built extension in real Chrome against a local test Worker.
//   npm run test:api (or wrangler dev --env test --port 8788 ... --var SERVER_SECRET:...)
//   VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/foundation.e2e.mjs
// Creates a throwaway account with real client-side crypto, signs the extension in, lists the vault,
// locks/unlocks, survives a service-worker restart, and checks that no key material reaches storage.local.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { createSecretEnvelope } from '../../src/services/secrets.ts';
import { launch, typeInto } from './cdp.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to the local test Worker (and build the extension for it).');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

// --- A real account: same key layout as the web app's sign-up ---------------------------------------
const username = `ext${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const ITER = 310_000;
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, ITER);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const signup = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: ITER, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const cookie = signup.cookie;
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const secureKey = await importAes(secureRaw, false);
const entryId = `s_${b64u(randomBytes(12))}`;
const envelope = await createSecretEnvelope(entryId, {
  type: 'login', name: 'Example Bank', folder: '', tags: [], favorite: false, notes: '',
  usernames: ['jane.doe@example.com'], password: 'example-not-real-entry-password', urls: [{ url: 'https://bank.example.com', matchRule: 'domain' }],
  totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [],
}, secureKey);
await call('/secrets', { cookie, body: { id: entryId, ...envelope } });

// --- The extension ----------------------------------------------------------------------------------
const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  const popupUrl = `chrome-extension://${id}/popup.html`;
  let popup = await browser.open(popupUrl);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');

  // Sign in.
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Example Bank')`, 'vault entries after sign-in', 60_000);
  const listed = await popup.eval(`document.querySelector('main').textContent`);
  assert.ok(listed.includes('ja•••@example.com'), 'usernames are masked in the list');
  assert.ok(!listed.includes('example-not-real-entry-password'), 'no password in the popup');

  // Storage: the token is in local; keys only in session (memory); no plaintext anywhere.
  const local = await popup.eval(`chrome.storage.local.get().then((s) => JSON.stringify(s))`);
  assert.match(local, /"token":"mdt_/, 'device token kept in storage.local');
  assert.ok(!/"keys"|secure|example-not-real-entry-password|Example Bank/.test(local.replace(/wrapped\w+/g, '')), `storage.local holds no keys or entries: ${local.slice(0, 200)}`);
  const session = await popup.eval(`chrome.storage.session.get().then((s) => Object.keys(s).sort().join(','))`);
  assert.ok(session.includes('keys'), 'keys are in storage.session');
  const sessionText = await popup.eval(`chrome.storage.session.get().then((s) => JSON.stringify(s))`);
  assert.ok(!sessionText.includes('example-not-real-entry-password') && !sessionText.includes(password), 'no passwords in storage.session');

  // Glass settings follow the account: a change in the popup reaches the account's preferences
  // (other preferences untouched), and a newer account copy (from the website) reaches the extension.
  const liquid = { classic: false, refraction: 70, frost: 1.5, tint: 'white', tintStrength: 14, dispersion: true, shine: true, depth: true };
  await call('/me/preferences', { method: 'PUT', cookie, body: { preferences: { appearance: { theme: 'dark', galleryLayout: 'studio' } }, updatedAt: Date.now() - 60_000 } });
  await popup.eval(`chrome.storage.local.set({ glass: ${JSON.stringify(liquid)} }).then(() => true)`);
  let account;
  for (let i = 0; i < 40; i++) {
    account = (await call('/me/preferences', { method: 'GET', cookie })).data;
    if (account?.preferences?.appearance?.glass?.refraction === 70) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.deepEqual(account.preferences.appearance.glass, liquid, 'popup glass change saved to the account');
  assert.equal(account.preferences.appearance.theme, 'dark', 'other preferences kept');
  const tinted = { ...liquid, refraction: 60, frost: 4, tint: 'brand', tintStrength: 22 };
  await call('/me/preferences', { method: 'PUT', cookie, body: { preferences: { ...account.preferences, appearance: { ...account.preferences.appearance, glass: tinted } }, updatedAt: Date.now() + 1000 } });

  // Service-worker restart: keys come back from storage.session; still unlocked.
  const sw = (await browser.targets()).find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${id}/`));
  assert.ok(sw, 'service worker running');
  await browser.send('Target.closeTarget', { targetId: sw.targetId });
  await popup.close();
  popup = await browser.open(popupUrl);
  await popup.waitFor(`document.body.textContent.includes('Example Bank')`, 'still unlocked after a worker restart', 30_000);
  await popup.waitFor(`chrome.storage.local.get('glass').then((s) => s.glass?.tint === 'brand' && s.glass.refraction === 60)`, 'account glass adopted by the extension');
  assert.equal(await popup.eval(`document.documentElement.classList.contains('lg')`), true, 'popup switched to the account look');

  // Lock, wrong password, unlock.
  await popup.eval(`document.querySelector('button[aria-label="Lock"]').click(), true`);
  await popup.waitFor(`document.body.textContent.includes('Locked')`, 'locked screen');
  assert.equal(await popup.eval(`chrome.storage.session.get().then((s) => 'keys' in s)`), false, 'locking wipes storage.session');
  await popup.eval(typeInto('input[aria-label="Password"]', 'example-not-real-wrong'));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`!!document.querySelector('[role="alert"]')`, 'wrong password error', 60_000);
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Example Bank')`, 'unlocked again', 60_000);

  // Revoked from the website: the extension notices on the next unlock.
  const devices = (await call('/me/devices', { method: 'GET', cookie })).data.devices;
  assert.equal(devices.length, 1);
  assert.match(devices[0].name, /on /, 'device named after the browser');
  await popup.eval(`document.querySelector('button[aria-label="Lock"]').click(), true`);
  await popup.waitFor(`document.body.textContent.includes('Locked')`, 'locked');
  await call(`/me/devices/${devices[0].id}`, { method: 'DELETE', cookie });
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'back to sign-in after revocation', 60_000);
  assert.equal(await popup.eval(`chrome.storage.local.get().then((s) => 'device' in s)`), false, 'revoked device is forgotten');

  console.log('Extension foundation E2E passed: sign-in, masked list, storage rules, glass follows the account, worker restart, lock/unlock, revocation.');
} finally {
  await browser.close();
}
