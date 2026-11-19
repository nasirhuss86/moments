import { DEFAULT_GLASS, normalizeGlass } from '../utils/glass/prefs';
import type { GalleryLayout, NotificationKind, Preferences, SecureVaultAutoLock, ThemePref } from '../types';

export interface StoredPreferences {
  preferences: Preferences;
  /** ms epoch of the last change; the newest write wins when syncing. */
  updatedAt: number;
}

/**
 * Account preference storage. The app talks only to this interface, so the
 * simulated implementation below can be replaced with a Workers + D1 endpoint
 * (GET/PUT /api/preferences, plus a push channel for other devices).
 */
export interface PreferencesApi {
  load(accountId: string): Promise<StoredPreferences | null>;
  save(accountId: string, value: StoredPreferences): Promise<void>;
  /** Called when the same account changes preferences elsewhere. */
  subscribe(accountId: string, onChange: (value: StoredPreferences) => void): () => void;
}

export const DEFAULT_PREFERENCES: Preferences = {
  appearance: { theme: 'system', galleryLayout: 'studio', developerOptions: false, glass: DEFAULT_GLASS },
  security: { secureVaultAutoLock: '5' },
  notifications: { muted: [] },
};

export const NOTIFICATION_KINDS: NotificationKind[] = ['album_activity', 'share_viewed', 'share_downloaded', 'guest_upload', 'automation_done', 'automation_failed', 'cookies_reauth', 'security', 'webhook_disabled', 'vault_expiring'];

const THEMES: ThemePref[] = ['light', 'dark', 'system'];
const LAYOUTS: GalleryLayout[] = ['mosaic', 'timeline', 'studio'];
const AUTO_LOCKS: SecureVaultAutoLock[] = ['1', '5', '15', '60', 'leave'];
/** Layout ids saved by earlier versions. */
const LEGACY_LAYOUTS: Record<string, GalleryLayout> = { pinterest: 'mosaic', classic: 'timeline', minimal: 'studio' };

/** Validates untrusted input (cache, server, other tabs) into a complete Preferences object. */
export function normalizePreferences(raw: unknown): Preferences {
  const a = (raw as Partial<Preferences> | null)?.appearance;
  const security = (raw as Partial<Preferences> | null)?.security;
  const muted = (raw as Partial<Preferences> | null)?.notifications?.muted;
  const layout = (a?.galleryLayout as string | undefined) ?? '';
  const mapped = (LEGACY_LAYOUTS[layout] ?? layout) as GalleryLayout;
  return {
    appearance: {
      theme: THEMES.includes(a?.theme as ThemePref) ? (a!.theme as ThemePref) : DEFAULT_PREFERENCES.appearance.theme,
      galleryLayout: LAYOUTS.includes(mapped) ? mapped : DEFAULT_PREFERENCES.appearance.galleryLayout,
      developerOptions: typeof a?.developerOptions === 'boolean' ? a.developerOptions : false,
      glass: normalizeGlass(a?.glass),
    },
    security: {
      secureVaultAutoLock: AUTO_LOCKS.includes(security?.secureVaultAutoLock as SecureVaultAutoLock)
        ? (security!.secureVaultAutoLock as SecureVaultAutoLock)
        : DEFAULT_PREFERENCES.security.secureVaultAutoLock,
    },
    notifications: {
      muted: Array.isArray(muted) ? NOTIFICATION_KINDS.filter((kind) => muted.includes(kind)) : [],
    },
  };
}

function parse(json: string | null): StoredPreferences | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<StoredPreferences>;
    return { preferences: normalizePreferences(v.preferences), updatedAt: Number(v.updatedAt) || 0 };
  } catch {
    return null;
  }
}

// --- Local cache: read synchronously at startup so the first paint is right ---

export const CACHE_KEY = 'moments-prefs';

export function readCachedPreferences(): StoredPreferences | null {
  try {
    const cached = parse(localStorage.getItem(CACHE_KEY));
    if (cached) return cached;
    // Migrate the theme saved by earlier versions.
    const legacy = localStorage.getItem('moments-theme');
    if (legacy) return { preferences: normalizePreferences({ appearance: { theme: legacy } }), updatedAt: 0 };
  } catch {
    /* storage unavailable */
  }
  return null;
}

export function writeCachedPreferences(value: StoredPreferences) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

// --- Account store (server) -------------------------------------------------------
// Saved to the account via the API; other tabs on this device are told over
// BroadcastChannel, and other devices pick changes up when the app regains focus.

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('moments-preferences') : null;

export const accountPreferencesApi: PreferencesApi = {
  async load() {
    const { get } = await import('./api');
    try {
      const v = await get<StoredPreferences | null>('/me/preferences');
      return v ? { preferences: normalizePreferences(v.preferences), updatedAt: Number(v.updatedAt) || 0 } : null;
    } catch {
      return null;
    }
  },
  async save(accountId, value) {
    const { put } = await import('./api');
    await put('/me/preferences', value).catch(() => {});
    channel?.postMessage({ accountId, value });
  },
  subscribe(accountId, onChange) {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.accountId !== accountId) return;
      const v = parse(JSON.stringify(e.data.value));
      if (v) onChange(v);
    };
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return;
      void accountPreferencesApi.load(accountId).then((v) => v && onChange(v));
    };
    channel?.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      channel?.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onFocus);
    };
  },
};
