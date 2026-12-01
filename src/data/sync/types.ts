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
  | { mutation_id: string; id: string; entity: string; status: "applied"; version?: number; change_seq?: number; replayed?: boolean }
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

/** How the engine talks to the server. Supabase in the app, an in-memory fake in tests. */
export interface SyncTransport {
  push(deviceId: string, mutations: PushMutation[]): Promise<PushResult[]>;
  pull(deviceId: string, since: number, limit: number): Promise<PullResult>;
  ackPull(deviceId: string, cursor: number): Promise<void>;
  /** Current server copy of rows (for restoring after a conflict). Entries include postings. */
  fetchRows(entity: SyncedEntity, ids: string[]): Promise<PullChange["row"][]>;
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
