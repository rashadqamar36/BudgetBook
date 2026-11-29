"use client";

import { usePathname } from "next/navigation";
import { AppShell, NAV_ITEMS } from "@/components/shared/app-shell";
import { AuthGate } from "@/features/auth/auth-gate";
import { LockGate } from "@/features/lock/lock-gate";

const TITLES: Record<string, string> = {
  "/dashboard/": "Overview",
  "/accounts/": "Accounts",
  "/transactions/": "Activity",
  "/budgets/": "Budgets",
  "/settings/": "Settings",
  "/settings/categories/": "Categories",
  "/settings/import/": "Import",
  "/reports/": "Reports",
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const key = pathname.endsWith("/") ? pathname : `${pathname}/`;
  const title = TITLES[key] ?? NAV_ITEMS.find((n) => key.startsWith(n.href))?.label ?? "";
  return (
    <AuthGate>
      <LockGate>
        <AppShell title={title}>{children}</AppShell>
      </LockGate>
    </AuthGate>
  );
}
