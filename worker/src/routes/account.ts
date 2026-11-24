import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { b64url, body, createSession, destroySession, DEVICE_SESSION_DAYS, fail, hexToBytes, hmacHex, now, newId, rejectDevice, requireAuth, safeEqual, sha256Hex, str, SESSION_COOKIE, type App, type Ctx } from '../lib';
import { randomId } from '../storage';
import { openTotpSeed, recordSecurityEvent, sealTotpSeed, type SecurityEventType } from '../security';
import { verifyTotpCode } from '../totp';
import { listNotifications, parseHidden } from '../notifications';
import { checkStepUp, issueStepUp } from '../stepup';

const MIN_ITERATIONS = 310_000;
const LOGIN_CHALLENGE_MS = 5 * 60_000;
const TWO_FACTOR_WINDOW_MS = 15 * 60_000;
const TWO_FACTOR_MAX_FAILURES = 5;
const RECOVERY_CODE_RE = /^[A-HJ-NP-Z2-9]{12}$/;

interface UserRow {
  id: string;
  username: string;
  kdf_salt: string;
  kdf_iterations: number;
  auth_hash: string;
  auth_salt: string;
  wrapped_vault_key: string;
  wrapped_hash_key: string;
  is_admin: number;
  created_at: number;
}

/** 3–24 characters: letters, numbers, dots and underscores. Stored lowercase, so names are unique regardless of case. */
export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._]{1,22})[a-z0-9]$/;
const normUsername = (u: unknown) => str(u, 'username', 64).trim().toLowerCase();

function checkUsername(u: string) {
  if (!USERNAME_RE.test(u)) fail(400, 'Usernames are 3–24 characters: letters, numbers, dots or underscores');
  if (/[._]{2}/.test(u)) fail(400, 'Usernames can’t have two dots or underscores in a row');
}

async function verifyPasswordKey(c: Ctx, userId: string, authKey: unknown) {
  const key = str(authKey, 'authKey', 128);
  const u = await c.env.DB.prepare(`SELECT auth_hash, auth_salt FROM users WHERE id = ?`).bind(userId).first<{ auth_hash: string; auth_salt: string }>();
  return Boolean(u && safeEqual(await sha256Hex(key, u.auth_salt), u.auth_hash));
}

function normalizeRecoveryCode(value: string) {
  return value.toUpperCase().replace(/-/g, '');
}

async function recoveryCodeHash(userId: string, normalizedCode: string) {
  return sha256Hex('moments-totp-recovery-v1', userId, normalizedCode);
}

