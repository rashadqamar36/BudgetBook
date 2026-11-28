"use client";

import { AlertTriangle, CheckCircle2, CloudOff, KeyRound, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { useSyncStatus } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";

/** Always-visible sync state. Never shows green while anything is waiting to sync. */
export function SyncBadge({ className }: { className?: string }) {
  const { state, pending, rejected, conflicts } = useSyncStatus();

  let content: React.ReactNode;
  let variant: "default" | "success" | "warning" | "destructive" | "primary" = "default";

  if (state === "auth_required") {
    variant = "warning";
    content = (<><KeyRound /> Sign in again</>);
  } else if (rejected > 0 || conflicts > 0 || state === "needs_attention") {
    variant = "warning";
    content = (<><AlertTriangle /> Needs attention</>);
  } else if (state === "syncing") {
    variant = "primary";
    content = (<><Loader2 className="animate-spin" /> Syncing</>);
  } else if (state === "offline") {
    content = (<><CloudOff /> Offline{pending > 0 ? `, ${pending} pending` : ""}</>);
  } else if (state === "error") {
    variant = "destructive";
    content = (<><RefreshCw /> Sync failed, will retry</>);
  } else if (pending > 0) {
    variant = "primary";
    content = (<><RefreshCw /> {pending} pending</>);
  } else {
    variant = "success";
    content = (<><CheckCircle2 /> Synced</>);
  }

  return (
    <Link href="/settings/#sync" aria-label="Sync status" className={cn("rounded-full", className)}>
      <Badge variant={variant} aria-live="polite">{content}</Badge>
    </Link>
  );
}
