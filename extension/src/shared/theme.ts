/**
 * Extension theme: Light, Dark or Match system, shared by the popup, the fingerprint window and the
 * in-page menus. chrome.storage.local is the source of truth (every extension page can read it, even
 * inside a website's iframe); a localStorage copy lets a page paint in the right theme immediately.
 */
export type ThemePref = 'light' | 'dark' | 'system';

const KEY = 'theme';
const CACHE = 'moments-theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const valid = (v: unknown): v is ThemePref => v === 'light' || v === 'dark' || v === 'system';

let pref: ThemePref = (() => {
  try { const v = localStorage.getItem(CACHE); return valid(v) ? v : 'system'; } catch { return 'system'; }
})();
const listeners = new Set<() => void>();

export const themePref = () => pref;
export const isDark = () => pref === 'dark' || (pref === 'system' && media.matches);

function apply() {
  document.documentElement.classList.toggle('dark', isDark());
  for (const l of listeners) l();
}

function adopt(v: unknown) {
  const next = valid(v) ? v : 'system';
  try { localStorage.setItem(CACHE, next); } catch { /* cache only */ }
  if (next !== pref) { pref = next; apply(); }
}

/** Applies the saved theme now and keeps the page in sync with later changes. Call once per page. */
export function initTheme() {
  apply();
  media.addEventListener('change', apply);
  void chrome.storage.local.get(KEY).then((s) => adopt(s[KEY]), () => {});
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && KEY in changes) adopt(changes[KEY].newValue); });
}

export async function setThemePref(next: ThemePref) {
  adopt(next);
  await chrome.storage.local.set({ [KEY]: next });
}

/** Re-render on theme changes (React pages). */
export function onThemeChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
