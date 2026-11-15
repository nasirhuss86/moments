const encoder = new TextEncoder();
const decoder = new TextDecoder();

function b64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) throw new Error('Invalid OAuth state');
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function mac(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}

const validProvider = (value) => value === 'google' || value === 'dropbox' || value === 'onedrive';

export async function createOAuthState(secret, payload) {
  if (!validProvider(payload.provider) || typeof payload.nonce !== 'string' || payload.nonce.length < 16 || payload.nonce.length > 128 ||
      !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= Date.now()) throw new Error('Invalid OAuth state payload');
  const encoded = b64url(encoder.encode(JSON.stringify(payload)));
  return `${encoded}.${b64url(await mac(secret, encoded))}`;
}

export async function parseOAuthState(secret, state, now = Date.now()) {
  if (typeof state !== 'string' || state.length > 1024) throw new Error('Invalid OAuth state');
  const [encoded, signature, extra] = state.split('.');
  if (!encoded || !signature || extra !== undefined || !sameBytes(await mac(secret, encoded), fromB64url(signature))) throw new Error('Invalid OAuth state signature');
  let payload;
  try { payload = JSON.parse(decoder.decode(fromB64url(encoded))); } catch { throw new Error('Invalid OAuth state payload'); }
  if (!validProvider(payload.provider) || typeof payload.nonce !== 'string' || payload.nonce.length < 16 || payload.nonce.length > 128 ||
      !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= now) throw new Error('OAuth state expired or invalid');
  return payload;
}

export async function createPkcePair() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}
