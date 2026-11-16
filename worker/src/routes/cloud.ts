import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { body, fail, newId, now, requireAuth, safeEqual, sha256Hex, str, type App, type Ctx } from '../lib';
import { recordSecurityEvent } from '../security';
import { checkStepUp } from '../stepup';
import { createCloudProviderAdapter, matchesCloudFileType } from '../cloud/providers.mjs';
import { createOAuthState, createPkcePair, parseOAuthState } from '../cloud/oauth-state.mjs';
import { failureTransition, progressTransition, summarizeFileStats } from '../cloud/transfer-policy.mjs';

type Provider = 'google' | 'dropbox' | 'onedrive';
interface Credentials { clientId: string; clientSecret: string; apiKey?: string; appId?: string }
interface ConnectionRow {
  id: string; owner_id: string; provider: Provider; label_enc: string; token_enc: string;
  scopes: string; status: string; reauth_reason: string | null; expires_at: number | null;
  created_at: number; updated_at: number;
}
interface SavedTokens { accessToken: string; refreshToken: string; expiresAt: number; tokenType?: string }
interface OAuthStateRow {
  nonce: string; owner_id: string; provider: Provider; session_hash: string; verifier_enc: string;
  redirect_uri: string; scopes_json: string; expires_at: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const PROVIDERS: Provider[] = ['google', 'dropbox', 'onedrive'];
const PROVIDER_LABEL: Record<Provider, string> = { google: 'Google Drive', dropbox: 'Dropbox', onedrive: 'OneDrive' };
const OAUTH_TTL = 5 * 60_000;

function providerName(value: string): Provider {
  if (!PROVIDERS.includes(value as Provider)) fail(404, 'Cloud provider not found');
  return value as Provider;
}
function configFor(provider: Provider, env: App['Bindings']): Credentials | null {
  if (provider === 'google') {
    return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_API_KEY && env.GOOGLE_APP_ID
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, apiKey: env.GOOGLE_API_KEY, appId: env.GOOGLE_APP_ID } : null;
  }
  if (provider === 'dropbox') {
    return env.DROPBOX_APP_KEY && env.DROPBOX_APP_SECRET
      ? { clientId: env.DROPBOX_APP_KEY, clientSecret: env.DROPBOX_APP_SECRET } : null;
  }
  return env.MS_CLIENT_ID && env.MS_CLIENT_SECRET ? { clientId: env.MS_CLIENT_ID, clientSecret: env.MS_CLIENT_SECRET } : null;
}
function b64u(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(value: string) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function seal(env: App['Bindings'], value: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('moments-cloud-secret-v1') },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(value)));
  const valueBytes = new Uint8Array(salt.length + iv.length + ciphertext.length);
  valueBytes.set(salt); valueBytes.set(iv, salt.length); valueBytes.set(ciphertext, salt.length + iv.length);
  return b64u(valueBytes);
}
async function open(env: App['Bindings'], sealed: string) {
  const data = fromB64u(sealed);
  if (data.length < 44) throw new Error('Invalid sealed cloud credential');
  const material = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: data.subarray(0, 16), info: enc.encode('moments-cloud-secret-v1') },
    material, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(16, 28) }, key, data.subarray(28)));
}
function oauthEndpoints(provider: Provider) {
  if (provider === 'google') return { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' };
  if (provider === 'dropbox') return { authorize: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropbox.com/oauth2/token' };
  return { authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token' };
}
function requestedScopes(provider: Provider, entireDrive: boolean) {
  if (provider === 'google') return [
    'openid', 'email', 'profile', 'https://www.googleapis.com/auth/drive.file',
    ...(entireDrive ? ['https://www.googleapis.com/auth/drive.readonly'] : []),
  ];
  if (provider === 'dropbox') return ['account_info.read', 'files.metadata.read', 'files.content.read', 'files.content.write'];
  return ['offline_access', 'User.Read', 'Files.ReadWrite'];
}
function safeOrigin(c: Ctx) {
  const origin = c.req.header('origin');
  const referer = c.req.header('referer');
  if (!origin || !referer) fail(400, 'Could not confirm the Moments page that started this connection.');
  let parsedOrigin: URL; let parsedReferer: URL;
  try { parsedOrigin = new URL(origin); parsedReferer = new URL(referer); } catch { fail(400, 'Invalid connection origin'); }
  if (parsedOrigin!.origin !== parsedReferer!.origin || (parsedOrigin!.protocol !== 'https:' && parsedOrigin!.hostname !== 'localhost' && parsedOrigin!.hostname !== '127.0.0.1')) fail(403, 'Cloud connection must start from the signed-in Moments page.');
  return parsedOrigin!.origin;
}
function authHeaders(token: string) { return { Authorization: `Bearer ${token}` }; }
/**
 * Test-only: when CLOUD_PROVIDER_TEST_ORIGIN is a loopback http origin, provider calls go to
 * `<origin>/<provider host><path>` on a local mock server. Any other value is ignored, so a
 * misconfigured production Worker still talks only to the real providers.
 */
function providerFetch(env: App['Bindings']): typeof fetch {
  const raw = env.CLOUD_PROVIDER_TEST_ORIGIN;
  if (!raw) return fetch;
  let mock: URL;
  try { mock = new URL(raw); } catch { return fetch; }
  if (mock.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(mock.hostname)) return fetch;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === mock.hostname) return fetch(input, init);
    return fetch(`${mock.origin}/${url.hostname}${url.pathname}${url.search}`, init);
  }) as typeof fetch;
}
function adapter(c: Ctx, provider: Provider) { return createCloudProviderAdapter(provider, providerFetch(c.env)); }
async function exchangeCode(env: App['Bindings'], provider: Provider, credentials: Credentials, code: string, verifier: string, redirectUri: string) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code', code, client_id: credentials.clientId, redirect_uri: redirectUri, code_verifier: verifier,
  });
  form.set('client_secret', credentials.clientSecret);
  const response = await providerFetch(env)(oauthEndpoints(provider).token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof result.access_token !== 'string') throw new Error(String(result.error_description || result.error || 'Provider authorization failed').slice(0, 200));
  return result;
}
async function userLabel(env: App['Bindings'], provider: Provider, accessToken: string) {
  const url = provider === 'google' ? 'https://openidconnect.googleapis.com/v1/userinfo'
    : provider === 'dropbox' ? 'https://api.dropboxapi.com/2/users/get_current_account'
      : 'https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName,mail';
  const init = provider === 'dropbox'
    ? { method: 'POST', headers: { ...authHeaders(accessToken), 'Content-Type': 'application/json' }, body: 'null' }
    : { headers: authHeaders(accessToken) };
  try {
    const response = await providerFetch(env)(url, init);
    if (!response.ok) return PROVIDER_LABEL[provider];
    const data = await response.json() as Record<string, any>;
    return String(provider === 'google' ? data.email || data.name
      : provider === 'dropbox' ? data.email || data.name?.display_name
        : data.mail || data.userPrincipalName || data.displayName || PROVIDER_LABEL[provider]).slice(0, 180);
  } catch { return PROVIDER_LABEL[provider]; }
}
async function ownConnection(c: Ctx, id: string) {
  const row = await c.env.DB.prepare('SELECT * FROM cloud_connections WHERE id = ? AND owner_id = ?')
    .bind(id, c.get('userId')).first<ConnectionRow>();
  if (!row) fail(404, 'Connected account not found');
  return row!;
}
async function markReauth(c: Ctx, row: ConnectionRow, reason: string) {
  await c.env.DB.prepare('UPDATE cloud_connections SET status = ?, reauth_reason = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
    .bind('reauth_required', reason.slice(0, 180), now(), row.id, row.owner_id).run();
}
async function freshAccessToken(c: Ctx, row: ConnectionRow): Promise<{ token: string; expiresAt: number }> {
  if (row.status === 'reauth_required') fail(409, `Reconnect ${PROVIDER_LABEL[row.provider]} to continue.`);
  const saved = JSON.parse(await open(c.env, row.token_enc)) as SavedTokens;
  if (saved.expiresAt > now() + 60_000) return { token: saved.accessToken, expiresAt: saved.expiresAt };
  const credentials = configFor(row.provider, c.env);
  if (!credentials || !saved.refreshToken) {
    await markReauth(c, row, 'Provider authorization expired');
    fail(409, `Reconnect ${PROVIDER_LABEL[row.provider]} to continue.`);
  }
  try {
    const refreshed = await adapter(c, row.provider).refreshToken({
      refreshToken: saved.refreshToken, clientId: credentials!.clientId, clientSecret: credentials!.clientSecret,
    }) as Record<string, any>;
    const expiresAt = now() + Math.max(60, Number(refreshed.expires_in) || 3600) * 1000;
    const updated: SavedTokens = {
      accessToken: String(refreshed.access_token), refreshToken: String(refreshed.refresh_token || saved.refreshToken),
      expiresAt, tokenType: String(refreshed.token_type || 'Bearer'),
    };
    await c.env.DB.prepare('UPDATE cloud_connections SET token_enc = ?, expires_at = ?, status = ?, reauth_reason = NULL, updated_at = ? WHERE id = ? AND owner_id = ?')
      .bind(await seal(c.env, JSON.stringify(updated)), expiresAt, 'connected', now(), row.id, row.owner_id).run();
    return { token: updated.accessToken, expiresAt };
  } catch (error) {
    const code = String((error as { code?: string }).code || '');
    const message = (error as Error).message || '';
    if (code === 'invalid_grant' || /invalid_grant/i.test(message)) {
      await markReauth(c, row, 'Provider authorization was revoked or expired');
      fail(409, `Reconnect ${PROVIDER_LABEL[row.provider]} to continue.`);
    }
    throw error;
  }
}

export const cloud = new Hono<App>();
cloud.use('/cloud/*', requireAuth);
cloud.use('/cloud', requireAuth);

cloud.get('/cloud/providers', (c) => c.json({
  // All three are listed so the page can show them; unconfigured ones can't be connected yet.
  providers: PROVIDERS.map((provider) => ({ id: provider, name: PROVIDER_LABEL[provider], configured: Boolean(configFor(provider, c.env)) })),
}));

cloud.get('/cloud/connections', async (c) => {
  const rows = await c.env.DB.prepare('SELECT * FROM cloud_connections WHERE owner_id = ? ORDER BY provider')
    .bind(c.get('userId')).all<ConnectionRow>();
  return c.json({ connections: await Promise.all(rows.results.map(async (row) => ({
    id: row.id, provider: row.provider, label: await open(c.env, row.label_enc), status: row.status,
    reauthReason: row.reauth_reason, scopes: JSON.parse(row.scopes) as string[], createdAt: row.created_at, updatedAt: row.updated_at,
  }))) });
});

cloud.post('/cloud/:provider/connect', async (c) => {
  await checkStepUp(c);
  const provider = providerName(c.req.param('provider'));
  const credentials = configFor(provider, c.env);
  if (!credentials) fail(503, `${PROVIDER_LABEL[provider]} is not configured on this server.`);
  const input = await body<{ entireDrive?: boolean }>(c);
  const entireDrive = input.entireDrive === true;
  if (entireDrive && provider !== 'google') fail(400, 'Entire Drive consent is only available for Google Drive.');
  const scopes = requestedScopes(provider, entireDrive);
  const pair = await createPkcePair();
  const nonce = newId('oauth');
  const expiresAt = now() + OAUTH_TTL;
  const state = await createOAuthState(c.env.SERVER_SECRET, { provider, nonce, expiresAt });
  const cookie = getCookie(c, 'moments_session');
  if (!cookie) fail(401, 'Not signed in');
  const redirectUri = new URL(`/api/cloud/${provider}/callback`, safeOrigin(c)).toString();
  await c.env.DB.prepare(
    'INSERT INTO cloud_oauth_states (nonce, owner_id, provider, session_hash, verifier_enc, redirect_uri, scopes_json, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(nonce, c.get('userId'), provider, await sha256Hex(cookie), await seal(c.env, pair.verifier), redirectUri, JSON.stringify(scopes), expiresAt).run();

  const url = new URL(oauthEndpoints(provider).authorize);
  url.searchParams.set('client_id', credentials!.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', pair.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (provider === 'google') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
  } else if (provider === 'dropbox') {
    url.searchParams.set('token_access_type', 'offline');
  }
  return c.json({ authorizeUrl: url.toString() });
});

cloud.get('/cloud/:provider/callback', async (c) => {
  const provider = providerName(c.req.param('provider'));
  const stateText = c.req.query('state') || '';
  const state = await parseOAuthState(c.env.SERVER_SECRET, stateText).catch(() => null);
  if (!state || state.provider !== provider) fail(400, 'Cloud connection state is invalid or expired.');
  const saved = await c.env.DB.prepare('SELECT * FROM cloud_oauth_states WHERE nonce = ? AND provider = ? AND owner_id = ?')
    .bind(state.nonce, provider, c.get('userId')).first<OAuthStateRow>();
  if (!saved || saved.expires_at <= now()) fail(400, 'Cloud connection state is invalid or expired.');
  const cookie = getCookie(c, 'moments_session');
  if (!cookie || !safeEqual(await sha256Hex(cookie), saved.session_hash)) fail(403, 'Cloud connection must finish in the same signed-in session.');
  await c.env.DB.prepare('DELETE FROM cloud_oauth_states WHERE nonce = ?').bind(saved.nonce).run();

  const appOrigin = new URL(saved.redirect_uri).origin;
  if (c.req.query('error')) return c.redirect(new URL('/cloud-transfers?cloud=denied', appOrigin).toString(), 302);
  const code = c.req.query('code');
  if (!code) fail(400, 'Provider did not return an authorization code.');
  const credentials = configFor(provider, c.env);
  if (!credentials) fail(503, `${PROVIDER_LABEL[provider]} is not configured on this server.`);
  const tokenResponse = await exchangeCode(c.env, provider, credentials!, code, await open(c.env, saved.verifier_enc), saved.redirect_uri) as Record<string, any>;
  const expiresAt = now() + Math.max(60, Number(tokenResponse.expires_in) || 3600) * 1000;
  const tokens: SavedTokens = {
    accessToken: String(tokenResponse.access_token), refreshToken: String(tokenResponse.refresh_token || ''),
    expiresAt, tokenType: String(tokenResponse.token_type || 'Bearer'),
  };
  if (!tokens.refreshToken) fail(503, 'The provider did not issue an offline refresh token. Reconnect and approve ongoing access.');
  const label = await userLabel(c.env, provider, tokens.accessToken);
  const id = newId('cloud');
  const timestamp = now();
  await c.env.DB.prepare(
    `INSERT INTO cloud_connections (id, owner_id, provider, label_enc, token_enc, scopes, status, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?)
     ON CONFLICT(owner_id, provider) DO UPDATE SET label_enc = excluded.label_enc, token_enc = excluded.token_enc,
       scopes = excluded.scopes, status = 'connected', reauth_reason = NULL, expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
  ).bind(id, c.get('userId'), provider, await seal(c.env, label), await seal(c.env, JSON.stringify(tokens)), saved.scopes_json, expiresAt, timestamp, timestamp).run();
  await recordSecurityEvent(c, c.get('userId'), 'cloud_account_connected');
  return c.redirect(new URL(`/cloud-transfers?cloud=${provider}-connected`, appOrigin).toString(), 302);
});

cloud.get('/cloud/connections/:id/list', async (c) => {
  const row = await ownConnection(c, c.req.param('id'));
  const { token } = await freshAccessToken(c, row);
  return c.json(await adapter(c, row.provider).listPage(token, {
    path: c.req.query('path') || '', cursor: c.req.query('cursor') || null,
  }));
});
cloud.get('/cloud/connections/:id/stat/:remoteId', async (c) => {
  const row = await ownConnection(c, c.req.param('id'));
  const { token } = await freshAccessToken(c, row);
  return c.json({ item: await adapter(c, row.provider).stat(token, c.req.param('remoteId')) });
});
cloud.get('/cloud/connections/:id/quota', async (c) => {
  const row = await ownConnection(c, c.req.param('id'));
  const { token } = await freshAccessToken(c, row);
  return c.json({ quota: await adapter(c, row.provider).quota(token) });
});
cloud.get('/cloud/connections/:id/browser-token', async (c) => {
  const row = await ownConnection(c, c.req.param('id'));
  const { token, expiresAt } = await freshAccessToken(c, row);
  const credentials = configFor(row.provider, c.env);
  c.header('Cache-Control', 'no-store');
  return c.json({
    accessToken: token, expiresAt, provider: row.provider,
    ...(row.provider === 'google' ? { picker: { apiKey: credentials?.apiKey, appId: credentials?.appId } } : {}),
  });
});

cloud.delete('/cloud/connections/:id', async (c) => {
  const row = await ownConnection(c, c.req.param('id'));
  await checkStepUp(c);
  const tokens = JSON.parse(await open(c.env, row.token_enc)) as SavedTokens;
  const send = providerFetch(c.env);
  try {
    if (row.provider === 'google') {
      await send('https://oauth2.googleapis.com/revoke', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokens.refreshToken || tokens.accessToken }),
      });
    } else if (row.provider === 'dropbox') {
      await send('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: authHeaders(tokens.accessToken) });
    }
  } catch { /* Local removal still succeeds if the provider is temporarily unavailable. */ }
  // Deleting the connection cascades to its transfers, so first revoke their vault-key-bearing
  // transfer API keys and free any runner slot they hold; neither is covered by the cascade.
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE api_keys SET revoked = 1, expires_at = ? WHERE user_id = ? AND revoked = 0
         AND id IN (SELECT api_key_id FROM cloud_transfers WHERE connection_id = ? AND owner_id = ? AND api_key_id IS NOT NULL)`,
    ).bind(timestamp, row.owner_id, row.id, row.owner_id),
    c.env.DB.prepare(
      'UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id IN (SELECT id FROM cloud_transfers WHERE connection_id = ? AND owner_id = ?)',
    ).bind(row.id, row.owner_id),
    c.env.DB.prepare('DELETE FROM cloud_connections WHERE id = ? AND owner_id = ?').bind(row.id, row.owner_id),
  ]);
  await recordSecurityEvent(c, c.get('userId'), 'cloud_account_disconnected');
  return c.json({ ok: true, remoteRevocation: row.provider !== 'onedrive' });
});


