import { useEffect } from 'react';
import { usePreferences } from '../stores/preferences';
import { useSecureVault } from '../services/secureVault';

export function useSecureVaultAutoLock() {
  const unlocked = useSecureVault((s) => s.unlocked);
  const autoLock = usePreferences((s) => s.preferences.security.secureVaultAutoLock);

  useEffect(() => {
    if (!unlocked) return;
    const lastActivity = { current: Date.now() };
    const timer: { id: number | undefined } = { id: undefined };
    const duration = autoLock === 'leave' ? 0 : Number(autoLock) * 60_000;
    const lock = () => useSecureVault.getState().lock();
    const schedule = () => {
      window.clearTimeout(timer.id);
      if (duration) timer.id = window.setTimeout(lock, Math.max(1, duration - (Date.now() - lastActivity.current)));
    };
    const activity = () => {
      lastActivity.current = Date.now();
      schedule();
    };
    const visibility = () => {
      if (document.hidden && autoLock === 'leave') lock();
      else if (!document.hidden && duration) {
        if (Date.now() - lastActivity.current >= duration) lock();
        else schedule();
      }
    };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        lock();
      }
    };

    schedule();
    window.addEventListener('pointerdown', activity, { passive: true });
    window.addEventListener('keydown', activity);
    window.addEventListener('touchstart', activity, { passive: true });
    window.addEventListener('wheel', activity, { passive: true });
    window.addEventListener('keydown', shortcut, true);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.clearTimeout(timer.id);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
      window.removeEventListener('touchstart', activity);
      window.removeEventListener('wheel', activity);
      window.removeEventListener('keydown', shortcut, true);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [autoLock, unlocked]);
}
