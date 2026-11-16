import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Notification centre (Phase 6.2) against a local test Worker:
//   wrangler d1 migrations apply moments-test --local --env test --persist-to <fresh dir>
//   wrangler dev --env test --port 8788 --persist-to <same dir> --var SERVER_SECRET:example-not-real-server-secret --var AUTOMATION_RUNNER_TOKEN:<test token>
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<same dir> MOMENTS_TEST_RUNNER_TOKEN=<test token> npm run test:api:notifications
// Without MOMENTS_TEST_RUNNER_TOKEN the cookie re-auth checks are skipped.
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
const runnerToken = process.env.MOMENTS_TEST_RUNNER_TOKEN;
if (!origin || !persistDir) throw new Error('Set MOMENTS_API_TEST_ORIGIN and MOMENTS_TEST_PERSIST_DIR (the Worker --persist-to dir).');
const api = origin.replace(/\/$/, '') + '/api';
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const AUTH_KEY = 'example-not-real-notify-auth-key';
const AGENT_A = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 example-not-real-A';
const AGENT_B = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1 example-not-real-B';
const PLAINTEXT_MARKER = 'example-not-real-secret-title';

async function request(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const h = new Headers({ 'x-moments': '1', 'user-agent': AGENT_A, ...headers });
  if (cookie) h.set('cookie', cookie);
  if (body !== undefined) h.set('content-type', 'application/json');
  const response = await fetch(api + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}
const expect = (result, status, message) => assert.equal(result.status, status, `${message}: ${result.status} ${JSON.stringify(result.data)}`);

const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-notify-sql-')), 'query.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    'wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile),
  ], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}

