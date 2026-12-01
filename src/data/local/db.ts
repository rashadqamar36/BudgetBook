import Dexie, { type Table } from "dexie";
import type {
  Account,
  Category,
  JournalEntry,
  Posting,
  Profile,
} from "@/domain/types";

/**
 * The device's own database (IndexedDB via Dexie). Screens read from here, so the
 * app works the same online and offline. Tables mirror the Postgres schema.
 *
 * Local-only fields on synced rows:
 *   _pending  1 while a change to this row waits in the outbox, else 0
 *   _server   the last copy the server sent while the row was pending; used to
 *             restore the server version if the local change ends in a conflict
 */
export const SYNCED_ENTITIES = [
  "profiles",
  "accounts",
  "credit_card_details",
  "loan_details",
  "categories",
  "recurring_rules",
  "import_batches",
  "journal_entries",
  "attachments",
  "budgets",
  "card_statements",
] as const;

export type SyncedEntity = (typeof SYNCED_ENTITIES)[number];

export function isSyncedEntity(value: string): value is SyncedEntity {
  return (SYNCED_ENTITIES as readonly string[]).includes(value);
}

export interface LocalMeta {
  _pending?: 0 | 1;
  _server?: Record<string, unknown> | null;
}

// Loose row type for tables without a dedicated domain type yet (later phases).
export type LocalRow = { id: string; version?: number; deleted_at?: string | null } & LocalMeta &
  Record<string, unknown>;

export type OutboxStatus = "pending" | "sending" | "rejected";

export interface OutboxItem {
  seq?: number;
  mutation_id: string;
  entity: SyncedEntity;
  row_id: string;
  op: "upsert" | "delete";
  /** Server version this change was based on; null for rows never synced. */
  base_version: number | null;
  data: Record<string, unknown>;
  changed: string[];
  status: OutboxStatus;
  error?: string;
  created_at: string;
}

export interface LocalConflict {
  id: string;
  entity: SyncedEntity;
  entity_id: string;
  /** The version this device tried to save; the server kept its own. */
  client_data: Record<string, unknown>;
  /** Server version when the conflict was found */
  server_version?: number;
  /** The device that made the change (may be another one) */
  device_id?: string | null;
  created_at: string;
}

/**
 * A receipt file kept on the device (local only, never synced as a row). New files
 * wait here until the sync engine uploads them to the private receipts bucket;
 * only then is their attachment row sent. Downloaded receipts are cached here too,
 * so they open offline.
 */
export interface LocalFile {
  /** Same id as the attachment row */
  id: string;
  entry_id: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  name: string | null;
  /**
   * The file's bytes. Kept as an ArrayBuffer, not a Blob: Safari cannot store
   * Blobs in IndexedDB in private browsing (and in WebKit test runs).
   */
  bytes: ArrayBuffer | null;
  /** upload: waiting to upload; uploaded: on the server (bytes are a cache); remove: delete from storage; failed: upload refused */
  status: "upload" | "uploaded" | "remove" | "failed";
  error?: string;
  created_at: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class BudgetBookDB extends Dexie {
  profiles!: Table<Profile & LocalMeta, string>;
  accounts!: Table<Account & LocalMeta, string>;
  credit_card_details!: Table<LocalRow, string>;
  loan_details!: Table<LocalRow, string>;
  categories!: Table<Category & LocalMeta, string>;
  recurring_rules!: Table<LocalRow, string>;
  import_batches!: Table<LocalRow, string>;
  journal_entries!: Table<JournalEntry & LocalMeta, string>;
  postings!: Table<Posting, string>;
  attachments!: Table<LocalRow, string>;
  budgets!: Table<LocalRow, string>;
  card_statements!: Table<LocalRow, string>;
  files!: Table<LocalFile, string>;
  outbox!: Table<OutboxItem, number>;
  conflicts!: Table<LocalConflict, string>;
  meta!: Table<MetaRow, string>;

  constructor(name: string) {
    super(name);
    // Bump the version and add an upgrade step whenever this schema changes.
    this.version(1).stores({
      profiles: "id",
      accounts: "id, kind, _pending",
      credit_card_details: "id",
      loan_details: "id",
      categories: "id, kind",
      recurring_rules: "id",
      import_batches: "id",
      journal_entries: "id, occurred_on, type, recurring_rule_id, _pending",
      postings: "id, entry_id, account_id, category_id",
      attachments: "id, entry_id",
      budgets: "id, category_id, month",
      card_statements: "id, account_id",
      outbox: "++seq, [entity+row_id], status",
      conflicts: "id, entity_id",
      meta: "key",
    });
    // v2: receipt files waiting to upload or cached for offline viewing
    this.version(2).stores({ files: "id, entry_id, status" });
  }

  table_(entity: SyncedEntity): Table<LocalRow, string> {
    return this.table(entity) as unknown as Table<LocalRow, string>;
  }

  async getMeta<T>(key: string, fallback: T): Promise<T> {
    const row = await this.meta.get(key);
    return row ? (row.value as T) : fallback;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.meta.put({ key, value });
  }
}

/** One database per signed-in user, so two people on one device never mix data. */
export function databaseNameFor(userId: string): string {
  return `budgetbook-${userId}`;
}

let current: BudgetBookDB | null = null;

export function openUserDatabase(userId: string): BudgetBookDB {
  const name = databaseNameFor(userId);
  if (current?.name === name) return current;
  current?.close();
  current = new BudgetBookDB(name);
  return current;
}

export function currentDatabase(): BudgetBookDB | null {
  return current;
}

/** Signing out wipes the device copy. The cloud copy is untouched. */
export async function deleteUserDatabase(userId: string): Promise<void> {
  if (current?.name === databaseNameFor(userId)) {
    current.close();
    current = null;
  }
  await Dexie.delete(databaseNameFor(userId));
}
