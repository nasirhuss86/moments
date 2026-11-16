import { Hono } from 'hono';
import type { Env } from './env';
import { body, fail, newId, now, requireAuth, toHex, webSessionOnly, type App, type Ctx } from './lib';
import { notifyOnce } from './notifications';
import { checkStepUp } from './stepup';

/**
 * Signed outgoing webhooks (Phase 6.3).
 *
 * Payloads carry IDs, counts and timestamps only. Moments is end-to-end encrypted, so the server
 * can't read titles, names or captions, and webhooks don't pretend otherwise.
 *
 * Each delivery is POSTed with:
 *   X-Moments-Event, X-Moments-Delivery, X-Moments-Timestamp (unix seconds),
 *   X-Moments-Signature: sha256=hex(HMAC-SHA256(secret, timestamp + "." + rawBody))
 * Receivers should recompute the signature over the raw body and reject timestamps older than 5 minutes.
 */

export const WEBHOOK_EVENTS = [
  'item.uploaded',
  'item.deleted',
  'album.item_added',
  'share.viewed',
  'drop.upload_received',
  'automation.done',
  'automation.failed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | 'ping';

const MAX_HOOKS = 10;
const MAX_ATTEMPTS = 4;
/** Wait after attempt 1, 2 and 3 fail. The 5-minute cron picks retries up, so these are minimums. */
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000];
export const AUTO_DISABLE_AFTER = 20;
const TIMEOUT_MS = 5_000;
const KEEP_DELIVERIES_MS = 30 * 86_400_000;

// --- URL safety --------------------------------------------------------------------------------

function ipv4Blocked(host: string): boolean | null {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return null;
  const [a, b, c] = m.slice(1, 4).map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 || // this-network, private, loopback, multicast/reserved
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** Only global unicast IPv6 (2000::/3) is allowed; that excludes ::1, fc00::/7, fe80::/10 and mapped IPv4. */
function ipv6Blocked(host: string): boolean | null {
  if (!host.startsWith('[')) return null;
  const first = parseInt(host.slice(1).split(':')[0] || '0', 16);
  return !(first >= 0x2000 && first <= 0x3fff);
}

function isTestOrigin(env: Env, url: URL) {
  const raw = env.WEBHOOK_TEST_ORIGIN;
  if (!raw) return false;
  try {
    const t = new URL(raw);
    return t.protocol === 'http:' && (t.hostname === '127.0.0.1' || t.hostname === 'localhost') && url.origin === t.origin;
  } catch {
    return false;
  }
}

/** Returns the normalised URL or a reason it's refused. Checked when saving and again before every delivery. */
export function checkWebhookUrl(env: Env, raw: unknown): { url: string } | { error: string } {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2000) return { error: 'Enter the webhook URL' };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: 'That isn’t a valid URL' };
  }
  if (isTestOrigin(env, url)) return { url: url.toString() };
  if (url.protocol !== 'https:') return { error: 'Webhook URLs must use https://' };
  if (url.username || url.password) return { error: 'Webhook URLs can’t contain a username or password' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') && !host.startsWith('[')) return { error: 'Use a public host name' };
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home|home\.arpa|intranet|corp)$/.test(host)) return { error: 'Private and local addresses aren’t allowed' };
  if (ipv4Blocked(host) || ipv6Blocked(host)) return { error: 'Private and local addresses aren’t allowed' };
  return { url: url.toString() };
}

// --- Secret sealing (same pattern as automation secrets, separate HKDF label) -------------------

const enc = new TextEncoder();
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4)), (c) => c.charCodeAt(0));

async function sealKey(env: Env, salt: Uint8Array, usage: 'encrypt' | 'decrypt') {
  const material = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('moments-webhook-secret-v1') }, material, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

async function sealSecret(env: Env, value: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env, salt, 'encrypt'), enc.encode(value)));
  const out = new Uint8Array(28 + ct.length);
  out.set(salt);
  out.set(iv, 16);
  out.set(ct, 28);
  return b64u(out);
}

async function openSecret(env: Env, sealed: string) {
  const data = fromB64u(sealed);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(16, 28) }, await sealKey(env, data.subarray(0, 16), 'decrypt'), data.subarray(28));
  return new TextDecoder().decode(plain);
}

