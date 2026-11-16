// Phase 7.3 end-to-end: "Save to Moments" in real Chrome against a local test Worker.
//   wrangler dev --env test --port 8788 --persist-to <dir> --var SERVER_SECRET:...
//   EXT_TEST_GRANT_ALL_SITES=1 VITE_EXT_API_BASE=http://127.0.0.1:8788 npm run ext:build
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<dir> node extension/e2e/save.e2e.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { b64u, decryptBytes, decryptJson, derivePasswordKeys, encryptBytes, encryptJson, importAes, randomBytes, unwrapKey, wrapRaw } from '../../src/services/vault.ts';
import { launch, typeInto } from './cdp.mjs';
import { startFixtures } from './fixtures.mjs';

const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
if (!origin || !persistDir) throw new Error('Set MOMENTS_API_TEST_ORIGIN and MOMENTS_TEST_PERSIST_DIR; build with EXT_TEST_GRANT_ALL_SITES=1.');
const api = origin.replace(/\/$/, '') + '/api';
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const PNG = await QRCode.toBuffer('example-not-real image for the save test', { width: 400, margin: 4 });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const sites = startFixtures(7101, 7102, { '/article.html': '<h1>An article</h1><p>Some text to screenshot.</p>' }, {
  '/photo.png': { type: 'image/png', body: PNG },
  '/report.pdf': { type: 'application/pdf', body: PDF },
});

