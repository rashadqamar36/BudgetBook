"use client";

import { BellOff, BellRing, Loader2, Share, SquarePlus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { useAuth } from "@/features/auth/auth-provider";
import { useProfile } from "@/features/profile/use-profile";
import { deviceId, useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { currentSubscription, disablePush, enablePush, pushSupport, type PushSupport } from "./push";

const LEAD_DAYS = [0, 1, 2, 3, 5, 7, 14];

/** Reminder settings, and Web Push on this device. */
export function RemindersSection() {
  const { user } = useAuth();
  const { write } = useSync();
  const { profile } = useProfile();
  // shown only after sign-in, in the browser, so reading the browser here is safe
  const [support] = useState<PushSupport>(() => pushSupport());
  const [subscribed, setSubscribed] = useState<boolean | null>(support === "ready" ? null : false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (support !== "ready") return;
    currentSubscription().then((sub) => setSubscribed(!!sub)).catch(() => setSubscribed(false));
  }, [support]);

  const enabled = profile?.reminders_enabled ?? true;
  const lead = profile?.reminder_days_before ?? 2;

  async function save(data: Record<string, unknown>, message: string) {
    if (!user) return;
    try {
      await write({ entity: "profiles", op: "upsert", id: user.id, data });
      toast.success(message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    }
  }

  async function toggleDevice() {
    setBusy(true);
    try {
      if (subscribed) {
        await disablePush();
        setSubscribed(false);
        toast.success("Notifications turned off on this device");
      } else {
        await enablePush(deviceId());
        setSubscribed(true);
        toast.success("Notifications are on for this device");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change notifications.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="reminders-section">
      <CardHeader>
        <CardTitle>Reminders</CardTitle>
        <CardDescription>Bills and recurring payments before they are due, card payments, and budgets close to the limit.</CardDescription>
      </CardHeader>

      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label="Reminders" className="grid grid-cols-2 gap-2">
          {([true, false] as const).map((on) => (
            <button key={String(on)} type="button" role="radio" aria-checked={enabled === on} disabled={!profile}
              onClick={() => enabled !== on && void save({ reminders_enabled: on }, on ? "Reminders on" : "Reminders off")}
              className={cn("h-10 rounded-xl border text-sm font-medium text-muted-foreground", enabled === on && "border-primary bg-primary text-primary-foreground")}>
              {on ? "On" : "Off"}
            </button>
          ))}
        </div>

        {enabled && (
          <div className="grid gap-1.5">
            <label htmlFor="reminder-lead" className="text-sm font-medium">Remind me</label>
            <NativeSelect id="reminder-lead" value={String(lead)} disabled={!profile}
              onChange={(e) => void save({ reminder_days_before: Number(e.target.value) }, "Reminder time saved")}>
              {LEAD_DAYS.map((d) => (
                <option key={d} value={d}>{d === 0 ? "On the day" : d === 1 ? "1 day before" : `${d} days before`}</option>
              ))}
            </NativeSelect>
          </div>
        )}

        {enabled && (
          <div className="flex flex-col gap-2 rounded-2xl border p-4">
            <p className="text-sm font-medium">Notifications on this device</p>
            {support === "needs-home-screen" ? (
              <div className="flex flex-col gap-2 text-sm text-muted-foreground">
                <p>On iPhone, notifications work in the BudgetBook app on your Home Screen (iOS 16.4 or later):</p>
                <ol className="flex list-decimal flex-col gap-1 pl-5">
                  <li>Tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> in Safari.</li>
                  <li>Choose <SquarePlus className="inline size-4 align-text-bottom" aria-hidden /> Add to Home Screen.</li>
                  <li>Open BudgetBook from the Home Screen and come back here.</li>
                </ol>
              </div>
            ) : support === "unsupported" ? (
              <p className="text-sm text-muted-foreground">This browser cannot show notifications. Due bills still show on Overview and under Budgets, Recurring.</p>
            ) : support === "not-configured" ? (
              <p className="text-sm text-muted-foreground">Push notifications are not set up for this installation yet (see the deployment guide). Due bills still show in the app.</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  {subscribed ? "This device gets reminders." : "Turn on to get reminders here, even when the app is closed."}
                </p>
                <Button type="button" variant={subscribed ? "outline" : "default"} size="sm" className="self-start" disabled={busy || subscribed == null} onClick={() => void toggleDevice()}>
                  {busy ? <Loader2 className="animate-spin" /> : subscribed ? <BellOff /> : <BellRing />}
                  {subscribed ? "Turn off on this device" : "Turn on notifications"}
                </Button>
              </>
            )}
          </div>
        )}
        <p className="text-xs text-muted-foreground">Reminders never include account numbers. Each reminder is sent once.</p>
      </div>
    </Card>
  );
}
