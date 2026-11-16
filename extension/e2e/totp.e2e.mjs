// Phase 7.2 end-to-end: the built-in authenticator in real Chrome.
//   wrangler dev --env test --port 8788 ... (local test Worker)
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/totp.e2e.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import QRCode from 'qrcode';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { createSecretEnvelope, generateTotpCode, openSecretEnvelope } from '../../src/services/secrets.ts';
import { launch, typeInto } from './cdp.mjs';
import { startFixtures } from './fixtures.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN and build the extension with EXT_TEST_GRANT_ALL_SITES=1.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

// Known authenticator secrets (test values only).
const SEED_A = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const SEED_QR = 'KRUGS4ZANFZSAYJAORSXG5BAONSWGZLU';
const QR_URI = `otpauth://totp/Example%20Bank:bob%40example.com?secret=${SEED_QR}&issuer=Example%20Bank&digits=6&period=30`;
const qrPng = await QRCode.toDataURL(QR_URI, { width: 260, margin: 2 });
const sites = startFixtures(7101, 7102, { '/qr.html': `<h1>Set up 2FA</h1><p>Scan this code with your authenticator.</p><img id="qr" alt="QR" src="${qrPng}">` });

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

const username = `totp${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const { cookie } = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const secureKey = await importAes(secureRaw, false);
const login = (name, url, user, totpSecret = '') => ({ type: 'login', name, folder: '', tags: [], favorite: false, notes: '', usernames: [user], password: 'example-not-real-pw', urls: [{ url, matchRule: 'hostname' }], totpSecret, totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] });
for (const entry of [login('Site A', sites.A, 'alice@example.com', SEED_A), login('Site B', sites.B, 'bob@example.com')]) {
  const id = `s_${b64u(randomBytes(12))}`;
  await call('/secrets', { cookie, body: { id, ...(await createSecretEnvelope(id, entry, secureKey)) } });
}
const listSecrets = async () => {
  const { data } = await call('/secrets?limit=200', { method: 'GET', cookie });
  return Promise.all(data.secrets.map(async (r) => ({ id: r.id, entry: await openSecretEnvelope(r, secureKey) })));
};
/** The current code, or the previous one if a period just rolled over. */
const validCodes = async (seed) => [await generateTotpCode(seed), await generateTotpCode(seed, undefined, Date.now() - 30_000)];

const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  const popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Site A')`, 'unlocked', 60_000);
  const bg = (msg) => popup.eval(`chrome.runtime.sendMessage(${JSON.stringify({ v: 1, ...msg })})`);

  // 1. Codes in the popup match RFC 6238 codes computed independently.
  let r = await bg({ type: 'totp.codes' });
  assert.equal(r.codes.length, 1, 'only entries with a secret have codes');
  assert.ok((await validCodes(SEED_A)).includes(r.codes[0].code), `popup code ${r.codes[0].code}`);
  await popup.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('2FA')).click(), true`);
  await popup.waitFor(`!!document.querySelector('[data-code]')`, 'codes tab shows a code');
  if (process.env.SHOTS) {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 600, deviceScaleFactor: 1, mobile: false }, popup.sessionId);
    await new Promise((res) => setTimeout(res, 400));
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png' }, popup.sessionId);
    writeFileSync(join(process.env.SHOTS, 'codes.png'), Buffer.from(data, 'base64'));
  }

  const inline = (t) => t.url.startsWith('chrome-extension://') && t.url.includes('inline.html') && t.url.includes('#menu:');
  const rectOf = (page, sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  async function openMenu(page, sel) {
    await page.eval(`document.querySelector(${JSON.stringify(sel)}).focus(), true`);
    await new Promise((res) => setTimeout(res, 300));
    const box = await rectOf(page, sel);
    await page.click(box.x + box.w - 17, box.y + box.h / 2);
    return browser.waitForTarget(inline, 'menu iframe');
  }

  // 2. A single 2FA field: the menu offers only logins with codes, and fills the code.
  const page = await browser.open(`${sites.A}/otp.html`);
  await page.waitFor(`document.readyState === 'complete'`, 'otp page');
  let menu = await openMenu(page, '#code');
  await menu.waitFor(`document.body.textContent.includes('Fill 2FA code')`, 'code option');
  await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Site A')).click(), true`);
  await page.waitFor(`/^\\d{6}$/.test(document.querySelector('#code').value)`, 'code filled');
  assert.ok((await validCodes(SEED_A)).includes(await page.eval(`document.querySelector('#code').value`)), 'the right code');

  // 3. Six separate boxes.
  await page.navigate(`${sites.A}/otp-split.html`);
  await page.waitFor(`!!document.querySelector('#d5')`, 'split page');
  menu = await openMenu(page, '#d0');
  await menu.waitFor(`document.body.textContent.includes('Fill 2FA code')`, 'code option (split)');
  await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Site A')).click(), true`);
  await page.waitFor(`[0,1,2,3,4,5].every((i) => document.querySelector('#d' + i).value.length === 1)`, 'all six boxes filled');
  const joined = await page.eval(`[0,1,2,3,4,5].map((i) => document.querySelector('#d' + i).value).join('')`);
  assert.ok((await validCodes(SEED_A)).includes(joined), `split code ${joined}`);

  // 4. Scan a QR code on the page and attach it to the matching login for that site.
  const qrPage = await browser.open(`${sites.B}/qr.html`);
  await qrPage.waitFor(`document.querySelector('#qr').complete`, 'QR image loaded');
  await browser.send('Target.activateTarget', { targetId: qrPage.targetId });
  await new Promise((res) => setTimeout(res, 500));
  r = await bg({ type: 'totp.scan' });
  assert.equal(r.ok, true, `scan: ${r.error}`);
  assert.equal(r.pending.issuer, 'Example Bank');
  assert.equal(r.pending.account, 'bob@example.com');
  assert.deepEqual(r.pending.candidates.map((c) => c.name), ['Site B'], 'offers the login saved for this site');
  const stored = await popup.eval(`Promise.all([chrome.storage.local.get(), chrome.storage.session.get()]).then((s) => JSON.stringify(s))`);
  assert.ok(!stored.includes('data:image') && !stored.includes(SEED_QR), 'the screenshot and the scanned secret are not stored');
  r = await bg({ type: 'totp.save', entryId: r.pending.candidates[0].id, name: '' });
  assert.equal(r.ok, true, `save: ${r.error}`);
  const siteB = (await listSecrets()).find((s) => s.entry.name === 'Site B');
  assert.equal(siteB.entry.totpSecret, SEED_QR, 'the code is attached to Site B');
  assert.equal(siteB.entry.password, 'example-not-real-pw', 'the rest of the login is unchanged');

  // A non-authenticator link is refused.
  r = await bg({ type: 'totp.paste', uri: 'otpauth://hotp/x?secret=JBSWY3DP' });
  assert.equal(r.ok, false, 'HOTP and other links are refused');

  // 5. "Require my password before showing codes": codes and code fills need a fresh password check.
  r = await bg({ type: 'settings.set', codesNeedPassword: true });
  assert.equal(r.settings.codesNeedPassword, true);
  r = await bg({ type: 'totp.codes' });
  assert.equal(r.codesLocked, true, 'codes are hidden until the password is checked');
  assert.equal(r.codes, undefined);
  await page.navigate(`${sites.A}/otp.html`);
  await page.waitFor(`!!document.querySelector('#code')`, 'otp page again');
  menu = await openMenu(page, '#code');
  await menu.waitFor(`document.body.textContent.includes('Site A')`, 'menu');
  await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Site A')).click(), true`);
  await menu.waitFor(`document.body.textContent.includes('confirm your password')`, 'fill refused while codes are locked');
  assert.equal(await page.eval(`document.querySelector('#code').value`), '', 'nothing filled');
  r = await bg({ type: 'totp.unlock', password: 'example-not-real-wrong' });
  assert.equal(r.ok, false, 'wrong password');
  r = await bg({ type: 'totp.unlock', password });
  assert.equal(r.ok, true);
  assert.equal(r.codes.length, 2, 'both codes after the check');

  // Locking forgets the code check and any pending authenticator.
  await bg({ type: 'vault.lock' });
  assert.equal(await popup.eval(`chrome.storage.session.get().then((s) => 'codesUntil' in s || 'keys' in s)`), false, 'lock wipes session state');

  console.log('Extension authenticator E2E passed: popup codes (RFC 6238), single and split 2FA fill, QR scan attach (nothing stored), non-TOTP refused, password-gated codes, lock.');
} finally {
  await browser.close();
  sites.close();
}
