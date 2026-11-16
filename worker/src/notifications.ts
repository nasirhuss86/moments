import { getCookie } from 'hono/cookie';
import type { Env } from './env';
import { newId, now, SESSION_COOKIE, sha256Hex, type Ctx } from './lib';

/**
 * Notification centre (Phase 6.2).
 *
 * Most notifications are worked out on the fly from rows that already exist (album activity,
 * pending guest uploads, finished automation jobs, security events, cloud reconnects). Only
 * events with no other trace are stored in `notifications`, and their data_json holds IDs,
 * counts and timestamps only. Titles stay encrypted; the browser decrypts them from the IDs.
 */

export const NOTIFICATION_TYPES = [
  'album_activity',
  'share_viewed',
  'share_downloaded',
  'guest_upload',
  'automation_done',
  'automation_failed',
  'cookies_reauth',
  'security',
  'webhook_disabled',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const WINDOW_MS = 30 * 86_400_000;
const KEEP_MS = 90 * 86_400_000;
export const SHARE_VIEW_THROTTLE_MS = 60 * 60_000;
export const SHARE_DOWNLOAD_THROTTLE_MS = 10 * 60_000;
const LIMIT = 40;

/**
 * Inserts a stored notification unless one with the same type and ref was created inside
 * `throttleMs`. A single statement, so concurrent views can't both slip through the check
 * in a meaningful way (worst case: two rows a few ms apart).
 */
export function notifyOnce(env: Env, userId: string, type: NotificationType, refId: string, data: Record<string, number | string>, throttleMs: number) {
  const t = now();
  return env.DB.prepare(
    `INSERT INTO notifications (id, user_id, type, ref_id, data_json, created_at)
     SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
       SELECT 1 FROM notifications WHERE user_id = ? AND type = ? AND ref_id = ? AND created_at > ?)`,
  ).bind(newId('n'), userId, type, refId, JSON.stringify(data), t, userId, type, refId, t - throttleMs);
}

/** One notification per admin, e.g. when the shared YouTube or Google cookies stop working. */
export function notifyAdmins(env: Env, type: NotificationType, refId: string) {
  return env.DB.prepare(
    `INSERT INTO notifications (id, user_id, type, ref_id, data_json, created_at)
     SELECT 'n_' || lower(hex(randomblob(10))), id, ?, ?, '{}', ? FROM users WHERE is_admin = 1`,
  ).bind(type, refId, now());
}

/** True when the owner opens their own link while signed in, so testing a link doesn't notify. */
export async function viewerIsOwner(c: Ctx, ownerId: string) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return false;
  const row = await c.env.DB.prepare('SELECT 1 AS ok FROM sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?')
    .bind(await sha256Hex(token), ownerId, now()).first<{ ok: number }>();
  return Boolean(row);
}

export const pruneNotifications = (env: Env) => env.DB.prepare('DELETE FROM notifications WHERE created_at < ?').bind(now() - KEEP_MS);

export function parseHidden(raw: string | undefined): Set<NotificationType> {
  const known = new Set<string>(NOTIFICATION_TYPES);
  return new Set((raw ?? '').split(',').map((s) => s.trim()).filter((s): s is NotificationType => known.has(s)));
}

type Note = { type: string; at: number } & Record<string, unknown>;

const empty = Promise.resolve({ results: [] as never[] });

