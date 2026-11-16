import { create } from 'zustand';
import { fetchNotifications, markNotificationsSeen, type Notification } from '../services/notifications';
import { countExpiring, loadSecureDocuments } from '../services/secureDocuments';
import { useSecureVault } from '../services/secureVault';
import { listShares } from '../services/share';
import { usePreferences } from './preferences';

interface NotificationsState {
  items: Notification[];
  seenAt: number;
  /** Decrypted titles of the owner's own links, for "Someone opened …" entries. */
  shareTitles: Record<string, string>;
  refresh: () => Promise<void>;
  markSeen: () => void;
  /** Starts polling; returns a stop function. Safe to call from several components. */
  start: () => () => void;
}

const POLL_MS = 60_000;
let users = 0;
let timer: number | undefined;
let stopWatchers: (() => void) | null = null;
let titlesLoading = false;
let checkedVaultKey: CryptoKey | null = null;

export const useNotifications = create<NotificationsState>()((set, get) => ({
  items: [],
  seenAt: 0,
  shareTitles: {},

  refresh: async () => {
    try {
      const r = await fetchNotifications(usePreferences.getState().preferences.notifications.muted);
      set({ items: r.items, seenAt: r.seenAt });
      const missing = r.items.some((n) => (n.type === 'share_viewed' || n.type === 'share_downloaded') && !n.secure && !(n.shareId in get().shareTitles));
      if (missing && !titlesLoading) {
        titlesLoading = true;
        void listShares()
          .then((shares) => set({ shareTitles: Object.fromEntries(shares.map((s) => [s.id, s.title])) }))
          .catch(() => {})
          .finally(() => { titlesLoading = false; });
      }
    } catch {
      /* offline or signed out; keep what we have */
    }
  },

  markSeen: () => {
    set({ seenAt: Date.now() });
    void markNotificationsSeen().catch(() => {});
  },

  start: () => {
    users += 1;
    if (users === 1) {
      void get().refresh();
      timer = window.setInterval(() => { if (document.visibilityState === 'visible') void get().refresh(); }, POLL_MS);
      const onVisible = () => { if (document.visibilityState === 'visible') void get().refresh(); };
      document.addEventListener('visibilitychange', onVisible);
      // Muting a type in Settings refetches without it.
      let muted = usePreferences.getState().preferences.notifications.muted.join();
      const unPrefs = usePreferences.subscribe((s) => {
        const next = s.preferences.notifications.muted.join();
        if (next !== muted) { muted = next; void get().refresh(); }
      });
      // Expiring Doc Vault documents are only known while the Secure Vault is unlocked:
      // their dates are decrypted here and never sent to the server.
      const checkVault = (key: CryptoKey | null) => {
        if (!key || key === checkedVaultKey) { if (!key) checkedVaultKey = null; return; }
        checkedVaultKey = key;
        void loadSecureDocuments()
          .then((docs) => { if (useSecureVault.getState().key === key) useSecureVault.getState().setExpiringCount(countExpiring(docs)); })
          .catch(() => {});
      };
      checkVault(useSecureVault.getState().key);
      const unVault = useSecureVault.subscribe((s) => checkVault(s.key));
      stopWatchers = () => { document.removeEventListener('visibilitychange', onVisible); unPrefs(); unVault(); };
    }
    return () => {
      users -= 1;
      if (users > 0) return;
      window.clearInterval(timer);
      stopWatchers?.();
      stopWatchers = null;
    };
  },
}));

/** Start of today, so the vault reminder counts as new at most once a day. */
const today = () => new Date().setHours(0, 0, 0, 0);

/** Server notifications plus the browser-only vault reminder, with muted kinds removed. */
export function useNotificationList(): Notification[] {
  const items = useNotifications((s) => s.items);
  const expiring = useSecureVault((s) => (s.unlocked ? s.expiringCount : 0));
  const vaultMuted = usePreferences((s) => s.preferences.notifications.muted.includes('vault_expiring'));
  if (!expiring || vaultMuted) return items;
  return [{ type: 'vault_expiring', count: expiring, at: today() } as Notification, ...items].sort((a, b) => b.at - a.at);
}
