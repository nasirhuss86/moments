// "Update available" check for copies installed from the website's zip (Load unpacked), which Chrome
// never updates on its own. The site publishes /downloads/extension.json on every deploy.
/** Read lazily (the build inlines it), so the pure helpers below load in Node tests. */
const apiBase = (): string => import.meta.env.VITE_EXT_API_BASE;
const KEY = 'updateCheck';
const EVERY_MS = 6 * 60 * 60 * 1000;

export const downloadPage = () => `${apiBase()}/extension`;

/** True when `latest` is a higher dotted version than `current` (1.10.0 > 1.9.3). */
export function isNewer(latest: string, current: string): boolean {
  const a = latest.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = current.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** The newer version on the website, or null. Checks at most every 6 hours; never throws. */
export async function availableUpdate(): Promise<string | null> {
  const current = chrome.runtime.getManifest().version;
  try {
    const cached = (await chrome.storage.local.get(KEY))[KEY] as { at: number; latest: string } | undefined;
    let latest = cached && Date.now() - cached.at < EVERY_MS ? cached.latest : null;
    if (!latest) {
      const res = await fetch(`${apiBase()}/downloads/extension.json`, { cache: 'no-store', credentials: 'omit' });
      const info = res.ok ? await res.json().catch(() => null) as { version?: unknown } | null : null;
      latest = typeof info?.version === 'string' && /^\d+(\.\d+){0,3}$/.test(info.version) ? info.version : current;
      await chrome.storage.local.set({ [KEY]: { at: Date.now(), latest } });
    }
    return isNewer(latest, current) ? latest : null;
  } catch {
    return null;
  }
}