interface TransferRow {
  id: string; owner_id: string; connection_id: string; direction: 'import' | 'export'; scope: 'selected' | 'full';
  selection_enc: string; options_json: string; status: string; total_files: number; done_files: number;
  failed_files: number; total_bytes: number; done_bytes: number; error: string | null; api_key_id: string | null;
  api_key_enc: string | null; runner_id: string | null; runner_slot: number | null; runner_state_enc: string | null;
  created_at: number; updated_at: number; heartbeat_at: number | null;
}
interface TransferFileRow {
  id: string; transfer_id: string; metadata_enc: string; remote_ref_enc: string; item_id: string | null;
  status: string; size: number; done_bytes: number; attempts: number; error: string | null; source_modified_at: string | null;
}
const TRANSFER_FILE_MAX = 5 * 1024 * 1024 * 1024;
const TRANSFER_KEY_TTL = 7 * 86_400_000;
const RETRY_MAX = 5;

function transferSummary(row: TransferRow) {
  return {
    id: row.id, connectionId: row.connection_id, direction: row.direction, scope: row.scope,
    options: Object.fromEntries(Object.entries(JSON.parse(row.options_json)).filter(([key]) => key !== 'duplicateHashes')), status: row.status, totalFiles: row.total_files,
    doneFiles: row.done_files, failedFiles: row.failed_files, totalBytes: row.total_bytes,
    doneBytes: row.done_bytes, error: row.error, createdAt: row.created_at, updatedAt: row.updated_at,
    heartbeatAt: row.heartbeat_at,
  };
}
function checkedSelection(value: unknown, direction: 'import' | 'export') {
  if (!Array.isArray(value) || value.length > 10_000) fail(400, 'Selection must contain no more than 10,000 files');
  return value.map((entry: any) => {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id.length > 2048 ||
        typeof entry.name !== 'string' || entry.name.length < 1 || entry.name.length > 500) fail(400, 'Invalid selected file');
    const size = Number(entry.size);
    if (!Number.isSafeInteger(size) || size < 0 || size > TRANSFER_FILE_MAX) fail(400, 'Selected file has an unsupported size');
    if (entry.isFolder === true) return {
      id: entry.id, name: entry.name, size: 0, mimeType: 'application/vnd.moments.folder',
      modifiedTime: typeof entry.modifiedTime === 'string' ? entry.modifiedTime : null, isFolder: true,
      path: typeof entry.path === 'string' ? entry.path.slice(0, 2048) : null,
    };
    if (direction === 'export' && (typeof entry.itemId !== 'string' || !/^i_[a-z0-9]{20}$/.test(entry.itemId))) fail(400, 'Invalid Moments library item');
    return {
      id: direction === 'export' ? entry.itemId : entry.id, name: entry.name, size,
      mimeType: typeof entry.mimeType === 'string' ? entry.mimeType.slice(0, 200) : 'application/octet-stream',
      modifiedTime: typeof entry.modifiedTime === 'string' ? entry.modifiedTime.slice(0, 80) : null,
      parentId: typeof entry.parentId === 'string' ? entry.parentId.slice(0, 2048) : null,
      path: typeof entry.path === 'string' ? entry.path.slice(0, 2048) : null,
      albumName: typeof entry.albumName === 'string' ? entry.albumName.slice(0, 180) : null,
      folderPath: typeof entry.folderPath === 'string' ? entry.folderPath.slice(0, 1000) : null,
      isFolder: false,
    };
  });
}
function checkedOptions(input: any) {
  const conflictPolicy = ['skip', 'rename', 'overwrite'].includes(input?.conflictPolicy) ? input.conflictPolicy : 'rename';
  const fileTypeFilter = ['all', 'photos', 'videos', 'documents'].includes(input?.fileTypeFilter) ? input.fileTypeFilter : 'all';
  const suppliedHashes = Array.isArray(input?.duplicateHashes) ? input.duplicateHashes : [];
  if (suppliedHashes.length > 20_000 || suppliedHashes.some((value: unknown) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) fail(400, 'Duplicate signature list is invalid or too large.');
  return {
    conflictPolicy, fileTypeFilter, foldersToAlbums: input?.foldersToAlbums === true,
    albumsToFolders: input?.albumsToFolders === true, keepOriginalDates: input?.keepOriginalDates !== false,
    skipDuplicates: input?.skipDuplicates !== false, duplicateHashes: [...new Set(suppliedHashes as string[])],
    exportMode: input?.exportMode === 'browser' ? 'browser' : 'server',
  };
}
async function transferRow(c: Ctx, id: string) {
  const row = await c.env.DB.prepare('SELECT * FROM cloud_transfers WHERE id = ? AND owner_id = ?')
    .bind(id, c.get('userId')).first<TransferRow>();
  if (!row) fail(404, 'Transfer not found');
  return row!;
}
function internalRunnerId(c: Ctx) {
  const id = c.req.header('x-automation-runner-id') || '';
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) fail(400, 'Invalid runner id');
  return id;
}
async function requireCloudRunner(c: Ctx) {
  const expected = c.env.AUTOMATION_RUNNER_TOKEN || '';
  const supplied = c.req.header('x-automation-runner-token') || '';
  if (!expected) fail(503, 'The Azure automation runner is not configured');
  if (!safeEqual(expected, supplied)) fail(401, 'Invalid automation runner token');
  if (c.req.query('worker') && c.req.query('worker') !== 'azure') fail(403, 'Cloud transfers run on the Azure runner');
}

