/**
 * Key custody for the extension (rule 7 of the brief).
 *
 * - The keys live as CryptoKeys in this worker's memory.
 * - MV3 stops idle workers, so the raw key bytes are also kept in `chrome.storage.session`
 *   (memory only, cleared on browser restart, TRUSTED_CONTEXTS so content scripts can't read it).
 * - Nothing secret ever goes to `storage.local`/`sync`, IndexedDB or the Cache API. The device
 *   token in `storage.local` is a revocable bearer token, not a key.
 */
import { b64u, derivePasswordKeys, fromB64u, importAes, importHmac, unwrapRaw } from '../../../src/services/vault';
import { openSecretEnvelope, type SecretEntry } from '../../../src/services/secrets';
import { api, ApiError, setDeviceToken } from './api';
import { maskUsername, type EntrySummary, type ExtensionState } from '../shared/protocol';
import { entryScore } from '../shared/match';
import { unwrapWithPrf, wrapWithPrf } from '../shared/prf';

export interface Device {
  token: string;
  deviceId: string;
  userId: string;
  username: string;
  wrappedVaultKey: string;
  wrappedHashKey: string;
}

interface Keys { vault: CryptoKey; hash: CryptoKey; secure: CryptoKey | null }
interface StoredKeys { userId: string; vault: string; hash: string; secure: string | null }

/** Decrypted index: names, usernames, URL rules, whether a TOTP exists. Never passwords. */
export interface IndexEntry extends EntrySummary { usernames: string[]; urls: { url: string; matchRule: string }[] }

let keys: Keys | null = null;
let index: IndexEntry[] | null = null;
let pending2fa: { username: string; challengeToken: string; encKey: CryptoKey; deviceName: string; expires: number } | null = null;

void chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

export async function getDevice(): Promise<Device | null> {
  const { device } = await chrome.storage.local.get('device');
  return (device as Device | undefined) ?? null;
}

async function setDevice(device: Device | null) {
  if (device) await chrome.storage.local.set({ device });
  else await chrome.storage.local.remove('device');
  setDeviceToken(device?.token ?? null);
}

/** Restores keys after the worker restarted (same browser session only). */
async function rehydrate(): Promise<Keys | null> {
  if (keys) return keys;
  const device = await getDevice();
  setDeviceToken(device?.token ?? null);
  const { keys: stored } = await chrome.storage.session.get('keys');
  const s = stored as StoredKeys | undefined;
  if (!device || !s || s.userId !== device.userId) return null;
  keys = {
    vault: await importAes(fromB64u(s.vault), false),
    hash: await importHmac(fromB64u(s.hash)),
    secure: s.secure ? await importAes(fromB64u(s.secure), false) : null,
  };
  return keys;
}

export async function state(): Promise<ExtensionState> {
  const device = await getDevice();
  if (pending2fa && pending2fa.expires > Date.now()) return { status: 'twoFactor', username: pending2fa.username };
  if (!device) return { status: 'signedOut' };
  const k = await rehydrate();
  if (!k) {
    const { linkedFromWeb } = await chrome.storage.local.get('linkedFromWeb');
    return { status: 'locked', username: device.username, fromWeb: linkedFromWeb === true };
  }
  return { status: 'unlocked', username: device.username, secureVault: Boolean(k.secure), autoLockMinutes: await autoLockMinutes() };
}

// --- Sign-in and unlock ------------------------------------------------------------------------

export interface DeviceSignIn { token: string; deviceId: string; account: { id: string; username: string; wrappedVaultKey: string; wrappedHashKey: string } }

async function deriveFor(username: string, password: string) {
  const kdf = await api<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { body: { username } });
  return derivePasswordKeys(password, kdf.kdfSalt, kdf.kdfIterations);
}

export async function signIn(username: string, password: string, deviceName: string) {
  setDeviceToken(null);
  const { authKey, encKey } = await deriveFor(username, password);
  const r = await api<DeviceSignIn | { requiresTwoFactor: true; challengeToken: string }>('/auth/device', { body: { username, authKey, deviceName } });
  if ('requiresTwoFactor' in r) {
    // Only the derived key is held, in memory, for at most 5 minutes; the password is gone.
    pending2fa = { username, challengeToken: r.challengeToken, encKey, deviceName, expires: Date.now() + 5 * 60_000 };
    return;
  }
  await finishSignIn(r, encKey);
}

