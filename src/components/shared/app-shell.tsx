"use client";

import { ArrowLeftRight, BarChart3, Home, PiggyBank, Settings, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppLogo } from "./app-logo";
import { SyncBadge } from "./sync-badge";
import { QuickAddButton, QuickAddSheet } from "@/features/quick-add/quick-add-sheet";
import { RecurringRunner } from "@/features/recurring/use-recurring-runner";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown in the phone's bottom bar (five fit); the others are reached from the header */
  mobile?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard/", label: "Home", icon: Home },
  { href: "/accounts/", label: "Accounts", icon: Wallet },
  { href: "/transactions/", label: "Activity", icon: ArrowLeftRight },
  { href: "/budgets/", label: "Budgets", icon: PiggyBank },
  { href: "/reports/", label: "Reports", icon: BarChart3, mobile: false },
  { href: "/settings/", label: "Settings", icon: Settings },
];

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href) || pathname + "/" === href;
}

/** Sidebar on desktop, bottom navigation on phones, safe areas respected on iPhone. */
export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-8 border-r bg-card/60 px-4 py-6 backdrop-blur md:flex">
        <Link href="/dashboard/" className="px-2"><AppLogo /></Link>
        <QuickAddButton variant="sidebar" />
        <nav aria-label="Main" className="flex flex-col gap-1">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                  active && "bg-accent text-accent-foreground",
                )}
              >
                <Icon className="size-5" /> {label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto px-2"><SyncBadge /></div>
      </aside>

      <div className="pl-safe pr-safe flex min-h-dvh min-w-0 flex-col">
        {/* Header */}
        <header className="pt-safe sticky top-0 z-20 border-b bg-background/80 backdrop-blur-xl">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4 md:h-16 md:px-8">
            <h1 className="truncate text-lg font-semibold tracking-tight md:text-xl">{title}</h1>
            <div className="flex items-center gap-1 md:hidden">
              {!isActive(pathname, "/reports/") && (
                <Link href="/reports/" aria-label="Reports" className="grid size-10 place-items-center rounded-xl text-muted-foreground hover:bg-accent">
                  <BarChart3 className="size-5" />
                </Link>
              )}
              <SyncBadge />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 pb-28 md:px-8 md:pb-10">{children}</main>

        <QuickAddButton variant="fab" />
        <QuickAddSheet />
        <RecurringRunner />

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Main"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur-xl md:hidden"
        >
          <ul className="pl-safe pr-safe grid grid-cols-5">
            {NAV_ITEMS.filter((n) => n.mobile !== false).map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground",
                      active && "text-primary",
                    )}
                  >
                    <Icon className="size-6" strokeWidth={active ? 2.3 : 1.8} />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}