const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-save-sql-')), 'q.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile)], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}
async function call(path, { method = 'POST', body, cookie, raw = false } = {}) {
  const res = await fetch(api + path, { method, headers: { 'x-moments': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
}

// --- Account with real keys, plus one album -------------------------------------------------------
const username = `save${Date.now().toString(36)}`;
const password = `example-not-real-${b64u(randomBytes(9))}`;
const kdfSalt = b64u(randomBytes(16));
const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, 310_000);
const vaultRaw = randomBytes(32);
const vault = await importAes(vaultRaw);
const signup = await call('/auth/signup', { body: { username, kdfSalt, kdfIterations: 310_000, authKey, wrappedVaultKey: b64u(await encryptBytes(encKey, vaultRaw, 'key')), wrappedHashKey: await wrapRaw(randomBytes(32), vault) } });
const { cookie } = signup;
const userId = signup.data.id;
const albumRaw = randomBytes(32);
const albumKey = await importAes(albumRaw);
const album = await call('/albums', { cookie, body: { encMeta: await encryptJson(albumKey, { title: 'Trip' }), wrappedAlbumKey: await wrapRaw(albumRaw, vault) } });
const albumId = album.data.id;

const items = async () => (await call('/items', { method: 'GET', cookie })).data.items;
/** Decrypts an item the way the web app does: item key from the vault key, then its metadata. */
async function openOwn(row) {
  const key = await unwrapKey(row.wrappedKey, vault);
  return { key, meta: await decryptJson(key, row.encMeta) };
}

const browser = await launch({ headless: process.env.HEADED !== '1' });
try {
  const id = await browser.loadExtension(dist);
  const popup = await browser.open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
  await popup.eval(typeInto('input[aria-label="Username"]', username));
  await popup.eval(typeInto('input[aria-label="Password"]', password));
  await popup.eval(`document.querySelector('form').requestSubmit(), true`);
  await popup.waitFor(`document.body.textContent.includes('Strong password generator') || document.body.textContent.includes('Set up your Secure Vault')`, 'unlocked', 60_000);
  const bg = (msg) => popup.eval(`chrome.runtime.sendMessage(${JSON.stringify({ v: 1, ...msg })})`);
  async function waitJob(title, statuses = ['done']) {
    const end = Date.now() + 60_000;
    while (Date.now() < end) {
      const r = await bg({ type: 'saves.list' });
      const job = r.saves.find((j) => j.title.includes(title) && j.status !== 'queued' && j.status !== 'saving');
      if (job) { assert.ok(statuses.includes(job.status), `${title}: ${job.status} ${job.error ?? ''}`); return job; }
      await new Promise((res) => setTimeout(res, 300));
    }
    throw new Error(`timed out saving ${title}`);
  }

  // 1. An image to the Library: thumbnail made on device, original stored as ciphertext.
  let r = await bg({ type: 'saves.start', target: 'url', url: `${sites.A}/photo.png`, albumId: null });
  assert.equal(r.ok, true, r.error);
  let job = await waitJob('photo.png');
  assert.equal(job.path, 'e2e');
  const before = await items();
  const photo = before.find((x) => x.kind === 'photo');
  assert.ok(photo, 'the image is in the library');
  const { key: photoKey, meta: photoMeta } = await openOwn(photo);
  assert.equal(photoMeta.fileName, 'photo.png');
  assert.equal(photoMeta.mimeType, 'image/png');
  assert.ok(photoMeta.width > 0 && photoMeta.thumbType === 'image/webp', 'thumbnail made on this device');
  assert.equal(photo.parts.thumb, 1);
  const stored = await call(`/items/${photo.id}/blob/orig/0`, { method: 'GET', cookie, raw: true });
  assert.equal(stored.status, 200);
  assert.ok(!Buffer.from(stored.bytes).includes(PNG.subarray(0, 16)), 'the server only has ciphertext');
  const plain = Buffer.from(await decryptBytes(photoKey, stored.bytes, 'orig:0'));
  assert.ok(plain.equals(PNG), 'and it decrypts to the exact original');

  // 2. A file link into an album: the item key is wrapped with the album key.
  r = await bg({ type: 'saves.start', target: 'url', url: `${sites.A}/report.pdf`, albumId });
  assert.equal(r.ok, true, r.error);
  await waitJob('report.pdf');
  const albumView = (await call(`/albums/${albumId}`, { method: 'GET', cookie })).data;
  const inAlbum = (albumView.items ?? []).find((x) => x.kind === 'file');
  assert.ok(inAlbum, `the PDF is in the album: ${JSON.stringify(albumView).slice(0, 300)}`);
  const pdfMeta = await decryptJson(await unwrapKey(inAlbum.wrappedItemKey ?? inAlbum.wrappedKey, albumKey), inAlbum.encMeta);
  assert.equal(pdfMeta.fileName, 'report.pdf', 'album members can open it with the album key');

  // 3. The same image again is recognised as a duplicate.
  r = await bg({ type: 'saves.start', target: 'url', url: `${sites.A}/photo.png`, albumId: null });
  const dup = await (async () => { for (let i = 0; i < 100; i++) { const l = await bg({ type: 'saves.list' }); const d = l.saves.find((j) => j.status === 'duplicate'); if (d) return d; await new Promise((res) => setTimeout(res, 300)); } return null; })();
  assert.ok(dup, 'duplicate detected with the keyed fingerprint');
  assert.equal((await items()).filter((x) => x.kind === 'photo').length, 1, 'no second copy');

  // 4. A screenshot of the active page.
  const page = await browser.open(`${sites.A}/article.html`);
  await page.waitFor(`document.readyState === 'complete'`, 'article');
  await browser.send('Target.activateTarget', { targetId: page.targetId });
  await new Promise((res) => setTimeout(res, 400));
  r = await bg({ type: 'saves.start', target: 'page', url: null, albumId: null });
  assert.equal(r.ok, true, r.error);
  await waitJob('(screenshot)');
  const shots = [];
  for (const row of await items()) { const { meta } = await openOwn(row); if (meta.fileName.includes('(screenshot)')) shots.push(meta); }
  assert.equal(shots.length, 1, 'page screenshot saved');
  assert.equal(shots[0].mimeType, 'image/png');

  // 5. The download pipeline: one job on the user's automation, with the cleaned URL and an honest label.
  const t = Date.now();
  sql(`INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, vault_key_enc, permissions, created_at) VALUES ('k_save${t}', '${userId}', 'x', '${Buffer.from(randomBytes(32)).toString('hex')}', 'mom_live_xxxxx', 'x', 'full', ${t});
       INSERT INTO automations (id, owner_id, name, config_json, api_key_id, api_key_enc, created_at, updated_at) VALUES ('a_save${t}', '${userId}', 'Videos', '{"sourceType":"yt-dlp","outputMode":"video_best","embedMetadata":true,"includeSubtitles":false}', 'k_save${t}', 'x', ${t}, ${t});`);
  r = await bg({ type: 'saves.start', target: 'pipeline', url: 'https://www.youtube.com/watch?v=abc123XYZ&utm_source=share&si=tracker&t=30', albumId: null });
  assert.equal(r.ok, true, r.error);
  const pipe = r.saves.find((j) => j.path === 'pipeline');
  assert.ok(pipe && pipe.albumTitle === 'Videos', 'labelled as a downloader job');
  const jobs = (await call('/automations', { method: 'GET', cookie })).data.jobs;
  assert.equal(jobs.length, 1, 'exactly one job');
  assert.equal(jobs[0].sourceUrl, 'https://www.youtube.com/watch?v=abc123XYZ&t=30', 'tracking stripped, v= and t= kept');
  assert.equal(jobs[0].label, 'Browser extension');

  // Nothing secret lands in extension storage.
  const storedState = await popup.eval(`Promise.all([chrome.storage.local.get(), chrome.storage.session.get()]).then((s) => JSON.stringify(s))`);
  assert.ok(!storedState.includes('photo.png') && !storedState.includes('report.pdf'), 'no saved-file data in storage');

  console.log('Extension save E2E passed: image to library (device thumbnail, ciphertext on server, exact decrypt), file into album (album key), duplicate skipped, page screenshot, downloader job with cleaned URL and honest label.');
} finally {
  await browser.close();
  sites.close();
}
