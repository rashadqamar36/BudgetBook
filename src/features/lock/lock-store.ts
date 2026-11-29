import { create } from "zustand";

/**
 * Whether the app is locked right now. It starts locked on every page load; the
 * gate unlocks straight away when no PIN is set. Kept in memory only.
 */
export const useLockState = create<{ locked: boolean; lock: () => void; unlock: () => void }>((set) => ({
  locked: true,
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false }),
}));
