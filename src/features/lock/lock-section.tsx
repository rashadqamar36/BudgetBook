"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { Fingerprint, Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSync } from "@/features/sync/sync-provider";
import { useLockState } from "./lock-store";
import { createPasskey, passkeyAvailable } from "./passkey";
import { hashPin, LOCK_AFTER_CHOICES, LOCK_META_KEY, pinProblem, verifyPin, type LockSettings } from "./pin";

type Stored = LockSettings & { length?: number };

const AFTER_LABEL: Record<number, string> = { 0: "Every time I leave the app", 1: "After 1 minute", 5: "After 5 minutes", 15: "After 15 minutes" };

function PinFields({ label, onDone, busy, submit }: { label: string; busy: boolean; submit: string; onDone: (pin: string) => void }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = pinProblem(pin);
        if (problem) return setError(problem);
        if (pin !== again) return setError("The two PINs are different.");
        setError(null);
        onDone(pin);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="lock-pin">{label}</Label>
        <Input id="lock-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="lock-pin-again">Enter it again</Label>
        <Input id="lock-pin-again" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ""))} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy} className="justify-self-start">{busy && <Loader2 className="animate-spin" />} {submit}</Button>
    </form>
  );
}

/**
 * Optional PIN lock for this device, with Face ID / Touch ID where the browser
 * supports it. The PIN stays on this device; each device has its own.
 */
export function LockSection() {
  const { db } = useSync();
  const settings = useLiveQuery(async () => (db ? db.getMeta<Stored | null>(LOCK_META_KEY, null) : null), [db]);
  const lockNow = useLockState((s) => s.lock);
  const [mode, setMode] = useState<"idle" | "set" | "change" | "off">("idle");
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState("");
  const [canBio, setCanBio] = useState(false);

  useEffect(() => {
    let live = true;
    void passkeyAvailable().then((ok) => live && setCanBio(ok));
    return () => {
      live = false;
    };
  }, []);

  if (!db || settings === undefined) return null;
  const save = (s: Stored | null) => db.setMeta(LOCK_META_KEY, s);

  async function setPin(pin: string) {
    setBusy(true);
    try {
      const hashed = await hashPin(pin);
      await save({ ...hashed, length: pin.length, lockAfterMinutes: settings?.lockAfterMinutes ?? 1, failedAttempts: 0, passkeyId: settings?.passkeyId ?? null, requirePassword: false });
      toast.success(settings ? "PIN changed" : "App lock is on");
      setMode("idle");
    } finally {
      setBusy(false);
    }
  }

  async function checkCurrent(): Promise<boolean> {
    if (!settings) return false;
    if (await verifyPin(current, settings)) return true;
    toast.error("That is not your current PIN.");
    return false;
  }

  async function biometric(on: boolean) {
    if (!settings) return;
    try {
      await save({ ...settings, passkeyId: on ? await createPasskey() : null });
      toast.success(on ? "Face ID / Touch ID can unlock the app" : "Face ID / Touch ID turned off");
    } catch {
      toast.error("Face ID / Touch ID was not set up.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Lock className="size-5" /> App lock</CardTitle>
        <CardDescription>
          {settings
            ? "BudgetBook asks for your PIN on this device. After 5 wrong tries, you need to sign in again with your username and account PIN."
            : "Ask for a PIN when BudgetBook opens on this device. The PIN stays on this device and is never sent anywhere."}
        </CardDescription>
      </CardHeader>

      {!settings && mode !== "set" && <Button variant="outline" className="self-start" onClick={() => setMode("set")}>Set a PIN</Button>}
      {!settings && mode === "set" && <PinFields label="New PIN (4 to 6 digits)" submit="Turn on app lock" busy={busy} onDone={(p) => void setPin(p)} />}

      {settings && (
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="lock-after">Lock</Label>
            <select
              id="lock-after"
              className="h-10 rounded-xl border bg-card px-3 text-sm"
              value={settings.lockAfterMinutes}
              onChange={(e) => void save({ ...settings, lockAfterMinutes: Number(e.target.value) })}
            >
              {LOCK_AFTER_CHOICES.map((m) => <option key={m} value={m}>{AFTER_LABEL[m]}</option>)}
            </select>
          </div>
          {canBio && (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2"><Fingerprint className="size-4" /> Unlock with Face ID or Touch ID</span>
              <input type="checkbox" className="size-5 accent-primary" checked={!!settings.passkeyId} onChange={(e) => void biometric(e.target.checked)} aria-label="Unlock with Face ID or Touch ID" />
            </label>
          )}

          {mode === "idle" && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={lockNow}>Lock now</Button>
              <Button variant="outline" onClick={() => setMode("change")}>Change PIN</Button>
              <Button variant="ghost" onClick={() => setMode("off")}>Turn off</Button>
            </div>
          )}
          {(mode === "change" || mode === "off") && (
            <div className="grid gap-2">
              <Label htmlFor="lock-current">Current PIN</Label>
              <Input id="lock-current" type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} value={current} onChange={(e) => setCurrent(e.target.value.replace(/\D/g, ""))} />
            </div>
          )}
          {mode === "change" && (
            <PinFields label="New PIN" submit="Change PIN" busy={busy} onDone={(p) => void (async () => { if (await checkCurrent()) { setCurrent(""); await setPin(p); } })()} />
          )}
          {mode === "off" && (
            <div className="flex gap-2">
              <Button variant="destructive" onClick={() => void (async () => { if (await checkCurrent()) { await save(null); setCurrent(""); setMode("idle"); toast.success("App lock is off"); } })()}>Turn off app lock</Button>
              <Button variant="ghost" onClick={() => { setCurrent(""); setMode("idle"); }}>Cancel</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
