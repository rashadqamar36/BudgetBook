"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, type Grouping } from "@/domain/money";
import { useAuth } from "@/features/auth/auth-provider";
import { displayLogin } from "@/features/auth/validation";
import { useProfile } from "@/features/profile/use-profile";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";

const SAMPLE = 12_500_000;

/** Name and number format. Saved on the device first, then synced. */
export function ProfileSection() {
  const { user } = useAuth();
  const { write } = useSync();
  const { profile, moneyFormat } = useProfile();
  async function save(data: Record<string, unknown>, message: string) {
    if (!user) return;
    try {
      await write({ entity: "profiles", op: "upsert", id: user.id, data });
      toast.success(message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>{displayLogin(user?.email)}</CardDescription>
      </CardHeader>

      <NameForm
        key={profile?.display_name ?? ""}
        initial={profile?.display_name ?? ""}
        disabled={!profile}
        onSave={(value) => save({ display_name: value || null }, "Name saved")}
      />

      <div className="grid gap-2">
        <Label>Number format</Label>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {(["international", "lakh"] as Grouping[]).map((g) => {
            const active = moneyFormat.grouping === g;
            return (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!profile}
                onClick={() => void save({ money_format: { ...moneyFormat, grouping: g } }, "Number format saved")}
                className={cn(
                  "flex items-center justify-between rounded-xl border px-3.5 py-3 text-left text-sm tabular-nums transition-colors",
                  active ? "border-primary bg-primary/5" : "hover:bg-accent",
                )}
              >
                <span>{formatMoney(SAMPLE, { ...moneyFormat, grouping: g })}</span>
                {active && <Check className="size-4 text-primary" />}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Currency: {profile?.base_currency ?? "PKR"}. More currencies come in a later phase.</p>
      </div>
    </Card>
  );
}

/** Keyed by the saved name, so it resets when a sync brings a newer name. */
function NameForm({ initial, disabled, onSave }: { initial: string; disabled: boolean; onSave: (value: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name.trim().slice(0, 80));
      }}
    >
      <div className="grid flex-1 gap-2">
        <Label htmlFor="display-name">Your name</Label>
        <Input id="display-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="How should we greet you?" />
      </div>
      <Button type="submit" variant="secondary" disabled={disabled || name === initial}>
        Save
      </Button>
    </form>
  );
}