async function userPayload(c: Ctx, u: UserRow) {
  const usage = await c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM items WHERE owner_id = ? AND key_scope = 'vault' AND status = 'ready'`)
    .bind(u.id)
    .first<{ n: number; bytes: number }>();
  const canPublish = Boolean(await c.env.DB.prepare(`SELECT 1 FROM storage_accounts WHERE provider = 'internet-archive' AND enabled = 1 LIMIT 1`).first());
  return {
    id: u.id,
    username: u.username,
    name: u.username,
    isAdmin: Boolean(u.is_admin),
    createdAt: u.created_at,
    usage: { items: usage?.n ?? 0, bytes: usage?.bytes ?? 0 },
    wrappedVaultKey: u.wrapped_vault_key,
    wrappedHashKey: u.wrapped_hash_key,
    canPublish,
  };
}

export const account = new Hono<App>();

/** KDF parameters for a username. Unknown names get a stable fake salt, so sign-in doesn't reveal which accounts exist. */
account.post('/auth/prelogin', async (c) => {
  const { username } = await body<{ username: string }>(c);
  const name = normUsername(username);
  const u = await c.env.DB.prepare(`SELECT kdf_salt, kdf_iterations FROM users WHERE username = ?`).bind(name).first<UserRow>();
  if (u) return c.json({ kdfSalt: u.kdf_salt, kdfIterations: u.kdf_iterations });
  const fake = (await hmacHex(c.env.SERVER_SECRET, `salt:${name}`)).slice(0, 32);
  return c.json({ kdfSalt: b64url(hexToBytes(fake)), kdfIterations: 600_000 });
});

/** Live check while choosing a username at sign-up. */
account.get('/auth/username', async (c) => {
  const name = (c.req.query('u') ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(name) || /[._]{2}/.test(name)) return c.json({ valid: false, available: false });
  const taken = await c.env.DB.prepare(`SELECT 1 FROM users WHERE username = ?`).bind(name).first();
  return c.json({ valid: true, available: !taken });
});

account.post('/auth/signup', async (c) => {
  const b = await body<{ username: string; kdfSalt: string; kdfIterations: number; authKey: string; wrappedVaultKey: string; wrappedHashKey: string }>(c);
  const username = normUsername(b.username);
  checkUsername(username);
  if (!Number.isInteger(b.kdfIterations) || b.kdfIterations < MIN_ITERATIONS) fail(400, 'Weak key derivation');
  if (await c.env.DB.prepare(`SELECT 1 FROM users WHERE username = ?`).bind(username).first()) fail(409, 'That username is taken');

  // The very first account on a new server becomes its admin.
  const first = !(await c.env.DB.prepare(`SELECT 1 FROM users LIMIT 1`).first());
  const id = newId('u');
  const authSalt = randomId(24);
  await c.env.DB.prepare(
    `INSERT INTO users (id, username, kdf_salt, kdf_iterations, auth_hash, auth_salt, wrapped_vault_key, wrapped_hash_key, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      username,
      str(b.kdfSalt, 'salt', 64),
      b.kdfIterations,
      await sha256Hex(str(b.authKey, 'authKey', 128), authSalt),
      authSalt,
      str(b.wrappedVaultKey, 'wrappedVaultKey', 512),
      str(b.wrappedHashKey, 'wrappedHashKey', 512),
      first ? 1 : 0,
      now(),
    )
    .run();
  await createSession(c, id);
  await recordSecurityEvent(c, id, 'sign_in');
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(id).first<UserRow>();
  return c.json(await userPayload(c, u!));
});

