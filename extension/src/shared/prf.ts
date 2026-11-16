/**
 * Fingerprint/face unlock (Phase 7.5): keys wrapped with a WebAuthn PRF output.
 * The authenticator returns the same 32 secret bytes for our salt only after user verification
 * (Windows Hello, Touch ID…). HKDF turns them into an AES-GCM key that wraps the extension's keys
 * (AAD "ext-prf"). Only the wrapped blob is stored; the PRF output itself is never kept.
 */
import { b64u, decryptBytes, encryptBytes, fromB64u } from '../../../src/services/vault.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

async function prfKey(prfOutput: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (prfOutput.length < 32) throw new Error('PRF output too short');
  const material = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('moments-ext-prf'), info: enc.encode('moments-ext-prf-v1') },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Wraps a JSON payload (the raw keys) with the PRF-derived key. */
export async function wrapWithPrf(prfOutput: Uint8Array<ArrayBuffer>, payload: unknown): Promise<string> {
  return b64u(await encryptBytes(await prfKey(prfOutput), enc.encode(JSON.stringify(payload)), 'ext-prf'));
}

/** Unwraps a blob made by wrapWithPrf; throws if the PRF output (or the blob) is wrong. */
export async function unwrapWithPrf<T>(prfOutput: Uint8Array<ArrayBuffer>, wrapped: string): Promise<T> {
  return JSON.parse(dec.decode(await decryptBytes(await prfKey(prfOutput), fromB64u(wrapped), 'ext-prf'))) as T;
}
