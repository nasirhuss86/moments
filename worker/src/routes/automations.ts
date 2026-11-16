import { Hono } from 'hono';
import { body, fail, newId, now, requireAdmin, requireAuth, safeEqual, sha256Hex, str, type App, type Ctx } from '../lib';
import { notifyAdmins } from '../notifications';
import { emitWebhook } from '../webhooks';

export const automations = new Hono<App>();

type SourceType = 'yt-dlp' | 'torrent' | 'direct';
type OutputMode = 'original' | 'audio_mp3' | 'video_best';

interface AutomationRow {
  id: string;
  owner_id: string;
  name: string;
  config_json: string;
  cookies_enc: string | null;
  api_key_id: string;
  api_key_enc: string;
  enabled: number;
  created_at: number;
  updated_at: number;
  key_prefix?: string;
  key_revoked?: number;
}

interface JobRow {
  id: string;
  automation_id: string;
  owner_id: string;
  job_name: string;
  category: string;
  label: string;
  source_enc: string;
  config_json: string;
  resume: number;
  status: string;
  stage: string | null;
  stage_num: number;
  total_stages: number;
  progress: number;
  upload_pct: number;
  detail: string | null;
  results_json: string;
  runner_state_enc?: string | null;
  error: string | null;
  runner_id: string | null;
  heartbeat_at: number | null;
  created_at: number;
  updated_at: number;
  automation_name?: string;
}

interface ColabSettingsRow {
  config_enc: string;
  cookie_count: number;
  updated_at: number;
}

interface YoutubeCookiesRow {
  cookies_enc: string;
  cookie_count: number;
  updated_at: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (value: string) => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

/** Encrypts automation credentials with a key derived from the server secret. */
async function seal(env: App['Bindings'], value: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('moments-automation-secret-v1') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(value)));
  const out = new Uint8Array(salt.length + iv.length + ciphertext.length);
  out.set(salt);
  out.set(iv, salt.length);
  out.set(ciphertext, salt.length + iv.length);
  return b64u(out);
}

async function openSecret(env: App['Bindings'], value: string) {
  const data = fromB64u(value);
  if (data.length < 44) throw new Error('Invalid encrypted automation secret');
  const salt = data.subarray(0, 16);
  const iv = data.subarray(16, 28);
  const material = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('moments-automation-secret-v1') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data.subarray(28));
  return dec.decode(plaintext);
}

/** Set by the runner (YouTube) or Colab keeper (Google) when saved cookies stop working; cleared by saving new ones. */
interface CookieReauth {
  reason: string;
  at: number;
}

/** The shared YouTube cookies are sealed as { cookiesText, reauth }; older rows hold the raw cookies.txt text. */
async function openYoutubeCookies(env: App['Bindings'], cookiesEnc: string) {
  const plain = await openSecret(env, cookiesEnc);
  if (!plain.startsWith('{')) return { cookiesText: plain, reauth: null as CookieReauth | null };
  const parsed = JSON.parse(plain) as { cookiesText?: string; reauth?: CookieReauth | null };
  return { cookiesText: String(parsed.cookiesText || ''), reauth: parsed.reauth || null };
}

function sealYoutubeCookies(env: App['Bindings'], cookiesText: string, reauth: CookieReauth | null) {
  return seal(env, JSON.stringify({ cookiesText, reauth }));
}

function reauthView(reauth: CookieReauth | null | undefined) {
  return { reauthRequired: Boolean(reauth), reauthReason: reauth?.reason || null, reauthAt: reauth?.at || null };
}

function configFrom(input: { sourceType?: unknown; outputMode?: unknown; embedMetadata?: unknown; includeSubtitles?: unknown }) {
  const sourceType = input.sourceType;
  const outputMode = input.outputMode;
  if (!['yt-dlp', 'torrent', 'direct'].includes(String(sourceType))) fail(400, 'Choose a supported source type');
  if (!['original', 'audio_mp3', 'video_best'].includes(String(outputMode))) fail(400, 'Choose a supported output format');
  if (sourceType !== 'yt-dlp' && (outputMode === 'video_best' || input.includeSubtitles === true)) fail(400, 'Best-video selection and subtitles require the website connector');
  return {
    sourceType: sourceType as SourceType,
    outputMode: outputMode as OutputMode,
    embedMetadata: input.embedMetadata !== false,
    includeSubtitles: input.includeSubtitles === true,
  };
}

function validateSourceUrl(value: unknown, sourceType: SourceType) {
  const source = str(value, 'source URL', 4096).trim();
  if (sourceType === 'torrent' && source.toLowerCase().startsWith('magnet:?')) return source;
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    fail(400, 'Enter a valid source URL');
  }
  if (!['https:', 'http:'].includes(url!.protocol) || url!.username || url!.password) fail(400, 'Only public HTTP(S) URLs are accepted');
  const host = url!.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1' || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    fail(400, 'The source must use a public host');
  }
  return source;
}

