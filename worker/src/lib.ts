import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { Env, Vars } from './env';
import { randomId } from './storage';

export type App = { Bindings: Env; Variables: Vars };
export type Ctx = Context<App>;

export const SESSION_COOKIE = 'moments_session';
const SESSION_DAYS = 30;

const enc = new TextEncoder();

export function toHex(buf: ArrayBuffer | Uint8Array) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(...parts: string[]) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(parts.join('\u0000'))));
}

export async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}

/** Constant-time comparison of two hex strings. */
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const newId = (prefix: string) => `${prefix}_${randomId(20)}`;
export const now = () => Date.now();

export function fail(status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 429 | 500 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

export async function body<T>(c: Ctx): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    fail(400, 'Invalid JSON body');
  }
}

export function str(v: unknown, name: string, max = 20_000): string {
  if (typeof v !== 'string' || !v.length || v.length > max) fail(400, `Invalid ${name}`);
  return v as string;
}

export async function createSession(c: Ctx, userId: string) {
  const token = randomId(40);
  const t = now();
  await c.env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(await sha256Hex(token), userId, t, t + SESSION_DAYS * 86_400_000)
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function destroySession(c: Ctx) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export const DEVICE_SESSION_DAYS = 30;
const DEVICE_SLIDE_MS = 10 * 60_000;

/**
 * Requires a valid session; sets `userId`. Accepts the web app's cookie, or a device session
 * (browser extension) as `Authorization: Bearer <token>`, which also sets `deviceId`.
 */
export const requireAuth: MiddlewareHandler<App> = async (c, next) => {
  const bearer = /^Bearer ([A-Za-z0-9_-]{20,120})$/.exec(c.req.header('authorization') || '')?.[1];
  if (bearer && bearer.startsWith('mdt_')) {
    const t = now();
    const device = await c.env.DB.prepare(`SELECT id, user_id, expires_at, last_used_at FROM device_sessions WHERE token_hash = ? AND revoked = 0`)
      .bind(await sha256Hex(bearer))
      .first<{ id: string; user_id: string; expires_at: number; last_used_at: number }>();
    if (!device || device.expires_at < t) fail(401, 'This device was signed out. Sign in again.');
    // Sliding 30-day expiry, written at most every 10 minutes.
    if (t - device!.last_used_at > DEVICE_SLIDE_MS) {
      c.executionCtx.waitUntil(c.env.DB.prepare(`UPDATE device_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?`)
        .bind(t, t + DEVICE_SESSION_DAYS * 86_400_000, device!.id).run().catch(() => {}));
    }
    c.set('userId', device!.user_id);
    c.set('deviceId', device!.id);
    await next();
    return;
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) fail(401, 'Not signed in');
  const row = await c.env.DB.prepare(`SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`)
    .bind(await sha256Hex(token!))
    .first<{ user_id: string; expires_at: number }>();
  if (!row || row.expires_at < now()) fail(401, 'Session expired');
  c.set('userId', row!.user_id);
  await next();
};

/**
 * Cross-site request guard for state-changing requests: browsers can't send this
 * custom header cross-origin without a CORS preflight, which we never grant.
 */
export const requireAppHeader: MiddlewareHandler<App> = async (c, next) => {
  // Allow public developer API endpoints through without custom app headers
  const path = c.req.path;
  if (path.startsWith('/api/v1/') || path.startsWith('/v1/')) {
    await next();
    return;
  }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('x-moments') !== '1') fail(403, 'Missing app header');
  await next();
};

/** Albums the user belongs to, with their role. */
export async function membership(c: Ctx, albumId: string) {
  return c.env.DB.prepare(`SELECT role, wrapped_album_key FROM album_members WHERE album_id = ? AND user_id = ?`)
    .bind(albumId, c.get('userId'))
    .first<{ role: 'owner' | 'editor' | 'viewer'; wrapped_album_key: string }>();
}

export function b64url(bytes: Uint8Array) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function hexToBytes(hex: string) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Refuses device sessions (the browser extension) on admin and account-changing routes:
 * a stolen extension token must never be able to change the password, 2FA, keys or devices.
 */
export function rejectDevice(c: Ctx) {
  if (c.get('deviceId')) fail(403, 'Not available from the browser extension. Use the Moments website.');
}
export const webSessionOnly: MiddlewareHandler<App> = async (c, next) => {
  rejectDevice(c);
  await next();
};

/** Requires a signed-in admin (web session only). */
export const requireAdmin: MiddlewareHandler<App> = async (c, next) => {
  rejectDevice(c);
  const row = await c.env.DB.prepare(`SELECT is_admin FROM users WHERE id = ?`).bind(c.get('userId')).first<{ is_admin: number }>();
  if (!row?.is_admin) fail(403, 'Admins only');
  await next();
};