/** Every notification for this user from the last 30 days, newest first, minus muted types. */
export async function listNotifications(env: Env, userId: string, hidden: Set<NotificationType>): Promise<Note[]> {
  const since = now() - WINDOW_MS;
  const on = (type: NotificationType) => !hidden.has(type);
  const db = env.DB;
  const storedTypes = (['share_viewed', 'share_downloaded', 'cookies_reauth', 'webhook_disabled'] as const).filter(on);

  const [joins, adds, comments, stored, guests, jobs, cloud, security] = await Promise.all([
    on('album_activity')
      ? db.prepare(
          `SELECT m.album_id, m.joined_at AS at, u.username AS name FROM album_members m
           JOIN album_members me ON me.album_id = m.album_id AND me.user_id = ?
           JOIN users u ON u.id = m.user_id
           WHERE m.user_id != ? AND m.role != 'owner' AND m.joined_at > ? ORDER BY m.joined_at DESC LIMIT 20`,
        ).bind(userId, userId, since).all<{ album_id: string; at: number; name: string }>()
      : empty,
    on('album_activity')
      ? db.prepare(
          `SELECT ai.album_id, MAX(ai.added_at) AS at, COUNT(*) AS n, u.username AS name FROM album_items ai
           JOIN items i ON i.id = ai.item_id AND i.key_scope = 'vault'
           JOIN album_members me ON me.album_id = ai.album_id AND me.user_id = ?
           JOIN users u ON u.id = ai.added_by
           WHERE ai.added_by != ? AND ai.added_at > ? GROUP BY ai.album_id, ai.added_by ORDER BY at DESC LIMIT 20`,
        ).bind(userId, userId, since).all<{ album_id: string; at: number; n: number; name: string }>()
      : empty,
    on('album_activity')
      ? db.prepare(
          `SELECT cm.album_id, cm.item_id, cm.created_at AS at, u.username AS name FROM comments cm
           JOIN album_members me ON me.album_id = cm.album_id AND me.user_id = ?
           JOIN users u ON u.id = cm.user_id
           WHERE cm.user_id != ? AND cm.created_at > ? ORDER BY cm.created_at DESC LIMIT 20`,
        ).bind(userId, userId, since).all<{ album_id: string; item_id: string | null; at: number; name: string }>()
      : empty,
    storedTypes.length
      ? db.prepare(
          `SELECT n.id, n.type, n.ref_id, n.data_json, n.created_at AS at, s.key_scope, s.kind AS share_kind, s.album_id
           FROM notifications n LEFT JOIN shares s ON s.id = n.ref_id AND s.owner_id = n.user_id AND n.type IN ('share_viewed', 'share_downloaded')
           WHERE n.user_id = ? AND n.created_at > ? AND n.type IN (${storedTypes.map(() => '?').join(',')})
           ORDER BY n.created_at DESC LIMIT ${LIMIT}`,
        ).bind(userId, since, ...storedTypes).all<{ id: string; type: string; ref_id: string; data_json: string; at: number; key_scope: string | null; share_kind: string | null; album_id: string | null }>()
      : empty,
    on('guest_upload')
      ? db.prepare(
          `SELECT d.id AS drop_id, d.album_id, COUNT(*) AS n, MAX(u.created_at) AS at FROM drop_uploads u
           JOIN drops d ON d.id = u.drop_id
           WHERE u.owner_id = ? AND u.status = 'pending' GROUP BY d.id ORDER BY at DESC LIMIT 20`,
        ).bind(userId).all<{ drop_id: string; album_id: string; n: number; at: number }>()
      : empty,
    on('automation_done') || on('automation_failed')
      ? db.prepare(
          `SELECT id, status, COALESCE(NULLIF(label, ''), job_name) AS name, updated_at AS at FROM automation_jobs
           WHERE owner_id = ? AND status IN (${[on('automation_done') && "'done'", on('automation_failed') && "'failed'"].filter(Boolean).join(',')}) AND updated_at > ?
           ORDER BY updated_at DESC LIMIT 20`,
        ).bind(userId, since).all<{ id: string; status: string; name: string; at: number }>()
      : empty,
    on('cookies_reauth')
      ? db.prepare(`SELECT id, provider, updated_at AS at FROM cloud_connections WHERE owner_id = ? AND status = 'reauth_required'`)
          .bind(userId).all<{ id: string; provider: string; at: number }>()
      : empty,
    on('security')
      ? db.prepare(
          // A sign-in counts as "new" when this browser/device (user agent) never signed in
          // before. The very first sign-in (registration) is not reported.
          `SELECT e.id, e.type, e.created_at AS at, e.user_agent_short AS device FROM security_events e
           WHERE e.user_id = ? AND e.created_at > ? AND (
             e.type IN ('two_factor_enabled', 'two_factor_disabled', 'password_changed')
             OR (e.type = 'sign_in'
               AND EXISTS (SELECT 1 FROM security_events p WHERE p.user_id = e.user_id AND p.type = 'sign_in' AND p.created_at < e.created_at)
               AND NOT EXISTS (SELECT 1 FROM security_events p WHERE p.user_id = e.user_id AND p.type = 'sign_in' AND p.created_at < e.created_at AND p.user_agent_short IS e.user_agent_short)))
           ORDER BY e.created_at DESC LIMIT 20`,
        ).bind(userId, since).all<{ id: string; type: string; at: number; device: string | null }>()
      : empty,
  ]);

  const list: Note[] = [
    ...joins.results.map((r) => ({ type: 'joined', albumId: r.album_id, name: r.name, at: r.at })),
    ...adds.results.map((r) => ({ type: 'added', albumId: r.album_id, name: r.name, count: r.n, at: r.at })),
    ...comments.results.map((r) => ({ type: 'comment', albumId: r.album_id, itemId: r.item_id, name: r.name, at: r.at })),
    ...stored.results.flatMap((r): Note[] => {
      const data = safeJson(r.data_json);
      if (r.type === 'cookies_reauth') return [{ type: 'cookies_reauth', id: r.id, kind: r.ref_id === 'google' ? 'google' : 'youtube', at: r.at }];
      if (r.type === 'webhook_disabled') return [{ type: 'webhook_disabled', id: r.id, webhookId: r.ref_id, at: r.at }];
      // The share was deleted since; nothing useful to link to.
      if (!r.key_scope) return [];
      return [{ type: r.type, id: r.id, shareId: r.ref_id, secure: r.key_scope === 'secure', shareKind: r.share_kind, albumId: r.album_id, views: num(data.views), at: r.at }];
    }),
    ...guests.results.map((r) => ({ type: 'guest_upload', dropId: r.drop_id, albumId: r.album_id, count: r.n, at: r.at })),
    ...jobs.results.map((r) => ({ type: r.status === 'done' ? 'automation_done' : 'automation_failed', jobId: r.id, name: String(r.name ?? '').slice(0, 120), at: r.at })),
    ...cloud.results.map((r) => ({ type: 'cookies_reauth', id: r.id, kind: 'cloud', provider: r.provider, at: r.at })),
    ...security.results.map((r) => ({ type: 'security', id: r.id, event: r.type === 'sign_in' ? 'new_sign_in' : r.type, device: r.device, at: r.at })),
  ];
  return list.sort((a, b) => b.at - a.at).slice(0, LIMIT);
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