cloud.post('/cloud/transfers/dry-run', async (c) => {
  const input = await body<{ connectionId: string; direction: 'import' | 'export'; scope: 'selected' | 'full'; selection?: unknown; options?: unknown }>(c);
  if (!['import', 'export'].includes(input.direction) || !['selected', 'full'].includes(input.scope)) fail(400, 'Invalid transfer direction or scope');
  const connection = await ownConnection(c, str(input.connectionId, 'connectionId', 100));
  const options = checkedOptions(input.options);
  const rawSelection = input.scope === 'selected' ? checkedSelection(input.selection, input.direction) : [];
  const selection = input.direction === 'import'
    ? rawSelection.filter((item) => item.isFolder || matchesCloudFileType(item, options.fileTypeFilter))
    : rawSelection;
  const totalBytes = selection.reduce((sum, item) => sum + (item.isFolder ? 0 : item.size), 0);
  let providerQuota: { used: number; total: number | null; available: number | null } | null = null;
  if (input.direction === 'export') {
    const { token } = await freshAccessToken(c, connection);
    providerQuota = await adapter(c, connection.provider).quota(token);
  }
  return c.json({
    fileCount: input.scope === 'selected' ? selection.filter((item) => !item.isFolder).length : null,
    totalBytes: input.scope === 'selected' ? totalBytes : null,
    estimatedSeconds: input.scope === 'selected' ? Math.ceil(totalBytes / (8 * 1024 * 1024)) : null,
    fitsQuota: input.direction === 'import' || providerQuota?.available == null || totalBytes <= providerQuota.available,
    providerQuota,
    requiresFullDriveScope: input.direction === 'import' && connection.provider === 'google' && input.scope === 'full' &&
      !JSON.parse(connection.scopes).includes('https://www.googleapis.com/auth/drive.readonly'),
  });
});

