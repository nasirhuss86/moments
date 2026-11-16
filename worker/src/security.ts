import { hmacHex, newId, now, type Ctx } from './lib';
export { openTotpSeed, sealTotpSeed } from './totp-seal';

export type SecurityEventType =
  | 'sign_in'
  | 'sign_in_failed'
  | 'two_factor_failed'
  | 'two_factor_enabled'
  | 'two_factor_disabled'
  | 'password_changed'
  | 'secure_key_created'
  | 'secure_vault_export'
  | 'secure_share_created'
  | 'cloud_account_connected'
  | 'cloud_account_disconnected'
  | 'step_up_granted'
  | 'step_up_failed'
  | 'step_up_used'
  | 'device_signed_in'
  | 'device_revoked';

export async function recordSecurityEvent(c: Ctx, userId: string, type: SecurityEventType) {
  const address = c.req.header('cf-connecting-ip') || '';
  const ipHash = address ? await hmacHex(c.env.SERVER_SECRET, 'security-ip:' + address) : null;
  const userAgent = [...(c.req.header('user-agent') || '')]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .slice(0, 160)
    .join('') || null;
  await c.env.DB.prepare('INSERT INTO security_events (id, user_id, type, created_at, ip_hash, user_agent_short) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('se'), userId, type, now(), ipHash, userAgent)
    .run();
}
