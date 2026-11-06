import { create } from 'zustand';
import { get } from '../services/api';

export interface ProcessingEntry {
  id: string;
  /** Chunks uploaded for this item. */
  total: number;
  /** Chunks storage is already serving. */
  confirmed: number;
  /** When the first chunk was stored (ms). */
  since: number;
}

interface ProcessingState {
  items: Record<string, ProcessingEntry>;
  /** Items that became available since the user last looked. */
  finishedRecently: number;
  poll: () => Promise<void>;
  track: (id: string, total: number) => void;
  start: () => void;
  stop: () => void;
}

const POLL_MS = 8000;
let timer: number | undefined;

/**
 * New files take a minute or two to become downloadable after upload.
 * Polling /items/processing lets the server re-check them, and tells us which are ready.
 */
export const useProcessing = create<ProcessingState>()((set, get_) => {
  const schedule = () => {
    window.clearTimeout(timer);
    if (Object.keys(get_().items).length) timer = window.setTimeout(() => void get_().poll(), POLL_MS);
  };

  return {
    items: {},
    finishedRecently: 0,

    poll: async () => {
      try {
        const res = await get<{ items: ProcessingEntry[] }>('/items/processing');
        const next = Object.fromEntries(res.items.map((i) => [i.id, i]));
        const done = Object.keys(get_().items).filter((id) => !next[id]).length;
        set((s) => ({ items: next, finishedRecently: s.finishedRecently + done }));
      } catch {
        /* offline or signed out; try again later */
      }
      schedule();
    },

    track: (id, total) => {
      set((s) => ({ items: { ...s.items, [id]: s.items[id] ?? { id, total, confirmed: 0, since: Date.now() } } }));
      if (timer === undefined) schedule();
    },

    start: () => void get_().poll(),

    stop: () => {
      window.clearTimeout(timer);
      timer = undefined;
      set({ items: {}, finishedRecently: 0 });
    },
  };
});

export const useIsProcessing = (id: string) => useProcessing((s) => Boolean(s.items[id]));
