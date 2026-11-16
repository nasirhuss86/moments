// Phase 7.4 end-to-end: wrong-site and lookalike warnings, and vault health, in real Chrome.
// `*.test` hostnames are mapped to the local fixture servers with --host-resolver-rules.
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/security.e2e.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { createSecretEnvelope, openSecretEnvelope } from '../../src/services/secrets.ts';
import { writeFileSync } from 'node:fs';
import { launch, typeInto } from './cdp.mjs';
import { startFixtures } from './fixtures.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN and build with EXT_TEST_GRANT_ALL_SITES=1.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sites = startFixtures(7101, 7102, { '/article.html': '<h1>Welcome</h1><p>Please sign in.</p>' });
const SITE = 'http://example.test:7101';
const SUB = 'http://login.example.test:7101';
const PHISH = 'http://other.test:7102';
const LOOKALIKE = 'http://examp1e.test:7102';
const SHARED_PW = 'example-not-real-Shared-Pass-91!';

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

const username = `sec${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const { cookie } = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const secureKey = await importAes(secureRaw, false);
const login = (name, url, pw) => ({ type: 'login', name, folder: '', tags: [], favorite: false, notes: '', usernames: ['jane@example.com'], password: pw, urls: [{ url, matchRule: 'domain' }], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] });
const ids = {};
for (const [name, url, pw] of [['Example', SITE, SHARED_PW], ['Example backup', 'https://backup.example.org', SHARED_PW], ['GitHub', 'https://github.com', 'example-not-real-GitHub-Unique-7x!Q'], ['Old forum', 'https://forum.example.net', 'abc123']]) {
  const id = `s_${b64u(randomBytes(12))}`;
  ids[name] = id;
  await call('/secrets', { cookie, body: { id, ...(await createSecretEnvelope(id, login(name, url, pw), secureKey)) } });
}

const browser = await launch({ headless: process.env.HEADED !== '1', args: ['--host-resolver-rules=MAP *.test 127.0.0.1'] });
try {
  const id = await browser.loadExtension(dist);
  const popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Example')`, 'unlocked', 60_000);
  const shot = async (p, name, w) => {
    if (!process.env.SHOTS) return;
    if (w) await browser.send('Emulation.setDeviceMetricsOverride', { width: w, height: 600, deviceScaleFactor: 1, mobile: false }, p.sessionId);
    await new Promise((res) => setTimeout(res, 400));
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png' }, p.sessionId);
    writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const bg = (msg) => popup.eval(`chrome.runtime.sendMessage(${JSON.stringify({ v: 1, ...msg })})`);
  const warnTarget = (t) => t.url.startsWith('chrome-extension://') && t.url.includes('inline.html#warn:');
  const hasWarn = async () => (await browser.targets()).some(warnTarget);

  /** Types the saved username/password on a page's login form and presses Enter (a trusted key event). */
  async function submitLogin(page, pw) {
    await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('#pass')`, 'login form');
    await page.eval(typeInto('#user', 'jane@example.com'));
    await page.eval(typeInto('#pass', pw));
    await page.eval(`document.querySelector('#pass').focus(), true`);
    await page.press('Enter');
  }

  // 1. A legitimate subdomain of the saved site: no warning.
  const page = await browser.open(`${SUB}/login.html`);
  await submitLogin(page, SHARED_PW);
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await hasWarn(), false, 'no warning on a real subdomain under the whole-site rule');

  // 2. The same password on a different site: a full-width wrong-site warning.
  await page.navigate(`${PHISH}/login.html`);
  await submitLogin(page, SHARED_PW);
  // The form navigates to /welcome.html after submitting; the warning must follow to that page.
  await page.waitFor(`location.pathname === '/welcome.html' && document.readyState === 'complete'`, 'navigated after submit');
  await new Promise((r) => setTimeout(r, 600));
  let warn = await browser.waitForTarget(warnTarget, 'wrong-site warning on the next page');
  await warn.waitFor(`document.body.textContent.includes('You saved this password for')`, 'warning text');
  await shot(page, 'warn-wrong-site', 1100);
  const text = await warn.eval(`document.body.textContent`);
  assert.ok(text.includes('other.test'), `names this site: ${text}`);
  assert.ok(text.includes('example.test') || text.includes('example.org'), 'names where it was saved');
  assert.ok(!text.includes(SHARED_PW), 'never shows the password');
  assert.ok(!(await browser.targets()).some((t) => t.url.includes('inline.html#save:')), 'no "save this login?" prompt on a wrong site');

  // "I trust this site" (two clicks) adds this site to that login.
  await warn.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('I trust this site')).click(), true`);
  await warn.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.startsWith('Yes, add'))`, 'confirmation step');
  await warn.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Yes, add')).click(), true`);
  await new Promise((r) => setTimeout(r, 1500));
  const { data } = await call('/secrets?limit=200', { method: 'GET', cookie });
  const trusted = [];
  for (const row of data.secrets) { const e = await openSecretEnvelope(row, secureKey); if (e.urls.some((u) => u.url === PHISH)) trusted.push(e.name); }
  assert.equal(trusted.length, 1, 'the site was added to one login');

  // ...after which the same password there is no longer a warning.
  await page.navigate(`${PHISH}/login.html`);
  await submitLogin(page, SHARED_PW);
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await hasWarn(), false, 'trusted site no longer warns');

  // 3. "Leave page" on a wrong-site warning.
  await page.navigate(`http://third.test:7102/login.html`);
  await submitLogin(page, SHARED_PW);
  await page.waitFor(`location.pathname === '/welcome.html' && document.readyState === 'complete'`, 'navigated after submit (2)');
  await new Promise((r) => setTimeout(r, 600));
  warn = await browser.waitForTarget(warnTarget, 'second warning');
  await warn.waitFor(`document.body.textContent.includes('Leave page')`, 'leave button');
  await warn.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Leave page').click(), true`);
  await page.waitFor(`!location.href.startsWith('http://third.test')`, 'left the page');

  // 4. A lookalike of a saved site is flagged as soon as it loads, before typing anything.
  const look = await browser.open(`${LOOKALIKE}/article.html`);
  warn = await browser.waitForTarget(warnTarget, 'lookalike warning');
  await warn.waitFor(`document.body.textContent.includes('looks like')`, 'lookalike text');
  assert.ok((await warn.eval(`document.body.textContent`)).includes('example.test'), 'names the real site');
  await warn.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('I understand')).click(), true`);
  await look.close();

  // 5. Vault health on this device.
  const r = await bg({ type: 'health.run', breaches: false });
  assert.equal(r.ok, true, r.error);
  const names = (list) => list.map((x) => x.name).sort();
  assert.deepEqual(names(r.health.reused), ['Example', 'Example backup'], 'reused password found');
  assert.ok(names(r.health.weak).includes('Old forum'), 'weak password found');
  assert.ok(names(r.health.twoFactorAvailable).includes('GitHub'), '2FA available but not set up');
  assert.equal(r.health.breached, null, 'breaches only checked on request');
  await popup.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('Health')).click(), true`);
  await popup.waitFor(`document.body.textContent.includes('things to improve')`, 'health tab');
  await popup.eval(`document.querySelectorAll('[aria-expanded]')[0]?.click(), true`);
  await shot(popup, 'health', 360);

  // 6. Locking drops the hashed-password set: nothing is flagged until the next unlock.
  await bg({ type: 'vault.lock' });
  await page.navigate(`http://fourth.test:7102/login.html`);
  await submitLogin(page, SHARED_PW);
  await new Promise((r2) => setTimeout(r2, 1500));
  assert.equal(await hasWarn(), false, 'locked: no password data left to compare');

  console.log('Extension security E2E passed: wrong-site warning (not on a real subdomain), trust + leave, lookalike before typing, vault health (reused, weak, 2FA available), nothing kept after lock.');
} finally {
  await browser.close();
  sites.close();
}