function publicJob(row: JobRow, sourceUrl: string) {
  return {
    id: row.id,
    automationId: row.automation_id,
    automationName: row.automation_name,
    jobName: row.job_name,
    category: row.category,
    label: row.label,
    sourceUrl,
    resume: Boolean(row.resume),
    status: row.status,
    stage: row.stage,
    stageNum: row.stage_num,
    totalStages: row.total_stages,
    progress: row.progress,
    uploadPct: row.upload_pct,
    detail: row.detail,
    results: JSON.parse(row.results_json || '[]'),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    heartbeatAt: row.heartbeat_at,
  };
}

function executionTarget(_sourceUrl: string, _sourceType: SourceType) {
  return 'colab';
}

function isYouTubeSource(sourceUrl: string) {
  const host = new URL(sourceUrl).hostname.toLowerCase();
  return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
}

function normalizeColabCookieDomain(value: unknown) {
  return typeof value === 'string' ? value.replace(/^#HttpOnly_/i, '').trim().toLowerCase().replace(/^\./, '') : '';
}

function isColabCookieDomain(domain: string) {
  return domain === 'google.com' || domain.endsWith('.google.com') ||
    domain === 'googleusercontent.com' || domain.endsWith('.googleusercontent.com') ||
    domain === 'colab.research.google.com';
}

function parseNetscapeColabCookies(value: string) {
  return value.split(/\r?\n/).flatMap((line) => {
    if (!line || (line.startsWith('#') && !/^#HttpOnly_/i.test(line))) return [];
    const fields = line.split('\t');
    if (fields.length !== 7) return [];
    const [rawDomain, includeSubdomains, cookiePath, secure, expiry, name, cookieValue] = fields;
    const domain = normalizeColabCookieDomain(rawDomain);
    if (!domain || !name || !cookiePath.startsWith('/') ||
        !/^(true|false)$/i.test(includeSubdomains) || !/^(true|false)$/i.test(secure) ||
        !/^-?\d+$/.test(expiry) || !isColabCookieDomain(domain)) return [];
    return [{ name, value: cookieValue, domain }];
  });
}

function validateColabCookies(value: string) {
  if (enc.encode(value).byteLength > 128_000) fail(413, 'Google cookie export exceeds 128 KB');
  const input = value.replace(/^\uFEFF/, '').trim();
  let cookies: unknown[];
  try {
    const parsed: unknown = JSON.parse(input);
    cookies = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cookies?: unknown }).cookies)
        ? (parsed as { cookies: unknown[] }).cookies
        : [];
  } catch {
    cookies = parseNetscapeColabCookies(input);
  }
  const valid = cookies.filter((cookie) => {
    if (!cookie || typeof cookie !== 'object') return false;
    const item = cookie as { name?: unknown; value?: unknown; domain?: unknown };
    return typeof item.name === 'string' && item.name.length > 0 && typeof item.value === 'string' &&
      isColabCookieDomain(normalizeColabCookieDomain(item.domain));
  });
  if (!valid.length) fail(400, 'No Google or Colab login cookies found. Paste Cookie-Editor JSON or Netscape cookies.txt.');
  return valid.length;
}

function validateYoutubeCookies(value: string) {
  if (enc.encode(value).byteLength > 2_000_000) fail(413, 'YouTube cookies.txt exceeds 2 MB');
  if (!value.includes('# Netscape HTTP Cookie File')) fail(400, 'Paste a Netscape format YouTube cookies.txt export');
  const entries = value.split(/\r?\n/).filter((line) => line && (!line.startsWith('#') || line.startsWith('#HttpOnly_')) && line.split(String.fromCharCode(9)).length >= 7);
  if (!entries.length) fail(400, 'No Netscape cookie records were found in that export');
  return entries.length;
}

async function ownedAutomation(c: Ctx, id: string) {
  const row = await c.env.DB.prepare(
    `SELECT a.*, k.key_prefix, k.revoked AS key_revoked FROM automations a
     JOIN api_keys k ON k.id = a.api_key_id AND k.user_id = a.owner_id
     WHERE a.id = ? AND a.owner_id = ?`,
  )
    .bind(id, c.get('userId'))
    .first<AutomationRow>();
  if (!row) fail(404, 'Automation not found');
  return row!;
}

function runnerId(c: Ctx) {
  const value = c.req.header('x-automation-runner-id') || '';
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) fail(400, 'Invalid runner id');
  return value;
}

async function requireRunner(c: Ctx) {
  const expected = c.env.AUTOMATION_RUNNER_TOKEN || '';
  const supplied = c.req.header('x-automation-runner-token') || '';
  if (!expected) fail(503, 'The automation runner is not configured');
  if (!safeEqual(expected, supplied)) fail(401, 'Invalid automation runner token');
}

