"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { CloudOff, LayoutDashboard, ShieldCheck, Smartphone } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/features/auth/auth-provider";
import { useProfile } from "@/features/profile/use-profile";
import { useSync } from "@/features/sync/sync-provider";

function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { db } = useSync();
  const { profile } = useProfile();
  const accountCount = useLiveQuery(
    async () => (db ? db.accounts.filter((a) => !a.deleted_at && !a.is_system).count() : 0),
    [db],
  );
  const name = profile?.display_name || user?.email?.split("@")[0];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-sm text-muted-foreground">{greeting()}</p>
        <h2 className="text-2xl font-semibold tracking-tight">{name}</h2>
      </div>

      <EmptyState icon={LayoutDashboard} title="Your dashboard arrives in Phase 3">
        Net worth, income and expense charts, budgets and upcoming bills will appear here, calculated from your own
        transactions. {accountCount ? `You have ${accountCount} account${accountCount === 1 ? "" : "s"} so far.` : "No accounts yet."}
      </EmptyState>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CloudOff className="mb-2 size-5 text-primary" />
            <CardTitle>Works offline</CardTitle>
            <CardDescription>Everything you enter is saved on this device first and syncs when you&apos;re back online.</CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <ShieldCheck className="mb-2 size-5 text-primary" />
            <CardTitle>Private by design</CardTitle>
            <CardDescription>Only you can read your data. Full account and card numbers are never stored.</CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <Smartphone className="mb-2 size-5 text-primary" />
            <CardTitle>Add to Home Screen</CardTitle>
            <CardDescription>In Safari, tap Share, then Add to Home Screen, to use it like an app.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    </div>
  );
}
