/**
 * Message protocol between extension contexts (version 1). Every message is validated on receipt;
 * unknown types or bad shapes are rejected. The popup and other extension pages are the only senders
 * allowed to use these; the background checks `sender` before dispatching (see background/router.ts).
 */

export const PROTOCOL_VERSION = 1;

export type PopupRequest =
  | { v: 1; type: 'state.get' }
  | { v: 1; type: 'auth.signIn'; username: string; password: string; deviceName: string }
  | { v: 1; type: 'auth.twoFactor'; code: string }
  | { v: 1; type: 'vault.unlock'; password: string }
  | { v: 1; type: 'vault.lock' }
  | { v: 1; type: 'auth.signOut' }
  /** Looks for a Moments website sign-in; connects right away unless auto-connect was turned off by a sign-out. */
  | { v: 1; type: 'auth.web' }
  /** "Continue as @name": connects from the website sign-in now. */
  | { v: 1; type: 'auth.connect' }
  | { v: 1; type: 'entries.list' }
  | { v: 1; type: 'tab.matches' }
  | { v: 1; type: 'tab.fill'; entryId: string }
  | { v: 1; type: 'entry.reveal'; entryId: string; field: 'username' | 'password' }
  | { v: 1; type: 'clipboard.clearLater' }
  | { v: 1; type: 'sites.sync' }
  | { v: 1; type: 'totp.codes' }
  | { v: 1; type: 'totp.unlock'; password: string }
  | { v: 1; type: 'totp.scan' }
  | { v: 1; type: 'totp.paste'; uri: string }
  | { v: 1; type: 'totp.pending' }
  | { v: 1; type: 'totp.save'; entryId: string | null; name: string }
  | { v: 1; type: 'settings.get' }
  | { v: 1; type: 'settings.set'; codesNeedPassword?: boolean; autoCopyCode?: boolean }
  | { v: 1; type: 'saves.list' }
  | { v: 1; type: 'saves.cancel'; id: string }
  | { v: 1; type: 'saves.start'; target: 'page' | 'url' | 'pipeline'; url: string | null; albumId: string | null }
  | { v: 1; type: 'health.run'; breaches: boolean }
  | { v: 1; type: 'prf.status' }
  | { v: 1; type: 'prf.enroll'; credentialId: string; salt: string; output: string }
  | { v: 1; type: 'prf.unlock'; output: string }
  | { v: 1; type: 'prf.remove' };

/** Fingerprint/face unlock state. `credentialId` and `salt` are not secret (the authenticator guards the PRF). */
export interface PrfStatus { enrolled: boolean; credentialId: string | null; salt: string | null; username: string | null }

export interface HealthItem { id: string; name: string }
export interface HealthReport { total: number; weak: HealthItem[]; reused: HealthItem[]; old: HealthItem[]; twoFactorAvailable: HealthItem[]; breached: (HealthItem & { count: number })[] | null }

/** A "Save to Moments" job. `path` says honestly how the file travels. */
export interface SaveJob {
  id: string;
  title: string;
  /** Album name, "Library", or for the pipeline the automation's name. */
  albumTitle: string;
  status: 'queued' | 'saving' | 'done' | 'error' | 'cancelled' | 'duplicate';
  progress: number;
  error?: string;
  /** 'e2e' = encrypted in this browser; 'pipeline' = fetched by the Moments downloader. */
  path: 'e2e' | 'pipeline';
  createdAt: number;
}

export interface CodeRow { id: string; name: string; code: string; period: number; digits: number }
export interface Settings { codesNeedPassword: boolean; autoCopyCode: boolean }
/** A scanned/pasted authenticator waiting for the user's confirmation. The URI holds the secret; only extension pages see it. */
export interface PendingAuthenticator { uri: string; issuer: string; account: string; site: string; candidates: EntrySummary[] }

export interface EntrySummary {
  id: string;
  name: string;
  type: string;
  /** First username, masked (e.g. "ja•••@gmail.com"); never a password. */
  maskedUsername: string;
  hasTotp: boolean;
}

