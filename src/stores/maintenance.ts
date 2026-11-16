import { create } from 'zustand';
import { post } from '../services/api';

interface Remaining {
  purge: number;
  repair: number;
  relocate: number;
}

interface MaintenanceState {
  remaining: Remaining;
  running: boolean;
  /** Runs rounds until deletions and relocations have finished on storage. */
  kick: () => Promise<void>;
  start: () => () => void;
}

const IDLE_MS = 120_000;
const ROUND_GAP_MS = 1200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Background storage work (permanent deletes, moving data, repairing copies) is
 * done in small server-side rounds. The app drives those rounds while it's open,
 * so deletions finish promptly even where no scheduled job runs.
 */
export const useMaintenance = create<MaintenanceState>()((set, get) => ({
  remaining: { purge: 0, repair: 0, relocate: 0 },
  running: false,

  kick: async () => {
    if (get().running) return;
    set({ running: true });
    try {
      for (let i = 0; i < 60; i++) {
        const r = await post<{ remaining: Remaining }>('/items/maintenance/tick');
        set({ remaining: r.remaining });
        // Only deletions are worth looping for; relocation runs on the server's hourly schedule.
        if (!r.remaining.purge) break;
        await sleep(ROUND_GAP_MS);
      }
    } catch {
      /* offline; the next tick retries */
    } finally {
      set({ running: false });
    }
  },

  start: () => {
    void get().kick();
    const t = window.setInterval(() => void get().kick(), IDLE_MS);
    return () => window.clearInterval(t);
  },
}));