automations.get('/automations', requireAuth, async (c) => {
  const ownerId = c.get('userId');
  const [automationRows, jobRows, runnerRows, userRow, colabRow, youtubeCookiesRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.id, a.name, a.config_json, a.cookies_enc, a.enabled, a.api_key_id, a.created_at, a.updated_at,
              k.key_prefix, k.revoked AS key_revoked
       FROM automations a JOIN api_keys k ON k.id = a.api_key_id
       WHERE a.owner_id = ? ORDER BY a.updated_at DESC`,
    ).bind(ownerId).all<Omit<AutomationRow, 'owner_id' | 'api_key_enc'>>(),
    c.env.DB.prepare(
      `SELECT j.*, a.name AS automation_name FROM automation_jobs j
       JOIN automations a ON a.id = j.automation_id WHERE j.owner_id = ?
       ORDER BY j.created_at DESC LIMIT 100`,
    ).bind(ownerId).all<JobRow>(),
    c.env.DB.prepare(`SELECT id, last_seen_at FROM automation_runner_status WHERE id IN ('azure', 'colab')`).all<{ id: string; last_seen_at: number }>(),
    c.env.DB.prepare(`SELECT is_admin FROM users WHERE id = ?`).bind(ownerId).first<{ is_admin: number }>(),
    c.env.DB.prepare(`SELECT config_enc, cookie_count, updated_at FROM automation_colab_settings WHERE id = 'default'`).first<ColabSettingsRow>(),
    c.env.DB.prepare('SELECT cookies_enc, cookie_count, updated_at FROM automation_youtube_cookies WHERE id = ?').bind('default').first<YoutubeCookiesRow>(),
  ]);
  const jobs = await Promise.all(jobRows.results.map(async (row) => publicJob(row, await openSecret(c.env, row.source_enc))));
  const runnerSeen = new Map(runnerRows.results.map((runner) => [runner.id, runner.last_seen_at]));
  const isAdmin = Boolean(userRow?.is_admin);
  const savedColabConfig = colabRow ? JSON.parse(await openSecret(c.env, colabRow.config_enc)) as { notebookUrl: string; runtimeState?: string; reauth?: CookieReauth | null } : null;
  const colabConfig = isAdmin ? savedColabConfig : null;
  const youtubeReauth = isAdmin && youtubeCookiesRow ? (await openYoutubeCookies(c.env, youtubeCookiesRow.cookies_enc)).reauth : null;
  return c.json({
    runnerOnline: (runnerSeen.get('azure') || 0) > now() - 90_000,
    colabRunnerOnline: (runnerSeen.get('colab') || 0) > now() - 90_000,
    colabConfigured: Boolean(colabRow),
    colabRuntimeState: savedColabConfig?.runtimeState === 'stopped' ? 'stopped' : 'running',
    isAdmin,
    colabSettings: isAdmin ? {
      configured: Boolean(colabRow),
      notebookUrl: colabConfig?.notebookUrl || '',
      runtimeState: colabConfig?.runtimeState === 'stopped' ? 'stopped' : 'running',
      cookieCount: colabRow?.cookie_count || 0,
      updatedAt: colabRow?.updated_at || null,
      ...reauthView(colabConfig?.reauth),
    } : null,
    youtubeCookies: isAdmin ? {
      configured: Boolean(youtubeCookiesRow),
      cookieCount: youtubeCookiesRow?.cookie_count || 0,
      updatedAt: youtubeCookiesRow?.updated_at || null,
      ...reauthView(youtubeReauth),
    } : null,
    automations: automationRows.results.map((row) => ({
      id: row.id,
      name: row.name,
      config: JSON.parse(row.config_json),
      hasCookies: Boolean(row.cookies_enc),
      enabled: Boolean(row.enabled),
      apiKeyPrefix: row.key_prefix,
      apiKeyRevoked: Boolean(row.key_revoked),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    jobs,
  });
});

automations.post('/automations/colab-settings', requireAuth, requireAdmin, async (c) => {
  const b = await body<{ notebookUrl?: string; cookiesJson?: string }>(c);
  const notebookUrl = str(b.notebookUrl, 'Colab notebook URL', 2048).trim();
  let parsedUrl: URL;
  try { parsedUrl = new URL(notebookUrl); } catch { fail(400, 'Enter a valid Colab notebook URL'); }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'colab.research.google.com' || parsedUrl.username || parsedUrl.password) {
    fail(400, 'The notebook URL must be an HTTPS link from colab.research.google.com');
  }

  const current = await c.env.DB.prepare(`SELECT config_enc FROM automation_colab_settings WHERE id = 'default'`).first<{ config_enc: string }>();
  let cookiesJson = typeof b.cookiesJson === 'string' ? b.cookiesJson.trim() : '';
  let runtimeState: 'running' | 'stopped' = 'running';
  if (!cookiesJson && current) {
    const existing = JSON.parse(await openSecret(c.env, current.config_enc)) as { cookiesJson?: string; runtimeState?: string };
    cookiesJson = existing.cookiesJson || '';
    runtimeState = existing.runtimeState === 'stopped' ? 'stopped' : 'running';
  } else if (current) {
    const existing = JSON.parse(await openSecret(c.env, current.config_enc)) as { runtimeState?: string };
    runtimeState = existing.runtimeState === 'stopped' ? 'stopped' : 'running';
  }
  if (!cookiesJson) fail(400, 'Add the Google account cookie export first');
  const cookieCount = validateColabCookies(cookiesJson);
  const configEnc = await seal(c.env, JSON.stringify({ notebookUrl, cookiesJson, runtimeState }));
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO automation_colab_settings (id, config_enc, cookie_count, updated_at) VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config_enc = excluded.config_enc, cookie_count = excluded.cookie_count, updated_at = excluded.updated_at`,
  ).bind(configEnc, cookieCount, t).run();
  return c.json({ ok: true, configured: true, notebookUrl, cookieCount, updatedAt: t });
});

