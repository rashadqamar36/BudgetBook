import { create } from "zustand";

export type QuickAddType = "expense" | "income" | "transfer" | "card_purchase" | "card_payment";
export type SheetView = { kind: "entry"; type: QuickAddType } | { kind: "account" };

interface QuickAddState {
  view: SheetView | null;
  openEntry: (type?: QuickAddType) => void;
  openAccount: () => void;
  close: () => void;
}

/** Opens the Quick Add sheet from anywhere: the floating button, the sidebar, empty states. */
export const useQuickAdd = create<QuickAddState>((set) => ({
  view: null,
  openEntry: (type = "expense") => set({ view: { kind: "entry", type } }),
  openAccount: () => set({ view: { kind: "account" } }),
  close: () => set({ view: null }),
}));
