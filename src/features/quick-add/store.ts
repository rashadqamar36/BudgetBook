import { create } from "zustand";

export type QuickAddType = "expense" | "income" | "transfer" | "card_purchase" | "card_payment";

export interface EntryPreset {
  fromAccountId?: string;
  toAccountId?: string;
  cardAccountId?: string;
  /** Minor units */
  amount?: number;
}

export type SheetView =
  | { kind: "entry"; type: QuickAddType; preset?: EntryPreset }
  | { kind: "account"; accountId?: string }
  | { kind: "adjust"; accountId: string };

interface QuickAddState {
  view: SheetView | null;
  /** Bumps on every open, so a form opened again with a new preset starts fresh. */
  openCount: number;
  openEntry: (type?: QuickAddType, preset?: EntryPreset) => void;
  /** Switch type inside an open sheet, keeping what was typed. */
  switchType: (type: QuickAddType) => void;
  openAccount: (accountId?: string) => void;
  openAdjust: (accountId: string) => void;
  close: () => void;
}

/** Opens the Quick Add sheet from anywhere: the floating button, the sidebar, account pages. */
export const useQuickAdd = create<QuickAddState>((set) => ({
  view: null,
  openCount: 0,
  openEntry: (type = "expense", preset) => set((s) => ({ view: { kind: "entry", type, preset }, openCount: s.openCount + 1 })),
  switchType: (type) => set((s) => ({ view: s.view?.kind === "entry" ? { ...s.view, type } : { kind: "entry", type } })),
  openAccount: (accountId) => set((s) => ({ view: { kind: "account", accountId }, openCount: s.openCount + 1 })),
  openAdjust: (accountId) => set((s) => ({ view: { kind: "adjust", accountId }, openCount: s.openCount + 1 })),
  close: () => set({ view: null }),
}));
