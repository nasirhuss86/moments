import { create } from 'zustand';
import { get, post } from './api';
import { derivePasswordKeys, importAes, randomBytes, unwrapRaw, wrapRaw } from './vault';
import { keyring } from './keyring';

interface SecureVaultState {
  userId: string | null;
  key: CryptoKey | null;
  unlocked: boolean;
  expiringCount: number;
  unlock: (userId: string, key: CryptoKey) => void;
  lock: () => void;
  setExpiringCount: (count: number) => void;
}

let pendingClipboard: { value: string; timer: number } | null = null;
const secureObjectUrls = new Set<string>();
const clearers = new Set<() => void>();

async function clearPendingClipboard() {
  const pending = pendingClipboard;
  pendingClipboard = null;
  if (!pending) return;
  window.clearTimeout(pending.timer);
  try {
    if (await navigator.clipboard.readText() === pending.value) await navigator.clipboard.writeText('');
  } catch {
    // Clipboard access is best effort and may be denied after the copy gesture.
  }
}

function clearSensitiveMemory() {
  void clearPendingClipboard();
  for (const url of secureObjectUrls) URL.revokeObjectURL(url);
  secureObjectUrls.clear();
  for (const clear of clearers) {
    try { clear(); } catch { /* A component cleanup must not prevent the rest of the vault from locking. */ }
  }
  keyring.clearSecure();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('secure-vault-lock'));
}

export const useSecureVault = create<SecureVaultState>()((set) => ({
  userId: null,
  key: null,
  unlocked: false,
  expiringCount: 0,
  unlock: (userId, key) => set({ userId, key, unlocked: true }),
  lock: () => {
    set({ userId: null, key: null, unlocked: false, expiringCount: 0 });
    clearSensitiveMemory();
  },
  setExpiringCount: (expiringCount) => set({ expiringCount }),
}));

/** Derives the password key, then creates or unlocks the memory-only Secure Vault key. */
export async function unlockOrCreateSecureVault(username: string, userId: string, password: string) {
  const kdf = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username });
  const { authKey, encKey } = await derivePasswordKeys(password, kdf.kdfSalt, kdf.kdfIterations);
  await post('/me/verify-password', { authKey });

  const stored = await get<{ wrappedSecureKey: string | null }>('/me/secure-key');
  let raw: Uint8Array<ArrayBuffer>;
  if (stored.wrappedSecureKey) {
    try {
      raw = await unwrapRaw(stored.wrappedSecureKey, encKey, 'secure-key');
    } catch {
      throw new Error('This password could not unlock the Secure Vault.');
    }
  } else {
    const generated = randomBytes(32);
    let saved: { wrappedSecureKey: string };
    try {
      const wrappedSecureKey = await wrapRaw(generated, encKey, 'secure-key');
      saved = await post<{ wrappedSecureKey: string }>('/me/secure-key', { wrappedSecureKey, authKey });
    } finally {
      generated.fill(0);
    }
    try {
      raw = await unwrapRaw(saved.wrappedSecureKey, encKey, 'secure-key');
    } catch {
      throw new Error('The Secure Vault could not be unlocked. Try again.');
    }
  }

  let key: CryptoKey;
  try { key = await importAes(raw, false); }
  finally { raw.fill(0); }
  useSecureVault.getState().unlock(userId, key);
}

export function secureVaultKey() {
  const key = useSecureVault.getState().key;
  if (!key) throw new Error('Secure Vault is locked');
  return key;
}

export async function copySecureValue(value: string) {
  await navigator.clipboard.writeText(value);
  if (pendingClipboard) window.clearTimeout(pendingClipboard.timer);
  const timer = window.setTimeout(() => void clearPendingClipboard(), 30_000);
  pendingClipboard = { value, timer };
}

export function registerSecureObjectUrl(url: string) {
  secureObjectUrls.add(url);
  return () => {
    secureObjectUrls.delete(url);
    URL.revokeObjectURL(url);
  };
}

export function registerSecureVaultClearer(clear: () => void) {
  clearers.add(clear);
  return () => { clearers.delete(clear); };
}