export async function signPayload(secret: string, timestamp: string, raw: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return 'sha256=' + toHex(await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${raw}`)));
}

// --- Emitting and delivering ------------------------------------------------------------------

interface HookRow { id: string; user_id: string; url: string; events_json: string; secret_enc: string; active: number; failure_count: number; created_at: number; updated_at: number }
interface DeliveryRow { id: string; webhook_id: string; event: string; body: string; status: string; attempts: number; next_attempt_at: number | null; response_code: number | null; error: string | null; created_at: number; updated_at: number }

/**
 * Queues `event` for every active webhook of `userId` that subscribes to it and sends it in the
 * background. Never throws and never delays the response it's called from.
 */
export function emitWebhook(c: Ctx, userId: string, event: Exclude<WebhookEvent, 'ping'>, data: Record<string, unknown>) {
  c.executionCtx.waitUntil(emitNow(c.env, userId, event, data).catch(() => {}));
}

async function emitNow(env: Env, userId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const hooks = await env.DB.prepare('SELECT * FROM webhooks WHERE user_id = ? AND active = 1').bind(userId).all<HookRow>();
  const targets = hooks.results.filter((h) => (JSON.parse(h.events_json) as string[]).includes(event));
  await Promise.all(targets.map(async (h) => deliver(env, await queueDelivery(env, h, event, data))));
}

async function queueDelivery(env: Env, hook: HookRow, event: WebhookEvent, data: Record<string, unknown>) {
  const id = newId('wd');
  const t = now();
  const raw = JSON.stringify({ id, event, webhookId: hook.id, createdAt: t, data });
  await env.DB.prepare(`INSERT INTO webhook_deliveries (id, webhook_id, event, body, status, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?)`)
    .bind(id, hook.id, event, raw, t, t, t).run();
  return id;
}

/** One delivery attempt. Updates the delivery, the webhook's failure streak, and auto-disables at 20. */
async function deliver(env: Env, deliveryId: string, opts: { countFailures?: boolean } = {}): Promise<DeliveryRow | null> {
  const row = await env.DB.prepare(`SELECT d.*, w.url, w.secret_enc, w.active, w.user_id FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE d.id = ?`)
    .bind(deliveryId).first<DeliveryRow & { url: string; secret_enc: string; active: number; user_id: string }>();
  if (!row) return null;
  const t = now();
  const attempts = row.attempts + 1;
  let code: number | null = null;
  let error: string | null = null;
  const checked = checkWebhookUrl(env, row.url);
  if ('error' in checked) error = checked.error;
  else {
    try {
      const timestamp = String(Math.floor(t / 1000));
      const res = await fetch(checked.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Moments-Webhooks/1',
          'x-moments-event': row.event,
          'x-moments-delivery': row.id,
          'x-moments-timestamp': timestamp,
          'x-moments-signature': await signPayload(await openSecret(env, row.secret_enc), timestamp, row.body),
        },
        body: row.body,
      });
      code = res.status;
      // The response body isn't needed; don't read it.
      await res.body?.cancel().catch(() => {});
      if (res.status >= 300 && res.status < 400) error = 'Redirects aren’t followed';
      else if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError' ? 'Timed out after 5 seconds' : 'Couldn’t connect';
    }
  }

  const ok = !error;
  const retry = !ok && row.event !== 'ping' && attempts < MAX_ATTEMPTS && Boolean(row.active);
  const status = ok ? 'ok' : retry ? 'retrying' : 'failed';
  const next = retry ? t + BACKOFF_MS[attempts - 1] : null;
  await env.DB.prepare(`UPDATE webhook_deliveries SET status = ?, attempts = ?, next_attempt_at = ?, response_code = ?, error = ?, updated_at = ? WHERE id = ?`)
    .bind(status, attempts, next, code, error, t, row.id).run();
  if (ok) {
    await env.DB.prepare('UPDATE webhooks SET failure_count = 0 WHERE id = ? AND failure_count != 0').bind(row.webhook_id).run();
  } else if (opts.countFailures !== false) {
    const after = await env.DB.prepare(
      `UPDATE webhooks SET failure_count = failure_count + 1, active = CASE WHEN failure_count + 1 >= ? THEN 0 ELSE active END, updated_at = ?
       WHERE id = ? AND active = 1 RETURNING active`,
    ).bind(AUTO_DISABLE_AFTER, t, row.webhook_id).first<{ active: number }>();
    if (after && !after.active) {
      await env.DB.batch([
        notifyOnce(env, row.user_id, 'webhook_disabled', row.webhook_id, {}, 60_000),
        env.DB.prepare(`UPDATE webhook_deliveries SET status = 'failed', next_attempt_at = NULL WHERE webhook_id = ? AND status = 'retrying'`).bind(row.webhook_id),
      ]);
    }
  }
  return { ...row, status, attempts, next_attempt_at: next, response_code: code, error, updated_at: t };
}

/** Called from the 5-minute cron: retries due deliveries and prunes old ones (daily). */
export async function sweepWebhooks(env: Env, daily: boolean) {
  const has = await env.DB.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'webhook_deliveries'`).first();
  if (!has) return;
  const due = await env.DB.prepare(`SELECT id FROM webhook_deliveries WHERE status = 'retrying' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 40`)
    .bind(now()).all<{ id: string }>();
  await Promise.all(due.results.map((d) => deliver(env, d.id).catch(() => null)));
  if (daily) await env.DB.prepare(`DELETE FROM webhook_deliveries WHERE created_at < ? AND status IN ('ok', 'failed')`).bind(now() - KEEP_DELIVERIES_MS).run();
}

// --- Owner API ---------------------------------------------------------------------------------

export const webhooks = new Hono<App>();
webhooks.use('/webhooks', requireAuth, webSessionOnly);
webhooks.use('/webhooks/*', requireAuth, webSessionOnly);

