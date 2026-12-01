"use client";

import { KeyRound, LogOut } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { deleteUserDatabase } from "@/data/local/db";
import { supabase } from "@/data/remote/supabase";
import { useAuth } from "@/features/auth/auth-provider";
import { useSync, useSyncStatus } from "@/features/sync/sync-provider";

export function AccountSection() {
  const { user } = useAuth();
  const { syncNow } = useSync();
  const { pending, rejected } = useSyncStatus();
  const [confirming, setConfirming] = useState(false);
  const unsynced = pending + rejected;

  async function signOut() {
    if (!user) return;
    if (unsynced > 0 && !confirming) {
      await syncNow();
      setConfirming(true);
      return;
    }
    await supabase().auth.signOut({ scope: "local" });
    await deleteUserDatabase(user.id);
    window.location.replace("/sign-in/");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
        <CardDescription>Signing out removes your data from this device. It stays safe in your cloud account.</CardDescription>
      </CardHeader>
      {confirming && unsynced > 0 && (
        <p role="alert" className="rounded-xl bg-warning/15 px-3 py-2.5 text-sm">
          {unsynced} change{unsynced === 1 ? " has" : "s have"} not reached the cloud yet. Signing out now will lose{" "}
          {unsynced === 1 ? "it" : "them"}. Connect to the internet and wait for &ldquo;Synced&rdquo;, or sign out anyway.
        </p>
      )}
      <Button variant="outline" asChild>
        <Link href="/update-password/"><KeyRound /> Change PIN</Link>
      </Button>
      <Button variant={confirming ? "destructive" : "outline"} onClick={() => void signOut()}>
        <LogOut /> {confirming ? "Sign out anyway" : "Sign out"}
      </Button>
    </Card>
  );
}
