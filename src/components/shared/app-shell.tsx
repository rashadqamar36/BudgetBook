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

/** Sidebar on desktop, a floating tab bar on phones, iOS-style large titles, safe areas respected on iPhone. */
export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[264px_minmax(0,1fr)]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-8 bg-card px-4 py-6 shadow-[var(--shadow-card)] md:flex dark:border-r">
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
                  "flex h-11 items-center gap-3 rounded-full px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground",
                  active && "bg-accent font-semibold text-accent-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                <Icon className="size-5" strokeWidth={active ? 2.3 : 1.9} /> {label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto px-2"><SyncBadge /></div>
      </aside>

      <div className="pl-safe pr-safe flex min-h-dvh min-w-0 flex-col">
        {/* Phone toolbar: actions only, the large title sits below it */}
        <header className="pt-safe sticky top-0 z-20 bg-background/80 backdrop-blur-xl backdrop-saturate-150 md:hidden">
          <div className="mx-auto flex h-12 w-full max-w-5xl items-center justify-between gap-3 px-4">
            <AppLogo showName={false} className="[&>span]:size-8" />
            <div className="flex items-center gap-1">
              {!isActive(pathname, "/reports/") && (
                <Link href="/reports/" aria-label="Reports" className="grid size-9 place-items-center rounded-full bg-card text-foreground shadow-[var(--shadow-card)]">
                  <BarChart3 className="size-[18px]" />
                </Link>
              )}
              <SyncBadge />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-2 pb-40 md:px-8 md:pt-10 md:pb-12">
          {title && <h1 className="mb-5 truncate text-[2rem] leading-tight font-bold tracking-tight md:text-[2.25rem]">{title}</h1>}
          {children}
        </main>

        <QuickAddButton variant="fab" />
        <QuickAddSheet />
        <RecurringRunner />

        {/* Phone tab bar: a floating pill above the home indicator */}
        <nav
          aria-label="Main"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden"
        >
          <ul className="pointer-events-auto mx-auto grid h-16 max-w-md grid-cols-5 rounded-full bg-nav p-1.5 text-nav-foreground shadow-2xl shadow-black/25 backdrop-blur-xl ring-1 ring-white/10">
            {NAV_ITEMS.filter((n) => n.mobile !== false).map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href} className="min-w-0">
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-full flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium text-nav-foreground/60 transition-colors",
                      active && "bg-white/15 text-nav-foreground",
                    )}
                  >
                    <Icon className="size-[22px]" strokeWidth={active ? 2.3 : 1.8} />
                    <span className="max-w-full truncate px-1">{label}</span>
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