cloud.get('/cloud/transfers', async (c) => {
  const rows = await c.env.DB.prepare('SELECT * FROM cloud_transfers WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100')
    .bind(c.get('userId')).all<TransferRow>();
  const result = await Promise.all(rows.results.map(async (row) => {
    const connection = await c.env.DB.prepare('SELECT provider FROM cloud_connections WHERE id = ? AND owner_id = ?')
      .bind(row.connection_id, row.owner_id).first<{ provider: Provider }>();
    return { ...transferSummary(row), provider: connection?.provider ?? null };
  }));
  return c.json({ transfers: result });
});

cloud.get('/cloud/transfers/:id', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  const rows = await c.env.DB.prepare('SELECT * FROM cloud_transfer_files WHERE transfer_id = ? ORDER BY created_at LIMIT 500')
    .bind(row.id).all<TransferFileRow>();
  return c.json({
    transfer: transferSummary(row),
    files: await Promise.all(rows.results.map(async (file) => ({
      id: file.id, itemId: file.item_id, status: file.status, size: file.size, doneBytes: file.done_bytes,
      attempts: file.attempts, error: file.error, metadata: JSON.parse(await open(c.env, file.metadata_enc)),
    }))),
  });
});

cloud.post('/cloud/transfers', async (c) => {
  const input = await body<{
    connectionId: string; direction: 'import' | 'export'; scope: 'selected' | 'full'; selection?: unknown;
    options?: unknown; apiKey?: string; keyHash?: string; keyPrefix?: string; vaultKeyEnc?: string;
  }>(c);
  if (!['import', 'export'].includes(input.direction) || !['selected', 'full'].includes(input.scope)) fail(400, 'Invalid transfer direction or scope');
  const connection = await ownConnection(c, str(input.connectionId, 'connectionId', 100));
  if (connection.status !== 'connected') fail(409, 'Reconnect this account before starting a transfer.');
  if (input.scope === 'full' && input.direction === 'import' && connection.provider === 'google' &&
      !JSON.parse(connection.scopes).includes('https://www.googleapis.com/auth/drive.readonly')) {
    fail(409, 'Google requires additional restricted Drive access for an Entire Drive import.');
  }
  const options = checkedOptions(input.options);
  const rawSelection = input.scope === 'selected' ? checkedSelection(input.selection, input.direction) : [];
  const selection = input.direction === 'import'
    ? rawSelection.filter((item) => item.isFolder || matchesCloudFileType(item, options.fileTypeFilter))
    : rawSelection;
  if (input.direction === 'export' && options.exportMode === 'browser') fail(400, 'Browser exports run in the active tab and are not queued on the Azure runner.');
  const totalFiles = selection.filter((item) => !item.isFolder).length;
  const totalBytes = selection.reduce((sum, item) => sum + (item.isFolder ? 0 : item.size), 0);
  const rawApiKey = str(input.apiKey, 'transfer API key', 160);
  const keyHash = str(input.keyHash, 'API key hash', 64);
  const keyPrefix = str(input.keyPrefix, 'API key prefix', 14);
  const vaultKeyEnc = str(input.vaultKeyEnc, 'vault key envelope', 512);
  if (!rawApiKey.startsWith('mom_live_') || !/^[a-f0-9]{64}$/.test(keyHash) || !keyPrefix.startsWith('mom_live_') ||
      keyPrefix.length !== 14 || !/^[A-Za-z0-9_-]+$/.test(vaultKeyEnc)) fail(400, 'Invalid transfer API key details');
  const expectedPermission = input.direction === 'import' ? 'write' : 'read';
  const transferId = newId('transfer');
  const keyId = newId('key');
  const timestamp = now();
  const expiry = timestamp + TRANSFER_KEY_TTL;
  const prepared = selection.filter((item) => !item.isFolder);
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, vault_key_enc, permissions, created_at, revoked, expires_at, purpose, transfer_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'transfer', ?)`,
    ).bind(keyId, c.get('userId'), `Cloud transfer ${input.direction}`, keyHash, keyPrefix, vaultKeyEnc, expectedPermission, timestamp, expiry, transferId),
    c.env.DB.prepare(
      `INSERT INTO cloud_transfers
       (id, owner_id, connection_id, direction, scope, selection_enc, options_json, status, total_files, total_bytes,
        api_key_id, api_key_enc, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
    ).bind(transferId, c.get('userId'), connection.id, input.direction, input.scope,
      await seal(c.env, JSON.stringify(selection)), JSON.stringify(options), totalFiles, totalBytes,
      keyId, await seal(c.env, rawApiKey), timestamp, timestamp),
  ];
  await c.env.DB.batch(statements);
  for (let start = 0; start < prepared.length; start += 100) {
    const chunk = prepared.slice(start, start + 100);
    const values = await Promise.all(chunk.map(async (item) => ({
      remoteRefEnc: await seal(c.env, item.id),
      remoteRefHash: await sha256Hex(connection.id, item.id),
      metadataEnc: await seal(c.env, JSON.stringify(item)),
      item,
    })));
    await c.env.DB.batch(values.map((value) => c.env.DB.prepare("INSERT OR IGNORE INTO cloud_transfer_files (id, transfer_id, remote_ref_enc, remote_ref_hash, metadata_enc, status, size, attempts, source_modified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?)")
      .bind(newId('transferfile'), transferId, value.remoteRefEnc, value.remoteRefHash, value.metadataEnc,
        value.item.size, value.item.modifiedTime, timestamp, timestamp)));
  }
  return c.json({ transfer: { id: transferId, status: 'queued', totalFiles, totalBytes, direction: input.direction } }, 201);
});

