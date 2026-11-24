/**
 * Keeps the extension's Glass settings in step with the Moments account (the same preferences the
 * website's Settings → Glass saves), so a look chosen in either place shows up in the other.
 *
 * The account copy wins when it is newer than the one this extension last synced. A change made in
 * the popup is written to the account's preferences without touching any other preference.
 * chrome.storage.local stays the local copy that the popup, the fingerprint window and the in-page
 * frames read.
 */
import { DEFAULT_GLASS, GLASS_KEY, normalizeGlass, type GlassPrefs } from '../shared/glassPrefs';
import { api } from './api';
import { state } from './vault';

type AccountPrefs = { preferences?: { appearance?: Record<string, unknown> } & Record<string, unknown>; updatedAt?: number } | null;

/** updatedAt of the account preferences this extension last adopted or wrote. */
const STAMP = 'glassSyncedAt';
const PULL_EVERY = 5_000;

/** The value last synced either way, so our own writes aren't pushed straight back. */
let lastSynced = '';
let pulledAt = 0;
let pushTimer: ReturnType<typeof setTimeout> | undefined;

const signedIn = async () => {
  const s = await state();
  return s.status === 'locked' || s.status === 'unlocked';
};

async function local(): Promise<{ glass: GlassPrefs | null; stamp: number }> {
  const s = await chrome.storage.local.get([GLASS_KEY, STAMP]);
  return { glass: s[GLASS_KEY] ? normalizeGlass(s[GLASS_KEY]) : null, stamp: Number(s[STAMP]) || 0 };
}

/** Writes these settings into the account's preferences (keeping every other preference as it is). */
async function push(glass: GlassPrefs) {
  if (!(await signedIn())) return;
  const current = await api<AccountPrefs>('/me/preferences');
  const prefs = current?.preferences ?? {};
  const updatedAt = Math.max(Date.now(), (Number(current?.updatedAt) || 0) + 1);
  await api('/me/preferences', { method: 'PUT', body: { preferences: { ...prefs, appearance: { ...(prefs.appearance ?? {}), glass } }, updatedAt } });
  lastSynced = JSON.stringify(glass);
  await chrome.storage.local.set({ [STAMP]: updatedAt });
}

/** Adopts the account's settings when they're newer than ours. `force` skips the throttle (sign-in). */
export async function pullGlass(force = false) {
  if (!force && Date.now() - pulledAt < PULL_EVERY) return;
  if (!(await signedIn())) return;
  pulledAt = Date.now();
  try {
    const remote = await api<AccountPrefs>('/me/preferences');
    const mine = await local();
    const theirs = remote?.preferences?.appearance?.glass;
    const updatedAt = Number(remote?.updatedAt) || 0;
    // First sync: a look customised in the extension before it followed the account isn't thrown
    // away for an account that has never left Classic.
    if (!mine.stamp && mine.glass && !mine.glass.classic && (!theirs || normalizeGlass(theirs).classic)) {
      await push(mine.glass);
      return;
    }
    if (updatedAt <= mine.stamp) return;
    const next = normalizeGlass(theirs ?? DEFAULT_GLASS);
    lastSynced = JSON.stringify(next);
    await chrome.storage.local.set({ [GLASS_KEY]: next, [STAMP]: updatedAt });
  } catch {
    pulledAt = 0; // offline or signed out on the server: try again next time
  }
}

/** Sends changes made in the popup to the account (debounced while a slider is dragged). */
export function watchGlass() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(GLASS_KEY in changes)) return;
    const next = normalizeGlass(changes[GLASS_KEY].newValue);
    if (JSON.stringify(next) === lastSynced) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void push(next).catch(() => {}), 500);
  });
}