function parseEvents(raw: unknown): string[] {
  if (!Array.isArray(raw)) fail(400, 'Choose at least one event');
  const known = new Set<string>(WEBHOOK_EVENTS);
  const events = [...new Set((raw as unknown[]).filter((e): e is string => typeof e === 'string' && known.has(e)))];
  if (!events.length) fail(400, 'Choose at least one event');
  return events;
}

function validUrl(c: Ctx, raw: unknown) {
  const checked = checkWebhookUrl(c.env, raw);
  if ('error' in checked) fail(400, checked.error);
  return (checked as { url: string }).url;
}

async function ownHook(c: Ctx) {
  const hook = await c.env.DB.prepare('SELECT * FROM webhooks WHERE id = ? AND user_id = ?').bind(c.req.param('id'), c.get('userId')).first<HookRow>();
  if (!hook) fail(404, 'Webhook not found');
  return hook!;
}

const deliveryView = (d: DeliveryRow) => ({ id: d.id, event: d.event, status: d.status, attempts: d.attempts, responseCode: d.response_code, error: d.error, nextAttemptAt: d.next_attempt_at, createdAt: d.created_at, updatedAt: d.updated_at });

webhooks.get('/webhooks', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT w.*, d.status AS last_status, d.response_code AS last_code, d.updated_at AS last_at FROM webhooks w
     LEFT JOIN webhook_deliveries d ON d.id = (SELECT id FROM webhook_deliveries WHERE webhook_id = w.id ORDER BY created_at DESC LIMIT 1)
     WHERE w.user_id = ? ORDER BY w.created_at DESC`,
  ).bind(c.get('userId')).all<HookRow & { last_status: string | null; last_code: number | null; last_at: number | null }>();
  return c.json({
    events: WEBHOOK_EVENTS,
    webhooks: rows.results.map((w) => ({
      id: w.id, url: w.url, events: JSON.parse(w.events_json) as string[], active: Boolean(w.active), failureCount: w.failure_count, createdAt: w.created_at,
      lastDelivery: w.last_status ? { status: w.last_status, responseCode: w.last_code, at: w.last_at } : null,
    })),
  });
});

webhooks.post('/webhooks', async (c) => {
  await checkStepUp(c);
  const b = await body<{ url?: unknown; events?: unknown }>(c);
  const url = validUrl(c, b.url);
  const events = parseEvents(b.events);
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ?').bind(c.get('userId')).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_HOOKS) fail(409, `You can have up to ${MAX_HOOKS} webhooks`);
  const secret = 'whsec_' + b64u(crypto.getRandomValues(new Uint8Array(32)));
  const id = newId('wh');
  const t = now();
  await c.env.DB.prepare('INSERT INTO webhooks (id, user_id, url, events_json, secret_enc, active, failure_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)')
    .bind(id, c.get('userId'), url, JSON.stringify(events), await sealSecret(c.env, secret), t, t).run();
  // The secret is returned once and never again.
  return c.json({ id, url, events, active: true, secret }, 201);
});

webhooks.patch('/webhooks/:id', async (c) => {
  const hook = await ownHook(c);
  const b = await body<{ url?: unknown; events?: unknown; active?: unknown }>(c);
  const url = b.url === undefined ? hook.url : validUrl(c, b.url);
  const events = b.events === undefined ? (JSON.parse(hook.events_json) as string[]) : parseEvents(b.events);
  const active = typeof b.active === 'boolean' ? b.active : Boolean(hook.active);
  // Turning a webhook back on starts a fresh failure streak.
  const failures = active && !hook.active ? 0 : hook.failure_count;
  await c.env.DB.prepare('UPDATE webhooks SET url = ?, events_json = ?, active = ?, failure_count = ?, updated_at = ? WHERE id = ?')
    .bind(url, JSON.stringify(events), active ? 1 : 0, failures, now(), hook.id).run();
  return c.json({ id: hook.id, url, events, active, failureCount: failures });
});

webhooks.delete('/webhooks/:id', async (c) => {
  const hook = await ownHook(c);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM webhook_deliveries WHERE webhook_id = ?').bind(hook.id),
    c.env.DB.prepare('DELETE FROM webhooks WHERE id = ?').bind(hook.id),
  ]);
  return c.json({ ok: true });
});

/** Sends a `ping` right away and reports the result. Pings aren't retried and don't count toward auto-disable. */
webhooks.post('/webhooks/:id/test', async (c) => {
  const hook = await ownHook(c);
  const id = await queueDelivery(c.env, hook, 'ping', { webhookId: hook.id });
  const result = await deliver(c.env, id, { countFailures: false });
  return c.json({ delivery: result ? deliveryView(result) : null });
});

webhooks.get('/webhooks/:id/deliveries', async (c) => {
  const hook = await ownHook(c);
  const rows = await c.env.DB.prepare('SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 20').bind(hook.id).all<DeliveryRow>();
  return c.json({ deliveries: rows.results.map(deliveryView) });
});