automations.post('/automations/colab-runtime', requireAuth, requireAdmin, async (c) => {
  const b = await body<{ runtimeState?: string }>(c);
  if (b.runtimeState !== 'running' && b.runtimeState !== 'stopped') fail(400, 'Choose running or stopped');
  const row = await c.env.DB.prepare(`SELECT config_enc FROM automation_colab_settings WHERE id = 'default'`).first<{ config_enc: string }>();
  if (!row) fail(409, 'Configure the private Colab notebook first');
  const config = JSON.parse(await openSecret(c.env, row.config_enc)) as { notebookUrl: string; cookiesJson: string; runtimeState?: string };
  const configEnc = await seal(c.env, JSON.stringify({ ...config, runtimeState: b.runtimeState }));
  const statements = [c.env.DB.prepare(`UPDATE automation_colab_settings SET config_enc = ? WHERE id = 'default'`).bind(configEnc)];
  if (b.runtimeState === 'stopped') statements.push(c.env.DB.prepare(
    `UPDATE automation_jobs SET status = 'queued', resume = 1, runner_id = NULL, stage = 'Waiting for download runtime', heartbeat_at = NULL, updated_at = ? WHERE status = 'running'`,
  ).bind(now()));
  await c.env.DB.batch(statements);
  return c.json({ ok: true, runtimeState: b.runtimeState });
});

automations.delete('/automations/colab-settings', requireAuth, requireAdmin, async (c) => {
  await c.env.DB.prepare(`DELETE FROM automation_colab_settings WHERE id = 'default'`).run();
  return c.json({ ok: true });
});

automations.post('/automations/youtube-cookies', requireAuth, requireAdmin, async (c) => {
  const b = await body<{ cookiesText?: string }>(c);
  const cookiesText = typeof b.cookiesText === 'string' ? b.cookiesText.trim() : '';
  const cookieCount = validateYoutubeCookies(cookiesText);
  const updatedAt = now();
  await c.env.DB.prepare('INSERT INTO automation_youtube_cookies (id, cookies_enc, cookie_count, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET cookies_enc = excluded.cookies_enc, cookie_count = excluded.cookie_count, updated_at = excluded.updated_at')
    .bind('default', await sealYoutubeCookies(c.env, cookiesText, null), cookieCount, updatedAt).run();
  return c.json({ ok: true, configured: true, cookieCount, updatedAt });
});

automations.delete('/automations/youtube-cookies', requireAuth, requireAdmin, async (c) => {
  await c.env.DB.prepare('DELETE FROM automation_youtube_cookies WHERE id = ?').bind('default').run();
  return c.json({ ok: true });
});

automations.get('/automations/colab-setup-token', requireAuth, requireAdmin, (c) => {
  if (!c.env.AUTOMATION_RUNNER_TOKEN) fail(503, 'The automation runner token is not configured');
  return c.json({ apiUrl: new URL(c.req.url).origin, token: c.env.AUTOMATION_RUNNER_TOKEN });
});

automations.post('/automations', requireAuth, async (c) => {
  const b = await body<{ name: string; sourceType: SourceType; outputMode: OutputMode; embedMetadata?: boolean; includeSubtitles?: boolean; cookiesText?: string; apiKey: string }>(c);
  const name = str(b.name, 'name', 100).trim();
  const config = configFrom(b);
  const apiKey = str(b.apiKey, 'API key', 160);
  if (!apiKey.startsWith('mom_live_')) fail(400, 'Create a Moments API key for this automation');
  const cookiesText = typeof b.cookiesText === 'string' ? b.cookiesText : '';
  if (enc.encode(cookiesText).byteLength > 2_000_000) fail(413, 'Cookie file is too large');
  if (cookiesText && !cookiesText.includes('# Netscape HTTP Cookie File')) fail(400, 'Use a Netscape format cookies.txt file');

  const keyHash = await sha256Hex(apiKey);
  const key = await c.env.DB.prepare(
    `SELECT id, permissions FROM api_keys WHERE user_id = ? AND key_hash = ? AND revoked = 0`,
  ).bind(c.get('userId'), keyHash).first<{ id: string; permissions: string }>();
  if (!key || key.permissions === 'read') fail(403, 'This automation needs an active write API key');

  const id = newId('auto');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO automations (id, owner_id, name, config_json, cookies_enc, api_key_id, api_key_enc, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    c.get('userId'),
    name,
    JSON.stringify(config),
    cookiesText ? await seal(c.env, cookiesText) : null,
    key.id,
    await seal(c.env, apiKey),
    t,
    t,
  ).run();
  return c.json({ ok: true, automation: { id, name, config, hasCookies: Boolean(cookiesText), apiKeyPrefix: apiKey.slice(0, 14), createdAt: t } }, 201);
});

