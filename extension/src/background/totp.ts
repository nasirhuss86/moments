/**
 * Built-in authenticator (Phase 7.2): codes in the popup, codes into 2FA fields, and adding an
 * authenticator by scanning a QR code on the page or pasting an otpauth:// link.
 *
 * - Screenshots for QR scanning are decoded here, in memory, and dropped immediately. They're never
 *   stored or sent anywhere.
 * - Optional "require my password before showing codes": codes then need a password check that
 *   lasts 2 minutes, because keeping 2FA codes beside passwords means one unlock reveals both factors.
 */
import jsQR from 'jsqr';
import { b64u, randomBytes } from '../../../src/services/vault';
import { createSecretEnvelope, generateTotpCode, parseOtpAuthUri, updateSecretCiphertext, type SecretEntry } from '../../../src/services/secrets';
import { api } from './api';
import { entries, invalidateIndex, matchesFor, openEntry, secureKey, summaries, verifyPassword } from './vault';
import { parseWebUrl, registrableDomain } from '../shared/match';
import type { CodeRow, PendingAuthenticator, Settings } from '../shared/protocol';

const DEFAULTS: Settings = { codesNeedPassword: false, autoCopyCode: true };
const CODES_UNLOCK_MS = 2 * 60_000;

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(settings as Partial<Settings> | undefined) };
}

export async function setSettings(patch: Partial<Settings>) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  if (patch.codesNeedPassword) await chrome.storage.session.remove('codesUntil');
  return next;
}

/** True when codes may be shown or filled right now. */
export async function codesAllowed() {
  if (!(await getSettings()).codesNeedPassword) return true;
  const { codesUntil } = await chrome.storage.session.get('codesUntil');
  return typeof codesUntil === 'number' && codesUntil > Date.now();
}

export async function unlockCodes(password: string) {
  await verifyPassword(password);
  await chrome.storage.session.set({ codesUntil: Date.now() + CODES_UNLOCK_MS });
}

/** Current code for one login (decrypted just for this). */
export async function codeFor(entryId: string): Promise<string | null> {
  const { entry } = await openEntry(entryId);
  if (entry.type !== 'login' || !entry.totpSecret) return null;
  return generateTotpCode(entry.totpSecret, { algorithm: entry.totpAlgorithm, digits: entry.totpDigits, period: entry.totpPeriod });
}

export async function codes(): Promise<CodeRow[]> {
  const list = (await entries()).filter((e) => e.hasTotp);
  const rows = await Promise.all(list.map(async (e) => {
    const { entry } = await openEntry(e.id);
    if (entry.type !== 'login' || !entry.totpSecret) return null;
    const code = await generateTotpCode(entry.totpSecret, { algorithm: entry.totpAlgorithm, digits: entry.totpDigits, period: entry.totpPeriod }).catch(() => null);
    return code ? { id: e.id, name: e.name, code, period: entry.totpPeriod, digits: entry.totpDigits } : null;
  }));
  return rows.filter((r) => r !== null) as CodeRow[];
}

// --- Adding an authenticator ---------------------------------------------------------------------

let pending: { uri: string; pageUrl: URL | null; expires: number } | null = null;

async function describe(uri: string, pageUrl: URL | null): Promise<PendingAuthenticator> {
  const parsed = parseOtpAuthUri(uri); // throws on anything that isn't a valid TOTP setup link
  pending = { uri, pageUrl, expires: Date.now() + 5 * 60_000 };
  const candidates = pageUrl ? summaries(await matchesFor(pageUrl)) : [];
  return { uri, issuer: parsed.issuer, account: parsed.account, site: pageUrl ? registrableDomain(pageUrl.hostname) : '', candidates };
}

export async function pendingAuthenticator(): Promise<PendingAuthenticator | null> {
  if (!pending || pending.expires < Date.now()) { pending = null; return null; }
  return describe(pending.uri, pending.pageUrl);
}

export async function pasteAuthenticator(uri: string) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return describe(uri, tab?.url ? parseWebUrl(tab.url) : null);
}

/** Decodes a QR code from a screenshot of the visible tab. The image never leaves this function. */
export async function scanVisibleTab(windowId?: number): Promise<PendingAuthenticator> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let dataUrl: string | null = await chrome.tabs.captureVisibleTab(windowId ?? tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT, { format: 'png' });
  let text: string | null = null;
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    text = jsQR(img.data, img.width, img.height)?.data ?? null;
  } finally {
    dataUrl = null; // discard the screenshot
  }
  if (!text) throw new Error('No QR code found. Make sure it’s fully visible on the page.');
  if (!text.startsWith('otpauth://')) throw new Error('That QR code isn’t an authenticator setup code.');
  return describe(text, tab?.url ? parseWebUrl(tab.url) : null);
}

/** Saves the pending authenticator onto an existing login, or as a new login for the page. */
export async function savePending(entryId: string | null, name: string) {
  if (!pending || pending.expires < Date.now()) throw new Error('This setup expired. Scan the QR code again.');
  const parsed = parseOtpAuthUri(pending.uri);
  const totp = { totpSecret: parsed.secret, totpAlgorithm: parsed.algorithm, totpDigits: parsed.digits, totpPeriod: parsed.period };
  const key = await secureKey();
  if (entryId) {
    const { record, entry } = await openEntry(entryId);
    if (entry.type !== 'login') throw new Error('Codes can only be added to logins.');
    const encData = await updateSecretCiphertext(record.id, { ...entry, ...totp }, record.wrappedKey, key);
    await api(`/secrets/${encodeURIComponent(record.id)}`, { method: 'PATCH', body: { revision: record.revision, encData } });
  } else {
    const id = `s_${b64u(randomBytes(18))}`;
    const site = pending.pageUrl ? registrableDomain(pending.pageUrl.hostname) : '';
    const entry: SecretEntry = {
      type: 'login', name: name.trim() || parsed.issuer || site || 'Authenticator', folder: '', tags: [], favorite: false, notes: '',
      usernames: parsed.account ? [parsed.account] : [], password: '',
      urls: pending.pageUrl ? [{ url: pending.pageUrl.origin, matchRule: 'domain' }] : [],
      customFields: [], ...totp,
    };
    await api('/secrets', { body: { id, ...(await createSecretEnvelope(id, entry, key)) } });
  }
  pending = null;
  invalidateIndex();
}

export const forgetAuthenticator = () => { pending = null; };

// --- Clipboard through the offscreen document ------------------------------------------------------

async function offscreen() {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: [chrome.offscreen.Reason.CLIPBOARD], justification: 'Copy a 2FA code after filling a password, and clear copied secrets after 30 seconds.' });
  }
}

export async function copyFromBackground(text: string) {
  await offscreen();
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'clipboard.write', text });
  await chrome.alarms.create('clipboard-clear', { delayInMinutes: 0.5 });
}

export async function clearClipboard() {
  await offscreen();
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'clipboard.clear' });
}
