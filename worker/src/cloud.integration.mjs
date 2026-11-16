import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';

// Start Wrangler with fake credentials and the mock provider, for example:
//   wrangler dev --env test --port 8788 --persist-to <fresh dir> \
//     --var SERVER_SECRET:example-not-real-server-secret --var AUTOMATION_RUNNER_TOKEN:example-not-real-runner \
//     --var CLOUD_PROVIDER_TEST_ORIGIN:http://127.0.0.1:8791 --var GOOGLE_CLIENT_ID:example-not-real ... (all 8 provider vars)
//   MOMENTS_API_TEST_ORIGIN=http://127.0.0.1:8788 MOMENTS_TEST_RUNNER_TOKEN=example-not-real-runner npm run test:api:cloud
const origin = process.env.MOMENTS_API_TEST_ORIGIN;
if (!origin) throw new Error('Set MOMENTS_API_TEST_ORIGIN to a local Wrangler test Worker URL.');
const runnerToken = process.env.MOMENTS_TEST_RUNNER_TOKEN || '';
const mockPort = Number(process.env.MOMENTS_CLOUD_MOCK_PORT || 8791);

/** Mock provider: paths arrive as /<provider host>/<path> via CLOUD_PROVIDER_TEST_ORIGIN. */
const mock = {
  expectedChallenge: '', exchanges: 0, refreshes: 0, revocations: 0, refreshMode: 'ok', lastBearer: '',
  server: null, close() { this.server?.closeAllConnections(); this.server?.close(); },
};
mock.server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const form = new URLSearchParams(Buffer.concat(chunks).toString());
  const url = new URL(req.url || '/', 'http://mock');
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (url.pathname === '/oauth2.googleapis.com/token' && form.get('grant_type') === 'authorization_code') {
    const verifier = form.get('code_verifier') || '';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (form.get('code') !== 'mock-auth-code' || challenge !== mock.expectedChallenge || form.get('client_secret') !== 'example-not-real') {
      return send(400, { error: 'invalid_grant', error_description: 'PKCE or client check failed' });
    }
    mock.exchanges++;
    return send(200, { access_token: 'example-not-real-access-0', refresh_token: 'example-not-real-refresh', expires_in: 1, token_type: 'Bearer' });
  }
  if (url.pathname === '/oauth2.googleapis.com/token' && form.get('grant_type') === 'refresh_token') {
    if (mock.refreshMode === 'invalid_grant') return send(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    mock.refreshes++;
    return send(200, { access_token: 'example-not-real-access-refreshed-' + mock.refreshes, expires_in: 1, token_type: 'Bearer' });
  }
  if (url.pathname === '/oauth2.googleapis.com/revoke') { mock.revocations++; return send(200, {}); }
  if (url.pathname === '/openidconnect.googleapis.com/v1/userinfo') return send(200, { email: 'cloud-test@example.com' });
  if (url.pathname === '/www.googleapis.com/drive/v3/files') {
    mock.lastBearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    return send(200, { files: [{ id: 'drive-file-1', name: 'photo.jpg', mimeType: 'image/jpeg', size: '5', modifiedTime: '2026-01-02T00:00:00Z' }] });
  }
  return send(404, { error: 'unhandled mock route ' + url.pathname });
});
mock.server.listen(mockPort, '127.0.0.1');
await once(mock.server, 'listening');
const api = origin.replace(/\/$/, '') + '/api';
const appOrigin = new URL(origin).origin;
const authKey = 'example-not-real-cloud-auth-key';
const headers = { 'content-type': 'application/json', 'x-moments': '1', origin: appOrigin, referer: appOrigin + '/' };
const username = () => ('cloudtest' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)).slice(0, 24);