automations.patch('/automations/:id', requireAuth, async (c) => {
  const automation = await ownedAutomation(c, c.req.param('id'));
  const b = await body<{ name?: string; sourceType?: SourceType; outputMode?: OutputMode; embedMetadata?: boolean; includeSubtitles?: boolean; cookiesText?: string; clearCookies?: boolean }>(c);
  const current = JSON.parse(automation.config_json) as ReturnType<typeof configFrom>;
  const config = configFrom({ ...current, ...b });
  const name = b.name === undefined ? automation.name : str(b.name, 'name', 100).trim();
  let cookiesEnc = automation.cookies_enc;
  if (b.clearCookies) cookiesEnc = null;
  else if (typeof b.cookiesText === 'string') {
    if (enc.encode(b.cookiesText).byteLength > 2_000_000) fail(413, 'Cookie file is too large');
    if (b.cookiesText && !b.cookiesText.includes('# Netscape HTTP Cookie File')) fail(400, 'Use a Netscape format cookies.txt file');
    cookiesEnc = b.cookiesText ? await seal(c.env, b.cookiesText) : null;
  }
  await c.env.DB.prepare(`UPDATE automations SET name = ?, config_json = ?, cookies_enc = ?, updated_at = ? WHERE id = ? AND owner_id = ?`)
    .bind(name, JSON.stringify(config), cookiesEnc, now(), automation.id, c.get('userId')).run();
  return c.json({ ok: true });
});

automations.delete('/automations/:id', requireAuth, async (c) => {
  const automation = await ownedAutomation(c, c.req.param('id'));
  const active = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM automation_jobs WHERE automation_id = ? AND status IN ('queued', 'running')`)
    .bind(automation.id).first<{ n: number }>();
  if (active?.n) fail(409, 'Finish or cancel this automation’s queued jobs first');
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM automation_jobs WHERE automation_id = ? AND owner_id = ?`).bind(automation.id, c.get('userId')),
    c.env.DB.prepare(`DELETE FROM automations WHERE id = ? AND owner_id = ?`).bind(automation.id, c.get('userId')),
    c.env.DB.prepare(`UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?`).bind(automation.api_key_id, c.get('userId')),
  ]);
  return c.json({ ok: true });
});

