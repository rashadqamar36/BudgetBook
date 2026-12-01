import type { SyncedEntity } from "@/data/local/db";

export interface PushMutation {
  mutation_id: string;
  entity: SyncedEntity;
  op: "upsert" | "delete";
  id: string;
  base_version: number | null;
  data: Record<string, unknown>;
  changed: string[];
}

export type PushResult =
  | { mutation_id: string; id: string; entity: string; status: "applied"; version?: number; change_seq?: number; replayed?: boolean; restore?: boolean }
  | { mutation_id: string; id: string; entity: string; status: "conflict"; conflict_id: string; server_version: number }
  | { mutation_id: string; id: string; entity: string; status: "rejected"; code?: string; error: string };

export interface PullChange {
  entity: SyncedEntity;
  change_seq: number;
  row: Record<string, unknown> & { id: string; version: number };
}

export interface PullResult {
  changes: PullChange[];
  cursor: number;
  has_more: boolean;
}

export type ConflictResolution = "kept_server" | "kept_client" | "kept_both";

/** An unresolved conflict as the server keeps it (sync_conflicts). */
export interface ServerConflict {
  id: string;
  entity: SyncedEntity;
  entity_id: string;
  base_version: number | null;
  server_version: number;
  /** The mutation the device sent: op, data, base_version. */
  client_payload: { op?: "upsert" | "delete"; data?: Record<string, unknown>; base_version?: number | null };
  device_id: string | null;
  created_at: string;
}

/** How the engine talks to the server. Supabase in the app, an in-memory fake in tests. */
export interface SyncTransport {
  push(deviceId: string, mutations: PushMutation[]): Promise<PushResult[]>;
  pull(deviceId: string, since: number, limit: number): Promise<PullResult>;
  ackPull(deviceId: string, cursor: number): Promise<void>;
  /** Current server copy of rows (for restoring after a conflict). Entries include postings. */
  fetchRows(entity: SyncedEntity, ids: string[]): Promise<PullChange["row"][]>;
  /** Every unresolved conflict of this person, from any device. */
  openConflicts(): Promise<ServerConflict[]>;
  /** Apply the person's choice on the server (atomically, idempotent for the same choice). */
  resolveConflict(id: string, resolution: ConflictResolution, deviceId: string): Promise<void>;
}

/** Receipt files in private storage. Paths always start with the user's id. */
export interface FileTransport {
  /** Upload once; uploading a path that already exists counts as done. */
  upload(path: string, blob: Blob, contentType: string): Promise<void>;
  remove(paths: string[]): Promise<void>;
  download(path: string): Promise<Blob>;
}

/** Thrown when the server refuses a file for good (type, size); retrying will not help. */
export class FileRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileRefusedError";
  }
}

/** Thrown by a transport when the session is missing or expired. */
export class AuthRequiredError extends Error {
  constructor(message = "Sign in again to sync") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

/** Thrown by a transport when the network is unreachable. Nothing is lost; retry later. */
export class OfflineError extends Error {
  constructor(message = "No connection") {
    super(message);
    this.name = "OfflineError";
  }
}