cloud.post('/cloud/transfers/:id/pause', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  if (!['queued', 'running'].includes(row.status)) fail(409, 'This transfer cannot be paused.');
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE cloud_transfers SET status = 'paused', runner_id = NULL, runner_slot = NULL, heartbeat_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?`).bind(timestamp, row.id, row.owner_id),
    c.env.DB.prepare('UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id = ?').bind(row.id),
    c.env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'queued', updated_at = ? WHERE transfer_id = ? AND status = 'in_progress'`).bind(timestamp, row.id),
  ]);
  return c.json({ ok: true, status: 'paused' });
});
cloud.post('/cloud/transfers/:id/resume', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  if (row.status !== 'paused') fail(409, 'Only a paused transfer can be resumed.');
  await c.env.DB.prepare(`UPDATE cloud_transfers SET status = 'queued', error = NULL, updated_at = ? WHERE id = ? AND owner_id = ?`)
    .bind(now(), row.id, row.owner_id).run();
  return c.json({ ok: true, status: 'queued' });
});
cloud.post('/cloud/transfers/:id/cancel', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  if (['complete', 'cancelled'].includes(row.status)) fail(409, 'This transfer has already ended.');
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE cloud_transfers SET status = 'cancelled', runner_id = NULL, runner_slot = NULL, heartbeat_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?`).bind(timestamp, row.id, row.owner_id),
    c.env.DB.prepare('UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id = ?').bind(row.id),
    c.env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'cancelled', updated_at = ? WHERE transfer_id = ? AND status IN ('queued', 'in_progress')`).bind(timestamp, row.id),
    ...(row.api_key_id ? [c.env.DB.prepare('UPDATE api_keys SET revoked = 1, expires_at = ? WHERE id = ? AND user_id = ?').bind(timestamp, row.api_key_id, row.owner_id)] : []),
  ]);
  return c.json({ ok: true, status: 'cancelled' });
});
cloud.post('/cloud/transfers/:id/retry', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  if (row.status !== 'failed') fail(409, 'Only a transfer with failed files can be retried.');
  const input = await body<{ apiKey: string; keyHash: string; keyPrefix: string; vaultKeyEnc: string }>(c);
  const rawApiKey = str(input.apiKey, 'transfer API key', 160);
  const keyHash = str(input.keyHash, 'API key hash', 64);
  const keyPrefix = str(input.keyPrefix, 'API key prefix', 14);
  const vaultKeyEnc = str(input.vaultKeyEnc, 'vault key envelope', 512);
  if (!rawApiKey.startsWith('mom_live_') || !/^[a-f0-9]{64}$/.test(keyHash) || keyPrefix.length !== 14 ||
      !keyPrefix.startsWith('mom_live_') || !/^[A-Za-z0-9_-]+$/.test(vaultKeyEnc)) fail(400, 'Invalid transfer API key details');
  const keyId = newId('key');
  const timestamp = now();
  const permission = row.direction === 'import' ? 'write' : 'read';
  await c.env.DB.batch([
    ...(row.api_key_id ? [c.env.DB.prepare('UPDATE api_keys SET revoked = 1, expires_at = ? WHERE id = ? AND user_id = ?').bind(timestamp, row.api_key_id, row.owner_id)] : []),
    c.env.DB.prepare(
      `INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, vault_key_enc, permissions, created_at, revoked, expires_at, purpose, transfer_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'transfer', ?)`,
    ).bind(keyId, row.owner_id, `Cloud transfer ${row.direction}`, keyHash, keyPrefix, vaultKeyEnc, permission, timestamp, timestamp + TRANSFER_KEY_TTL, row.id),
    c.env.DB.prepare(`UPDATE cloud_transfers SET status = 'queued', error = NULL, api_key_id = ?, api_key_enc = ?, runner_id = NULL, runner_slot = NULL, heartbeat_at = NULL, updated_at = ? WHERE id = ?`)
      .bind(keyId, await seal(c.env, rawApiKey), timestamp, row.id),
    c.env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'queued', attempts = 0, error = NULL, done_bytes = 0, updated_at = ? WHERE transfer_id = ? AND status = 'failed'`)
      .bind(timestamp, row.id),
  ]);
  return c.json({ ok: true, status: 'queued' });
});
cloud.delete('/cloud/transfers/:id', async (c) => {
  const row = await transferRow(c, c.req.param('id'));
  if (['queued', 'running', 'paused'].includes(row.status)) fail(409, 'Cancel this transfer before deleting its history.');
  await c.env.DB.prepare('DELETE FROM cloud_transfers WHERE id = ? AND owner_id = ?').bind(row.id, row.owner_id).run();
  return c.json({ ok: true });
});

async function runnerTransfer(c: Ctx, id: string) {
  await requireCloudRunner(c);
  const runner = internalRunnerId(c);
  const row = await c.env.DB.prepare('SELECT * FROM cloud_transfers WHERE id = ? AND status = ? AND runner_id = ?')
    .bind(id, 'running', runner).first<TransferRow>();
  if (!row) fail(409, 'This cloud transfer is no longer assigned to the runner.');
  return row!;
}
cloud.get('/automations/runner/cloud/next', async (c) => {
  await requireCloudRunner(c);
  if (c.req.query('worker') !== 'azure') fail(403, 'Cloud transfers run on the Azure runner.');
  const runner = internalRunnerId(c);
  const timestamp = now();
  const slot = await c.env.DB.prepare(
    `UPDATE cloud_runner_slots
     SET transfer_id = (SELECT id FROM cloud_transfers WHERE status = 'queued' ORDER BY created_at, id LIMIT 1),
         runner_id = ?, claimed_at = ?
     WHERE slot = (SELECT slot FROM cloud_runner_slots WHERE transfer_id IS NULL ORDER BY slot LIMIT 1)
       AND transfer_id IS NULL
       AND EXISTS (SELECT 1 FROM cloud_transfers WHERE status = 'queued')
     RETURNING slot, transfer_id`,
  ).bind(runner, timestamp).first<{ slot: number; transfer_id: string }>();
  if (!slot?.transfer_id) return c.json({ transfer: null });
  const updated = await c.env.DB.prepare(
    `UPDATE cloud_transfers SET status = 'running', runner_id = ?, runner_slot = ?, heartbeat_at = ?, updated_at = ?
     WHERE id = ? AND status = 'queued'`,
  ).bind(runner, slot.slot, timestamp, timestamp, slot.transfer_id).run();
  if (!updated.meta.changes) {
    await c.env.DB.prepare('UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE slot = ?').bind(slot.slot).run();
    return c.json({ transfer: null });
  }
  const row = await c.env.DB.prepare(
    `SELECT t.*, c.provider FROM cloud_transfers t JOIN cloud_connections c ON c.id = t.connection_id
     WHERE t.id = ?`,
  ).bind(slot.transfer_id).first<TransferRow & { provider: Provider }>();
  if (!row) fail(404, 'Transfer not found');
  const selection = JSON.parse(await open(c.env, row.selection_enc));
  const runnerState = row.runner_state_enc ? JSON.parse(await open(c.env, row.runner_state_enc)) : null;
  await c.env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'queued', updated_at = ? WHERE transfer_id = ? AND status = 'in_progress'`)
    .bind(timestamp, row.id).run();
  return c.json({
    transfer: {
      id: row.id, ownerId: row.owner_id, connectionId: row.connection_id, provider: row.provider,
      direction: row.direction, scope: row.scope, selection, options: JSON.parse(row.options_json),
      totalFiles: row.total_files, totalBytes: row.total_bytes, runnerState,
    },
  });
});
cloud.get('/automations/runner/cloud/:id/token', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const connection = await c.env.DB.prepare('SELECT * FROM cloud_connections WHERE id = ? AND owner_id = ?')
    .bind(row.connection_id, row.owner_id).first<ConnectionRow>();
  if (!connection) fail(404, 'Connected account not found');
  const token = await freshAccessToken(c, connection);
  c.header('Cache-Control', 'no-store');
  return c.json({ accessToken: token.token, expiresAt: token.expiresAt });
});
cloud.get('/automations/runner/cloud/:id/key', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  if (!row.api_key_enc || !row.api_key_id) fail(410, 'Transfer API key was revoked.');
  const key = await c.env.DB.prepare('SELECT permissions, revoked, expires_at FROM api_keys WHERE id = ? AND user_id = ?')
    .bind(row.api_key_id, row.owner_id).first<{ permissions: string; revoked: number; expires_at: number | null }>();
  if (!key || key.revoked || (key.expires_at && key.expires_at <= now())) fail(410, 'Transfer API key was revoked.');
  c.header('Cache-Control', 'no-store');
  return c.json({ apiKey: await open(c.env, row.api_key_enc), permissions: key.permissions });
});
cloud.get('/automations/runner/cloud/:id/files', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const page = Math.max(0, Math.min(100_000, Number(c.req.query('page')) || 0));
  const limit = Math.max(1, Math.min(500, Number(c.req.query('limit')) || 100));
  const files = await c.env.DB.prepare(
    `SELECT * FROM cloud_transfer_files WHERE transfer_id = ? AND status = 'queued'
     ORDER BY created_at, id LIMIT ? OFFSET ?`,
  ).bind(row.id, limit, page * limit).all<TransferFileRow>();
  return c.json({ files: await Promise.all(files.results.map(async (file) => ({
    id: file.id, remoteRef: await open(c.env, file.remote_ref_enc), metadata: JSON.parse(await open(c.env, file.metadata_enc)),
    itemId: file.item_id, size: file.size, status: file.status, attempts: file.attempts,
  }))) });
});
cloud.post('/automations/runner/cloud/:id/files', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const input = await body<{ files?: Array<{ remoteRef: string; metadata: Record<string, unknown> }> }>(c);
  const files = (input.files || []).slice(0, 200);
  const timestamp = now();
  const values = await Promise.all(files.map(async (file) => {
    const remoteRef = str(file.remoteRef, 'provider item id', 2048);
    const metadataText = JSON.stringify(file.metadata || {});
    if (metadataText.length > 32_000) fail(413, 'Cloud file metadata is too large.');
    const metadata = JSON.parse(metadataText) as Record<string, any>;
    const size = Math.max(0, Math.min(TRANSFER_FILE_MAX, Number(metadata.size) || 0));
    return {
      id: newId('transferfile'), remoteRef, size, metadata,
      remoteRefEnc: await seal(c.env, remoteRef),
      remoteRefHash: await sha256Hex(row.connection_id, remoteRef),
      metadataEnc: await seal(c.env, JSON.stringify({ ...metadata, id: remoteRef })),
    };
  }));
  if (values.length) await c.env.DB.batch(values.map((value) => c.env.DB.prepare("INSERT OR IGNORE INTO cloud_transfer_files (id, transfer_id, remote_ref_enc, remote_ref_hash, metadata_enc, status, size, attempts, source_modified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?)")
    .bind(value.id, row.id, value.remoteRefEnc, value.remoteRefHash, value.metadataEnc, value.size,
      typeof value.metadata.modifiedTime === 'string' ? value.metadata.modifiedTime : null, timestamp, timestamp)));
  const counts = await c.env.DB.prepare(
    'SELECT COUNT(*) AS total_files, COALESCE(SUM(size), 0) AS total_bytes FROM cloud_transfer_files WHERE transfer_id = ?',
  ).bind(row.id).first<{ total_files: number; total_bytes: number }>();
  await c.env.DB.prepare('UPDATE cloud_transfers SET total_files = ?, total_bytes = ?, updated_at = ?, heartbeat_at = ? WHERE id = ?')
    .bind(counts?.total_files || 0, counts?.total_bytes || 0, timestamp, timestamp, row.id).run();
  return c.json({ ok: true, totalFiles: counts?.total_files || 0, totalBytes: counts?.total_bytes || 0 });
});
cloud.post('/automations/runner/cloud/:id/state', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const input = await body<{ state: unknown }>(c);
  const serialized = JSON.stringify(input.state);
  if (!serialized || enc.encode(serialized).byteLength > 256_000) fail(413, 'Transfer state is too large.');
  await c.env.DB.prepare('UPDATE cloud_transfers SET runner_state_enc = ?, heartbeat_at = ?, updated_at = ? WHERE id = ? AND runner_id = ?')
    .bind(await seal(c.env, serialized), now(), now(), row.id, row.runner_id).run();
  return c.json({ ok: true });
});
cloud.post('/automations/runner/cloud/:id/files/:fileId/progress', async (c) => {
  await requireCloudRunner(c);
  const id = c.req.param('id');
  const runner = internalRunnerId(c);
  const transfer = await c.env.DB.prepare('SELECT status, runner_id FROM cloud_transfers WHERE id = ?').bind(id)
    .first<{ status: string; runner_id: string | null }>();
  if (!transfer) fail(404, 'Transfer not found');
  if (transfer!.status !== 'running' || transfer!.runner_id !== runner) {
    if (transfer!.status === 'paused' || transfer!.status === 'cancelled') return c.json({ state: transfer!.status });
    fail(409, 'This cloud transfer is no longer assigned to the runner.');
  }
  const input = await body<{ doneBytes?: number; size?: number; status?: string; itemId?: string; error?: string }>(c);
  const file = await c.env.DB.prepare('SELECT * FROM cloud_transfer_files WHERE id = ? AND transfer_id = ?')
    .bind(c.req.param('fileId'), id).first<TransferFileRow>();
  if (!file) fail(404, 'Transfer file not found');
  const timestamp = now();
  const progress = progressTransition({ size: file!.size, doneBytes: file!.done_bytes }, input);
  if (input.status === 'complete' || input.status === 'skipped') {
    await c.env.DB.prepare(
      `UPDATE cloud_transfer_files SET status = ?, item_id = COALESCE(?, item_id), size = ?, done_bytes = ?, error = ?, updated_at = ?
       WHERE id = ? AND transfer_id = ?`,
    ).bind(input.status, typeof input.itemId === 'string' ? input.itemId : null, progress.size, progress.size,
      input.status === 'skipped' ? String(input.error || 'Skipped').slice(0, 500) : null, timestamp, file!.id, id).run();
  } else if (input.status === 'failed') {
    const transition = failureTransition(file!.attempts, RETRY_MAX);
    await c.env.DB.prepare(
      'UPDATE cloud_transfer_files SET status = ?, attempts = ?, error = ?, updated_at = ? WHERE id = ? AND transfer_id = ?',
    ).bind(transition.status, transition.attempts, String(input.error || 'Transfer failed').slice(0, 500), timestamp, file!.id, id).run();
  } else {
    await c.env.DB.prepare(
      `UPDATE cloud_transfer_files SET status = 'in_progress', size = ?, done_bytes = ?, updated_at = ? WHERE id = ? AND transfer_id = ?`,
    ).bind(progress.size, progress.doneBytes, timestamp, file!.id, id).run();
  }
  await c.env.DB.prepare(
    `UPDATE cloud_transfers SET
       total_files = (SELECT COUNT(*) FROM cloud_transfer_files WHERE transfer_id = ?),
       total_bytes = (SELECT COALESCE(SUM(size), 0) FROM cloud_transfer_files WHERE transfer_id = ?),
       done_files = (SELECT COUNT(*) FROM cloud_transfer_files WHERE transfer_id = ? AND status IN ('complete', 'skipped')),
       failed_files = (SELECT COUNT(*) FROM cloud_transfer_files WHERE transfer_id = ? AND status = 'failed'),
       done_bytes = (SELECT COALESCE(SUM(done_bytes), 0) FROM cloud_transfer_files WHERE transfer_id = ?),
       heartbeat_at = ?, updated_at = ? WHERE id = ? AND runner_id = ? AND status = 'running'`,
  ).bind(id, id, id, id, id, timestamp, timestamp, id, runner).run();
  return c.json({ state: 'running' });
});
cloud.post('/automations/runner/cloud/:id/finish', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const pending = await c.env.DB.prepare(
    `SELECT COUNT(*) AS count FROM cloud_transfer_files WHERE transfer_id = ? AND status IN ('queued', 'in_progress')`,
  ).bind(row.id).first<{ count: number }>();
  if (Number(pending?.count) > 0) fail(409, 'Cloud transfer still has files in progress.');
  const counts = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(status = 'failed') AS failed, SUM(status IN ('complete', 'skipped')) AS done,
            COALESCE(SUM(size), 0) AS bytes, COALESCE(SUM(done_bytes), 0) AS done_bytes
     FROM cloud_transfer_files WHERE transfer_id = ?`,
  ).bind(row.id).first<{ total: number; failed: number; done: number; bytes: number; done_bytes: number }>();
  const summary = summarizeFileStats({ total: counts?.total || 0, failed: counts?.failed || 0, done: counts?.done || 0, bytes: counts?.bytes || 0, doneBytes: counts?.done_bytes || 0 });
  const status = summary.status;
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE cloud_transfers SET status = ?, total_files = ?, done_files = ?, failed_files = ?, total_bytes = ?, done_bytes = ?, error = ?, runner_id = NULL, runner_slot = NULL, heartbeat_at = ?, updated_at = ? WHERE id = ? AND runner_id = ?',
    ).bind(status, summary.total, summary.done, summary.failed, summary.bytes, summary.doneBytes,
      summary.failed ? 'Some files could not be transferred. Retry the failed files.' : null, timestamp, timestamp, row.id, row.runner_id),
    c.env.DB.prepare('UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id = ?').bind(row.id),
    ...(row.api_key_id ? [c.env.DB.prepare('UPDATE api_keys SET revoked = 1, expires_at = ? WHERE id = ?').bind(timestamp, row.api_key_id)] : []),
  ]);
  return c.json({ ok: true, status, doneFiles: summary.done, failedFiles: summary.failed });
});
cloud.post('/automations/runner/cloud/:id/fail', async (c) => {
  const row = await runnerTransfer(c, c.req.param('id'));
  const input = await body<{ error?: string }>(c);
  const timestamp = now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE cloud_transfers SET status = 'failed', error = ?, runner_id = NULL, runner_slot = NULL, heartbeat_at = ?, updated_at = ? WHERE id = ? AND runner_id = ?`)
      .bind(String(input.error || 'Cloud transfer failed').slice(0, 500), timestamp, timestamp, row.id, row.runner_id),
    c.env.DB.prepare('UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id = ?').bind(row.id),
    c.env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'queued', updated_at = ? WHERE transfer_id = ? AND status = 'in_progress'`).bind(timestamp, row.id),
    ...(row.api_key_id ? [c.env.DB.prepare('UPDATE api_keys SET revoked = 1, expires_at = ? WHERE id = ?').bind(timestamp, row.api_key_id)] : []),
  ]);
  return c.json({ ok: true, status: 'failed' });
});
cloud.post('/automations/runner/cloud/:id/heartbeat', async (c) => {
  await requireCloudRunner(c);
  const id = c.req.param('id');
  const runner = internalRunnerId(c);
  const row = await c.env.DB.prepare('SELECT status, runner_id FROM cloud_transfers WHERE id = ?').bind(id)
    .first<{ status: string; runner_id: string | null }>();
  if (!row) fail(404, 'Transfer not found');
  if (row!.status !== 'running' || row!.runner_id !== runner) return c.json({ state: row!.status });
  await c.env.DB.prepare('UPDATE cloud_transfers SET heartbeat_at = ?, updated_at = ? WHERE id = ? AND runner_id = ?')
    .bind(now(), now(), id, runner).run();
  return c.json({ state: 'running' });
});
