import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Webhooks (Phase 6.3) against a local test Worker and a local receiver:
//   wrangler d1 migrations apply moments-test --local --env test --persist-to <fresh dir>
//   wrangler dev --env test --port 8788 --persist-to <same dir> --var SERVER_SECRET:example-not-real-server-secret
//     --var AUTOMATION_RUNNER_TOKEN:<test token> --var WEBHOOK_TEST_ORIGIN:http://127.0.0.1:8792
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_PERSIST_DIR=<same dir> MOMENTS_TEST_RUNNER_TOKEN=<test token> npm run test:api:webhooks
// WEBHOOK_TEST_ORIGIN only exempts that loopback origin from the URL rules; production never sets it.
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
const persistDir = process.env.MOMENTS_TEST_PERSIST_DIR;
const runnerToken = process.env.MOMENTS_TEST_RUNNER_TOKEN;
const receiverPort = Number(process.env.MOMENTS_WEBHOOK_RECEIVER_PORT || 8792);
if (!origin || !persistDir || !runnerToken) throw new Error('Set MOMENTS_API_TEST_ORIGIN, MOMENTS_TEST_PERSIST_DIR and MOMENTS_TEST_RUNNER_TOKEN.');
const api = origin.replace(/\/$/, '') + '/api';
const receiver = `http://127.0.0.1:${receiverPort}`;
const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');

async function request(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const h = new Headers({ 'x-moments': '1', ...headers });
  if (cookie) h.set('cookie', cookie);
  if (cookie && stepUps.has(cookie)) h.set('x-step-up', stepUps.get(cookie));
  if (body !== undefined) h.set('content-type', 'application/json');
  const response = await fetch(api + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}

// Phase 6.4: dangerous actions need a step-up token from /me/reauth, sent as x-step-up.
const stepUps = new Map();
async function stepUp(cookie, key, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}

const expect = (result, status, message) => assert.equal(result.status, status, `${message}: ${result.status} ${JSON.stringify(result.data)}`);

const sqlFile = join(mkdtempSync(join(tmpdir(), 'moments-webhook-sql-')), 'query.sql');
function sql(command) {
  writeFileSync(sqlFile, command);
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    'wrangler', 'd1', 'execute', 'moments-test', '--local', '--env', 'test', '--persist-to', JSON.stringify(persistDir), '--json', '--file', JSON.stringify(sqlFile),
  ], { encoding: 'utf8', shell: true, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0].results;
}
const runCron = async (cron = '*/5 * * * *') => {
  const r = await fetch(origin.replace(/\/$/, '') + '/cdn-cgi/local/explorer/api/local/scheduled?worker=moments-test', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cron }),
  });
  assert.equal((await r.json()).result?.outcome, 'ok', 'scheduled handler ran');
};

// --- Local receiver: /ok verifies signatures, /fail returns 500, /redirect returns 302 ---------------
const received = [];
let secrets = {};
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const path = req.url;
    const secret = secrets[path];
    const ts = req.headers['x-moments-timestamp'];
    const sig = req.headers['x-moments-signature'] || '';
    const expected = secret ? 'sha256=' + createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex') : '';
    const valid = Boolean(secret) && sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) && Math.abs(Date.now() / 1000 - Number(ts)) < 300;
    received.push({ path, valid, event: req.headers['x-moments-event'], delivery: req.headers['x-moments-delivery'], body: JSON.parse(raw) });
    if (path === '/fail') { res.writeHead(500); res.end('nope'); return; }
    if (path === '/redirect') { res.writeHead(302, { location: 'https://example.com/' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('x'.repeat(100_000));
  });
});
await new Promise((resolve) => server.listen(receiverPort, '127.0.0.1', resolve));