/** Password check shared by web and device sign-in. Returns the user, or a 2FA challenge token when 2FA is on. */
async function passwordSignIn(c: Ctx, b: { username: string; authKey: string }): Promise<{ user: UserRow; challengeToken: string | null }> {
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE username = ?`).bind(normUsername(b.username)).first<UserRow>();
  const hash = await sha256Hex(str(b.authKey, 'authKey', 128), u?.auth_salt ?? 'x');
  if (!u || !safeEqual(hash, u.auth_hash)) {
    if (u) await recordSecurityEvent(c, u.id, 'sign_in_failed');
    fail(401, 'Wrong username or password');
  }
  const twoFactor = await c.env.DB.prepare(`SELECT 1 FROM user_totp WHERE user_id = ?`).bind(u.id).first();
  if (!twoFactor) return { user: u, challengeToken: null };
  await c.env.DB.prepare(`DELETE FROM login_challenges WHERE expires_at < ?`).bind(now() - LOGIN_CHALLENGE_MS).run();
  const challengeToken = randomId(40);
  const createdAt = now();
  await c.env.DB.prepare(`INSERT INTO login_challenges (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(await sha256Hex(challengeToken), u.id, createdAt, createdAt + LOGIN_CHALLENGE_MS)
    .run();
  return { user: u, challengeToken };
}

account.post('/auth/login', async (c) => {
  const b = await body<{ username: string; authKey: string }>(c);
  const { user: u, challengeToken } = await passwordSignIn(c, b);
  if (challengeToken) return c.json({ requiresTwoFactor: true, challengeToken });
  await createSession(c, u.id);
  await recordSecurityEvent(c, u.id, 'sign_in');
  return c.json(await userPayload(c, u));
});

/** Completes password sign-in with a TOTP or one-time recovery code. */
account.post('/auth/2fa/verify', async (c) => {
  const b = await body<{ challengeToken: string; code: string }>(c);
  const userId = await completeTwoFactor(c, b);
  await createSession(c, userId);
  await recordSecurityEvent(c, userId, 'sign_in');
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(userId).first<UserRow>();
  if (!u) fail(401, 'Account not found');
  return c.json(await userPayload(c, u));
});

// --- Device sessions (browser extension) ---------------------------------------------------

async function createDeviceSession(c: Ctx, userId: string, rawName: unknown) {
  const token = 'mdt_' + randomId(40);
  const t = now();
  const name = (typeof rawName === 'string' ? rawName : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || 'Browser extension';
  const id = newId('dev');
  await c.env.DB.prepare(`INSERT INTO device_sessions (id, user_id, token_hash, name, kind, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, 'extension', ?, ?, ?)`)
    .bind(id, userId, await sha256Hex(token), name, t, t, t + DEVICE_SESSION_DAYS * 86_400_000).run();
  await recordSecurityEvent(c, userId, 'device_signed_in');
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(userId).first<UserRow>();
  return { token, deviceId: id, expiresAt: t + DEVICE_SESSION_DAYS * 86_400_000, account: await userPayload(c, u!) };
}

/** Extension sign-in: same password and 2FA checks as the website, but returns a revocable Bearer token. */
account.post('/auth/device', async (c) => {
  const b = await body<{ username: string; authKey: string; deviceName?: string }>(c);
  const { user, challengeToken } = await passwordSignIn(c, b);
  if (challengeToken) return c.json({ requiresTwoFactor: true, challengeToken });
  return c.json(await createDeviceSession(c, user.id, b.deviceName));
});

account.post('/auth/device/2fa', async (c) => {
  const b = await body<{ challengeToken: string; code: string; deviceName?: string }>(c);
  const userId = await completeTwoFactor(c, b);
  return c.json(await createDeviceSession(c, userId, b.deviceName));
});

/** TOTP or recovery code for a pending challenge; returns the user id and consumes the challenge. */
async function completeTwoFactor(c: Ctx, b: { challengeToken: string; code: string }) {
  const challengeToken = str(b.challengeToken, 'challengeToken', 128);
  const submitted = str(b.code, 'code', 32).trim();
  const challengeHash = await sha256Hex(challengeToken);
  const challenge = await c.env.DB.prepare(`SELECT user_id, expires_at, consumed_at FROM login_challenges WHERE token_hash = ?`)
    .bind(challengeHash)
    .first<{ user_id: string; expires_at: number; consumed_at: number | null }>();
  if (!challenge || challenge.expires_at <= now() || challenge.consumed_at !== null) fail(401, 'This sign-in challenge expired. Sign in again.');

  const failures = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM security_events WHERE user_id = ? AND type = 'two_factor_failed' AND created_at > ?`)
    .bind(challenge.user_id, now() - TWO_FACTOR_WINDOW_MS)
    .first<{ n: number }>();
  if ((failures?.n ?? 0) >= TWO_FACTOR_MAX_FAILURES) fail(429, 'Too many incorrect codes. Try again in 15 minutes.');

  const totp = await c.env.DB.prepare(`SELECT seed_enc FROM user_totp WHERE user_id = ?`).bind(challenge.user_id).first<{ seed_enc: string }>();
  if (!totp) fail(401, 'Two-factor sign-in is no longer enabled. Sign in again.');

  let valid = false;
  let recoveryHash: string | null = null;
  if (/^\d{6}$/.test(submitted)) {
    try {
      valid = await verifyTotpCode(await openTotpSeed(c.env, challenge.user_id, totp.seed_enc), submitted);
    } catch {
      valid = false;
    }
  } else {
    const normalized = normalizeRecoveryCode(submitted);
    if (RECOVERY_CODE_RE.test(normalized)) {
      const candidate = await recoveryCodeHash(challenge.user_id, normalized);
      const stored = await c.env.DB.prepare(`SELECT code_hash FROM totp_recovery_codes WHERE user_id = ?`).bind(challenge.user_id).all<{ code_hash: string }>();
      for (const row of stored.results) {
        if (safeEqual(candidate, row.code_hash)) recoveryHash = row.code_hash;
      }
      valid = recoveryHash !== null;
    }
  }

  if (!valid) {
    await recordSecurityEvent(c, challenge.user_id, 'two_factor_failed');
    fail(401, 'That code is incorrect. Try again.');
  }

  if (recoveryHash) {
    const consumedCode = await c.env.DB.prepare(`DELETE FROM totp_recovery_codes WHERE user_id = ? AND code_hash = ?`)
      .bind(challenge.user_id, recoveryHash)
      .run();
    if (!consumedCode.meta.changes) fail(401, 'That recovery code has already been used.');
  }
  const consumedChallenge = await c.env.DB.prepare(`UPDATE login_challenges SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?`)
    .bind(now(), challengeHash, now())
    .run();
  if (!consumedChallenge.meta.changes) fail(401, 'This sign-in challenge expired. Sign in again.');
  return challenge.user_id;
}

/** Current session, or null. Never 401s, so signed-out visitors don't see console errors. */
account.get('/auth/session', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json(null);
  const s = await c.env.DB.prepare(`SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).first<{ user_id: string; expires_at: number }>();
  if (!s || s.expires_at < now()) return c.json(null);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(s.user_id).first<UserRow>();
  return c.json(u ? await userPayload(c, u) : null);
});