export async function completeTwoFactor(code: string) {
  const p = pending2fa;
  if (!p || p.expires < Date.now()) { pending2fa = null; throw new Error('Sign-in timed out. Start again.'); }
  const r = await api<DeviceSignIn>('/auth/device/2fa', { body: { challengeToken: p.challengeToken, code: code.trim(), deviceName: p.deviceName } });
  pending2fa = null;
  await finishSignIn(r, p.encKey);
}

const deviceFrom = (r: DeviceSignIn): Device => ({ token: r.token, deviceId: r.deviceId, userId: r.account.id, username: r.account.username, wrappedVaultKey: r.account.wrappedVaultKey, wrappedHashKey: r.account.wrappedHashKey });

async function finishSignIn(r: DeviceSignIn, encKey: CryptoKey) {
  const device = deviceFrom(r);
  await setDevice(device);
  await chrome.storage.local.remove('autoConnect');
  await openKeys(device, encKey);
}

/** A device session picked up from the website (see web.ts): signed in, but locked until the password or fingerprint. */
export async function linkDevice(r: DeviceSignIn) {
  if (!r?.token?.startsWith('mdt_') || !r.account?.id) throw new Error('Moments sent an unexpected answer.');
  await lock();
  await chrome.storage.local.remove(['prf', 'autoConnect']); // fingerprint unlock belonged to an older device session
  await setDevice(deviceFrom(r));
  await chrome.storage.local.set({ linkedFromWeb: true }); // until the first unlock: the popup says where it came from
}

export async function unlock(password: string) {
  const device = await getDevice();
  if (!device) throw new Error('Sign in first.');
  setDeviceToken(device.token);
  const { authKey, encKey } = await deriveFor(device.username, password);
  try {
    await api('/me/verify-password', { body: { authKey } });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && /signed out|expired/i.test(e.message)) { await forgetDevice(); throw new Error('This browser was signed out. Sign in again.'); }
    throw e;
  }
  await openKeys(device, encKey);
}

/** Unwraps the vault, hash and Secure Vault keys exactly like the web app, then keeps only the keys. */
async function openKeys(device: Device, encKey: CryptoKey) {
  const vaultRaw = await unwrapRaw(device.wrappedVaultKey, encKey);
  const vaultKey = await importAes(vaultRaw, false);
  const hashRaw = await unwrapRaw(device.wrappedHashKey, vaultKey);
  const { wrappedSecureKey } = await api<{ wrappedSecureKey: string | null }>('/me/secure-key');
  let secureRaw: Uint8Array<ArrayBuffer> | null = null;
  if (wrappedSecureKey) {
    try { secureRaw = await unwrapRaw(wrappedSecureKey, encKey, 'secure-key'); } catch { throw new Error('This password couldn’t unlock the Secure Vault.'); }
  }
  try {
    keys = { vault: vaultKey, hash: await importHmac(hashRaw), secure: secureRaw ? await importAes(secureRaw, false) : null };
    const stored: StoredKeys = { userId: device.userId, vault: b64u(vaultRaw), hash: b64u(hashRaw), secure: secureRaw ? b64u(secureRaw) : null };
    await chrome.storage.session.set({ keys: stored, lastActivity: Date.now() });
    await chrome.storage.local.remove('linkedFromWeb');
  } finally {
    vaultRaw.fill(0); hashRaw.fill(0); secureRaw?.fill(0);
  }
  index = null;
}

// --- Lock, sign out ----------------------------------------------------------------------------

export async function lock() {
  keys = null;
  index = null;
  pending2fa = null;
  await chrome.storage.session.clear();
}

async function forgetDevice() {
  await lock();
  await setDevice(null);
  // Signed out on purpose (or revoked from the website): don't reconnect from the website by itself.
  await chrome.storage.local.set({ autoConnect: false });
  await chrome.storage.local.remove('linkedFromWeb');
  await chrome.storage.local.remove('prf'); // fingerprint unlock is tied to this device session
}

export async function signOut() {
  const device = await getDevice();
  if (device) {
    setDeviceToken(device.token);
    await api('/me/device/logout', { body: {} }).catch(() => {}); // best effort; local data goes regardless
  }
  await forgetDevice();
}

