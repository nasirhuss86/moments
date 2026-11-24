// Signing the extension in from the Moments website (no username/password in the extension).
//   wrangler dev --env test --port 8788 ... (see foundation.e2e.mjs)
//   VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/connect.e2e.mjs
// Signs in on the "website" in a normal tab, checks the extension connects by itself (locked, no keys),
// unlocks with the password, signs out (auto-connect then stays off), uses "Continue as", and checks
// that other sites and device tokens can't mint a session.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { startFixtures } from './fixtures.mjs';
import { launch, typeInto } from './cdp.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN?.replace(/\/$/, '');
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to the local test Worker (and build the extension for it).');
const api = origin + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

async function call(path, { method = 'POST', body, bearer } = {}) {
  const headers = { 'x-moments': '1', 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) };
  const res = await fetch(api + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}

// An account with the web app's key layout.
const username = `link${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const ITER = 310_000;
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, ITER);
const vaultRaw = randomBytes(32);
const signup = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: ITER, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), await importAes(vaultRaw)) } });
assert.equal(signup.status, 200, JSON.stringify(signup.data));

const fixtures = await startFixtures(7131, 7132);
const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  const popupUrl = `chrome-extension://${id}/popup.html`;
  const local = (p) => p.eval(`chrome.storage.local.get().then((s) => JSON.stringify(s))`);

  // Not signed in anywhere: the popup shows the normal sign-in form (with the "Open it" hint).
  let popup = await browser.open(popupUrl);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  assert.ok((await popup.eval('document.body.textContent')).includes('Already signed in on the Moments website'));

  // Sign in on the website (a tab on the Moments origin), like the web app does.
  const site = await browser.open(`${origin}/api/health`);
  await site.waitFor(`document.readyState === 'complete'`, 'site tab');
  const login = await site.eval(`fetch('/api/auth/login', { method: 'POST', headers: { 'x-moments': '1', 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ username, authKey })}) }).then((r) => r.status)`);
  assert.equal(login, 200, 'website sign-in');

  // Any later page load on the website connects the extension by itself: locked, token only, no keys.
  await site.navigate(`${origin}/api/health?after-sign-in`);
  await popup.waitFor(`chrome.storage.local.get('device').then((s) => !!s.device)`, 'auto-connect after a website page load');
  const stored = await local(popup);
  assert.match(stored, /"token":"mdt_/, 'device token stored');
  assert.equal(await popup.eval(`chrome.storage.session.get('keys').then((s) => !!s.keys)`), false, 'no keys handed over');

  popup = await browser.open(popupUrl);
  await popup.waitFor(`document.body.textContent.includes('Connected from the Moments website as @${username}')`, 'locked screen says where it came from');
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  // Fingerprint setup is offered by default after a connect; switch it off here (it opens its own window).
  await popup.eval(`(() => { const s = document.querySelector('[aria-label="Use fingerprint or face next time"]'); if (s?.getAttribute('aria-checked') === 'true') s.click(); return true; })()`);
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`!!document.querySelector('[role="tablist"]')`, 'unlocked with the password', 60_000);
  assert.ok(!(await local(popup)).includes('linkedFromWeb'), 'the note goes after the first unlock');

  // The device shows up like any other (named after the browser).
  const devices = await site.eval(`fetch('/api/me/devices').then((r) => r.json())`);
  assert.ok(JSON.stringify(devices).includes('Chrome on'), `device listed: ${JSON.stringify(devices).slice(0, 200)}`);

  // Sign out of the extension: it must not reconnect by itself, but offers "Continue as".
  await popup.eval(`document.querySelector('[aria-label="Sign out of this browser"]').click(), true`);
  await popup.waitFor(`document.body.textContent.includes('Continue as @${username}')`, '"Continue as" after sign-out');
  await site.navigate(`${origin}/api/health?again`);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await popup.eval(`chrome.storage.local.get('device').then((s) => !!s.device)`), false, 'no auto-connect after a sign-out');
  await popup.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Continue as')).click(), true`);
  await popup.waitFor(`document.body.textContent.includes('Connected from the Moments website')`, 'connected via "Continue as"');
  const token = JSON.parse(await local(popup)).device.token;

  // Other sites can't mint one with the website's cookie (no CORS), and a device token can't mint more.
  const other = await browser.open(`${fixtures.A}/login.html`);
  await other.waitFor(`document.readyState === 'complete'`, 'other site');
  const cross = await other.eval(`fetch(${JSON.stringify(api + '/me/device/link')}, { method: 'POST', credentials: 'include', headers: { 'x-moments': '1', 'content-type': 'application/json' }, body: '{}' }).then((r) => 'status ' + r.status, () => 'blocked')`);
  assert.equal(cross, 'blocked', 'cross-site request blocked');
  const simple = await other.eval(`fetch(${JSON.stringify(api + '/me/device/link')}, { method: 'POST', credentials: 'include', mode: 'no-cors', body: '{}' }).then(() => 'sent', () => 'blocked')`);
  assert.ok(simple === 'sent' || simple === 'blocked');
  const fromDevice = await call('/me/device/link', { bearer: token, body: {} });
  assert.equal(fromDevice.status, 403, 'device token refused');
  const active = await site.eval(`fetch('/api/me/devices').then((r) => r.json()).then((d) => d.devices.length)`);
  assert.equal(active, 1, 'only the current extension session is active (the signed-out one was revoked; nothing else minted)');

  console.log('connect e2e: all checks passed');
} finally {
  await browser.close();
  fixtures.close?.();
}