async function waitFor(predicate, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = received.filter(predicate);
    if (hit.length) return hit;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${label}. Got: ${JSON.stringify(received.map((r) => [r.path, r.event]))}`);
}

try {
  async function signup(label) {
    const r = await request('/auth/signup', { method: 'POST', body: {
      username: `wh${label}${Date.now().toString(36)}`.slice(0, 24), kdfSalt: b64u(enc.encode('example-not-real-salt')), kdfIterations: 310_000,
      authKey: 'example-not-real-webhook-auth-key', wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
    } });
    expect(r, 200, 'signup');
    await stepUp(r.cookie, 'example-not-real-webhook-auth-key');
    return { cookie: r.cookie, id: (await request('/me', { cookie: r.cookie })).data.id };
  }
  const owner = await signup('own');
  const other = await signup('oth');
  const ALL = ['item.uploaded', 'item.deleted', 'album.item_added', 'share.viewed', 'drop.upload_received', 'automation.done', 'automation.failed'];
  const create = (url, events = ALL, cookie = owner.cookie) => request('/webhooks', { method: 'POST', cookie, body: { url, events } });

  // --- URL safety --------------------------------------------------------------------------------
  for (const bad of [
    'http://example.com/hook', 'https://localhost/hook', 'https://127.0.0.1/hook', 'https://10.0.0.5/hook', 'https://172.16.1.1/hook',
    'https://192.168.1.10/hook', 'https://169.254.169.254/latest', 'https://100.64.0.1/hook', 'https://0.0.0.0/hook', 'https://2130706433/hook',
    'https://[::1]/hook', 'https://[fd00::1]/hook', 'https://[fe80::1]/hook', 'https://[::ffff:127.0.0.1]/hook',
    'https://user:pass@example.com/hook', 'https://printer.local/hook', 'https://db.internal/hook', 'https://intranet/hook', 'ftp://example.com/x', 'not a url',
    `http://127.0.0.1:${receiverPort + 1}/hook`,
  ]) expect(await create(bad), 400, `rejects ${bad}`);
  expect(await create('https://example.com/hook', []), 400, 'needs at least one event');
  expect(await create('https://example.com/hook', ['item.uploaded', 'made.up']), 201, 'public https URL is accepted (unknown events dropped)');
  const publicHook = (await request('/webhooks', { cookie: owner.cookie })).data.webhooks.find((w) => w.url === 'https://example.com/hook');
  assert.deepEqual(publicHook.events, ['item.uploaded']);
  expect(await request(`/webhooks/${publicHook.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'delete');

  // --- Create, secret shown once, ownership --------------------------------------------------------
  const okHook = await create(`${receiver}/ok`);
  expect(okHook, 201, 'create receiver webhook');
  assert.match(okHook.data.secret, /^whsec_[A-Za-z0-9_-]{43}$/);
  secrets['/ok'] = okHook.data.secret;
  const listed = await request('/webhooks', { cookie: owner.cookie });
  assert.ok(!JSON.stringify(listed.data).includes(okHook.data.secret), 'the secret is never listed again');
  assert.ok(!JSON.stringify(sql(`SELECT * FROM webhooks WHERE id = '${okHook.data.id}'`)).includes(okHook.data.secret), 'the secret is sealed at rest');
  assert.equal((await request('/webhooks', { cookie: other.cookie })).data.webhooks.length, 0, 'other accounts see no webhooks');
  expect(await request(`/webhooks/${okHook.data.id}`, { method: 'PATCH', cookie: other.cookie, body: { active: false } }), 404, 'others cannot edit');
  expect(await request(`/webhooks/${okHook.data.id}`, { method: 'DELETE', cookie: other.cookie }), 404, 'others cannot delete');
  expect(await request(`/webhooks/${okHook.data.id}/test`, { method: 'POST', cookie: other.cookie }), 404, 'others cannot test');

  // --- Ping ---------------------------------------------------------------------------------------
  const ping = await request(`/webhooks/${okHook.data.id}/test`, { method: 'POST', cookie: owner.cookie });
  expect(ping, 200, 'send test');
  assert.equal(ping.data.delivery.status, 'ok', `ping delivered: ${JSON.stringify(ping.data)}`);
  assert.equal(ping.data.delivery.responseCode, 200);
  const [pinged] = await waitFor((r) => r.event === 'ping', 'ping');
  assert.ok(pinged.valid, 'the receiver verifies the ping signature');
  assert.equal(pinged.body.event, 'ping');
  assert.equal(pinged.body.id, pinged.delivery, 'body id matches the delivery header');

  // --- Events -------------------------------------------------------------------------------------
  const t = Date.now();
  const itemId = `i_wh${t}`;
  sql(`INSERT INTO items (id, owner_id, kind, enc_meta, wrapped_key, size, parts, status, created_at, updated_at)
       VALUES ('${itemId}', '${owner.id}', 'photo', 'x', 'x', 1234, '{"thumb":0,"preview":0,"orig":0}', 'uploading', ${t}, ${t});`);
  expect(await request(`/items/${itemId}/complete`, { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'complete upload');
  const [uploaded] = await waitFor((r) => r.event === 'item.uploaded', 'item.uploaded');
  assert.ok(uploaded.valid);
  assert.deepEqual(uploaded.body.data, { itemId, size: 1234 });
  expect(await request(`/items/${itemId}/complete`, { method: 'POST', cookie: owner.cookie, body: {} }), 200, 'complete again');

  const album = await request('/albums', { method: 'POST', cookie: owner.cookie, body: { encMeta: 'example-not-real-album-meta', wrappedAlbumKey: 'example-not-real-album-key' } });
  expect(album, 200, 'create album');
  expect(await request(`/albums/${album.data.id}/items`, { method: 'POST', cookie: owner.cookie, body: { items: [{ itemId, wrappedItemKey: 'example-not-real-key' }] } }), 200, 'add to album');
  const [added] = await waitFor((r) => r.event === 'album.item_added', 'album.item_added');
  assert.deepEqual(added.body.data, { albumId: album.data.id, itemIds: [itemId], count: 1, addedBy: owner.id });

  const shareId = 's_' + b64u(crypto.getRandomValues(new Uint8Array(15)));
  expect(await request('/shares', { method: 'POST', cookie: owner.cookie, body: { id: shareId, kind: 'album', albumId: album.data.id, encTitle: 'x', wrappedAlbumKey: 'x', ownerMeta: 'x', allowDownload: true } }), 200, 'create share');
  expect(await request(`/public/shares/${shareId}/open`, { method: 'POST', body: {} }), 200, 'visitor opens');
  expect(await request(`/public/shares/${shareId}/open`, { method: 'POST', body: {} }), 200, 'visitor opens again');
  const viewed = await waitFor((r) => r.event === 'share.viewed', 'share.viewed');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(received.filter((r) => r.event === 'share.viewed').length, 1, 'share.viewed follows the hourly throttle');
  assert.deepEqual(viewed[0].body.data, { shareId, views: 1 });

  expect(await request(`/items/${itemId}`, { method: 'PATCH', cookie: owner.cookie, body: { deleted: true } }), 200, 'trash item');
  const [trashed] = await waitFor((r) => r.event === 'item.deleted', 'item.deleted');
  assert.deepEqual(trashed.body.data, { itemIds: [itemId], count: 1, permanent: false });

  const token = 'example-not-real-upload-token';
  sql(`INSERT INTO drops (id, owner_id, album_id, enc_title, public_key, wrapped_private_key, wrapped_title_key, expires_at, max_files, max_bytes, created_at)
       VALUES ('d_wh${t}', '${owner.id}', '${album.data.id}', 'x', 'x', 'x', 'x', ${t + 86_400_000}, 10, 1000, ${t});
       INSERT INTO drop_uploads (id, drop_id, owner_id, kind, enc_meta, ephemeral_public_key, wrapped_item_key, size, parts, upload_token_hash, status, created_at)
       VALUES ('i_whdrop${t}', 'd_wh${t}', '${owner.id}', 'photo', 'x', 'x', 'x', 0, '{"thumb":0,"preview":0,"orig":0}', '${createHash('sha256').update(token).digest('hex')}', 'uploading', ${t});`);
  expect(await request(`/public/drops/d_wh${t}/uploads/i_whdrop${t}/complete`, { method: 'POST', body: {}, headers: { 'x-drop-upload': token } }), 200, 'guest completes');
  const [drop] = await waitFor((r) => r.event === 'drop.upload_received', 'drop.upload_received');
  assert.deepEqual(drop.body.data, { dropId: `d_wh${t}`, albumId: album.data.id, uploadId: `i_whdrop${t}`, pending: 1 });

  sql(`INSERT INTO automations (id, owner_id, name, config_json, api_key_id, api_key_enc, created_at, updated_at) VALUES ('a_wh${t}', '${owner.id}', 'x', '{}', 'k_x', 'x', ${t}, ${t});
       INSERT INTO automation_jobs (id, automation_id, owner_id, job_name, source_enc, config_json, status, runner_id, created_at, updated_at) VALUES
         ('j_whok${t}', 'a_wh${t}', '${owner.id}', 'x', 'x', '{}', 'running', 'test-runner', ${t}, ${t}),
         ('j_whbad${t}', 'a_wh${t}', '${owner.id}', 'x', 'x', '{}', 'running', 'test-runner', ${t}, ${t});`);
  const runner = { 'x-automation-runner-token': runnerToken, 'x-automation-runner-id': 'test-runner' };
  expect(await request(`/automations/runner/jobs/j_whok${t}/complete`, { method: 'POST', headers: runner, body: { results: [{ itemId: 'i_x', name: 'x', size: 1 }] } }), 200, 'job done');
  expect(await request(`/automations/runner/jobs/j_whbad${t}/complete`, { method: 'POST', headers: runner, body: { error: 'example failure' } }), 200, 'job failed');
  const [done] = await waitFor((r) => r.event === 'automation.done', 'automation.done');
  const [failed] = await waitFor((r) => r.event === 'automation.failed', 'automation.failed');
  assert.deepEqual(done.body.data, { jobId: `j_whok${t}`, automationId: `a_wh${t}`, itemCount: 1 });
  assert.equal(failed.body.data.jobId, `j_whbad${t}`);

  assert.ok(received.filter((r) => r.path === '/ok').every((r) => r.valid), 'every delivery carries a valid signature');
  for (const r of received) assert.ok(!/example-not-real-(album|vault)/.test(JSON.stringify(r.body)), 'payloads carry no encrypted blobs or names');

  // Subscriptions filter events.
  expect(await request(`/webhooks/${okHook.data.id}`, { method: 'PATCH', cookie: owner.cookie, body: { events: ['automation.failed'] } }), 200, 'narrow events');
  const before = received.length;
  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: false } }), 200, 'restore');
  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: true } }), 200, 'trash again');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(received.length, before, 'unsubscribed events are not sent');

  // --- Failures, retries, redirects and auto-disable -------------------------------------------------
  const failHook = await create(`${receiver}/fail`, ['item.deleted']);
  expect(failHook, 201, 'create failing webhook');
  secrets['/fail'] = failHook.data.secret;
  const failPing = await request(`/webhooks/${failHook.data.id}/test`, { method: 'POST', cookie: owner.cookie });
  assert.equal(failPing.data.delivery.status, 'failed', 'a failed ping is reported');
  assert.equal(sql(`SELECT failure_count FROM webhooks WHERE id = '${failHook.data.id}'`)[0].failure_count, 0, 'pings don’t count toward auto-disable');

  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: false } }), 200, 'restore');
  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: true } }), 200, 'trash → failing delivery');
  await waitFor((r) => r.path === '/fail' && r.event === 'item.deleted', 'first failing attempt');
  await new Promise((r) => setTimeout(r, 300));
  const deliveryOf = () => sql(`SELECT id, status, attempts, next_attempt_at, response_code FROM webhook_deliveries WHERE webhook_id = '${failHook.data.id}' AND event = 'item.deleted'`)[0];
  let d = deliveryOf();
  assert.equal(d.status, 'retrying');
  assert.equal(d.attempts, 1);
  assert.equal(d.response_code, 500);
  assert.ok(d.next_attempt_at - Date.now() > 30_000 && d.next_attempt_at - Date.now() <= 60_000, 'first retry about a minute later');
  await runCron();
  assert.equal(deliveryOf().attempts, 1, 'not retried before it is due');
  for (const n of [2, 3, 4]) {
    sql(`UPDATE webhook_deliveries SET next_attempt_at = ${Date.now() - 1000} WHERE id = '${d.id}'`);
    await runCron();
    d = deliveryOf();
    assert.equal(d.attempts, n, `attempt ${n} from the cron`);
  }
  assert.equal(d.status, 'failed', 'gives up after 4 attempts');
  assert.equal(sql(`SELECT failure_count FROM webhooks WHERE id = '${failHook.data.id}'`)[0].failure_count, 4);
  const retriedDeliveries = received.filter((r) => r.path === '/fail' && r.event === 'item.deleted');
  assert.equal(new Set(retriedDeliveries.map((r) => r.delivery)).size, 1, 'retries reuse the delivery id');
  assert.ok(retriedDeliveries.every((r) => r.valid), 'retries are re-signed with a fresh timestamp');

  const redirectHook = await create(`${receiver}/redirect`, ['item.deleted']);
  secrets['/redirect'] = redirectHook.data.secret;
  const redirectPing = await request(`/webhooks/${redirectHook.data.id}/test`, { method: 'POST', cookie: owner.cookie });
  assert.equal(redirectPing.data.delivery.status, 'failed', 'redirects count as failures');
  assert.equal(redirectPing.data.delivery.responseCode, 302);
  assert.equal(received.filter((r) => r.path !== '/redirect' && r.event === 'ping' && r.body.webhookId === redirectHook.data.id).length, 0, 'the redirect is not followed');
  expect(await request(`/webhooks/${redirectHook.data.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'delete redirect hook');

  sql(`UPDATE webhooks SET failure_count = 19 WHERE id = '${failHook.data.id}'`);
  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: false } }), 200, 'restore');
  expect(await request('/items/batch', { method: 'POST', cookie: owner.cookie, body: { ids: [itemId], deleted: true } }), 200, 'trash → 20th failure');
  let hookRow;
  for (let i = 0; i < 40; i++) {
    hookRow = sql(`SELECT active, failure_count FROM webhooks WHERE id = '${failHook.data.id}'`)[0];
    if (!hookRow.active) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(hookRow.active, 0, 'turned off after 20 consecutive failures');
  assert.equal(sql(`SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook_id = '${failHook.data.id}' AND status = 'retrying'`)[0].n, 0, 'pending retries are cancelled');
  const notes = (await request('/notifications', { cookie: owner.cookie })).data.items;
  assert.ok(notes.some((n) => n.type === 'webhook_disabled' && n.webhookId === failHook.data.id), 'the owner is notified');
  const reenabled = await request(`/webhooks/${failHook.data.id}`, { method: 'PATCH', cookie: owner.cookie, body: { active: true } });
  assert.equal(reenabled.data.failureCount, 0, 'turning it back on resets the failure streak');

  // --- History and cleanup ------------------------------------------------------------------------
  const history = await request(`/webhooks/${okHook.data.id}/deliveries`, { cookie: owner.cookie });
  expect(history, 200, 'delivery history');
  assert.ok(history.data.deliveries.length >= 8 && history.data.deliveries.length <= 20);
  assert.ok(history.data.deliveries.every((x) => !('body' in x)), 'history doesn’t echo payloads');
  sql(`UPDATE webhook_deliveries SET created_at = ${Date.now() - 31 * 86_400_000} WHERE webhook_id = '${okHook.data.id}'`);
  await runCron('17 3 * * *');
  assert.equal(sql(`SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook_id = '${okHook.data.id}'`)[0].n, 0, 'old deliveries are pruned daily');
  expect(await request(`/webhooks/${okHook.data.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'delete webhook');
  assert.equal(sql(`SELECT COUNT(*) AS n FROM webhooks WHERE id = '${okHook.data.id}'`)[0].n, 0);

  console.log('Webhook checks passed: URL safety, sealed one-time secret, ownership, signed ping, all 7 events, subscriptions, throttled share views, retries with backoff, redirect = failure, auto-disable + notification, history, prune.');
} finally {
  server.close();
}
