"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { create } from "zustand";
import { openUserDatabase, type BudgetBookDB } from "@/data/local/db";
import { writeLocal, type LocalWrite } from "@/data/local/mutations";
import { supabase } from "@/data/remote/supabase";
import { SupabaseFileTransport, SupabaseSyncTransport } from "@/data/remote/sync-transport";
import { retryDelay, SyncEngine, type SyncSnapshot } from "@/data/sync/engine";
import { newId } from "@/domain/ids";
import { useAuth } from "@/features/auth/auth-provider";

export const useSyncStatus = create<SyncSnapshot>(() => ({
  state: "idle",
  pending: 0,
  rejected: 0,
  conflicts: 0,
  lastSyncedAt: null,
  error: null,
}));

interface SyncContextValue {
  db: BudgetBookDB | null;
  engine: SyncEngine | null;
  /** Write locally first, then sync shortly after. */
  write: (change: LocalWrite) => Promise<void>;
  syncNow: () => Promise<void>;
}

const SyncContext = createContext<SyncContextValue | null>(null);

const SYNC_INTERVAL_MS = 60_000;
const AFTER_WRITE_DELAY_MS = 2_000;

/** A stable id for this browser/device, kept across sessions. */
export function deviceId(): string {
  const KEY = "budgetbook-device-id";
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = newId();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return newId();
  }
}

/**
 * iOS Safari has no Background Sync, so sync runs when the app opens, returns to
 * the foreground, comes back online, shortly after each change, and every minute
 * while open. After a failure (the server, not the connection) it retries sooner,
 * backing off from 5 seconds to 5 minutes.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handles = useMemo(() => {
    if (!userId) return null;
    const db = openUserDatabase(userId);
    const engine = new SyncEngine(
      db,
      new SupabaseSyncTransport(supabase()),
      deviceId(),
      (snap) => useSyncStatus.setState(snap),
      new SupabaseFileTransport(supabase()),
    );
    return { db, engine };
  }, [userId]);

  useEffect(() => {
    if (!handles) return;
    const { engine } = handles;

    // Ask the browser to keep this data even under storage pressure.
    navigator.storage?.persist?.().catch(() => {});

    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      if (navigator.onLine === false) {
        engine.snapshot("offline").then((s) => useSyncStatus.setState(s));
        return;
      }
      void engine.sync().then((snap) => {
        if (snap.state === "error") {
          failures += 1;
          if (retry) clearTimeout(retry);
          retry = setTimeout(run, retryDelay(failures));
        } else if (snap.state !== "offline") {
          failures = 0;
        }
      });
    };
    const onVisible = () => document.visibilityState === "visible" && run();
    const onOffline = () => engine.snapshot("offline").then((s) => useSyncStatus.setState(s));

    run();
    window.addEventListener("online", run);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    const interval = setInterval(() => document.visibilityState === "visible" && run(), SYNC_INTERVAL_MS);

    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(interval);
      if (retry) clearTimeout(retry);
    };
  }, [handles]);

  const syncNow = useCallback(async () => {
    if (handles) await handles.engine.sync();
  }, [handles]);

  const write = useCallback(
    async (change: LocalWrite) => {
      if (!handles) throw new Error("Not signed in");
      await writeLocal(handles.db, change);
      useSyncStatus.setState(await handles.engine.snapshot(navigator.onLine === false ? "offline" : "idle"));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (navigator.onLine !== false) void handles.engine.sync();
      }, AFTER_WRITE_DELAY_MS);
    },
    [handles],
  );

  const value = useMemo(
    () => ({ db: handles?.db ?? null, engine: handles?.engine ?? null, write, syncNow }),
    [handles, write, syncNow],
  );
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error("useSync must be used inside SyncProvider");
  return ctx;
}
