/**
 * Signing in from the Moments website: if this browser is signed in on the website, the extension
 * asks the website's session for a device session of its own (POST /me/device/link with the
 * website's cookie). No username, password or 2FA code. Keys are not handed over (the website keeps
 * them non-extractable), so the extension then unlocks with the password or fingerprint as usual.
 *
 * Only the Moments website origins built into the extension are ever asked, from this worker
 * (never a content script), so no web page sees the token.
 */
import { ApiError } from './api';
import { getDevice, linkDevice, type DeviceSignIn } from './vault';
import { defaultDeviceName } from '../shared/device';

export const WEB_ORIGINS: string[] = String(import.meta.env.VITE_EXT_WEB_ORIGINS || import.meta.env.VITE_EXT_API_BASE)
  .split(',').map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);

export const isWebOrigin = (url: string | undefined) => {
  try { return !!url && WEB_ORIGINS.includes(new URL(url).origin); } catch { return false; }
};

async function webCall<T>(origin: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${origin}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? { 'x-moments': '1' } : { 'x-moments': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'include', // the website's session cookie: that is the whole point
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data as T;
}

/** The account signed in on a Moments website tab of this browser, if any. */
export async function webSession(only?: string): Promise<{ origin: string; username: string } | null> {
  for (const origin of only ? [only] : WEB_ORIGINS) {
    try {
      const me = await webCall<{ username?: string } | null>(origin, '/auth/session');
      if (me?.username) return { origin, username: me.username };
    } catch { /* not signed in there, or offline */ }
  }
  return null;
}

/** Turns the website's session into this extension's device session (the extension ends up locked). */
export async function connectFromWeb(origin: string) {
  await linkDevice(await webCall<DeviceSignIn>(origin, '/me/device/link', { deviceName: defaultDeviceName() }));
}

/**
 * Connects without asking when the extension has no account yet. After the user signs the extension
 * out (or the device is revoked from the website) this stays off until they choose "Continue as".
 */
let running: Promise<boolean> | null = null;
export function autoConnect(only?: string): Promise<boolean> {
  running ??= (async () => {
    try {
      if (await getDevice()) return false;
      const { autoConnect: allowed } = await chrome.storage.local.get('autoConnect');
      if (allowed === false) return false;
      const found = await webSession(only);
      if (!found) return false;
      await connectFromWeb(found.origin);
      return true;
    } catch {
      return false;
    } finally {
      running = null;
    }
  })();
  return running;
}
