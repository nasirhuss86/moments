/**
 * Crypto for guest upload links ("Collect photos"). Framework-free so Node can test it.
 *
 * Link:  ECDH P-256 key pair. The public key travels in the URL fragment; the private key is
 *        wrapped by the owner's vault key. A separate random title key (also in the fragment)
 *        encrypts the album title, so the server never holds a key that opens the title.
 * File:  the guest wraps each item key with a key derived from an ephemeral ECDH exchange with
 *        the link public key: HKDF-SHA256(salt = ephemeral ‖ link public key, info 'moments-drop-v1').
 *        Only the holder of the link private key (the owner's browser) can re-derive it.
 *
 * Byte layout matches src/services/vault.ts: AES-256-GCM, iv(12) ‖ ciphertext.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
export const DROP_INFO = 'moments-drop-v1';

export function b64u(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64u(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function seal(key, data, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
async function open(key, data, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12), additionalData: enc.encode(aad) }, key, data.subarray(12)));
}
const aes = (raw, usages = ['encrypt', 'decrypt']) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);

/** New link: key pair plus a title key. `privatePkcs8` and `titleKey` must be wrapped before leaving the device. */
export async function createDropKeys() {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  return {
    publicKey: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privatePkcs8: new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
    titleKey: crypto.getRandomValues(new Uint8Array(32)),
  };
}

/** Link URL fragment: "<public key>.<title key>". Never sent to the server. */
export const dropFragment = (publicKey, titleKey) => `${publicKey}.${b64u(titleKey)}`;
export function parseDropFragment(hash) {
  const [publicKey, titleKey] = String(hash || '').replace(/^#/, '').split('.');
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey || '') || !/^[A-Za-z0-9_-]{43}$/.test(titleKey || '')) return null;
  return { publicKey, titleKey: fromB64u(titleKey) };
}

export async function encryptDropTitle(titleKey, title) {
  return b64u(await seal(await aes(titleKey), enc.encode(JSON.stringify({ title })), 'drop-title'));
}
export async function decryptDropTitle(titleKey, encTitle) {
  return JSON.parse(dec.decode(await open(await aes(titleKey), fromB64u(encTitle), 'drop-title'))).title;
}

async function wrappingKey(sharedBits, ephemeralRaw, linkRaw) {
  const salt = new Uint8Array(ephemeralRaw.length + linkRaw.length);
  salt.set(ephemeralRaw);
  salt.set(linkRaw, ephemeralRaw.length);
  const base = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(DROP_INFO) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/**
 * Guest side: wrap one item key (raw 32 bytes) to the link public key.
 * Returns the ephemeral public key, the wrapped key, and the uploader name sealed with the same key.
 */
export async function wrapForDrop(linkPublicKey, rawItemKey, uploaderName = null) {
  const linkRaw = fromB64u(linkPublicKey);
  const link = await crypto.subtle.importKey('raw', linkRaw, ECDH, false, []);
  const eph = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const ephemeralRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: link }, eph.privateKey, 256);
  const key = await wrappingKey(bits, ephemeralRaw, linkRaw);
  return {
    ephemeralPublicKey: b64u(ephemeralRaw),
    wrappedItemKey: b64u(await seal(key, rawItemKey, 'drop-item-key')),
    uploaderNameEnc: uploaderName ? b64u(await seal(key, enc.encode(uploaderName.slice(0, 120)), 'drop-name')) : null,
  };
}

/** Owner side: import the link private key once (unwrapped from the vault). */
export const importDropPrivateKey = (pkcs8) => crypto.subtle.importKey('pkcs8', pkcs8, ECDH, false, ['deriveBits']);

/** Owner side: recover the raw item key and the uploader name of one guest upload. */
export async function unwrapFromDrop(privateKey, linkPublicKey, upload) {
  const linkRaw = fromB64u(linkPublicKey);
  const ephemeralRaw = fromB64u(upload.ephemeralPublicKey);
  const eph = await crypto.subtle.importKey('raw', ephemeralRaw, ECDH, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: eph }, privateKey, 256);
  const key = await wrappingKey(bits, ephemeralRaw, linkRaw);
  return {
    rawItemKey: await open(key, fromB64u(upload.wrappedItemKey), 'drop-item-key'),
    uploaderName: upload.uploaderNameEnc ? dec.decode(await open(key, fromB64u(upload.uploaderNameEnc), 'drop-name')) : null,
  };
}