automations.post('/automations/:id/jobs', requireAuth, async (c) => {
  const automation = await ownedAutomation(c, c.req.param('id'));
  if (!automation.enabled) fail(409, 'This automation is disabled');
  if (automation.key_revoked) fail(409, 'The automation?s upload key has been revoked');
  const b = await body<{ sourceUrl: string; jobName: string; category?: string; label?: string }>(c);
  const config = JSON.parse(automation.config_json) as ReturnType<typeof configFrom>;
  const sourceUrl = validateSourceUrl(b.sourceUrl, config.sourceType);
  const jobName = str(b.jobName, 'job name', 100).trim();
  const category = typeof b.category === 'string' ? b.category.trim().slice(0, 60) : '';
  const label = typeof b.label === 'string' ? b.label.trim().slice(0, 120) : '';
  const id = newId('job');
  const t = now();
  const jobConfig = { ...config, executionTarget: executionTarget(sourceUrl, config.sourceType) };
  await c.env.DB.prepare(
    `INSERT INTO automation_jobs (id, automation_id, owner_id, job_name, category, label, source_enc, config_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
  ).bind(id, automation.id, c.get('userId'), jobName, category, label, await seal(c.env, sourceUrl), JSON.stringify(jobConfig), t, t).run();
  return c.json({ ok: true, id, status: 'queued', createdAt: t }, 201);
});

automations.post('/automations/jobs/:id/resume', requireAuth, async (c) => {
  const result = await c.env.DB.prepare(
    `UPDATE automation_jobs SET status = 'queued', resume = 1, error = NULL, stage = 'Queued to resume', runner_id = NULL, heartbeat_at = NULL, updated_at = ?
     WHERE id = ? AND owner_id = ? AND status IN ('failed', 'cancelled')`,
  ).bind(now(), c.req.param('id'), c.get('userId')).run();
  if (!result.meta.changes) fail(409, 'Only failed or cancelled jobs can be resumed');
  return c.json({ ok: true });
});

automations.post('/automations/jobs/:id/cancel', requireAuth, async (c) => {
  const result = await c.env.DB.prepare(
    `UPDATE automation_jobs SET status = 'cancelled', stage = 'Cancelled', detail = NULL, updated_at = ?
     WHERE id = ? AND owner_id = ? AND status IN ('queued', 'running')`,
  ).bind(now(), c.req.param('id'), c.get('userId')).run();
  if (!result.meta.changes) fail(409, 'Only queued or running jobs can be cancelled');
  return c.json({ ok: true });
});

automations.delete('/automations/jobs/:id', requireAuth, async (c) => {
  const job = await c.env.DB.prepare(`SELECT status FROM automation_jobs WHERE id = ? AND owner_id = ?`)
    .bind(c.req.param('id'), c.get('userId')).first<{ status: string }>();
  if (!job) fail(404, 'Job not found');
  if (job.status === 'queued' || job.status === 'running') fail(409, 'Cancel or finish this job before deleting its history');
  await c.env.DB.prepare(`DELETE FROM automation_jobs WHERE id = ? AND owner_id = ?`)
    .bind(c.req.param('id'), c.get('userId')).run();
  return c.json({ ok: true });
});

// Trusted runner API. The runner gets credentials only when a job is claimed.
automations.get('/automations/runner/colab-config', async (c) => {
  await requireRunner(c);
  const row = await c.env.DB.prepare(`SELECT config_enc, updated_at FROM automation_colab_settings WHERE id = 'default'`).first<ColabSettingsRow>();
  if (!row) return c.json({ configured: false });
  const config = JSON.parse(await openSecret(c.env, row.config_enc)) as { notebookUrl: string; cookiesJson: string; runtimeState?: string };
  return c.json({ configured: true, notebookUrl: config.notebookUrl, cookiesJson: config.cookiesJson, runtimeState: config.runtimeState === 'stopped' ? 'stopped' : 'running', updatedAt: row.updated_at });
});

// The runner (YouTube cookies) and Colab keeper (Google cookies) report when saved cookies stop working.
// `version` is the cookies' updated_at, so a report about cookies that were since replaced is ignored.
automations.post('/automations/runner/cookie-status', async (c) => {
  await requireRunner(c);
  const b = await body<{ kind?: string; version?: number; status?: string; reason?: string }>(c);
  if (b.kind !== 'youtube' && b.kind !== 'google') fail(400, 'Unknown cookie kind');
  if (b.status !== 'reauth_required' && b.status !== 'ok') fail(400, 'Unknown cookie status');
  if (!Number.isFinite(b.version)) fail(400, 'Cookie version is required');
  const reauth: CookieReauth | null = b.status === 'ok' ? null : { reason: (typeof b.reason === 'string' ? b.reason : 'Saved cookies stopped working.').slice(0, 300), at: now() };
  if (b.kind === 'youtube') {
    const row = await c.env.DB.prepare('SELECT cookies_enc, updated_at FROM automation_youtube_cookies WHERE id = ?').bind('default').first<YoutubeCookiesRow>();
    if (!row || row.updated_at !== b.version) return c.json({ ok: true, ignored: true });
    const current = await openYoutubeCookies(c.env, row.cookies_enc);
    if (!current.reauth && !reauth) return c.json({ ok: true });
    await c.env.DB.prepare('UPDATE automation_youtube_cookies SET cookies_enc = ? WHERE id = ? AND updated_at = ?')
      .bind(await sealYoutubeCookies(c.env, current.cookiesText, reauth), 'default', row.updated_at).run();
    if (reauth && !current.reauth) await notifyAdmins(c.env, 'cookies_reauth', 'youtube').run();
  } else {
    const row = await c.env.DB.prepare(`SELECT config_enc, updated_at FROM automation_colab_settings WHERE id = 'default'`).first<{ config_enc: string; updated_at: number }>();
    if (!row || row.updated_at !== b.version) return c.json({ ok: true, ignored: true });
    const config = JSON.parse(await openSecret(c.env, row.config_enc)) as { reauth?: CookieReauth | null };
    if (!config.reauth && !reauth) return c.json({ ok: true });
    await c.env.DB.prepare(`UPDATE automation_colab_settings SET config_enc = ? WHERE id = 'default' AND updated_at = ?`)
      .bind(await seal(c.env, JSON.stringify({ ...config, reauth })), row.updated_at).run();
    if (reauth && !config.reauth) await notifyAdmins(c.env, 'cookies_reauth', 'google').run();
  }
  return c.json({ ok: true });
});

automations.get('/automations/runner/status', async (c) => {
  await requireRunner(c);
  const worker = c.req.query('worker') || 'azure';
  if (worker !== 'azure' && worker !== 'colab') fail(400, 'Unknown automation worker');
  const row = await c.env.DB.prepare(`SELECT last_seen_at FROM automation_runner_status WHERE id = ?`)
    .bind(worker).first<{ last_seen_at: number }>();
  const lastSeenAt = row?.last_seen_at || 0;
  return c.json({ online: lastSeenAt > now() - 90_000, lastSeenAt: lastSeenAt || null });
});

automations.post('/automations/runner/heartbeat', async (c) => {
  await requireRunner(c);
  const worker = c.req.query('worker') || 'azure';
  if (worker !== 'azure' && worker !== 'colab') fail(400, 'Unknown automation worker');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO automation_runner_status (id, last_seen_at) VALUES (?, ?)
     ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
  ).bind(worker, t).run();
  return c.json({ ok: true });
});

automations.get('/automations/runner/next', async (c) => {
  await requireRunner(c);
  const id = runnerId(c);
  const worker = c.req.query('worker') || 'azure';
  if (worker !== 'azure' && worker !== 'colab') fail(400, 'Unknown automation worker');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO automation_runner_status (id, last_seen_at) VALUES (?, ?)
     ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
  ).bind(worker, t).run();
  if (worker !== 'colab') return c.json({ job: null });
  const colabSettings = await c.env.DB.prepare(`SELECT config_enc FROM automation_colab_settings WHERE id = 'default'`).first<{ config_enc: string }>();
  if (!colabSettings) return c.json({ job: null });
  const colabConfig = JSON.parse(await openSecret(c.env, colabSettings.config_enc)) as { runtimeState?: string };
  if (colabConfig.runtimeState === 'stopped') return c.json({ job: null });
  const candidates = await c.env.DB.prepare(
    `SELECT id, source_enc, config_json FROM automation_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 100`,
  ).all<{ id: string; source_enc: string; config_json: string }>();
  let job: JobRow | null = null;
  for (const candidate of candidates.results) {
    job = await c.env.DB.prepare(
      `UPDATE automation_jobs SET status = 'running', runner_id = ?, stage = 'Starting', heartbeat_at = ?, updated_at = ?
       WHERE id = ? AND status = 'queued' RETURNING *`,
    ).bind(id, t, t, candidate.id).first<JobRow>();
    if (job) break;
  }
  if (!job) return c.json({ job: null });

  const automation = await c.env.DB.prepare(
    `SELECT a.enabled, a.cookies_enc, a.api_key_enc, a.api_key_id, k.revoked AS key_revoked
     FROM automations a JOIN api_keys k ON k.id = a.api_key_id AND k.user_id = a.owner_id
     WHERE a.id = ? AND a.owner_id = ?`,
  ).bind(job.automation_id, job.owner_id).first<{ enabled: number; cookies_enc: string | null; api_key_enc: string; api_key_id: string; key_revoked: number }>();
  if (!automation || !automation.enabled || automation.key_revoked) {
    await c.env.DB.prepare(`UPDATE automation_jobs SET status = 'failed', stage = 'Failed', error = ?, updated_at = ? WHERE id = ?`)
      .bind('Automation or its upload API key is unavailable', t, job.id).run();
    emitWebhook(c, job.owner_id, 'automation.failed', { jobId: job.id, automationId: job.automation_id, itemCount: 0 });
    return c.json({ job: null });
  }
  try {
    const apiKey = await openSecret(c.env, automation.api_key_enc);
    const sourceUrl = await openSecret(c.env, job.source_enc);
    const config = JSON.parse(job.config_json) as ReturnType<typeof configFrom>;
    let cookiesText: string | null = null;
    let cookieSource: 'shared' | 'automation' | 'none' = 'none';
    let cookieVersion: number | null = null;
    if (worker === 'colab' && config.sourceType === 'yt-dlp' && isYouTubeSource(sourceUrl)) {
      const sharedCookies = await c.env.DB.prepare('SELECT cookies_enc, updated_at FROM automation_youtube_cookies WHERE id = ?')
        .bind('default')
        .first<Pick<YoutubeCookiesRow, 'cookies_enc' | 'updated_at'>>();
      if (sharedCookies) {
        cookiesText = (await openYoutubeCookies(c.env, sharedCookies.cookies_enc)).cookiesText || null;
        cookieSource = cookiesText ? 'shared' : 'none';
        cookieVersion = sharedCookies.updated_at;
      }
    }
    if (!cookiesText && automation.cookies_enc) {
      cookiesText = await openSecret(c.env, automation.cookies_enc);
      cookieSource = 'automation';
    }
    const totalStages = config.outputMode === 'audio_mp3' ? 4 : 3;
    await c.env.DB.prepare(`UPDATE automation_jobs SET total_stages = ? WHERE id = ?`).bind(totalStages, job.id).run();
    const resumeState = job.runner_state_enc ? JSON.parse(await openSecret(c.env, job.runner_state_enc)) : null;
    return c.json({
      job: {
        id: job.id,
        automationId: job.automation_id,
        jobName: job.job_name,
        category: job.category,
        label: job.label,
        sourceUrl,
        resume: Boolean(job.resume),
        config,
        totalStages,
        apiKey,
        cookiesText,
        cookieSource,
        cookieVersion,
        resumeState,
      },
    });
  } catch (error) {
    await c.env.DB.prepare(`UPDATE automation_jobs SET status = 'failed', stage = 'Failed', error = ?, updated_at = ? WHERE id = ?`)
      .bind('Could not unlock automation credentials: ' + (error as Error).message.slice(0, 1000), t, job.id).run();
    emitWebhook(c, job.owner_id, 'automation.failed', { jobId: job.id, automationId: job.automation_id, itemCount: 0 });
    return c.json({ job: null });
  }
});

automations.patch('/automations/runner/jobs/:id/state', async (c) => {
  await requireRunner(c);
  const b = await body<{ state: unknown }>(c);
  const serialized = JSON.stringify(b.state);
  if (!serialized || enc.encode(serialized).byteLength > 1_000_000) fail(413, 'Runner state is too large');
  const result = await c.env.DB.prepare(
    `UPDATE automation_jobs SET runner_state_enc = ?, heartbeat_at = ?, updated_at = ?
     WHERE id = ? AND runner_id = ? AND status = 'running'`,
  ).bind(await seal(c.env, serialized), now(), now(), c.req.param('id'), runnerId(c)).run();
  if (!result.meta.changes) fail(409, 'This job is no longer assigned to the runner');
  return c.json({ ok: true });
});

automations.patch('/automations/runner/jobs/:id', async (c) => {
  await requireRunner(c);
  const b = await body<{ stage?: string; stageNum?: number; totalStages?: number; progress?: number; uploadPct?: number; detail?: string }>(c);
  const result = await c.env.DB.prepare(
    `UPDATE automation_jobs SET stage = COALESCE(?, stage), stage_num = COALESCE(?, stage_num),
       total_stages = COALESCE(?, total_stages), progress = COALESCE(?, progress), upload_pct = COALESCE(?, upload_pct),
       detail = COALESCE(?, detail), heartbeat_at = ?, updated_at = ?
     WHERE id = ? AND runner_id = ? AND status = 'running'`,
  ).bind(
    typeof b.stage === 'string' ? b.stage.slice(0, 80) : null,
    Number.isFinite(b.stageNum) ? Math.max(0, Math.min(100, Math.floor(b.stageNum!))) : null,
    Number.isFinite(b.totalStages) ? Math.max(1, Math.min(12, Math.floor(b.totalStages!))) : null,
    Number.isFinite(b.progress) ? Math.max(0, Math.min(100, Math.floor(b.progress!))) : null,
    Number.isFinite(b.uploadPct) ? Math.max(0, Math.min(100, Math.floor(b.uploadPct!))) : null,
    typeof b.detail === 'string' ? b.detail.slice(0, 240) : null,
    now(),
    now(),
    c.req.param('id'),
    runnerId(c),
  ).run();
  if (!result.meta.changes) fail(409, 'This job is no longer assigned to the runner');
  return c.json({ ok: true });
});

automations.post('/automations/runner/jobs/:id/complete', async (c) => {
  await requireRunner(c);
  const b = await body<{ results?: Array<{ itemId: string; name: string; size: number }>; error?: string }>(c);
  const error = typeof b.error === 'string' ? b.error.slice(0, 1000) : null;
  const results = Array.isArray(b.results) ? b.results.slice(0, 500).map((r) => ({
    itemId: str(r.itemId, 'result item id', 100),
    name: str(r.name, 'result name', 300),
    size: Math.max(0, Number(r.size) || 0),
  })) : [];
  if (!error && !results.length) fail(400, 'A successful job must return at least one uploaded item');
  const t = now();
  const result = await c.env.DB.prepare(
    `UPDATE automation_jobs SET status = ?, stage = ?, progress = CASE WHEN ? = 'done' THEN 100 ELSE progress END,
       stage_num = CASE WHEN ? = 'done' THEN total_stages ELSE stage_num END,
       results_json = ?, error = ?, heartbeat_at = ?, updated_at = ?
     WHERE id = ? AND runner_id = ? AND status = 'running'`,
  ).bind(error ? 'failed' : 'done', error ? 'Failed' : 'Complete', error ? 'failed' : 'done', error ? 'failed' : 'done', JSON.stringify(results), error, t, t, c.req.param('id'), runnerId(c)).run();
  if (!result.meta.changes) fail(409, 'This job is no longer assigned to the runner');
  const finished = await c.env.DB.prepare('SELECT owner_id, automation_id FROM automation_jobs WHERE id = ?').bind(c.req.param('id')).first<{ owner_id: string; automation_id: string }>();
  if (finished) emitWebhook(c, finished.owner_id, error ? 'automation.failed' : 'automation.done', { jobId: c.req.param('id'), automationId: finished.automation_id, itemCount: results.length });
  return c.json({ ok: true });
});
