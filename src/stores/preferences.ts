import { create } from 'zustand';
import type { GalleryLayout, Preferences, SecureVaultAutoLock, ThemePref } from '../types';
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
  setSecureVaultAutoLock: (secureVaultAutoLock: SecureVaultAutoLock) => void;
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

  const update = (patch: Partial<Preferences['appearance']>) => {
    const value: StoredPreferences = {
      preferences: { ...get().preferences, appearance: { ...get().preferences.appearance, ...patch } },
      updatedAt: Date.now(),
    };
    apply(value);
    window.clearTimeout(saveTimer);
    const id = accountId;
    if (id) saveTimer = window.setTimeout(() => void api.save(id, value), 250);
  };
  const updateSecurity = (patch: Partial<Preferences['security']>) => {
    const value: StoredPreferences = {
      preferences: { ...get().preferences, security: { ...get().preferences.security, ...patch } },
      updatedAt: Date.now(),
    };
    apply(value);
    window.clearTimeout(saveTimer);
    const id = accountId;
    if (id) saveTimer = window.setTimeout(() => void api.save(id, value), 250);
  };

  return {
    preferences: cached?.preferences ?? DEFAULT_PREFERENCES,
    updatedAt: cached?.updatedAt ?? 0,
    synced: false,

    setTheme: (theme) => update({ theme }),
    setGalleryLayout: (galleryLayout) => update({ galleryLayout }),
    setDeveloperOptions: (developerOptions) => update({ developerOptions }),
    setSecureVaultAutoLock: (secureVaultAutoLock) => updateSecurity({ secureVaultAutoLock }),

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
