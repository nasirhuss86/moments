/**
 * Client-side key management (end-to-end encryption).
 *
 *   password ──PBKDF2(600k)──▶ master ──HKDF──▶ authKey (sent to server, proves the password)
 *                                        └─HKDF──▶ encKey  (never leaves the device)
 *   encKey wraps the random vault key; the vault key wraps every item / album key.
 *
 * The server only ever sees ciphertext and authKey (which can't be turned back
 * into the password or the encryption keys).
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
export const KDF_ITERATIONS = 600_000;
export const SHARE_KDF_ITERATIONS = 310_000;

// --- encoding --------------------------------------------------------------------

export function b64u(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const randomToken = (n = 24) => b64u(randomBytes(n));

// --- primitives --------------------------------------------------------------------

export async function importAes(raw: Uint8Array<ArrayBuffer>, extractable = true): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
}

export async function exportRaw(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', key));
}

/** AES-GCM; output is iv(12) ‖ ciphertext. */
export async function encryptBytes(key: CryptoKey, data: BufferSource, aad?: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, ...(aad ? { additionalData: enc.encode(aad) } : {}) }, key, data);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), 12);
  return out;
}

export async function decryptBytes(key: CryptoKey, data: ArrayBuffer | Uint8Array<ArrayBuffer>, aad?: string): Promise<ArrayBuffer> {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), ...(aad ? { additionalData: enc.encode(aad) } : {}) }, key, u.subarray(12));
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<string> {
  return b64u(await encryptBytes(key, enc.encode(JSON.stringify(value)), 'meta'));
}

export async function decryptJson<T>(key: CryptoKey, b64: string): Promise<T> {
  return JSON.parse(dec.decode(await decryptBytes(key, fromB64u(b64), 'meta'))) as T;
}

/** Encrypts a raw key with another key (used for every key-wrapping step). */
export async function wrapRaw(raw: Uint8Array<ArrayBuffer>, wrappingKey: CryptoKey, aad = 'key'): Promise<string> {
  return b64u(await encryptBytes(wrappingKey, raw, aad));
}

export async function unwrapRaw(wrapped: string, wrappingKey: CryptoKey, aad = 'key'): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await decryptBytes(wrappingKey, fromB64u(wrapped), aad));
}

export async function unwrapKey(wrapped: string, wrappingKey: CryptoKey, extractable = true): Promise<CryptoKey> {
  return importAes(await unwrapRaw(wrapped, wrappingKey), extractable);
}

export async function newKey(): Promise<{ key: CryptoKey; raw: Uint8Array<ArrayBuffer> }> {
  const raw = randomBytes(32);
  return { key: await importAes(raw), raw };
}

async function hkdf(base: CryptoKey, info: string, usage: 'bits'): Promise<Uint8Array<ArrayBuffer>>;
async function hkdf(base: CryptoKey, info: string, usage: 'aes'): Promise<CryptoKey>;
async function hkdf(base: CryptoKey, info: string, usage: 'bits' | 'aes') {
  const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) };
  if (usage === 'bits') return new Uint8Array(await crypto.subtle.deriveBits(params, base, 256));
  return crypto.subtle.deriveKey(params, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Password → (authKey for the server, encKey kept locally). */
export async function derivePasswordKeys(password: string, saltB64: string, iterations: number, label = 'moments') {
  const pw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const master = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64u(saltB64), iterations }, pw, 256);
  const base = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
  return {
    authKey: b64u(await hkdf(base, `${label}-auth`, 'bits')),
    encKey: await hkdf(base, `${label}-enc`, 'aes'),
  };
}

export async function importHmac(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function hmacB64(key: CryptoKey, data: BufferSource): Promise<string> {
  return b64u(await crypto.subtle.sign('HMAC', key, data));
}

// --- device keystore -----------------------------------------------------------------
// The unwrapped vault and hash keys are kept as NON-extractable CryptoKeys in
// IndexedDB: the app can use them across reloads, but no script can read them out.

const DB = 'moments-keystore';
const STORE = 'keys';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export interface DeviceKeys {
  userId: string;
  vault: CryptoKey;
  hash: CryptoKey;
}

let current: DeviceKeys | null = null;

export const keystore = {
  async save(keys: DeviceKeys) {
    current = keys;
    await idb('readwrite', (s) => s.put(keys, 'device'));
  },
  async load(): Promise<DeviceKeys | null> {
    if (current) return current;
    try {
      current = (await idb<DeviceKeys | undefined>('readonly', (s) => s.get('device'))) ?? null;
    } catch {
      current = null;
    }
    return current;
  },
  async clear() {
    current = null;
    try {
      await idb('readwrite', (s) => s.delete('device'));
    } catch {
      /* ignore */
    }
  },
  /** The unlocked vault key; throws if the device isn't signed in. */
  vault(): CryptoKey {
    if (!current) throw new Error('Vault is locked');
    return current.vault;
  },
  hashKey(): CryptoKey {
    if (!current) throw new Error('Vault is locked');
    return current.hash;
  },
};

/** Unwraps the account's keys with the password key and makes them non-extractable. */
export async function openVault(userId: string, wrappedVaultKey: string, wrappedHashKey: string, encKey: CryptoKey): Promise<DeviceKeys> {
  const vaultRaw = await unwrapRaw(wrappedVaultKey, encKey);
  const vault = await importAes(vaultRaw, true);
  const hashRaw = await unwrapRaw(wrappedHashKey, vault);
  const hash = await importHmac(hashRaw);
  vaultRaw.fill(0);
  hashRaw.fill(0);
  return { userId, vault, hash };
}