export type ExtensionState =
  | { status: 'signedOut' }
  | { status: 'twoFactor'; username: string }
  | { status: 'locked'; username: string; fromWeb?: boolean }
  | { status: 'unlocked'; username: string; secureVault: boolean; autoLockMinutes: number };

export type PopupResponse =
  | { ok: true; state: ExtensionState; entries?: EntrySummary[]; matches?: EntrySummary[]; site?: string; value?: string; codes?: CodeRow[]; codesLocked?: boolean; pending?: PendingAuthenticator | null; settings?: Settings; saves?: SaveJob[]; health?: HealthReport; prf?: PrfStatus; web?: { username: string } | null; connected?: boolean }
  | { ok: false; error: string; state?: ExtensionState };

const B64U = /^[A-Za-z0-9_-]+$/;
const isStr = (v: unknown, max: number, min = 0): v is string => typeof v === 'string' && v.length >= min && v.length <= max;

/** Runtime validation of an incoming popup request. Returns null for anything malformed. */
export function parsePopupRequest(raw: unknown): PopupRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION || typeof m.type !== 'string') return null;
  switch (m.type) {
    case 'state.get':
    case 'vault.lock':
    case 'auth.signOut':
    case 'auth.web':
    case 'auth.connect':
    case 'entries.list':
    case 'tab.matches':
    case 'clipboard.clearLater':
    case 'sites.sync':
    case 'totp.codes':
    case 'totp.scan':
    case 'totp.pending':
    case 'settings.get':
    case 'saves.list':
      return { v: 1, type: m.type };
    case 'saves.start': {
      const targets = ['page', 'url', 'pipeline'];
      if (!targets.includes(m.target as string)) return null;
      if (m.url !== null && (!isStr(m.url, 4096, 8) || !/^https?:\/\//.test(m.url))) return null;
      if (m.albumId !== null && (!isStr(m.albumId, 64, 2) || !/^[A-Za-z0-9_-]+$/.test(m.albumId))) return null;
      return { v: 1, type: 'saves.start', target: m.target as 'page', url: m.url as string | null, albumId: m.albumId as string | null };
    }
    case 'prf.status':
    case 'prf.remove':
      return { v: 1, type: m.type };
    case 'prf.unlock':
      if (!isStr(m.output, 128, 43) || !B64U.test(m.output)) return null;
      return { v: 1, type: 'prf.unlock', output: m.output };
    case 'prf.enroll':
      if (!isStr(m.credentialId, 1400, 8) || !B64U.test(m.credentialId) || !isStr(m.salt, 64, 43) || !B64U.test(m.salt) || !isStr(m.output, 128, 43) || !B64U.test(m.output)) return null;
      return { v: 1, type: 'prf.enroll', credentialId: m.credentialId, salt: m.salt, output: m.output };
    case 'health.run':
      return { v: 1, type: 'health.run', breaches: m.breaches === true };
    case 'saves.cancel':
      if (!isStr(m.id, 16, 8) || !/^[A-Za-z0-9_-]+$/.test(m.id)) return null;
      return { v: 1, type: 'saves.cancel', id: m.id };
    case 'totp.unlock':
      if (!isStr(m.password, 1024, 1)) return null;
      return { v: 1, type: 'totp.unlock', password: m.password };
    case 'totp.paste':
      if (!isStr(m.uri, 2048, 10) || !m.uri.startsWith('otpauth://')) return null;
      return { v: 1, type: 'totp.paste', uri: m.uri };
    case 'totp.save':
      if ((m.entryId !== null && (!isStr(m.entryId, 66) || !/^s_[A-Za-z0-9_-]{12,64}$/.test(m.entryId))) || !isStr(m.name, 120)) return null;
      return { v: 1, type: 'totp.save', entryId: m.entryId as string | null, name: m.name };
    case 'settings.set': {
      const out: { v: 1; type: 'settings.set'; codesNeedPassword?: boolean; autoCopyCode?: boolean } = { v: 1, type: 'settings.set' };
      if (typeof m.codesNeedPassword === 'boolean') out.codesNeedPassword = m.codesNeedPassword;
      if (typeof m.autoCopyCode === 'boolean') out.autoCopyCode = m.autoCopyCode;
      return out;
    }
    case 'tab.fill':
      if (!isStr(m.entryId, 66) || !/^s_[A-Za-z0-9_-]{12,64}$/.test(m.entryId)) return null;
      return { v: 1, type: 'tab.fill', entryId: m.entryId };
    case 'entry.reveal':
      if (!isStr(m.entryId, 66) || !/^s_[A-Za-z0-9_-]{12,64}$/.test(m.entryId) || (m.field !== 'username' && m.field !== 'password')) return null;
      return { v: 1, type: 'entry.reveal', entryId: m.entryId, field: m.field };
    case 'auth.signIn':
      if (!isStr(m.username, 64, 1) || !isStr(m.password, 1024, 1) || !isStr(m.deviceName, 60)) return null;
      return { v: 1, type: 'auth.signIn', username: m.username, password: m.password, deviceName: m.deviceName };
    case 'auth.twoFactor':
      if (!isStr(m.code, 32, 6)) return null;
      return { v: 1, type: 'auth.twoFactor', code: m.code };
    case 'vault.unlock':
      if (!isStr(m.password, 1024, 1)) return null;
      return { v: 1, type: 'vault.unlock', password: m.password };
    default:
      return null;
  }
}

/** "jane.doe@gmail.com" → "ja•••@gmail.com"; "admin" → "ad•••". */
export function maskUsername(value: string): string {
  if (!value) return '';
  const at = value.indexOf('@');
  const local = at > 0 ? value.slice(0, at) : value;
  const domain = at > 0 ? value.slice(at) : '';
  return `${local.slice(0, Math.min(2, local.length))}•••${domain}`;
}

// --- Page (content script) ⇄ background -------------------------------------------------------
// The page's origin is NEVER taken from these payloads: the background uses `sender.origin`/`sender.url`.

export type FormKindWire = 'login' | 'signup' | 'change' | 'otp';
const FORM_KINDS: FormKindWire[] = ['login', 'signup', 'change', 'otp'];

export type ContentRequest =
  | { v: 1; type: 'page.ready' }
  | { v: 1; type: 'menu.open'; fieldId: string; formKind: FormKindWire; formOrigin: string | null }
  | { v: 1; type: 'capture.submit'; username: string; password: string; formKind: FormKindWire };

export type ToContent =
  | { type: 'fill.credentials'; fieldId: string; username: string; password: string }
  | { type: 'fill.generated'; fieldId: string; password: string }
  | { type: 'fill.otp'; fieldId: string; code: string }
  | { type: 'menu.close' }
  | { type: 'savebar.show'; nonce: string; height: number }
  /** Closes that bar only if it's still the one showing (`nonce`), so a late close can't hide a newer prompt. */
  | { type: 'savebar.close'; nonce: string }
  | { type: 'warnbar.show'; nonce: string; height: number }
  | { type: 'warnbar.close'; nonce: string }
  /** The frame showing `nonce` needs this much height (its content grew, e.g. a breach warning). */
  | { type: 'frame.resize'; nonce: string; height: number };

const FIELD_ID = /^f[0-9a-z]{1,12}$/;

export function parseContentRequest(raw: unknown): ContentRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION) return null;
  switch (m.type) {
    case 'page.ready':
      return { v: 1, type: 'page.ready' };
    case 'menu.open':
      if (!isStr(m.fieldId, 13, 2) || !FIELD_ID.test(m.fieldId) || !FORM_KINDS.includes(m.formKind as FormKindWire)) return null;
      // Where the form posts (only used to warn): an http(s) origin, or null for "same page".
      if (m.formOrigin !== undefined && m.formOrigin !== null && (!isStr(m.formOrigin, 300, 8) || !/^https?:\/\/[^/?#\s]+$/.test(m.formOrigin))) return null;
      return { v: 1, type: 'menu.open', fieldId: m.fieldId, formKind: m.formKind as FormKindWire, formOrigin: (m.formOrigin as string | null | undefined) ?? null };
    case 'capture.submit':
      if (!isStr(m.username, 256) || !isStr(m.password, 1024, 1) || !FORM_KINDS.includes(m.formKind as FormKindWire)) return null;
      return { v: 1, type: 'capture.submit', username: m.username, password: m.password, formKind: m.formKind as FormKindWire };
    default:
      return null;
  }
}

// --- In-page UI (extension-origin iframe) ⇄ background ----------------------------------------

export type InlineRequest =
  | { v: 1; type: 'inline.menu'; nonce: string }
  | { v: 1; type: 'inline.fill'; nonce: string; entryId: string; force: boolean }
  | { v: 1; type: 'inline.fillOtp'; nonce: string; entryId: string; force: boolean }
  | { v: 1; type: 'inline.generate'; nonce: string; force: boolean }
  | { v: 1; type: 'inline.close'; nonce: string }
  | { v: 1; type: 'inline.save.info'; nonce: string }
  | { v: 1; type: 'inline.save.decide'; nonce: string; action: 'save' | 'update' | 'never' | 'dismiss' | 'unlock'; name: string; matchRule: 'domain' | 'hostname' | 'exact' }
  | { v: 1; type: 'inline.warn.info'; nonce: string }
  | { v: 1; type: 'inline.warn.decide'; nonce: string; action: 'leave' | 'trust' | 'dismiss' }
  | { v: 1; type: 'inline.resize'; nonce: string; height: number };

/** A full-width warning: a saved password typed on another site, or a site imitating one you use. */
export interface WarnInfo { kind: 'wrong-site' | 'lookalike'; site: string; savedFor: string; entryName: string | null }

export interface FrameWarning { kind: 'cross-origin' | 'insecure' | 'form-insecure' | 'form-elsewhere'; frameOrigin: string; pageOrigin: string; formOrigin?: string }

export type InlineMenu =
  | { locked: true }
  | { locked: false; site: string; formKind: FormKindWire; entries: EntrySummary[]; warning: FrameWarning | null };

/** `unlock`: the extension was locked or signed out when you submitted; unlocking turns it into save/update. */
export interface SaveInfo { mode: 'save' | 'update' | 'unlock'; signedIn: boolean; site: string; siteName: string; origin: string; username: string; suggestedName: string; breaches: number | null }

const NONCE = /^[A-Za-z0-9_-]{22,64}$/;
const ENTRY_ID = /^s_[A-Za-z0-9_-]{12,64}$/;

export function parseInlineRequest(raw: unknown): InlineRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION || !isStr(m.nonce, 64, 22) || !NONCE.test(m.nonce)) return null;
  const nonce = m.nonce;
  switch (m.type) {
    case 'inline.menu':
    case 'inline.close':
    case 'inline.save.info':
    case 'inline.warn.info':
      return { v: 1, type: m.type, nonce };
    case 'inline.warn.decide':
      if (m.action !== 'leave' && m.action !== 'trust' && m.action !== 'dismiss') return null;
      return { v: 1, type: 'inline.warn.decide', nonce, action: m.action };
    case 'inline.fill':
    case 'inline.fillOtp':
      if (!isStr(m.entryId, 66) || !ENTRY_ID.test(m.entryId)) return null;
      return { v: 1, type: m.type, nonce, entryId: m.entryId, force: m.force === true };
    case 'inline.generate':
      return { v: 1, type: 'inline.generate', nonce, force: m.force === true };
    case 'inline.resize':
      if (typeof m.height !== 'number' || !Number.isInteger(m.height) || m.height < 40 || m.height > 800) return null;
      return { v: 1, type: 'inline.resize', nonce, height: m.height };
    case 'inline.save.decide': {
      const actions = ['save', 'update', 'never', 'dismiss', 'unlock'];
      const rules = ['domain', 'hostname', 'exact'];
      if (!actions.includes(m.action as string) || !isStr(m.name, 120) || !rules.includes(m.matchRule as string)) return null;
      return { v: 1, type: 'inline.save.decide', nonce, action: m.action as 'save', name: m.name, matchRule: m.matchRule as 'domain' };
    }
    default:
      return null;
  }
}
