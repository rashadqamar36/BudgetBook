import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncedEntity } from "@/data/local/db";
import {
  AuthRequiredError,
  OfflineError,
  type PullChange,
  type PullResult,
  type PushMutation,
  type PushResult,
  type SyncTransport,
} from "@/data/sync/types";

function classify(error: { message?: string; code?: string; status?: number } | null): Error {
  const message = error?.message ?? "Sync failed";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return new OfflineError();
  if (/fetch|network|Failed to fetch|Load failed/i.test(message)) return new OfflineError();
  if (error?.code === "42501" || error?.code === "PGRST301" || error?.status === 401 || /JWT|not signed in/i.test(message)) {
    return new AuthRequiredError();
  }
  return new Error(message);
}

/** Talks to the sync_push / sync_pull functions in Postgres. */
export class SupabaseSyncTransport implements SyncTransport {
  constructor(private readonly client: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    let result;
    try {
      result = await this.client.rpc(fn, args);
    } catch (err) {
      throw classify(err as Error);
    }
    if (result.error) throw classify({ ...result.error, status: result.status });
    return result.data as T;
  }

  push(deviceId: string, mutations: PushMutation[]): Promise<PushResult[]> {
    return this.rpc<PushResult[]>("sync_push", { p_device_id: deviceId, p_mutations: mutations });
  }

  pull(deviceId: string, since: number, limit: number): Promise<PullResult> {
    return this.rpc<PullResult>("sync_pull", { p_device_id: deviceId, p_since: since, p_limit: limit });
  }

  async ackPull(deviceId: string, cursor: number): Promise<void> {
    await this.rpc("sync_ack_pull", { p_device_id: deviceId, p_cursor: cursor, p_label: deviceLabel() });
  }

  async fetchRows(entity: SyncedEntity, ids: string[]): Promise<PullChange["row"][]> {
    const query =
      entity === "journal_entries"
        ? this.client.from(entity).select("*, postings(*)")
        : this.client.from(entity).select("*");
    const { data, error, status } = await query.in("id", ids);
    if (error) throw classify({ ...error, status });
    return (data ?? []) as PullChange["row"][];
  }
}

function deviceLabel(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Mac OS X/.test(ua)) return "Mac";
  return "Browser";
}