async function request(path, { method = 'GET', body, cookie } = {}) {
  const requestHeaders = new Headers(headers);
  if (cookie) requestHeaders.set('cookie', cookie);
  if (cookie && stepUps.has(cookie)) requestHeaders.set('x-step-up', stepUps.get(cookie));
  const response = await fetch(api + path, {
    method, headers: requestHeaders, redirect: 'manual',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? null };
}

// Phase 6.4: dangerous actions need a step-up token from /me/reauth, sent as x-step-up.
const stepUps = new Map();
async function stepUp(cookie, key = authKey, code) {
  const r = await request('/me/reauth', { method: 'POST', cookie, body: { authKey: key, code } });
  const token = r.data?.token;
  assert.ok(token, `step-up failed: ${JSON.stringify(r.data)}`);
  stepUps.set(cookie, token);
}


async function signup() {
  const result = await request('/auth/signup', { method: 'POST', body: {
    username: username(), kdfSalt: Buffer.from('cloud-integration-salt').toString('base64url'),
    kdfIterations: 310_000, authKey,
    wrappedVaultKey: 'example-not-real-vault-wrap', wrappedHashKey: 'example-not-real-hash-wrap',
  } });
  assert.equal(result.response.status, 200);
  assert.ok(result.cookie);
  await stepUp(result.cookie);
  return result.cookie;
}

async function begin(provider, cookie, entireDrive = false) {
  const result = await request('/cloud/' + provider + '/connect', { method: 'POST', cookie, body: { entireDrive } });
  assert.equal(result.response.status, 200, result.data?.error || 'OAuth connect should start');
  const authorize = new URL(result.data.authorizeUrl);
  assert.ok(authorize.searchParams.get('state'));
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorize.searchParams.get('code_challenge') || '', /^[A-Za-z0-9_-]{43}$/);
  assert.equal(authorize.searchParams.get('redirect_uri'), appOrigin + '/api/cloud/' + provider + '/callback');
  return authorize;
}

const anonymous = await request('/cloud/providers');
assert.equal(anonymous.response.status, 401, 'cloud account details require a signed-in session');

const owner = await signup();
const other = await signup();
const configured = await request('/cloud/providers', { cookie: owner });
assert.equal(configured.response.status, 200);
const providers = new Set(configured.data.providers.filter((provider) => provider.configured).map((provider) => provider.id));
for (const provider of ['google', 'dropbox', 'onedrive']) assert.ok(providers.has(provider), provider + ' test credentials must be configured');

const google = await begin('google', owner);
const googleScopes = google.searchParams.get('scope').split(' ');
assert.ok(googleScopes.includes('https://www.googleapis.com/auth/drive.file'));
assert.ok(!googleScopes.includes('https://www.googleapis.com/auth/drive.readonly'));
assert.equal(google.searchParams.get('access_type'), 'offline');
assert.equal(google.searchParams.get('include_granted_scopes'), 'true');

const wrongSession = await request('/cloud/google/callback?state=' + encodeURIComponent(google.searchParams.get('state')) + '&error=access_denied', { cookie: other });
assert.equal(wrongSession.response.status, 400, 'OAuth state cannot move between signed-in accounts');

const denied = await request('/cloud/google/callback?state=' + encodeURIComponent(google.searchParams.get('state')) + '&error=access_denied', { cookie: owner });
assert.equal(denied.response.status, 302);
assert.match(denied.response.headers.get('location') || '', /\/cloud-transfers\?cloud=denied$/);
const replay = await request('/cloud/google/callback?state=' + encodeURIComponent(google.searchParams.get('state')) + '&error=access_denied', { cookie: owner });
assert.equal(replay.response.status, 400, 'OAuth state is one use');

const fullDrive = await begin('google', owner, true);
const fullScopes = fullDrive.searchParams.get('scope').split(' ');
assert.ok(fullScopes.includes('https://www.googleapis.com/auth/drive.file'));
assert.ok(fullScopes.includes('https://www.googleapis.com/auth/drive.readonly'));

const dropbox = await begin('dropbox', owner);
assert.equal(dropbox.searchParams.get('token_access_type'), 'offline');
assert.ok(dropbox.searchParams.get('scope').includes('files.content.read'));
const onedrive = await begin('onedrive', owner);
assert.ok(onedrive.searchParams.get('scope').includes('offline_access'));
assert.ok(onedrive.searchParams.get('scope').includes('Files.ReadWrite'));

console.log('Cloud OAuth session binding, PKCE, provider scopes, and one-use state integration checks passed.');

