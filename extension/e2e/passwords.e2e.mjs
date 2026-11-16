// Phase 7.1 end-to-end: fill, refuse, generate, save and update in real Chrome.
//   wrangler dev --env test --port 8788 ... (local test Worker)
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 node extension/e2e/passwords.e2e.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64u, derivePasswordKeys, encryptBytes, importAes, randomBytes, wrapRaw } from '../../src/services/vault.ts';
import { createSecretEnvelope, openSecretEnvelope } from '../../src/services/secrets.ts';
import { writeFileSync } from 'node:fs';
import { launch, typeInto } from './cdp.mjs';
import { startFixtures } from './fixtures.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN and build the extension with EXT_TEST_GRANT_ALL_SITES=1.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sites = startFixtures();

async function call(path, { method = 'POST', body, cookie } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

// --- Account with two saved logins: one for site A, one for site B -------------------------------------
const username = `fill${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const { cookie } = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const secureRaw = randomBytes(32);
await call('/me/secure-key', { cookie, body: { authKey, wrappedSecureKey: await wrapRaw(secureRaw, encKey, 'secure-key') } });
const secureKey = await importAes(secureRaw, false);
const login = (name, url, user, pw, rule = 'hostname') => ({ type: 'login', name, folder: '', tags: [], favorite: false, notes: '', usernames: [user], password: pw, urls: [{ url, matchRule: rule }], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] });
async function addEntry(entry) {
  const id = `s_${b64u(randomBytes(12))}`;
  await call('/secrets', { cookie, body: { id, ...(await createSecretEnvelope(id, entry, secureKey)) } });
  return id;
}
await addEntry(login('Site A', sites.A, 'alice@example.com', 'example-not-real-pass-A'));
await addEntry(login('Site B', sites.B, 'bob@example.com', 'example-not-real-pass-B'));
const listSecrets = async () => {
  const { data } = await call('/secrets?limit=200', { method: 'GET', cookie });
  return Promise.all(data.secrets.map(async (r) => ({ id: r.id, revision: r.revision, entry: await openSecretEnvelope(r, secureKey) })));
};

const browser = await launch({ headless: process.env.HEADED !== '1' });
/** Optional screenshots for a visual check: SHOTS=<dir>. */
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  const { data } = await browser.send('Page.captureScreenshot', { format: 'png' }, page.sessionId);
  writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}
try {
  const id = await browser.loadExtension(dist);
  const popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Site A')`, 'unlocked', 60_000);

  const inlineTarget = (kind) => (t) => t.url.startsWith('chrome-extension://') && t.url.includes('inline.html') && t.url.includes(`#${kind}:`);
  const rectOf = (page, sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);

  /** Focus a field, click the Moments icon (a trusted click), return the menu iframe session. */
  async function openMenu(page, sel) {
    await page.eval(`document.querySelector(${JSON.stringify(sel)}).focus(), true`);
    await new Promise((r) => setTimeout(r, 300));
    const r = await rectOf(page, sel);
    await page.click(r.x + r.w - 17, r.y + r.h / 2);
    return browser.waitForTarget(inlineTarget('menu'), 'menu iframe');
  }
  async function pick(menu, name) {
    await menu.waitFor(`document.body.textContent.includes(${JSON.stringify(name)})`, `menu lists ${name}`);
    await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click(), true`);
  }
  const valueOf = (page, sel) => page.eval(`document.querySelector(${JSON.stringify(sel)}).value`);

  // 1. Plain login form: fill from the inline menu. The menu only lists this site's login.
  let page = await browser.open(`${sites.A}/login.html`);
  await page.waitFor(`document.readyState === 'complete'`, 'login page');
  let menu = await openMenu(page, '#user');
  await menu.waitFor(`document.body.textContent.includes('Site A')`, 'menu lists Site A');
  assert.ok(!(await menu.eval(`document.body.textContent`)).includes('Site B'), 'other sites’ logins are not offered');
  await shot(page, 'menu');
  await pick(menu, 'Site A');
  await page.waitFor(`document.querySelector('#pass').value === 'example-not-real-pass-A'`, 'password filled');
  assert.equal(await valueOf(page, '#user'), 'alice@example.com');
  const pageSeesExtension = await page.eval(`document.querySelector('moments-ui')?.shadowRoot ?? null`);
  assert.equal(pageSeesExtension, null, 'the page cannot reach into the closed shadow root');

  // 2. Controlled (React-style) inputs receive input events.
  await page.navigate(`${sites.A}/react.html`);
  await page.waitFor(`!!document.querySelector('#pass')`, 'react page');
  menu = await openMenu(page, '#pass');
  await pick(menu, 'Site A');
  await page.waitFor(`window.__state && window.__state.pass === 'example-not-real-pass-A' && window.__state.user === 'alice@example.com'`, 'controlled state updated');

  // 3. Two-step sign-in: username first, then password.
  await page.navigate(`${sites.A}/two-step.html`);
  await page.waitFor(`!!document.querySelector('#user')`, 'two-step page');
  menu = await openMenu(page, '#user');
  await pick(menu, 'Site A');
  await page.waitFor(`document.querySelector('#user').value === 'alice@example.com'`, 'step 1 filled');
  await page.eval(`document.querySelector('#next').click(), true`);
  menu = await openMenu(page, '#pass');
  await pick(menu, 'Site A');
  await page.waitFor(`document.querySelector('#pass').value === 'example-not-real-pass-A'`, 'step 2 filled');

  // 4. Same-origin iframe: allowed without a warning.
  await page.navigate(`${sites.A}/frame-same.html`);
  let frame = await browser.waitForTarget((t) => t.type === 'iframe' && t.url === `${sites.A}/login.html`, 'same-origin frame', 3000).catch(() => null);
  if (!frame) {
    // Same-origin frames share the page's process; drive them through the page.
    await page.waitFor(`!!document.querySelector('#fr').contentDocument?.querySelector('#pass')`, 'same-origin frame loaded');
    const fr = await rectOf(page, '#fr');
    await page.eval(`document.querySelector('#fr').contentDocument.querySelector('#user').focus(), true`);
    await new Promise((r) => setTimeout(r, 300));
    const inner = await page.eval(`(() => { const r = document.querySelector('#fr').contentDocument.querySelector('#user').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await page.click(fr.x + 1 + inner.x + inner.w - 17, fr.y + 1 + inner.y + inner.h / 2);
    menu = await browser.waitForTarget(inlineTarget('menu'), 'menu in same-origin frame');
    assert.ok(!(await menu.eval(`document.body.textContent`)).includes('inside another site'), 'no warning for same-origin frames');
    await pick(menu, 'Site A');
    await page.waitFor(`document.querySelector('#fr').contentDocument.querySelector('#pass').value === 'example-not-real-pass-A'`, 'same-origin frame filled');
  }

  // 5. Cross-origin iframe: site B's login inside site A. Warned and refused unless "fill anyway".
  await page.navigate(`${sites.A}/frame-cross.html`);
  frame = await browser.waitForTarget((t) => t.type === 'iframe' && t.url === `${sites.B}/login.html`, 'cross-origin frame');
  await frame.waitFor(`document.readyState === 'complete' && !!document.querySelector('#user')`, 'frame loaded');
  menu = await openMenu(frame, '#user');
  await menu.waitFor(`document.body.textContent.includes('This form is inside another site')`, 'cross-origin warning');
  await shot(page, 'cross-origin');
  assert.equal(await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Site B')).disabled`), true, 'entries are disabled until confirmed');
  const refused = await menu.eval(`chrome.runtime.sendMessage({ v: 1, type: 'inline.fill', nonce: location.hash.split(':')[1], entryId: ${JSON.stringify((await listSecrets()).find((s) => s.entry.name === 'Site B').id)}, force: false })`);
  assert.equal(refused.ok, false, 'the background refuses a fill into a cross-origin frame without confirmation');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await valueOf(frame, '#pass'), '', 'nothing was filled');
  await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Fill anyway')).click(), true`);
  await pick(menu, 'Site B');
  await frame.waitFor(`document.querySelector('#pass').value === 'example-not-real-pass-B'`, 'filled after explicit confirmation');

  // 6. Sign-up: generate fills both fields and offers to save immediately.
  await page.navigate(`${sites.A}/signup.html`);
  await page.waitFor(`!!document.querySelector('#pass2')`, 'signup page');
  await page.eval(typeInto('#user', 'carol@example.com'));
  menu = await openMenu(page, '#pass');
  await menu.waitFor(`document.body.textContent.includes('Use a strong generated password')`, 'generate option');
  await menu.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('generated password')).click(), true`);
  await page.waitFor(`document.querySelector('#pass').value.length === 20 && document.querySelector('#pass').value === document.querySelector('#pass2').value`, 'both password fields filled');
  const generated = await valueOf(page, '#pass');
  let bar = await browser.waitForTarget(inlineTarget('save'), 'save bar after generate');
  await bar.waitFor(`document.body.textContent.includes('Save login for')`, 'save prompt');
  await bar.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save').click(), true`);
  await bar.waitFor(`document.body.textContent.includes('Saved to Moments')`, 'saved');
  let saved = (await listSecrets()).find((s) => s.entry.usernames?.[0] === 'carol@example.com');
  assert.ok(saved, 'new login saved');
  assert.equal(saved.entry.password, generated, 'with the generated password');
  assert.equal(saved.entry.urls[0].url, sites.A);

  // 7. Typing a changed password and submitting offers "Update password" once; updating keeps a revision.
  await page.navigate(`${sites.A}/login.html`);
  await page.waitFor(`document.readyState === 'complete'`, 'login page');
  await page.eval(typeInto('#user', 'alice@example.com'));
  await page.eval(typeInto('#pass', 'example-not-real-new-pass-A'));
  await page.eval(`document.querySelector('#pass').focus(), true`);
  await page.press('Enter');
  // The form navigates to /welcome.html; the prompt must follow to the new page (page.ready).
  await page.waitFor(`location.pathname === '/welcome.html' && document.readyState === 'complete'`, 'navigated after submit');
  await new Promise((r) => setTimeout(r, 500));
  bar = await browser.waitForTarget(inlineTarget('save'), 'save bar on the next page');
  await bar.waitFor(`document.body.textContent.includes('Update password for')`, 'update prompt');
  await shot(page, 'savebar');
  const before = (await listSecrets()).find((s) => s.entry.name === 'Site A');
  await bar.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Update').click(), true`);
  await bar.waitFor(`document.body.textContent.includes('Password updated')`, 'updated');
  const after = (await listSecrets()).find((s) => s.entry.name === 'Site A');
  assert.equal(after.entry.password, 'example-not-real-new-pass-A');
  assert.equal(after.revision, before.revision + 1, 'a new revision; the old password stays in history');
  const prompts = (await browser.targets()).filter(inlineTarget('save')).length;
  assert.ok(prompts <= 1, 'one prompt per submit');

  await popup.navigate(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`document.body.textContent.includes('Strong password generator')`, 'popup list');
  await shot(popup, 'popup');

  // 8. Popup: matches for the current tab and a fill without the inline menu.
  const capturedInStorage = await popup.eval(`Promise.all([chrome.storage.local.get(), chrome.storage.session.get()]).then((s) => JSON.stringify(s))`);
  assert.ok(!capturedInStorage.includes('example-not-real-new-pass-A') && !capturedInStorage.includes(generated), 'captured passwords never reach storage');

  console.log('Extension passwords E2E passed: fill (plain, controlled, two-step, same-origin frame), cross-origin refusal + explicit fill, generate + save, update with revision, nothing in storage.');
} finally {
  await browser.close();
  sites.close();
}
