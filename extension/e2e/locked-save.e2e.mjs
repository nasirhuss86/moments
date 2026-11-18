// End-to-end: a login submitted while the extension is locked (or signed out) still gets a save
// prompt, which turns into a normal save once you unlock / sign in, like a browser password manager.
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/locked-save.e2e.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { openSecretEnvelope } from '../../src/services/secrets.ts';
import { launch, typeInto } from './cdp.mjs';
import { startFixtures } from './fixtures.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sites = startFixtures();

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

const username = `lock${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const { cookie } = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), await importAes(vaultRaw)) } });
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const secureKey = await importAes(secureRaw, false);
const listSecrets = async () => {
  const { data } = await call('/secrets?limit=200', { method: 'GET', cookie });
  return Promise.all(data.secrets.map(async (r) => openSecretEnvelope(r, secureKey)));
};

const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  let popup = await browser.open(`chrome-extension://${id}/popup.html`);
  const bg = (msg) => popup.eval(`chrome.runtime.sendMessage(${JSON.stringify({ v: 1, ...msg })})`);
  const signIn = async () => {
    await popup.navigate(`chrome-extension://${id}/popup.html`);
    await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
    await popup.eval(typeInto('input[aria-label="Username"]', username));
    await popup.eval(typeInto('input[aria-label="Password"]', password));
    await popup.eval(`document.querySelector('form').requestSubmit(), true`);
    await popup.waitFor(`document.body.textContent.includes('Password generator')`, 'unlocked', 60_000);
  };
  await signIn();

  const page = await browser.open('about:blank');
  const center = (sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const typeAt = async (sel, text) => { const c = await center(sel); await page.click(c.x, c.y); await page.type(text); };
  const seen = new Set();
  const nextBar = async (label) => {
    const bar = await browser.waitForTarget((t) => t.url.includes('inline.html') && t.url.includes('#save:') && !seen.has(t.url), label, 20_000);
    seen.add(await bar.eval('location.href'));
    return bar;
  };
  /** Sign up on the fixture with trusted typing and a trusted click, like a person would. */
  const signUp = async (user, pw) => {
    await page.navigate(`${sites.A}/signup.html`);
    await page.waitFor(`!!document.querySelector('#pass2')`, 'signup page');
    await typeAt('#user', user);
    await typeAt('#pass', pw);
    await typeAt('#pass2', pw);
    const c = await center('button[type=submit]');
    await page.click(c.x, c.y);
  };
  const button = (bar, text) => bar.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click(), true`);

  // 1. Locked: the prompt still appears, asking to unlock.
  await bg({ type: 'vault.lock' });
  const pw1 = `example-not-real-${b64u(randomBytes(9))}`;
  await signUp('dana@example.com', pw1);
  let bar = await nextBar('unlock prompt');
  await bar.waitFor(`document.body.textContent.includes('Save this password in Moments?') && document.body.textContent.includes('Unlock to save')`, 'unlock-to-save prompt');
  assert.ok((await bar.eval('document.body.textContent')).includes('dana@example.com'));

  // The pending save survives in session storage (memory only), not in local storage.
  const stored = await popup.eval(`chrome.storage.session.get('captures').then((s) => (s.captures ?? []).length)`);
  assert.equal(stored, 1, 'pending save kept for the service worker restarting');
  assert.ok(!JSON.stringify(await popup.eval(`chrome.storage.local.get(null).then((s) => JSON.stringify(s))`)).includes(pw1), 'never written to local storage');

  // 2. Unlocking turns it into a normal save prompt on the same page; saving stores it.
  await bg({ type: 'vault.unlock', password });
  bar = await nextBar('save prompt after unlock');
  await bar.waitFor(`document.body.textContent.includes('Save login for')`, 'save prompt');
  // Taller content (e.g. a breach warning) grows the frame instead of clipping the buttons.
  const before = await bar.eval('innerHeight');
  await bar.eval(`document.querySelector('.bar-glass > div').prepend(Object.assign(document.createElement('div'), { id: 'grow', style: 'height:120px' })), true`);
  await bar.waitFor(`innerHeight >= ${before} + 110`, 'prompt grew to fit');
  assert.ok(await bar.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Save').getBoundingClientRect(); return b.bottom <= innerHeight; })()`), 'Save button fully visible');
  await bar.eval(`document.getElementById('grow').remove(), true`);
  await bar.eval(`document.querySelector('[role=radio][aria-label="This host"]').click(), true`);
  await bar.waitFor(`document.querySelector('[role=radio][aria-label="This host"]').getAttribute('aria-checked') === 'true'`, 'match rule chosen');
  await button(bar, 'Save');
  await bar.waitFor(`document.body.textContent.includes('Saved to Moments')`, 'saved');
  const saved = (await listSecrets()).find((e) => e.usernames?.includes('dana@example.com'));
  assert.ok(saved, 'login saved');
  assert.equal(saved.password, pw1, 'with the submitted password');
  assert.equal(saved.urls[0].matchRule, 'hostname', 'with the match rule picked in the glass segmented control');
  assert.equal(await popup.eval(`chrome.storage.session.get('captures').then((s) => (s.captures ?? []).length)`), 0, 'pending save cleared');

  // 3. Signed out: asks to sign in, then saves after signing in.
  await bg({ type: 'auth.signOut' });
  const pw2 = `example-not-real-${b64u(randomBytes(9))}`;
  await signUp('erin@example.com', pw2);
  bar = await nextBar('sign-in prompt');
  await bar.waitFor(`document.body.textContent.includes('Sign in to save')`, 'sign-in-to-save prompt');
  await signIn();
  bar = await nextBar('save prompt after sign-in');
  await bar.waitFor(`document.body.textContent.includes('Save login for')`, 'save prompt after sign-in');
  await button(bar, 'Not now');

  // 4. "Not now" on the locked prompt drops it.
  await bg({ type: 'vault.lock' });
  await signUp('fay@example.com', `example-not-real-${b64u(randomBytes(9))}`);
  bar = await nextBar('second unlock prompt');
  await bar.waitFor(`document.body.textContent.includes('Unlock to save')`, 'unlock prompt');
  await button(bar, 'Not now');
  await popup.waitFor(`chrome.storage.session.get('captures').then((s) => (s.captures ?? []).length === 0)`, 'dismissed');
  await bg({ type: 'vault.unlock', password });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await browser.targets()).filter((t) => t.url.includes('#save:') && !seen.has(t.url)).length, 0, 'no prompt after a dismissal');

  // 5. A prompt whose save is gone says so and closes; a stale id can't close the prompt that's showing.
  await bg({ type: 'vault.lock' });
  await signUp('hal@example.com', `example-not-real-${b64u(randomBytes(9))}`);
  bar = await nextBar('prompt before reload');
  await bar.waitFor(`document.body.textContent.includes('Unlock to save')`, 'unlock prompt');
  const gone = await bar.eval(`chrome.runtime.sendMessage({ v: 1, type: 'inline.save.info', nonce: '${'B'.repeat(32)}' })`);
  assert.equal(gone.ok, false);
  assert.match(gone.error, /timed out/, 'plain explanation instead of "expired"');
  await new Promise((r) => setTimeout(r, 3000));
  assert.ok((await browser.targets()).some((t) => t.targetId === bar.targetId), 'the real prompt is still showing');

  // 6. Reloading or updating the extension takes its now-dead prompt off the page (clicking it would
  //    only fail) and the page's old script retires quietly instead of throwing "Extension context invalidated".
  await popup.eval('chrome.runtime.reload(), true').catch(() => {});
  await page.waitFor(`document.querySelectorAll('moments-ui').length === 0`, 'stale prompt removed after the extension reloaded', 6000);
  popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await page.navigate(`${sites.A}/signup.html`);
  await page.waitFor(`!!document.querySelector('#pass2')`, 'signup page');
  const errors = [];
  browser.on((m) => { if (m.method === 'Runtime.exceptionThrown' && m.sessionId === page.sessionId) errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); });
  await browser.send('Runtime.enable', {}, page.sessionId);
  await typeAt('#user', 'gus@example.com');
  await popup.eval('chrome.runtime.reload(), true').catch(() => {});
  await new Promise((r) => setTimeout(r, 2000));
  await typeAt('#pass', 'example-not-real-after-reload');
  await typeAt('#pass2', 'example-not-real-after-reload');
  const submit = await center('button[type=submit]');
  await page.click(submit.x, submit.y);
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(errors.filter((e) => /context invalidated/i.test(e)), [], 'no errors from the orphaned script');

  console.log('Extension locked-save E2E passed: prompt while locked, prompt grows to fit taller content, timed-out prompt explains and closes, stale prompt removed when the extension reloads, pending save kept in session storage only, unlock → save, signed out → sign in → save, dismissal respected, orphaned script retires quietly after a reload.');
} finally {
  await browser.close();
  sites.close();
}
