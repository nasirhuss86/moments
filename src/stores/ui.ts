import { create } from 'zustand';
import type { LibraryFile, Photo } from '../types';

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}

interface UiState {
  selection: Set<string>;
  /** True once the user has entered select mode (even with 0 items, e.g. via "Select"). */
  selecting: boolean;
  toggleSelect: (id: string) => void;
  setSelection: (ids: string[]) => void;
  startSelecting: () => void;
  clearSelection: () => void;

  /** Photo ids the open viewer can step through. */
  viewerList: string[];
  setViewerList: (ids: string[]) => void;
  /** Photos that aren't in the user's own library (shared albums, public links). */
  viewerSource: Photo[];
  setViewerSource: (photos: Photo[]) => void;
  /** Album the viewer was opened from (enables per-photo comments). */
  viewerAlbumId: string | null;
  setViewerAlbumId: (id: string | null) => void;

  /** What the share sheet is creating a link for. */
  shareTarget: { type: 'items'; ids: string[] } | { type: 'album'; albumId: string } | null;
  openShare: (t: NonNullable<UiState['shareTarget']>) => void;
  closeShare: () => void;

  /** Library file preview (any file type). */
  filePreview: { files: LibraryFile[]; index: number } | null;
  openFilePreview: (files: LibraryFile[], index: number) => void;
  closeFilePreview: () => void;

  slideshow: { photos: Photo[]; start: number; title?: string } | null;
  startSlideshow: (photos: Photo[], start?: number, title?: string) => void;
  stopSlideshow: () => void;

  addSheetOpen: boolean;
  setAddSheetOpen: (open: boolean) => void;

  /** Photo ids waiting to be filed into an album via the album picker. */
  albumPickerFor: string[] | null;
  openAlbumPicker: (ids: string[]) => void;
  closeAlbumPicker: () => void;

  toasts: Toast[];
  toast: (message: string, action?: Toast['action']) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 0;

export const useUi = create<UiState>()((set, get) => ({
  selection: new Set(),
  selecting: false,
  toggleSelect: (id) => {
    const next = new Set(get().selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set({ selection: next, selecting: true });
  },
  setSelection: (ids) => set({ selection: new Set(ids), selecting: true }),
  startSelecting: () => set({ selecting: true }),
  clearSelection: () => set({ selection: new Set(), selecting: false }),

  viewerList: [],
  setViewerList: (viewerList) => set({ viewerList }),
  viewerSource: [],
  setViewerSource: (viewerSource) => set({ viewerSource }),
  viewerAlbumId: null,
  setViewerAlbumId: (viewerAlbumId) => set({ viewerAlbumId }),

  shareTarget: null,
  openShare: (shareTarget) => set({ shareTarget }),
  closeShare: () => set({ shareTarget: null }),

  filePreview: null,
  openFilePreview: (files, index) => set({ filePreview: { files, index } }),
  closeFilePreview: () => set({ filePreview: null }),

  slideshow: null,
  startSlideshow: (photos, start = 0, title) => photos.length && set({ slideshow: { photos, start, title } }),
  stopSlideshow: () => set({ slideshow: null }),

  addSheetOpen: false,
  setAddSheetOpen: (addSheetOpen) => set({ addSheetOpen }),

  albumPickerFor: null,
  openAlbumPicker: (ids) => set({ albumPickerFor: ids }),
  closeAlbumPicker: () => set({ albumPickerFor: null }),

  toasts: [],
  toast: (message, action) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, action }] }));
    setTimeout(() => get().dismissToast(id), action ? 6000 : 3200);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