// ---------------------------------------------------------------------------
// Full flow against the mock provider (Worker started with
// --var CLOUD_PROVIDER_TEST_ORIGIN:http://127.0.0.1:<MOMENTS_CLOUD_MOCK_PORT>).
// ---------------------------------------------------------------------------
if (!runnerToken) {
  console.log('Skipped mock-provider flow: set MOMENTS_TEST_RUNNER_TOKEN to the Worker AUTOMATION_RUNNER_TOKEN var.');
  mock.close();
  process.exit(0);
}

async function connectGoogle(cookie) {
  const authorize = await begin('google', cookie);
  mock.expectedChallenge = authorize.searchParams.get('code_challenge');
  const callback = await request('/cloud/google/callback?state=' + encodeURIComponent(authorize.searchParams.get('state')) + '&code=mock-auth-code', { cookie });
  assert.equal(callback.response.status, 302, callback.data?.error || 'callback should exchange the code');
  assert.match(callback.response.headers.get('location') || '', /\/cloud-transfers\?cloud=google-connected$/);
  const listed = await request('/cloud/connections', { cookie });
  const connection = listed.data.connections.find((entry) => entry.provider === 'google');
  assert.ok(connection, 'connected account is listed');
  return { connection, raw: JSON.stringify(listed.data) };
}