async function signup(label) {
  const username = `ntf${label}${Date.now().toString(36)}`.slice(0, 24);
  const r = await request('/auth/signup', { method: 'POST', body: {
    username, kdfSalt: b64u(enc.encode('example-not-real-salt')), kdfIterations: 310_000,
    authKey: AUTH_KEY, wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  expect(r, 200, 'signup');
  const id = (await request('/me', { cookie: r.cookie })).data;
  return { cookie: r.cookie, username, id: id.id ?? id.account?.id ?? id.user?.id };
}
const login = (username, agent) => request('/auth/login', { method: 'POST', body: { username, authKey: AUTH_KEY }, headers: { 'user-agent': agent } });
const notes = async (cookie, hide) => {
  const r = await request(`/notifications${hide ? `?hide=${hide}` : ''}`, { cookie });
  expect(r, 200, 'list notifications');
  return r.data.items;
};
const ofType = (list, type) => list.filter((n) => n.type === type);
const storedRows = (userId, type) => sql(`SELECT id, ref_id, data_json, created_at FROM notifications WHERE user_id = '${userId}' AND type = '${type}'`);
const shareId = () => 's_' + b64u(crypto.getRandomValues(new Uint8Array(15)));

const owner = await signup('own');
const other = await signup('oth');
assert.ok(owner.id && other.id, 'GET /me returns the account id');

const album = await request('/albums', { method: 'POST', cookie: owner.cookie, body: { encMeta: 'example-not-real-album-meta', wrappedAlbumKey: 'example-not-real-album-key' } });
expect(album, 200, 'create album');
const albumId = album.data.id;

async function newShare(allowDownload) {
  const id = shareId();
  const r = await request('/shares', { method: 'POST', cookie: owner.cookie, body: {
    id, kind: 'album', albumId, encTitle: PLAINTEXT_MARKER + '-is-encrypted-by-client', wrappedAlbumKey: 'example-not-real-wrapped-album-key',
    ownerMeta: 'example-not-real-owner-meta', allowDownload,
  } });
  expect(r, 200, 'create share');
  return id;
}

// --- share_viewed: owner's own views don't count; visitors count once per hour -------------------
const share = await newShare(true);
expect(await request(`/public/shares/${share}/open`, { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'owner opens own link');
assert.equal(storedRows(owner.id, 'share_viewed').length, 0, 'owner opening their own link does not notify');
expect(await request(`/public/shares/${share}/open`, { method: 'POST', body: {} }), 200, 'visitor opens link');
expect(await request(`/public/shares/${share}/open`, { method: 'POST', body: {} }), 200, 'visitor opens link again');
await new Promise((r) => setTimeout(r, 300)); // the view is recorded in waitUntil
let viewed = storedRows(owner.id, 'share_viewed');
assert.equal(viewed.length, 1, 'two views inside an hour make one notification');
assert.equal(viewed[0].ref_id, share);
sql(`UPDATE notifications SET created_at = created_at - ${61 * 60_000} WHERE user_id = '${owner.id}' AND type = 'share_viewed'`);
expect(await request(`/public/shares/${share}/open`, { method: 'POST', body: {} }), 200, 'visitor opens link an hour later');
await new Promise((r) => setTimeout(r, 300));
viewed = storedRows(owner.id, 'share_viewed');
assert.equal(viewed.length, 2, 'a view after the throttle window notifies again');

// --- share_downloaded ------------------------------------------------------------------------------
expect(await request(`/public/shares/${share}/downloaded`, { method: 'POST', body: {} }), 200, 'visitor reports a download');
expect(await request(`/public/shares/${share}/downloaded`, { method: 'POST', body: {} }), 200, 'second download right after');
assert.equal(storedRows(owner.id, 'share_downloaded').length, 1, 'downloads are throttled per link');
const viewOnly = await newShare(false);
expect(await request(`/public/shares/${viewOnly}/downloaded`, { method: 'POST', body: {} }), 403, 'view-only links refuse download reports');
expect(await request(`/public/shares/${shareId()}/downloaded`, { method: 'POST', body: {} }), 404, 'unknown links refuse download reports');

// Stored rows hold IDs, counts and timestamps only.
for (const row of sql(`SELECT data_json FROM notifications WHERE user_id = '${owner.id}'`)) {
  assert.match(row.data_json, /^\{("views":\d+)?\}$/, 'data_json holds counts only');
  assert.ok(!row.data_json.includes(PLAINTEXT_MARKER));
}

// --- guest_upload: one entry per link with the pending count ---------------------------------------
const t = Date.now();
sql(`INSERT INTO drops (id, owner_id, album_id, enc_title, public_key, wrapped_private_key, wrapped_title_key, expires_at, max_files, max_bytes, created_at)
     VALUES ('d_ntftest${t}', '${owner.id}', '${albumId}', 'x', 'x', 'x', 'x', ${t + 86_400_000}, 10, 1000, ${t});
     INSERT INTO drop_uploads (id, drop_id, owner_id, kind, enc_meta, ephemeral_public_key, wrapped_item_key, size, parts, upload_token_hash, status, created_at) VALUES
       ('i_ntfa${t}', 'd_ntftest${t}', '${owner.id}', 'photo', 'x', 'x', 'x', 1, '{}', 'x', 'pending', ${t}),
       ('i_ntfb${t}', 'd_ntftest${t}', '${owner.id}', 'photo', 'x', 'x', 'x', 1, '{}', 'x', 'pending', ${t + 1}),
       ('i_ntfc${t}', 'd_ntftest${t}', '${owner.id}', 'photo', 'x', 'x', 'x', 1, '{}', 'x', 'uploading', ${t + 2});`);

// --- automation_done / automation_failed -----------------------------------------------------------
sql(`INSERT INTO automations (id, owner_id, name, config_json, api_key_id, api_key_enc, created_at, updated_at) VALUES ('a_ntf${t}', '${owner.id}', 'x', '{}', 'k_x', 'x', ${t}, ${t});
     INSERT INTO automation_jobs (id, automation_id, owner_id, job_name, label, source_enc, config_json, status, created_at, updated_at) VALUES
       ('j_ntfdone${t}', 'a_ntf${t}', '${owner.id}', 'Example playlist', '', 'x', '{}', 'done', ${t}, ${t}),
       ('j_ntffail${t}', 'a_ntf${t}', '${owner.id}', 'Broken video', 'Example label', 'x', '{}', 'failed', ${t}, ${t}),
       ('j_ntfrun${t}', 'a_ntf${t}', '${owner.id}', 'Still running', '', 'x', '{}', 'running', ${t}, ${t});`);

// --- security: a new device notifies, a known device doesn't --------------------------------------
expect(await login(owner.username, AGENT_A), 200, 'sign in again on the signup browser');
expect(await login(owner.username, AGENT_B), 200, 'sign in on a new device');
expect(await login(owner.username, AGENT_B), 200, 'sign in again on that device');
sql(`INSERT INTO security_events (id, user_id, type, created_at) VALUES ('se_ntf${t}', '${owner.id}', 'password_changed', ${Date.now()});`);

// --- cloud reconnect (derived from cloud_connections) ----------------------------------------------
sql(`INSERT INTO cloud_connections (id, owner_id, provider, label_enc, token_enc, scopes, status, reauth_reason, created_at, updated_at)
     VALUES ('cc_ntf${t}', '${owner.id}', 'dropbox', 'x', 'x', '[]', 'reauth_required', 'expired', ${t}, ${t});`);

let list = await notes(owner.cookie);
assert.equal(ofType(list, 'share_viewed').length, 2);
assert.ok(ofType(list, 'share_viewed').every((n) => n.shareId === share && n.secure === false && n.albumId === albumId), 'share entries link to the share');
assert.equal(ofType(list, 'share_downloaded').length, 1);
const guest = ofType(list, 'guest_upload');
assert.equal(guest.length, 1, 'one guest entry per link');
assert.equal(guest[0].count, 2, 'counts only finished (pending) uploads');
assert.equal(guest[0].albumId, albumId);
assert.deepEqual(ofType(list, 'automation_done').map((n) => n.name), ['Example playlist']);
assert.deepEqual(ofType(list, 'automation_failed').map((n) => n.name), ['Example label'], 'labels win over job names');
const security = ofType(list, 'security');
assert.equal(security.filter((n) => n.event === 'new_sign_in').length, 1, 'only the first sign-in from a new device');
assert.equal(security.find((n) => n.event === 'new_sign_in').device, AGENT_B);
assert.equal(security.filter((n) => n.event === 'password_changed').length, 1);
assert.deepEqual(ofType(list, 'cookies_reauth').map((n) => [n.kind, n.provider]), [['cloud', 'dropbox']]);
assert.ok(list.every((n, i) => i === 0 || list[i - 1].at >= n.at), 'newest first');
assert.ok(!JSON.stringify(list).includes(PLAINTEXT_MARKER), 'no share titles in the response');

// Nothing leaks across accounts.
const otherList = await notes(other.cookie);
assert.equal(otherList.length, 0, `another account sees none of it: ${JSON.stringify(otherList)}`);

// Muted kinds are filtered on the server.
list = await notes(owner.cookie, 'share_viewed,security,guest_upload,automation_done,not_a_type');
assert.equal(ofType(list, 'share_viewed').length + ofType(list, 'security').length + ofType(list, 'guest_upload').length + ofType(list, 'automation_done').length, 0, 'muted kinds are hidden');
assert.equal(ofType(list, 'share_downloaded').length, 1, 'other kinds still show');
assert.equal(ofType(list, 'automation_failed').length, 1, 'failed jobs still show when only done is muted');

// A deleted share drops out instead of linking nowhere.
sql(`DELETE FROM shares WHERE id = '${share}'`);
assert.equal(ofType(await notes(owner.cookie), 'share_viewed').length, 0, 'notifications for deleted links are hidden');

// --- cookies_reauth from the runner: once per transition, admins only ------------------------------
if (runnerToken) {
  sql(`UPDATE users SET is_admin = 1 WHERE id = '${owner.id}'`);
  const saved = await request('/automations/youtube-cookies', { method: 'POST', cookie: owner.cookie, body: { cookiesText: '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tEXAMPLE\texample-not-real' } });
  expect(saved, 200, 'admin saves YouTube cookies');
  const report = () => request('/automations/runner/cookie-status', { method: 'POST', headers: { 'x-automation-runner-token': runnerToken }, body: { kind: 'youtube', version: saved.data.updatedAt, status: 'reauth_required', reason: 'example' } });
  expect(await report(), 200, 'runner reports dead cookies');
  expect(await report(), 200, 'runner reports again');
  assert.equal(storedRows(owner.id, 'cookies_reauth').length, 1, 'one notification per transition');
  assert.equal(storedRows(other.id, 'cookies_reauth').length, 0, 'non-admins are not told');
  assert.ok(ofType(await notes(owner.cookie), 'cookies_reauth').some((n) => n.kind === 'youtube'));
  sql(`UPDATE users SET is_admin = 0 WHERE id = '${owner.id}'`);
} else {
  console.log('Skipping cookie re-auth checks (set MOMENTS_TEST_RUNNER_TOKEN).');
}

// --- seen marker -----------------------------------------------------------------------------------
const before = (await request('/notifications', { cookie: owner.cookie })).data.seenAt;
expect(await request('/notifications/seen', { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'mark seen');
assert.ok((await request('/notifications', { cookie: owner.cookie })).data.seenAt > before, 'seenAt moves forward');

// --- daily cron prunes entries older than 90 days ---------------------------------------------------
sql(`INSERT INTO notifications (id, user_id, type, ref_id, data_json, created_at) VALUES ('n_ntfold${t}', '${owner.id}', 'share_viewed', 's_gone', '{}', ${Date.now() - 91 * 86_400_000});`);
const runCron = async (cron) => {
  const r = await fetch(origin.replace(/\/$/, '') + '/cdn-cgi/local/explorer/api/local/scheduled?worker=moments-test', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cron }),
  });
  assert.equal((await r.json()).result?.outcome, 'ok', `scheduled handler ran (${cron})`);
};
await runCron('*/5 * * * *');
assert.equal(sql(`SELECT COUNT(*) AS n FROM notifications WHERE id = 'n_ntfold${t}'`)[0].n, 1, 'the 5-minute cron leaves notifications alone');
await runCron('17 3 * * *');
assert.equal(sql(`SELECT COUNT(*) AS n FROM notifications WHERE id = 'n_ntfold${t}'`)[0].n, 0, 'the daily cron prunes entries older than 90 days');
assert.ok(sql(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = '${owner.id}'`)[0].n >= 1, 'recent entries are kept');

console.log('Notification checks passed: share views (owner skipped, hourly throttle), downloads, guest uploads, automations, security, cloud reconnect, mute filter, isolation, cookie re-auth, seen marker, 90-day prune.');
