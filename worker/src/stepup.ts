import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { now, SESSION_COOKIE, sha256Hex, type App, type Ctx } from './lib';
import { recordSecurityEvent } from './security';

/**
 * Step-up re-authentication (Phase 6.4).
 *
 * Dangerous actions need a short-lived token from POST /me/reauth (password, plus a 2FA code when
 * enabled), sent in the `x-step-up` header. A token lasts 5 minutes from issue (using it doesn't
 * extend it), works only for the session that asked for it, and is stored hashed. One token covers
 * several actions so bulk work isn't a prompt storm; every use is logged in security_events.
 */

export const STEP_UP_MS = 5 * 60_000;
export const STEP_UP_CODE = 'step_up_required';

/** 403 with `code: step_up_required`, which the client answers by asking for the password and retrying. */
export function stepUpRequired(message = 'Confirm your password to continue'): never {
  throw new HTTPException(403, { message, cause: STEP_UP_CODE });
}

async function sessionHash(c: Ctx) {
  const token = getCookie(c, SESSION_COOKIE);
  return token ? sha256Hex(token) : null;
}

export async function issueStepUp(c: Ctx, userId: string) {
  const session = await sessionHash(c);
  if (!session) stepUpRequired('Sign in again to continue');
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((n) => n.toString(16).padStart(2, '0')).join('');
  const t = now();
  await c.env.DB.prepare('INSERT INTO step_up_tokens (token_hash, user_id, session_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex('moments-step-up', token), userId, session, t + STEP_UP_MS, t).run();
  return { token, expiresAt: t + STEP_UP_MS };
}

/** Throws a step-up 403 unless the request carries a live token for this user and session. */
export async function checkStepUp(c: Ctx) {
  if (c.get('deviceId')) stepUpRequired('Not available from the browser extension. Use the Moments website.');
  const token = c.req.header('x-step-up') || '';
  if (!/^[0-9a-f]{64}$/.test(token)) stepUpRequired();
  const session = await sessionHash(c);
  const row = session
    ? await c.env.DB.prepare('SELECT 1 AS ok FROM step_up_tokens WHERE token_hash = ? AND user_id = ? AND session_hash = ? AND expires_at > ?')
        .bind(await sha256Hex('moments-step-up', token), c.get('userId'), session, now()).first()
    : null;
  if (!row) stepUpRequired('Your confirmation expired. Enter your password again.');
  c.executionCtx.waitUntil(recordSecurityEvent(c, c.get('userId'), 'step_up_used').catch(() => {}));
}

/** Route middleware; put it after requireAuth. */
export const requireStepUp: MiddlewareHandler<App> = async (c, next) => {
  await checkStepUp(c);
  await next();
};

export const pruneStepUps = (env: Env) => env.DB.prepare('DELETE FROM step_up_tokens WHERE expires_at < ?').bind(now() - 60_000);
