"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { PKR_FORMAT, type MoneyFormat } from "@/domain/money";
import type { Profile } from "@/domain/types";
import { useAuth } from "@/features/auth/auth-provider";
import { useSync } from "@/features/sync/sync-provider";

/** The signed-in person's profile, read live from the device database. */
export function useProfile(): { profile: (Profile & { _pending?: 0 | 1 }) | undefined; moneyFormat: MoneyFormat } {
  const { db } = useSync();
  const { user } = useAuth();
  const profile = useLiveQuery(
    async () => (db && user ? db.profiles.get(user.id) : undefined),
    [db, user?.id],
  );
  return { profile, moneyFormat: { ...PKR_FORMAT, ...(profile?.money_format ?? {}) } };
}
