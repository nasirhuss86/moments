const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeTotpSecret(secret: string): Uint8Array {
  const normalized = secret.replace(/=+$/, '').toUpperCase();
  if (!/^[A-Z2-7]{16,64}$/.test(normalized)) throw new Error('Invalid TOTP secret');

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of normalized) {
    const index = ALPHABET.indexOf(character);
    if (index < 0) throw new Error('Invalid TOTP secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function totpCode(secret: string, timestampMs = Date.now()): Promise<string> {
  const counter = BigInt(Math.floor(timestampMs / 30_000));
  const message = new Uint8Array(8);
  let remaining = counter;
  for (let i = message.length - 1; i >= 0; i--) {
    message[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }

  const key = await crypto.subtle.importKey('raw', decodeTotpSecret(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

export async function verifyTotpCode(secret: string, code: string, timestampMs = Date.now()): Promise<boolean> {
  if (!/^\d{6}$/.test(code) || !Number.isFinite(timestampMs) || timestampMs < 0) return false;
  const currentStep = Math.floor(timestampMs / 30_000);
  for (const step of [currentStep - 1, currentStep, currentStep + 1]) {
    const expected = await totpCode(secret, step * 30_000);
    let difference = 0;
    for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ code.charCodeAt(i);
    if (difference === 0) return true;
  }
  return false;
}
