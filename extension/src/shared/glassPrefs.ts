/**
 * The user's liquid-glass settings in the extension: stored in chrome.storage.local (shared by the
 * popup, the fingerprint window and the in-page frames), with a localStorage copy on extension pages
 * so a page paints correctly at once. The settings themselves live in src/utils/glass/prefs.
 */
import { DEFAULT_GLASS, adjustGlass, normalizeGlass, type GlassPrefs } from '../../../src/utils/glass/prefs';

export * from '../../../src/utils/glass/prefs';

export const GLASS_KEY = 'glass';
const KEY = GLASS_KEY;
const CACHE = 'moments-glass';

// The localStorage copy only on extension pages: a content script would share the website's storage.
const ownPage = () => { try { return location.protocol === 'chrome-extension:'; } catch { return false; } };
let prefs: GlassPrefs = (() => {
  if (!ownPage()) return DEFAULT_GLASS;
  try { return normalizeGlass(JSON.parse(localStorage.getItem(CACHE) ?? 'null')); } catch { return DEFAULT_GLASS; }
})();
const listeners = new Set<() => void>();

export const glassPrefs = () => prefs;

function adopt(v: unknown) {
  const next = normalizeGlass(v);
  if (ownPage()) { try { localStorage.setItem(CACHE, JSON.stringify(next)); } catch { /* cache only */ } }
  if (JSON.stringify(next) === JSON.stringify(prefs)) return;
  prefs = next;
  for (const l of listeners) l();
}

let watching = false;
/** Re-run on changes, including ones made in another extension page. */
export function onGlassChange(listener: () => void) {
  if (!watching) {
    watching = true;
    void chrome.storage.local.get(KEY).then((s) => adopt(s[KEY]), () => {});
    chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && KEY in changes) adopt(changes[KEY].newValue); });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Adjusting anything leaves Classic (a preset passes its own `classic`). */
export async function setGlassPrefs(patch: Partial<GlassPrefs>) {
  const next = adjustGlass(prefs, patch);
  adopt(next);
  await chrome.storage.local.set({ [KEY]: next });
}