function transferKey() {
  const apiKey = 'mom_live_' + randomBytes(20).toString('hex');
  return { apiKey, keyHash: createHash('sha256').update(apiKey).digest('hex'), keyPrefix: apiKey.slice(0, 14), vaultKeyEnc: 'example-not-real-vault-envelope' };
}
async function keyError(apiKey) {
  const result = await fetch(api + '/v1/items', { headers: { authorization: 'Bearer ' + apiKey } });
  return { status: result.status, error: (await result.json().catch(() => ({}))).error || '' };
}
const runnerHeaders = (token = runnerToken) => ({ 'x-automation-runner-token': token, 'x-automation-runner-id': 'integration-runner' });
async function runner(path, { method = 'GET', body, token } = {}) {
  const separator = path.includes('?') ? '&' : '?';
  const response = await fetch(api + '/automations/runner/cloud/' + path + separator + 'worker=azure', {
    method, headers: { ...headers, ...runnerHeaders(token) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, data: await response.json().catch(() => null) };
}
async function startTransfer(cookie, connectionId, key) {
  return request('/cloud/transfers', { method: 'POST', cookie, body: {
    connectionId, direction: 'import', scope: 'selected',
    selection: [{ id: 'drive-file-1', name: 'photo.jpg', size: 5, mimeType: 'image/jpeg', modifiedTime: '2026-01-02T00:00:00Z' }],
    options: { fileTypeFilter: 'all', skipDuplicates: false }, ...key,
  } });
}

// 1. Authorization code + PKCE exchange stores tokens server-side only.
const first = await connectGoogle(owner);
assert.equal(mock.exchanges, 1);
assert.equal(first.connection.label, 'cloud-test@example.com');
assert.equal(first.connection.status, 'connected');
for (const secret of ['example-not-real-access', 'example-not-real-refresh']) {
  assert.ok(!first.raw.includes(secret), 'provider tokens never reach the browser listing');
}

// 2. Expiring access token is refreshed through the refresh token before the proxied list.
const listing = await request('/cloud/connections/' + first.connection.id + '/list', { cookie: owner });
assert.equal(listing.response.status, 200, listing.data?.error);
assert.equal(mock.refreshes, 1, 'expired access token triggers a refresh');
assert.equal(mock.lastBearer, 'example-not-real-access-refreshed-1');
assert.deepEqual(listing.data.items.map((item) => item.name), ['photo.jpg']);
const foreign = await request('/cloud/connections/' + first.connection.id + '/list', { cookie: other });
assert.equal(foreign.response.status, 404, 'another account cannot use this connection');

// 3. Transfer lifecycle on the runner; the dedicated key is revoked when it ends.
const key = transferKey();
const created = await startTransfer(owner, first.connection.id, key);
assert.equal(created.response.status, 201, created.data?.error);
const transferId = created.data.transfer.id;
assert.equal((await request('/cloud/transfers/' + transferId, { cookie: other })).response.status, 404);
assert.match((await keyError(key.apiKey)).error, /write permission/, 'transfer key is live but upload-only before it ends');
assert.equal((await runner('next', { token: 'example-not-real-wrong-token' })).response.status, 401);

const claim = await runner('next');
assert.equal(claim.response.status, 200, claim.data?.error);
assert.equal(claim.data.transfer?.id, transferId, 'runner claims the queued transfer (use a fresh --persist-to dir)');
assert.equal((await runner(transferId + '/key')).data.apiKey, key.apiKey);
const runnerToken1 = await runner(transferId + '/token');
assert.equal(runnerToken1.response.status, 200);
assert.equal(runnerToken1.response.headers.get('cache-control'), 'no-store');
assert.ok(!('refreshToken' in runnerToken1.data), 'runner only receives a short-lived access token');
const queued = await runner(transferId + '/files');
assert.equal(queued.data.files.length, 1);
const progress = await runner(transferId + '/files/' + queued.data.files[0].id + '/progress', { method: 'POST', body: { status: 'complete', size: 5, itemId: 'i_integrationitem00001' } });
assert.equal(progress.response.status, 200, progress.data?.error);
const finished = await runner(transferId + '/finish', { method: 'POST', body: {} });
assert.equal(finished.data?.status, 'complete', finished.data?.error);
assert.match((await keyError(key.apiKey)).error, /Invalid or revoked/, 'transfer key is revoked when the transfer ends');
const history = await request('/cloud/transfers/' + transferId, { cookie: owner });
assert.equal(history.data.transfer.doneFiles, 1);

// 4. invalid_grant on refresh flips the connection to reauth_required.
mock.refreshMode = 'invalid_grant';
const revoked = await request('/cloud/connections/' + first.connection.id + '/list', { cookie: owner });
assert.equal(revoked.response.status, 409);
assert.match(revoked.data.error, /Reconnect Google Drive/);
const afterRevoke = await request('/cloud/connections', { cookie: owner });
assert.equal(afterRevoke.data.connections.find((entry) => entry.id === first.connection.id).status, 'reauth_required');
assert.equal((await startTransfer(owner, first.connection.id, transferKey())).response.status, 409, 'no new transfer until reconnected');
mock.refreshMode = 'ok';

// 5. Disconnect revokes live transfer keys and frees the runner slot they held.
const second = await connectGoogle(owner);
assert.equal(second.connection.status, 'connected', 'reconnecting clears the reauth notice');
const liveKey = transferKey();
const live = await startTransfer(owner, second.connection.id, liveKey);
assert.equal(live.response.status, 201, live.data?.error);
assert.equal((await runner('next')).data.transfer?.id, live.data.transfer.id);
const removed = await request('/cloud/connections/' + second.connection.id, { method: 'DELETE', cookie: owner });
assert.equal(removed.response.status, 200, removed.data?.error);
assert.equal(mock.revocations, 1, 'Google token is revoked at the provider');
assert.match((await keyError(liveKey.apiKey)).error, /Invalid or revoked/, 'disconnect revokes running transfer keys');
const third = await connectGoogle(owner);
const ids = [];
for (let index = 0; index < 2; index++) {
  const next = await startTransfer(owner, third.connection.id, transferKey());
  assert.equal(next.response.status, 201, next.data?.error);
  ids.push(next.data.transfer.id);
}
const claimed = [(await runner('next')).data.transfer?.id, (await runner('next')).data.transfer?.id];
assert.deepEqual(claimed, ids, 'both runner slots are free again after disconnect');
assert.equal((await runner('next')).data.transfer, null, 'at most two transfers run at once');
for (const id of ids) await request('/cloud/transfers/' + id + '/cancel', { method: 'POST', cookie: owner });

mock.close();
console.log('Cloud mock-provider flow passed: code exchange, refresh, runner lifecycle, key revocation, invalid_grant reauth, disconnect cleanup, two-slot limit.');