// --- Auto-lock -----------------------------------------------------------------------------------

const AUTO_LOCK: Record<string, number> = { '1': 1, '5': 5, '15': 15, '60': 60, leave: 15 };

/** The user's Secure Vault auto-lock setting from their synced preferences (default 5 minutes). */
async function autoLockMinutes(): Promise<number> {
  const { autoLock } = await chrome.storage.session.get('autoLock');
  if (typeof autoLock === 'number') return autoLock;
  let minutes = 5;
  try {
    const prefs = await api<{ preferences?: { security?: { secureVaultAutoLock?: string } } } | null>('/me/preferences');
    minutes = AUTO_LOCK[prefs?.preferences?.security?.secureVaultAutoLock ?? '5'] ?? 5;
  } catch { /* keep the default */ }
  await chrome.storage.session.set({ autoLock: minutes });
  return minutes;
}

export const touch = () => chrome.storage.session.set({ lastActivity: Date.now() });

export async function lockIfIdle() {
  const { lastActivity, autoLock } = await chrome.storage.session.get(['lastActivity', 'autoLock']);
  if (typeof lastActivity !== 'number') return;
  const minutes = typeof autoLock === 'number' ? autoLock : 5;
  if (Date.now() - lastActivity > minutes * 60_000) await lock();
}

// --- Entry index -------------------------------------------------------------------------------

async function listRecords() {
  const rows: { id: string; encData: string; wrappedKey: string }[] = [];
  let cursor = '';
  do {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const page = await api<{ secrets: typeof rows; next: string | null }>(`/secrets?${params}`);
    rows.push(...page.secrets);
    cursor = page.next ?? '';
  } while (cursor);
  return rows;
}

export async function entries(): Promise<IndexEntry[]> {
  const k = await rehydrate();
  if (!k) throw new Error('Locked');
  if (!k.secure) return [];
  if (index) return index;
  const secure = k.secure;
  const opened = await Promise.all((await listRecords()).map(async (row) => {
    let entry: SecretEntry | null = null;
    try { entry = await openSecretEnvelope(row, secure); } catch { return null; }
    const usernames = entry.type === 'login' ? entry.usernames.filter(Boolean) : [];
    const item: IndexEntry = {
      id: row.id, name: entry.name, type: entry.type, usernames,
      maskedUsername: maskUsername(usernames[0] ?? ''),
      urls: entry.type === 'login' ? entry.urls.map((u) => ({ url: u.url, matchRule: u.matchRule })) : [],
      hasTotp: entry.type === 'login' && Boolean(entry.totpSecret),
    };
    entry = null; // drop the decrypted secret values; only the index above is kept
    return item;
  }));
  index = opened.filter((x): x is IndexEntry => Boolean(x)).sort((a, b) => a.name.localeCompare(b.name));
  return index;
}

export const summaries = (list: IndexEntry[]): EntrySummary[] => list.map(({ id, name, type, maskedUsername, hasTotp }) => ({ id, name, type, maskedUsername, hasTotp }));

// --- Single-entry access (fill, save, update) --------------------------------------------------

export interface SecretRecord { id: string; encData: string; wrappedKey: string; revision: number }

export async function isUnlocked() {
  return Boolean(await rehydrate());
}

export async function secureKey(): Promise<CryptoKey> {
  const k = await rehydrate();
  if (!k?.secure) throw new Error('Moments is locked');
  return k.secure;
}

/** Decrypts one entry for immediate use (a fill or a save). Callers must not keep the result. */
export async function openEntry(id: string): Promise<{ record: SecretRecord; entry: SecretEntry }> {
  const key = await secureKey();
  const { secret } = await api<{ secret: SecretRecord }>(`/secrets/${encodeURIComponent(id)}`);
  return { record: secret, entry: await openSecretEnvelope(secret, key) };
}

export const invalidateIndex = () => { index = null; };

