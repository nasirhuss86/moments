import { create } from 'zustand';
import type { Account } from '../types';
import { ApiError, get, post, setStepUpToken } from '../services/api';
import { clearMediaCache } from '../services/media';
import { keyring } from '../services/keyring';
import { b64u, derivePasswordKeys, encryptBytes, importAes, KDF_ITERATIONS, keystore, openVault, randomBytes, wrapRaw } from '../services/vault';
import { useSecureVault } from '../services/secureVault';

interface MeResponse extends Account {
  wrappedVaultKey: string;
  wrappedHashKey: string;
}

type Status = 'loading' | 'signedOut' | 'ready';

interface SessionState {
  status: Status;
  account: Account | null;
  init: () => Promise<void>;
  signup: (username: string, password: string) => Promise<void>;
  login: (username: string, password: string) => Promise<{ challengeToken: string; encKey: CryptoKey } | null>;
  verifyLogin: (challengeToken: string, encKey: CryptoKey, code: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  refreshAccount: () => Promise<void>;
}

const strip = ({ wrappedVaultKey: _a, wrappedHashKey: _b, ...rest }: MeResponse): Account => rest;

export const useSession = create<SessionState>()((set, get_) => ({
  status: 'loading',
  account: null,

  init: async () => {
    const keys = await keystore.load();
    try {
      const me = await get<MeResponse | null>('/auth/session');
      if (!me) {
        useSecureVault.getState().lock();
        await keystore.clear();
        set({ status: 'signedOut', account: null });
        return;
      }
      if (!keys || keys.userId !== me.id) {
        useSecureVault.getState().lock();
        // Signed in on the server but this device no longer holds the keys: the password is needed again.
        await post('/auth/logout');
        await keystore.clear();
        set({ status: 'signedOut', account: null });
        return;
      }
      set({ status: 'ready', account: strip(me) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await keystore.clear();
      set({ status: 'signedOut', account: null });
    }
  },

  signup: async (username, password) => {
    useSecureVault.getState().lock();
    const kdfSalt = b64u(randomBytes(16));
    const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, KDF_ITERATIONS);
    const vaultRaw = randomBytes(32);
    const hashRaw = randomBytes(32);
    const vault = await importAes(vaultRaw, true);
    const wrappedVaultKey = b64u(await encryptBytes(encKey, vaultRaw, 'key'));
    const wrappedHashKey = await wrapRaw(hashRaw, vault);
    const me = await post<MeResponse>('/auth/signup', { username, kdfSalt, kdfIterations: KDF_ITERATIONS, authKey, wrappedVaultKey, wrappedHashKey });
    await keystore.save(await openVault(me.id, me.wrappedVaultKey, me.wrappedHashKey, encKey));
    vaultRaw.fill(0);
    hashRaw.fill(0);
    set({ status: 'ready', account: strip(me) });
  },

  login: async (username, password) => {
    useSecureVault.getState().lock();
    const { kdfSalt, kdfIterations } = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username });
    const { authKey, encKey } = await derivePasswordKeys(password, kdfSalt, kdfIterations);
    const result = await post<MeResponse | { requiresTwoFactor: true; challengeToken: string }>('/auth/login', { username, authKey });
    if ('requiresTwoFactor' in result && result.requiresTwoFactor) return { challengeToken: result.challengeToken, encKey };
    const me = result as MeResponse;
    await keystore.save(await openVault(me.id, me.wrappedVaultKey, me.wrappedHashKey, encKey));
    set({ status: 'ready', account: strip(me) });
    return null;
  },

  verifyLogin: async (challengeToken, encKey, code) => {
    const me = await post<MeResponse>('/auth/2fa/verify', { challengeToken, code });
    await keystore.save(await openVault(me.id, me.wrappedVaultKey, me.wrappedHashKey, encKey));
    set({ status: 'ready', account: strip(me) });
  },

  logout: async () => {
    setStepUpToken(null);
    useSecureVault.getState().lock();
    try {
      await post('/auth/logout');
    } catch {
      /* offline: still forget the keys */
    }
    await keystore.clear();
    keyring.clear();
    clearMediaCache();
    set({ status: 'signedOut', account: null });
  },

  /** Re-wraps the vault key under the new password; no file needs re-encrypting. */
  changePassword: async (current, next) => {
    const acc = get_().account;
    if (!acc) throw new Error('Not signed in');
    const pre = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username: acc.username });
    const old = await derivePasswordKeys(current, pre.kdfSalt, pre.kdfIterations);
    const me = await get<MeResponse>('/me');
    // Proves the current password locally before anything is sent.
    const { unwrapRaw } = await import('../services/vault');
    let vaultRaw: Uint8Array<ArrayBuffer>;
    try {
      vaultRaw = await unwrapRaw(me.wrappedVaultKey, old.encKey);
    } catch {
      throw new ApiError(401, 'Current password is wrong');
    }
    const newSalt = b64u(randomBytes(16));
    const fresh = await derivePasswordKeys(next, newSalt, KDF_ITERATIONS);
    const newWrappedVaultKey = b64u(await encryptBytes(fresh.encKey, vaultRaw, 'key'));
    vaultRaw.fill(0);
    const secure = await get<{ wrappedSecureKey: string | null }>('/me/secure-key');
    let newWrappedSecureKey: string | undefined;
    if (secure.wrappedSecureKey) {
      const secureRaw = await unwrapRaw(secure.wrappedSecureKey, old.encKey, 'secure-key');
      newWrappedSecureKey = await wrapRaw(secureRaw, fresh.encKey, 'secure-key');
      secureRaw.fill(0);
    }
    await post('/me/password', {
      authKey: old.authKey,
      newAuthKey: fresh.authKey,
      newKdfSalt: newSalt,
      newKdfIterations: KDF_ITERATIONS,
      newWrappedVaultKey,
      ...(newWrappedSecureKey ? { newWrappedSecureKey } : {}),
    });
  },

  refreshAccount: async () => {
    try {
      const me = await get<MeResponse>('/me');
      set({ account: strip(me) });
    } catch {
      /* ignore */
    }
  },

}));
