import { create } from 'zustand';
import { adjustGlass, type GlassPrefs } from '../utils/glass/prefs';
import type { GalleryLayout, NotificationKind, Preferences, SecureVaultAutoLock, ThemePref } from '../types';
import {
  accountPreferencesApi,
  DEFAULT_PREFERENCES,
  readCachedPreferences,
  writeCachedPreferences,
  type PreferencesApi,
  type StoredPreferences,
} from '../services/preferences';

interface PreferencesState {
  preferences: Preferences;
  updatedAt: number;
  /** True once the account copy has been fetched and reconciled. */
  synced: boolean;
  setTheme: (theme: ThemePref) => void;
  setGalleryLayout: (layout: GalleryLayout) => void;
  setDeveloperOptions: (developerOptions: boolean) => void;
  /** Adjusting anything leaves Classic; a preset or reset passes its own `classic`. */
  setGlass: (patch: Partial<GlassPrefs>) => void;
  setSecureVaultAutoLock: (secureVaultAutoLock: SecureVaultAutoLock) => void;
  setNotificationMuted: (kind: NotificationKind, muted: boolean) => void;
  /** Loads the account's preferences and keeps them in sync. Call on sign-in. */
  connect: (accountId: string) => () => void;
}

const api: PreferencesApi = accountPreferencesApi;
const cached = readCachedPreferences();
let accountId: string | null = null;
let saveTimer: number | undefined;

export const usePreferences = create<PreferencesState>()((set, get) => {
  const apply = (v: StoredPreferences) => {
    writeCachedPreferences(v);
    set({ preferences: v.preferences, updatedAt: v.updatedAt });
  };

  const save = (preferences: Preferences) => {
    const value: StoredPreferences = { preferences, updatedAt: Date.now() };
    apply(value);
    window.clearTimeout(saveTimer);
    const id = accountId;
    if (id) saveTimer = window.setTimeout(() => void api.save(id, value), 250);
  };
  const update = (patch: Partial<Preferences['appearance']>) => save({ ...get().preferences, appearance: { ...get().preferences.appearance, ...patch } });
  const updateSecurity = (patch: Partial<Preferences['security']>) => save({ ...get().preferences, security: { ...get().preferences.security, ...patch } });

  return {
    preferences: cached?.preferences ?? DEFAULT_PREFERENCES,
    updatedAt: cached?.updatedAt ?? 0,
    synced: false,

    setTheme: (theme) => update({ theme }),
    setGalleryLayout: (galleryLayout) => update({ galleryLayout }),
    setDeveloperOptions: (developerOptions) => update({ developerOptions }),
    setGlass: (patch) => update({ glass: adjustGlass(get().preferences.appearance.glass, patch) }),
    setSecureVaultAutoLock: (secureVaultAutoLock) => updateSecurity({ secureVaultAutoLock }),
    setNotificationMuted: (kind, muted) => {
      const current = get().preferences.notifications.muted.filter((k) => k !== kind);
      save({ ...get().preferences, notifications: { muted: muted ? [...current, kind] : current } });
    },

    connect: (id) => {
      accountId = id;
      let active = true;
      void api.load(id).then((remote) => {
        if (!active) return;
        const local: StoredPreferences = { preferences: get().preferences, updatedAt: get().updatedAt };
        if (remote && remote.updatedAt > local.updatedAt) apply(remote);
        else if (local.updatedAt > (remote?.updatedAt ?? -1)) void api.save(id, local);
        set({ synced: true });
      });
      const unsubscribe = api.subscribe(id, (remote) => {
        if (remote.updatedAt > get().updatedAt) apply(remote);
      });
      return () => {
        active = false;
        unsubscribe();
        if (accountId === id) accountId = null;
      };
    },
  };
});

export const useGalleryLayout = () => usePreferences((s) => s.preferences.appearance.galleryLayout);
export const useThemePref = () => usePreferences((s) => s.preferences.appearance.theme);

export function resolvedDark(theme: ThemePref): boolean {
  if (theme === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches;
  return theme === 'dark';
}
