"use client";

import { ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { createElement, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Category, CategoryKind } from "@/domain/types";
import { categoryIcon } from "@/features/categories/appearance";
import { CATEGORY_KIND_LABELS } from "@/features/categories/category-form";
import { useLedger } from "@/features/ledger/use-ledger";
import { useQuickAdd } from "@/features/quick-add/store";
import { cn } from "@/lib/utils";

function CategoryItem({ category, count, sub }: { category: Category; count: number; sub?: boolean }) {
  const openCategory = useQuickAdd((s) => s.openCategory);
  return (
    <li>
      <button type="button" onClick={() => openCategory(category.id)}
        className={cn("flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-accent/60", sub && "pl-10")}>
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground"
          style={category.color ? { background: category.color, color: "white" } : undefined}>
          {createElement(categoryIcon(category.icon), { className: "size-4" })}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{category.name}</span>
        {category.archived_at && <Badge>Archived</Badge>}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count || ""}</span>
      </button>
    </li>
  );
}

/** Starter and custom income and spending categories: add, rename, group, archive. */
export default function CategoriesPage() {
  const ledger = useLedger();
  const openCategory = useQuickAdd((s) => s.openCategory);
  const [kind, setKind] = useState<CategoryKind>("expense");

  const usage = useMemo(() => {
    const m = new Map<string, number>();
    if (!ledger) return m;
    const live = new Set(ledger.entries.filter((e) => !e.deleted_at && e.status === "posted").map((e) => e.id));
    for (const p of ledger.postings) if (p.category_id && live.has(p.entry_id)) m.set(p.category_id, (m.get(p.category_id) ?? 0) + 1);
    return m;
  }, [ledger]);

  if (!ledger) return null;
  const list = ledger.categories.filter((c) => c.kind === kind && !c.deleted_at).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const tops = list.filter((c) => !c.parent_id || !list.some((p) => p.id === c.parent_id));
  const active = tops.filter((c) => !c.archived_at);
  const archived = tops.filter((c) => c.archived_at);
  const kids = (id: string) => list.filter((c) => c.parent_id === id);

  const render = (c: Category) => [
    <CategoryItem key={c.id} category={c} count={usage.get(c.id) ?? 0} />,
    ...kids(c.id).map((k) => <CategoryItem key={k.id} category={k} count={usage.get(k.id) ?? 0} sub />),
  ];

  return (
    <div className="flex flex-col gap-4">
      <Link href="/settings/" className="flex items-center gap-1 self-start text-sm font-medium text-muted-foreground">
        <ChevronLeft className="size-4" /> Settings
      </Link>
      <div className="flex items-center justify-between gap-3">
        <div role="tablist" aria-label="Kind" className="flex gap-2">
          {(["expense", "income"] as const).map((k) => (
            <button key={k} role="tab" type="button" aria-selected={kind === k} onClick={() => setKind(k)}
              className={cn("h-9 rounded-full border px-4 text-sm font-medium text-muted-foreground", kind === k && "border-primary bg-primary text-primary-foreground")}>
              {CATEGORY_KIND_LABELS[k]}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={() => openCategory(undefined, kind)}>
          <Plus /> New
        </Button>
      </div>
      <Card className="gap-1">
        <ul className="-mx-2 flex flex-col" data-testid="category-list">{active.flatMap(render)}</ul>
      </Card>
      {archived.length > 0 && (
        <Card className="gap-1">
          <h2 className="text-sm font-semibold text-muted-foreground">Archived</h2>
          <ul className="-mx-2 flex flex-col">{archived.flatMap(render)}</ul>
        </Card>
      )}
      <p className="text-center text-xs text-muted-foreground">The number is how many transactions use each category. Tap one to edit it.</p>
    </div>
  );
}
