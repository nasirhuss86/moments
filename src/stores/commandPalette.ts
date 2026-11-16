import { create } from 'zustand';

/** Palette and shortcut-help visibility, shared by the palette, the shortcuts and any button that opens them. */
export const useCommandPalette = create<{ open: boolean; help: boolean; setOpen: (open: boolean) => void; setHelp: (help: boolean) => void }>()((set) => ({
  open: false,
  help: false,
  setOpen: (open) => set({ open }),
  setHelp: (help) => set({ help }),
}));