account.post('/auth/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

account.use('/me/*', requireAuth);
account.use('/me', requireAuth);
account.use('/notifications/*', requireAuth);
account.use('/notifications', requireAuth);

account.get('/me', async (c) => {
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(c.get('userId')).first<UserRow>();
  if (!u) fail(401, 'Account not found');
  return c.json(await userPayload(c, u!));
});

account.post('/me/verify-password', async (c) => {
  const b = await body<{ authKey: string }>(c);
  if (!(await verifyPasswordKey(c, c.get('userId'), b.authKey))) fail(401, 'Current password is wrong');
  return c.json({ ok: true });
});

/**
 * Step-up (Phase 6.4): re-enter the password, plus a 2FA code when enabled, to get a 5-minute
 * token for dangerous actions. 10 failures in 15 minutes lock it for a while.
 */
account.post('/me/reauth', async (c) => {
  rejectDevice(c);
  const userId = c.get('userId');
  const b = await body<{ authKey?: string; code?: string }>(c);
  const recent = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM security_events WHERE user_id = ? AND type = 'step_up_failed' AND created_at > ?`)
    .bind(userId, now() - 15 * 60_000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= 10) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  if (!(await verifyPasswordKey(c, userId, b.authKey))) {
    await recordSecurityEvent(c, userId, 'step_up_failed');
    fail(401, 'That password is wrong');
  }
  const totp = await c.env.DB.prepare(`SELECT seed_enc FROM user_totp WHERE user_id = ?`).bind(userId).first<{ seed_enc: string }>();
  if (totp) {
    if (!b.code) return c.json({ error: 'Enter the code from your authenticator app', code: 'totp_required' }, 401);
    let valid = false;
    try {
      valid = await verifyTotpCode(await openTotpSeed(c.env, userId, totp.seed_enc), str(b.code, 'code', 6));
    } catch {
      valid = false;
    }
    if (!valid) {
      await recordSecurityEvent(c, userId, 'step_up_failed');
      return c.json({ error: 'That authenticator code is incorrect', code: 'totp_required' }, 401);
    }
  }
  const issued = await issueStepUp(c, userId);
  await recordSecurityEvent(c, userId, 'step_up_granted');
  return c.json(issued);
});

account.get('/me/secure-key', async (c) => {
  const row = await c.env.DB.prepare(`SELECT wrapped_secure_key FROM user_secure_keys WHERE user_id = ?`)
    .bind(c.get('userId'))
    .first<{ wrapped_secure_key: string }>();
  return c.json({ wrappedSecureKey: row?.wrapped_secure_key ?? null });
});

account.post('/me/secure-key', async (c) => {
  const userId = c.get('userId');
  const b = await body<{ wrappedSecureKey: string; authKey: string }>(c);
  if (!(await verifyPasswordKey(c, userId, b.authKey))) fail(401, 'Current password is wrong');
  const wrappedSecureKey = str(b.wrappedSecureKey, 'wrappedSecureKey', 256);
  const createdAt = now();
  const inserted = await c.env.DB.prepare(`INSERT OR IGNORE INTO user_secure_keys (user_id, wrapped_secure_key, created_at, updated_at) VALUES (?, ?, ?, ?)`)
    .bind(userId, wrappedSecureKey, createdAt, createdAt)
    .run();
  if (inserted.meta.changes) await recordSecurityEvent(c, userId, 'secure_key_created');
  const stored = await c.env.DB.prepare(`SELECT wrapped_secure_key FROM user_secure_keys WHERE user_id = ?`)
    .bind(userId)
    .first<{ wrapped_secure_key: string }>();
  if (!stored) fail(500, 'Secure Vault setup failed');
  return c.json({ wrappedSecureKey: stored.wrapped_secure_key });
});

account.get('/me/security', async (c) => {
  const userId = c.get('userId');
  const [totp, recovery] = await Promise.all([
    c.env.DB.prepare(`SELECT enabled_at FROM user_totp WHERE user_id = ?`).bind(userId).first<{ enabled_at: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM totp_recovery_codes WHERE user_id = ?`).bind(userId).first<{ n: number }>(),
  ]);
  return c.json({ twoFactorEnabled: Boolean(totp), twoFactorEnabledAt: totp?.enabled_at ?? null, recoveryCodesRemaining: recovery?.n ?? 0 });
});

