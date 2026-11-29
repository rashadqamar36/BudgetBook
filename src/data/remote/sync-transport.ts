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
  type ConflictResolution,
  type ServerConflict,
  FileRefusedError,
  type FileTransport,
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

  openConflicts(): Promise<ServerConflict[]> {
    return this.rpc<ServerConflict[]>("sync_open_conflicts", {});
  }

  async resolveConflict(id: string, resolution: ConflictResolution, deviceId: string): Promise<void> {
    await this.rpc("resolve_conflict", { p_conflict_id: id, p_resolution: resolution, p_device_id: deviceId });
  }
}

const BUCKET = "receipts";

/** Receipts in the private Supabase Storage bucket; row level security keeps each person to their own folder. */
export class SupabaseFileTransport implements FileTransport {
  constructor(private readonly client: SupabaseClient) {}

  private fail(error: { message?: string; statusCode?: string | number; status?: number } | null): never {
    const status = Number(error?.statusCode ?? error?.status ?? 0);
    const message = error?.message ?? "Upload failed";
    if (status === 401 || /jwt|unauthor/i.test(message)) throw new AuthRequiredError();
    if (status === 413 || status === 415 || /mime|size|too large|not supported/i.test(message)) throw new FileRefusedError(message);
    throw classify({ message, status });
  }

  async upload(path: string, blob: Blob, contentType: string): Promise<void> {
    let result;
    try {
      result = await this.client.storage.from(BUCKET).upload(path, blob, { contentType, upsert: false, cacheControl: "31536000" });
    } catch (err) {
      throw classify(err as Error);
    }
    if (!result.error) return;
    const e = result.error as { message?: string; statusCode?: string; status?: number };
    // a retry after an upload whose reply was lost: the file is already there
    if (Number(e.statusCode ?? e.status) === 409 || /already exists|duplicate/i.test(e.message ?? "")) return;
    this.fail(e);
  }

  async remove(paths: string[]): Promise<void> {
    if (!paths.length) return;
    let result;
    try {
      result = await this.client.storage.from(BUCKET).remove(paths);
    } catch (err) {
      throw classify(err as Error);
    }
    if (result.error) this.fail(result.error as { message?: string });
  }

  async download(path: string): Promise<Blob> {
    let result;
    try {
      result = await this.client.storage.from(BUCKET).download(path);
    } catch (err) {
      throw classify(err as Error);
    }
    if (result.error || !result.data) this.fail((result.error ?? { message: "Not found" }) as { message?: string });
    return result.data;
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
