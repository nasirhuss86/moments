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
  | { v: 1; type: 'entries.list' };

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
  | { status: 'locked'; username: string }
  | { status: 'unlocked'; username: string; secureVault: boolean; autoLockMinutes: number };

export type PopupResponse =
  | { ok: true; state: ExtensionState; entries?: EntrySummary[] }
  | { ok: false; error: string; state?: ExtensionState };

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
    case 'entries.list':
      return { v: 1, type: m.type };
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