account.get('/me/security/events', async (c) => {
  const events = await c.env.DB.prepare(`SELECT type, created_at, user_agent_short FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`)
    .bind(c.get('userId'))
    .all<{ type: string; created_at: number; user_agent_short: string | null }>();
  return c.json({ events: events.results.map((event) => ({ type: event.type, createdAt: event.created_at, device: event.user_agent_short })) });
});

const SECURITY_EVENT_TYPES = new Set<SecurityEventType>(['secure_vault_export', 'secure_share_created', 'cloud_account_connected', 'cloud_account_disconnected']);
account.post('/me/security/events', async (c) => {
  const b = await body<{ type: string }>(c);
  const type = str(b.type, 'event type', 40);
  if (!SECURITY_EVENT_TYPES.has(type as SecurityEventType)) fail(400, 'Unsupported security event');
  // Vault exports are built in the browser; recording the export is the server-side gate the client waits on.
  if (type === 'secure_vault_export') await checkStepUp(c);
  await recordSecurityEvent(c, c.get('userId'), type as SecurityEventType);
  return c.json({ ok: true });
});
account.post('/me/totp/enable', async (c) => {
  rejectDevice(c);
  const userId = c.get('userId');
  const b = await body<{ authKey: string; seed: string; code: string; recoveryCodeHashes: string[] }>(c);
  if (!(await verifyPasswordKey(c, userId, b.authKey))) fail(401, 'Current password is wrong');
  const seed = str(b.seed, 'seed', 64).toUpperCase().replace(/=+$/, '');
  const code = str(b.code, 'code', 6);
  if (!/^[A-Z2-7]{16,64}$/.test(seed) || !/^\d{6}$/.test(code)) fail(400, 'Invalid two-factor setup');
  if (!Array.isArray(b.recoveryCodeHashes) || b.recoveryCodeHashes.length !== 10 || b.recoveryCodeHashes.some((hash) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) || new Set(b.recoveryCodeHashes).size !== 10) {
    fail(400, 'Generate exactly 10 unique recovery codes');
  }
  if (!(await verifyTotpCode(seed, code))) fail(400, 'That authenticator code is incorrect');
  if (await c.env.DB.prepare(`SELECT 1 FROM user_totp WHERE user_id = ?`).bind(userId).first()) fail(409, 'Two-factor sign-in is already enabled');

  const enabledAt = now();
  const statements = [
    c.env.DB.prepare(`INSERT INTO user_totp (user_id, seed_enc, enabled_at) VALUES (?, ?, ?)`).bind(userId, await sealTotpSeed(c.env, userId, seed), enabledAt),
    ...b.recoveryCodeHashes.map((hash) => c.env.DB.prepare(`INSERT INTO totp_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)`).bind(userId, hash, enabledAt)),
  ];
  await c.env.DB.batch(statements);
  await recordSecurityEvent(c, userId, 'two_factor_enabled');
  return c.json({ ok: true });
});

