"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { Delete, Fingerprint, Loader2, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppLogo } from "@/components/shared/app-logo";
import { SplashScreen } from "@/components/shared/splash-screen";
import { Button } from "@/components/ui/button";
import type { BudgetBookDB } from "@/data/local/db";
import { supabase } from "@/data/remote/supabase";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { useLockState } from "./lock-store";
import { unlockWithPasskey } from "./passkey";
import { LOCK_META_KEY, MAX_ATTEMPTS, shouldLock, verifyPin, type LockSettings } from "./pin";

/** Leave the app and ask for the username and account PIN. Unsynced changes stay on the device. */
async function requirePassword(db: BudgetBookDB, settings: LockSettings) {
  await db.setMeta(LOCK_META_KEY, { ...settings, requirePassword: true, failedAttempts: 0 });
  await supabase().auth.signOut({ scope: "local" }).catch(() => {});
  window.location.replace("/sign-in/?locked=1");
}

function LockScreen({ db, settings }: { db: BudgetBookDB; settings: LockSettings & { length?: number } }) {
  const unlock = useLockState((s) => s.unlock);
  const [pin, setPin] = useState("");
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const left = MAX_ATTEMPTS - settings.failedAttempts;

  async function tryPin(value: string) {
    if (checking || value.length < 4) return;
    setChecking(true);
    try {
      if (await verifyPin(value, settings)) {
        if (settings.failedAttempts) await db.setMeta(LOCK_META_KEY, { ...settings, failedAttempts: 0 });
        unlock();
        return;
      }
      const failed = settings.failedAttempts + 1;
      setPin("");
      if (failed >= MAX_ATTEMPTS) {
        await requirePassword(db, settings);
        return;
      }
      await db.setMeta(LOCK_META_KEY, { ...settings, failedAttempts: failed });
      const remaining = MAX_ATTEMPTS - failed;
      setMessage(`Wrong PIN. ${remaining} ${remaining === 1 ? "try" : "tries"} left before you need to sign in again.`);
    } finally {
      setChecking(false);
    }
  }

  async function biometric() {
    if (!settings.passkeyId) return;
    try {
      if (await unlockWithPasskey(settings.passkeyId)) {
        if (settings.failedAttempts) await db.setMeta(LOCK_META_KEY, { ...settings, failedAttempts: 0 });
        unlock();
      }
    } catch {
      setMessage("Face ID / Touch ID did not work. Enter your PIN.");
    }
  }

  const press = (d: string) => {
    if (checking) return;
    const next = (pin + d).slice(0, 6);
    setPin(next);
    setMessage(null);
    if (settings.length && next.length === settings.length) void tryPin(next);
  };

  return (
    <div className="pt-safe pb-safe flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-6" data-testid="lock-screen">
      <AppLogo />
      <div className="flex flex-col items-center gap-2 text-center">
        <Lock className="size-6 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Enter your PIN</h1>
        <p role="status" aria-live="polite" className={cn("min-h-10 max-w-xs text-sm text-muted-foreground", message && "text-destructive")}>
          {message ?? (left < MAX_ATTEMPTS ? `${left} ${left === 1 ? "try" : "tries"} left before you need to sign in again.` : "BudgetBook is locked on this device.")}
        </p>
      </div>
      <form
        className="flex w-full max-w-xs flex-col items-center gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void tryPin(pin);
        }}
      >
        <input
          aria-label="PIN"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, 6);
            setPin(v);
            setMessage(null);
            if (settings.length && v.length === settings.length) void tryPin(v);
          }}
          className="h-12 w-full rounded-xl border bg-card text-center text-2xl tracking-[0.5em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="grid w-full grid-cols-3 gap-3">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} type="button" onClick={() => press(d)} className="h-14 rounded-2xl bg-secondary text-xl font-medium active:scale-95" aria-label={d}>{d}</button>
          ))}
          {settings.passkeyId ? (
            <button type="button" onClick={() => void biometric()} className="grid h-14 place-items-center rounded-2xl text-primary active:scale-95" aria-label="Unlock with Face ID or Touch ID">
              <Fingerprint className="size-7" />
            </button>
          ) : <span />}
          <button type="button" onClick={() => press("0")} className="h-14 rounded-2xl bg-secondary text-xl font-medium active:scale-95" aria-label="0">0</button>
          <button type="button" onClick={() => setPin((p) => p.slice(0, -1))} className="grid h-14 place-items-center rounded-2xl active:scale-95" aria-label="Delete last digit">
            <Delete className="size-6" />
          </button>
        </div>
        <Button type="submit" className="w-full" disabled={checking || pin.length < 4}>
          {checking && <Loader2 className="animate-spin" />} Unlock
        </Button>
      </form>
      <button type="button" className="text-sm text-primary hover:underline" onClick={() => void requirePassword(db, settings)}>
        Forgot this PIN? Sign in with your username and account PIN
      </button>
    </div>
  );
}

/**
 * Shows the lock screen instead of the app when a PIN is set: on every start, after
 * the chosen time away, and after the chosen idle time. The app's screens are not
 * rendered at all while locked, so nothing shows behind it.
 */
export function LockGate({ children }: { children: React.ReactNode }) {
  const { db } = useSync();
  const settings = useLiveQuery(async () => (db ? db.getMeta<(LockSettings & { length?: number }) | null>(LOCK_META_KEY, null) : null), [db]);
  const { locked, lock, unlock } = useLockState();
  const lastActive = useRef(0);

  // no PIN: never locked; just signed in with the password after a lockout: unlocked
  useEffect(() => {
    if (settings === undefined || !db) return;
    if (!settings) unlock();
    else if (settings.requirePassword) {
      void db.setMeta(LOCK_META_KEY, { ...settings, requirePassword: false, failedAttempts: 0 });
      unlock();
    }
  }, [settings, db, unlock]);

  useEffect(() => {
    if (!settings || locked) return;
    const minutes = settings.lockAfterMinutes;
    lastActive.current = Date.now();
    const active = () => (lastActive.current = Date.now());
    const onVisibility = () => {
      // "every time I leave": lock as the app goes away, so the app switcher shows the lock screen
      if (document.visibilityState === "hidden") {
        lastActive.current = Date.now();
        if (minutes === 0) lock();
      }
      else if (shouldLock(lastActive.current, Date.now(), minutes)) lock();
    };
    const idle = setInterval(() => {
      if (minutes > 0 && document.visibilityState === "visible" && shouldLock(lastActive.current, Date.now(), minutes)) lock();
    }, 15_000);
    window.addEventListener("pointerdown", active);
    window.addEventListener("keydown", active);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(idle);
      window.removeEventListener("pointerdown", active);
      window.removeEventListener("keydown", active);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [settings, locked, lock]);

  if (settings === undefined || !db) return <SplashScreen />;
  if (settings && locked && !settings.requirePassword) return <LockScreen db={db} settings={settings} />;
  return <>{children}</>;
}
