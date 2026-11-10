const encoder = new TextEncoder();
const SEED_INFO = 'moments-totp-seed-v1';

function toB64url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(value: string) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function seedKey(serverSecret: string, userId: string, salt: Uint8Array, usage: 'encrypt' | 'decrypt') {
  const material = await crypto.subtle.importKey('raw', encoder.encode(serverSecret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(`${SEED_INFO}:${userId}`) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

export async function sealTotpSeed(env: { SERVER_SECRET: string }, userId: string, seed: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await seedKey(env.SERVER_SECRET, userId, salt, 'encrypt');
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(`${SEED_INFO}:${userId}`) },
    key,
    encoder.encode(seed),
  ));
  const envelope = new Uint8Array(salt.length + iv.length + ciphertext.length);
  envelope.set(salt);
  envelope.set(iv, salt.length);
  envelope.set(ciphertext, salt.length + iv.length);
  return toB64url(envelope);
}

export async function openTotpSeed(env: { SERVER_SECRET: string }, userId: string, wrapped: string) {
  const envelope = fromB64url(wrapped);
  if (envelope.length < 44) throw new Error('Invalid TOTP configuration');
  const salt = envelope.subarray(0, 16);
  const iv = envelope.subarray(16, 28);
  const key = await seedKey(env.SERVER_SECRET, userId, salt, 'decrypt');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(`${SEED_INFO}:${userId}`) },
    key,
    envelope.subarray(28),
  );
  return new TextDecoder().decode(plaintext);
}
