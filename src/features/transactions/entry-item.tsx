"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CloudUpload, Paperclip } from "lucide-react";
import { daysBetween, formatDay, type IsoDate } from "@/domain/periods";
import type { EntrySummary } from "@/domain/reports";
import { CategoryAvatar } from "@/features/categories/category-avatar";
import { useQuickAdd } from "@/features/quick-add/store";
import { cn } from "@/lib/utils";

const DIRECTION_ICON = { in: ArrowDownLeft, out: ArrowUpRight, move: ArrowLeftRight } as const;

export function dayHeading(date: IsoDate, today: IsoDate): string {
  const d = daysBetween(date, today);
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d === -1) return "Tomorrow";
  return formatDay(date, "long");
}

/** Group a newest-first list by day, keeping the order. */
export function groupByDay<T extends { date: IsoDate }>(items: T[]): { date: IsoDate; items: T[] }[] {
  const groups: { date: IsoDate; items: T[] }[] = [];
  for (const item of items) {
    const g = groups[groups.length - 1];
    if (g && g.date === item.date) g.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }
  return groups;
}

/** One transaction in a list. Tapping it opens the details, with edit, duplicate and delete. */
export function EntryItem({ entry, money, receipts = 0 }: { entry: EntrySummary; money: (minor: number) => string; receipts?: number }) {
  const openDetails = useQuickAdd((s) => s.openDetails);
  const Icon = DIRECTION_ICON[entry.direction];
  return (
    <li>
      <button
        type="button"
        onClick={() => openDetails(entry.id)}
        className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-secondary/70 active:bg-secondary"
      >
        <CategoryAvatar category={entry.direction === "move" ? null : entry.category} fallbackIcon={Icon} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            <span className="truncate text-[15px] font-semibold">{entry.title}</span>
            {receipts > 0 && <Paperclip className="size-3 shrink-0 text-muted-foreground" aria-label="Has a receipt" />}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{entry.detail}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn("block text-[15px] font-semibold tabular-nums", entry.direction === "in" && "text-success", entry.direction === "out" && "text-foreground")}>
            {entry.direction === "in" ? "+" : entry.direction === "out" ? "−" : ""}
            {money(entry.amount)}
          </span>
          {entry.pending && (
            <span className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
              <CloudUpload className="size-3" /> Not synced
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