/** Logins saved for a page URL, best match first (see shared/match.ts for the rules). */
export async function matchesFor(url: URL): Promise<IndexEntry[]> {
  const list = await entries();
  return list
    .filter((e) => e.type === 'login')
    .map((e) => ({ e, s: entryScore(e.urls, url) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name))
    .map((x) => x.e);
}

/** Re-checks the account password (used by "require my password before showing codes"). */
export async function verifyPassword(password: string) {
  const device = await getDevice();
  if (!device) throw new Error('Sign in first.');
  const { authKey } = await deriveFor(device.username, password);
  await api('/me/verify-password', { body: { authKey } });
}

/** The unlocked vault key (wraps item and album keys). */
export async function vaultKey(): Promise<CryptoKey> {
  const k = await rehydrate();
  if (!k) throw new Error('Moments is locked');
  return k.vault;
}

/**
 * Raw vault and hash keys for the offscreen save page, which encrypts uploads in the same extension.
 * Read from storage.session (memory only); never passed to content scripts or web pages.
 */
export async function rawKeysForOffscreen(): Promise<{ vault: string; hash: string; token: string }> {
  const device = await getDevice();
  const { keys: stored } = await chrome.storage.session.get('keys');
  const s = stored as StoredKeys | undefined;
  if (!device || !s || s.userId !== device.userId) throw new Error('Moments is locked');
  return { vault: s.vault, hash: s.hash, token: device.token };
}

// --- Fingerprint/face unlock (WebAuthn PRF, Phase 7.5) -----------------------------------------
// The blob holds the raw keys wrapped with a PRF-derived key. It is tied to this device session:
// signing out, revoking the device, or a password change (which revokes every device) makes it useless,
// and it is deleted the next time it's tried.

interface PrfBlob { credentialId: string; salt: string; wrapped: string; deviceId: string; userId: string; createdAt: number }

async function prfBlob(): Promise<PrfBlob | null> {
  const { prf } = await chrome.storage.local.get('prf');
  return (prf as PrfBlob | undefined) ?? null;
}

export async function prfStatus() {
  const device = await getDevice();
  const blob = await prfBlob();
  const valid = Boolean(device && blob && blob.deviceId === device.deviceId);
  return { enrolled: valid, credentialId: valid ? blob!.credentialId : null, salt: valid ? blob!.salt : null, username: device?.username ?? null };
}

export async function enrollPrf(credentialId: string, salt: string, output: string) {
  const device = await getDevice();
  const { keys: stored } = await chrome.storage.session.get('keys');
  const s = stored as StoredKeys | undefined;
  if (!device || !s || s.userId !== device.userId) throw new Error('Unlock Moments first.');
  const prfOut = fromB64u(output);
  try {
    const wrapped = await wrapWithPrf(prfOut, { vault: s.vault, hash: s.hash, secure: s.secure });
    const blob: PrfBlob = { credentialId, salt, wrapped, deviceId: device.deviceId, userId: device.userId, createdAt: Date.now() };
    await chrome.storage.local.set({ prf: blob });
  } finally { prfOut.fill(0); }
}

export async function removePrf() {
  await chrome.storage.local.remove('prf');
}

export async function unlockWithPrf(output: string) {
  const device = await getDevice();
  const blob = await prfBlob();
  if (!device || !blob) throw new Error('Fingerprint unlock isn’t set up. Use your password.');
  if (blob.deviceId !== device.deviceId || blob.userId !== device.userId) { await removePrf(); throw new Error('Fingerprint unlock was reset. Use your password.'); }
  // Biometrics unlock keys; they don't sign you in. The device token must still be valid.
  setDeviceToken(device.token);
  try {
    await api('/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { await forgetDevice(); throw new Error('This browser was signed out. Sign in again.'); }
    throw e;
  }
  const prfOut = fromB64u(output);
  let raw: { vault: string; hash: string; secure: string | null };
  try {
    raw = await unwrapWithPrf(prfOut, blob.wrapped);
  } catch {
    throw new Error('That didn’t unlock Moments. Use your password.');
  } finally { prfOut.fill(0); }
  keys = {
    vault: await importAes(fromB64u(raw.vault), false),
    hash: await importHmac(fromB64u(raw.hash)),
    secure: raw.secure ? await importAes(fromB64u(raw.secure), false) : null,
  };
  await chrome.storage.session.set({ keys: { userId: device.userId, ...raw } satisfies StoredKeys, lastActivity: Date.now() });
  index = null;
}
