import { create } from "zustand";

export type QuickAddType = "expense" | "income" | "transfer" | "card_purchase" | "card_payment";

export interface EntryPreset {
  fromAccountId?: string;
  toAccountId?: string;
  cardAccountId?: string;
  /** Minor units */
  amount?: number;
}

/** One date of a recurring rule, recorded from the form (amounts like electricity change each month). */
export interface Occurrence {
  ruleId: string;
  date: string;
}

export type SheetView =
  /** editId: edit that saved entry; copyOf: start a new entry from one (duplicate) */
  | { kind: "entry"; type: QuickAddType; preset?: EntryPreset; editId?: string; copyOf?: string; occurrence?: Occurrence }
  | { kind: "details"; entryId: string }
  /** budgetMonth: opened from the budget form; after saving, go back to it with the new category picked. */
  | { kind: "category"; categoryId?: string; kindHint?: "income" | "expense"; budgetMonth?: string }
  | { kind: "account"; accountId?: string }
  | { kind: "adjust"; accountId: string }
  | { kind: "rule"; ruleId?: string }
  | { kind: "budget"; month: string; budgetId?: string; categoryId?: string };

interface QuickAddState {
  view: SheetView | null;
  /** Bumps on every open, so a form opened again with a new preset starts fresh. */
  openCount: number;
  openEntry: (type?: QuickAddType, preset?: EntryPreset) => void;
  /** Switch type inside an open sheet, keeping what was typed. */
  switchType: (type: QuickAddType) => void;
  /** Edit a saved entry in the Quick Add form. */
  editEntry: (entryId: string, type: QuickAddType) => void;
  /** A new entry with the same details as a saved one, dated today. */
  duplicateEntry: (entryId: string, type: QuickAddType) => void;
  openDetails: (entryId: string) => void;
  openCategory: (categoryId?: string, kindHint?: "income" | "expense") => void;
  openAccount: (accountId?: string) => void;
  openAdjust: (accountId: string) => void;
  /** Record one occurrence of a recurring rule in the transaction form, prefilled from the rule. */
  recordOccurrence: (occurrence: Occurrence, type: QuickAddType) => void;
  openRule: (ruleId?: string) => void;
  openBudget: (month: string, budgetId?: string, categoryId?: string) => void;
  /** New spending category from the budget form, then back to that form with it chosen. */
  newCategoryForBudget: (month: string) => void;
  close: () => void;
}

/** Opens the Quick Add sheet from anywhere: the floating button, the sidebar, account pages. */
export const useQuickAdd = create<QuickAddState>((set) => ({
  view: null,
  openCount: 0,
  openEntry: (type = "expense", preset) => set((s) => ({ view: { kind: "entry", type, preset }, openCount: s.openCount + 1 })),
  switchType: (type) => set((s) => ({ view: s.view?.kind === "entry" ? { ...s.view, type } : { kind: "entry", type } })),
  editEntry: (entryId, type) => set((s) => ({ view: { kind: "entry", type, editId: entryId }, openCount: s.openCount + 1 })),
  duplicateEntry: (entryId, type) => set((s) => ({ view: { kind: "entry", type, copyOf: entryId }, openCount: s.openCount + 1 })),
  openDetails: (entryId) => set((s) => ({ view: { kind: "details", entryId }, openCount: s.openCount + 1 })),
  openCategory: (categoryId, kindHint) => set((s) => ({ view: { kind: "category", categoryId, kindHint }, openCount: s.openCount + 1 })),
  openAccount: (accountId) => set((s) => ({ view: { kind: "account", accountId }, openCount: s.openCount + 1 })),
  openAdjust: (accountId) => set((s) => ({ view: { kind: "adjust", accountId }, openCount: s.openCount + 1 })),
  recordOccurrence: (occurrence, type) => set((s) => ({ view: { kind: "entry", type, occurrence }, openCount: s.openCount + 1 })),
  openRule: (ruleId) => set((s) => ({ view: { kind: "rule", ruleId }, openCount: s.openCount + 1 })),
  openBudget: (month, budgetId, categoryId) => set((s) => ({ view: { kind: "budget", month, budgetId, categoryId }, openCount: s.openCount + 1 })),
  newCategoryForBudget: (month) => set((s) => ({ view: { kind: "category", kindHint: "expense", budgetMonth: month }, openCount: s.openCount + 1 })),
  close: () => set({ view: null }),
}));