account.post('/me/totp/disable', async (c) => {
  rejectDevice(c);
  const userId = c.get('userId');
  await checkStepUp(c);
  const b = await body<{ authKey: string; code: string }>(c);
  if (!(await verifyPasswordKey(c, userId, b.authKey))) fail(401, 'Current password is wrong');
  const totp = await c.env.DB.prepare(`SELECT seed_enc FROM user_totp WHERE user_id = ?`).bind(userId).first<{ seed_enc: string }>();
  if (!totp) fail(409, 'Two-factor sign-in is not enabled');
  const code = str(b.code, 'code', 6);
  let valid = false;
  try {
    valid = await verifyTotpCode(await openTotpSeed(c.env, userId, totp.seed_enc), code);
  } catch {
    valid = false;
  }
  if (!valid) fail(401, 'That authenticator code is incorrect');
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM totp_recovery_codes WHERE user_id = ?`).bind(userId),
    c.env.DB.prepare(`DELETE FROM user_totp WHERE user_id = ?`).bind(userId),
  ]);
  await recordSecurityEvent(c, userId, 'two_factor_disabled');
  return c.json({ ok: true });
});

/** Re-wraps the vault key under a new password. Files never need re-encrypting. */
account.post('/me/password', async (c) => {
  rejectDevice(c);
  const b = await body<{ authKey: string; newAuthKey: string; newKdfSalt: string; newKdfIterations: number; newWrappedVaultKey: string; newWrappedSecureKey?: string }>(c);
  const u = await c.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(c.get('userId')).first<UserRow>();
  if (!u || !safeEqual(await sha256Hex(str(b.authKey, 'authKey', 128), u.auth_salt), u.auth_hash)) fail(401, 'Current password is wrong');
  if (!Number.isInteger(b.newKdfIterations) || b.newKdfIterations < MIN_ITERATIONS) fail(400, 'Weak key derivation');
  const secureKey = await c.env.DB.prepare(`SELECT 1 FROM user_secure_keys WHERE user_id = ?`).bind(u.id).first();
  if (secureKey && !b.newWrappedSecureKey) fail(400, 'Re-wrapping the Secure Vault key is required');
  if (b.newWrappedSecureKey !== undefined) str(b.newWrappedSecureKey, 'newWrappedSecureKey', 256);
  const authSalt = randomId(24);
  const statements = [
    c.env.DB.prepare(`UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, auth_salt = ?, wrapped_vault_key = ? WHERE id = ?`).bind(
      str(b.newKdfSalt, 'salt', 64),
      b.newKdfIterations,
      await sha256Hex(str(b.newAuthKey, 'authKey', 128), authSalt),
      authSalt,
      str(b.newWrappedVaultKey, 'wrappedVaultKey', 512),
      u!.id,
    ),
    // Other devices must sign in again with the new password.
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(u!.id),
    c.env.DB.prepare(`UPDATE device_sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0`).bind(u!.id),
  ];
  if (secureKey && b.newWrappedSecureKey) {
    statements.push(c.env.DB.prepare(`UPDATE user_secure_keys SET wrapped_secure_key = ?, updated_at = ? WHERE user_id = ?`)
      .bind(b.newWrappedSecureKey, now(), u.id));
  }
  await c.env.DB.batch(statements);
  await recordSecurityEvent(c, u.id, 'password_changed');
  await createSession(c, u!.id);
  return c.json({ ok: true });
});

account.post('/me/sessions/revoke-others', async (c) => {
  rejectDevice(c);
  const userId = c.get('userId');
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId),
    c.env.DB.prepare(`UPDATE device_sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0`).bind(userId),
  ]);
  await createSession(c, userId);
  return c.json({ ok: true });
});

account.get('/me/devices', async (c) => {
  rejectDevice(c);
  const rows = await c.env.DB.prepare(`SELECT id, name, kind, created_at, last_used_at, expires_at FROM device_sessions WHERE user_id = ? AND revoked = 0 AND expires_at > ? ORDER BY last_used_at DESC`)
    .bind(c.get('userId'), now()).all<{ id: string; name: string; kind: string; created_at: number; last_used_at: number; expires_at: number }>();
  return c.json({ devices: rows.results.map((d) => ({ id: d.id, name: d.name, kind: d.kind, createdAt: d.created_at, lastUsedAt: d.last_used_at, expiresAt: d.expires_at })) });
});

account.delete('/me/devices/:id', async (c) => {
  rejectDevice(c);
  const r = await c.env.DB.prepare(`UPDATE device_sessions SET revoked = 1 WHERE id = ? AND user_id = ? AND revoked = 0`).bind(c.req.param('id'), c.get('userId')).run();
  if (!r.meta.changes) fail(404, 'Device not found');
  await recordSecurityEvent(c, c.get('userId'), 'device_revoked');
  return c.json({ ok: true });
});

/**
 * The extension picking up the website's sign-in: a website (cookie) session mints a device session,
 * so the extension needs no username, password or 2FA code. No keys are involved: the extension
 * still unlocks with the password (or fingerprint) because the website's keys can't be exported.
 * Cross-site pages can't call this: it needs the app header (no CORS is ever granted) and the cookie.
 */
account.post('/me/device/link', async (c) => {
  rejectDevice(c);
  const b = await body<{ deviceName?: string }>(c);
  return c.json(await createDeviceSession(c, c.get('userId'), b.deviceName));
});

/** The extension signing itself out. */
account.post('/me/device/logout', async (c) => {
  const deviceId = c.get('deviceId');
  if (!deviceId) fail(400, 'Only a device session can sign itself out here');
  await c.env.DB.prepare(`UPDATE device_sessions SET revoked = 1 WHERE id = ?`).bind(deviceId).run();
  await recordSecurityEvent(c, c.get('userId'), 'device_revoked');
  return c.json({ ok: true });
});

account.get('/me/preferences', async (c) => {
  const row = await c.env.DB.prepare(`SELECT preferences, preferences_updated_at FROM users WHERE id = ?`)
    .bind(c.get('userId'))
    .first<{ preferences: string | null; preferences_updated_at: number }>();
  return c.json(row?.preferences ? { preferences: JSON.parse(row.preferences), updatedAt: row.preferences_updated_at } : null);
});

account.put('/me/preferences', async (c) => {
  const b = await body<{ preferences: unknown; updatedAt: number }>(c);
  const json = JSON.stringify(b.preferences ?? {});
  if (json.length > 4000) fail(413, 'Preferences too large');
  // Newest write wins across devices.
  await c.env.DB.prepare(`UPDATE users SET preferences = ?, preferences_updated_at = ? WHERE id = ? AND preferences_updated_at <= ?`)
    .bind(json, Number(b.updatedAt) || now(), c.get('userId'), Number(b.updatedAt) || now())
    .run();
  return c.json({ ok: true });
});

/** Notification centre: album activity plus stored and derived events (see ../notifications). */
account.get('/notifications', async (c) => {
  const userId = c.get('userId');
  const [seen, items] = await Promise.all([
    c.env.DB.prepare(`SELECT notifications_seen_at AS t FROM users WHERE id = ?`).bind(userId).first<{ t: number }>(),
    listNotifications(c.env, userId, parseHidden(c.req.query('hide'))),
  ]);
  return c.json({ items, seenAt: seen?.t ?? 0 });
});

account.post('/notifications/seen', async (c) => {
  await c.env.DB.prepare(`UPDATE users SET notifications_seen_at = ? WHERE id = ?`).bind(now(), c.get('userId')).run();
  return c.json({ ok: true });
});
