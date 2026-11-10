const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateTotpSeed() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      encoded += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) encoded += BASE32[(value << (5 - bits)) & 31];
  bytes.fill(0);
  return encoded;
}

export function generateRecoveryCodes() {
  const codes = new Set<string>();
  while (codes.size < 10) {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const raw = Array.from(bytes, (byte) => RECOVERY_ALPHABET[byte & 31]).join('');
    bytes.fill(0);
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`);
  }
  return [...codes];
}

export async function hashRecoveryCode(userId: string, code: string) {
  const normalized = code.toUpperCase().replace(/-/g, '');
  if (!/^[A-HJ-NP-Z2-9]{12}$/.test(normalized)) throw new Error('Invalid recovery code');
  const material = new TextEncoder().encode(['moments-totp-recovery-v1', userId, normalized].join('\u0000'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', material));
  material.fill(0);
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
