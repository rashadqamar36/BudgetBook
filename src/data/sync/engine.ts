import type { BudgetBookDB, LocalRow, OutboxItem, SyncedEntity } from "@/data/local/db";
import type { Posting } from "@/domain/types";
import {
  AuthRequiredError,
  OfflineError,
  type PullChange,
  type PushResult,
  type SyncTransport,
} from "./types";

export type SyncState = "idle" | "syncing" | "offline" | "needs_attention" | "auth_required" | "error";

export interface SyncSnapshot {
  state: SyncState;
  pending: number;
  rejected: number;
  conflicts: number;
  lastSyncedAt: string | null;
  error: string | null;
}

const PUSH_BATCH = 100;
const PULL_PAGE = 500;

/**
 * Moves changes between the device database and Postgres.
 *
 *  push: send the outbox in order. An item leaves the outbox only after the server
 *        confirms it (applied) or reports a conflict, whose losing version is kept.
 *  pull: fetch every row changed after the cursor and store it, without overwriting
 *        rows that still have local changes waiting.
 */
export class SyncEngine {
  private running: Promise<SyncSnapshot> | null = null;
  private again = false;

  constructor(
    private readonly db: BudgetBookDB,
    private readonly transport: SyncTransport,
    private readonly deviceId: string,
    private readonly onChange: (snapshot: SyncSnapshot) => void = () => {},
  ) {}

  /** Run one sync. Concurrent calls share the run in progress and queue one more. */
  sync(): Promise<SyncSnapshot> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let snap: SyncSnapshot;
      do {
        this.again = false;
        snap = await this.runOnce();
      } while (this.again && snap.state === "idle");
      return snap;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async snapshot(state: SyncState = "idle", error: string | null = null): Promise<SyncSnapshot> {
    const [pending, rejected, conflicts, lastSyncedAt] = await Promise.all([
      this.db.outbox.where("status").anyOf("pending", "sending").count(),
      this.db.outbox.where("status").equals("rejected").count(),
      this.db.conflicts.count(),
      this.db.getMeta<string | null>("last_synced_at", null),
    ]);
    if (state === "idle" && (rejected > 0 || conflicts > 0)) state = "needs_attention";
    return { state, pending, rejected, conflicts, lastSyncedAt, error };
  }

  private async runOnce(): Promise<SyncSnapshot> {
    this.onChange(await this.snapshot("syncing"));
    try {
      // anything left "sending" by a closed tab goes back in the queue
      await this.db.outbox.where("status").equals("sending").modify({ status: "pending" });
      await this.push();
      await this.pull();
      await this.db.setMeta("last_synced_at", new Date().toISOString());
      const snap = await this.snapshot("idle");
      this.onChange(snap);
      return snap;
    } catch (err) {
      await this.db.outbox.where("status").equals("sending").modify({ status: "pending" });
      const state: SyncState =
        err instanceof OfflineError ? "offline" : err instanceof AuthRequiredError ? "auth_required" : "error";
      const snap = await this.snapshot(state, err instanceof Error ? err.message : String(err));
      this.onChange(snap);
      return snap;
    }
  }

  // ---------------------------------------------------------------------------
  // Push
  // ---------------------------------------------------------------------------
  private async push(): Promise<void> {
    for (;;) {
      const batch = await this.db.outbox.where("status").equals("pending").sortBy("seq");
      const items = batch.slice(0, PUSH_BATCH);
      if (items.length === 0) return;

      await this.db.outbox.bulkUpdate(items.map((i) => ({ key: i.seq!, changes: { status: "sending" as const } })));
      const results = await this.transport.push(
        this.deviceId,
        items.map((i) => ({
          mutation_id: i.mutation_id,
          entity: i.entity,
          op: i.op,
          id: i.row_id,
          base_version: i.base_version,
          data: i.data,
          changed: i.changed,
        })),
      );
      const byId = new Map(results.map((r) => [r.mutation_id, r]));
      const toRestore = new Map<SyncedEntity, Set<string>>();

      for (const item of items) {
        const result = byId.get(item.mutation_id);
        if (!result) {
          await this.db.outbox.update(item.seq!, { status: "pending" });
          continue;
        }
        await this.applyPushResult(item, result, toRestore);
      }

      for (const [entity, ids] of toRestore) await this.restoreFromServer(entity, [...ids]);
      if (items.length < PUSH_BATCH) return;
    }
  }

  private async applyPushResult(
    item: OutboxItem,
    result: PushResult,
    toRestore: Map<SyncedEntity, Set<string>>,
  ): Promise<void> {
    const table = this.db.table_(item.entity);
    await this.db.transaction("rw", [table, this.db.outbox, this.db.conflicts], async () => {
      if (result.status === "rejected") {
        await this.db.outbox.update(item.seq!, { status: "rejected", error: result.error });
        return;
      }

      await this.db.outbox.delete(item.seq!);
      const laterForRow = await this.db.outbox
        .where("[entity+row_id]")
        .equals([item.entity, item.row_id])
        .toArray();
      const row = await table.get(item.row_id);

      if (result.status === "applied") {
        if (result.version != null) {
          // later queued edits of this row now build on the version just applied
          for (const later of laterForRow) {
            if (later.base_version === item.base_version) {
              await this.db.outbox.update(later.seq!, { base_version: result.version });
            }
          }
          if (row) {
            const stillPending = laterForRow.length > 0;
            await table.put({
              ...row,
              version: result.version,
              change_seq: result.change_seq,
              _pending: stillPending ? 1 : 0,
              _server: stillPending ? row._server ?? null : null,
            });
          }
        } else if (row && laterForRow.length === 0) {
          await table.put({ ...row, _pending: 0, _server: null });
        }
        return;
      }

      // conflict: the server keeps its version; this device's version is kept for review
      await this.db.conflicts.put({
        id: result.conflict_id,
        entity: item.entity,
        entity_id: item.row_id,
        client_data: { op: item.op, base_version: item.base_version, ...item.data },
        created_at: new Date().toISOString(),
      });
      if (laterForRow.length === 0) {
        const set = toRestore.get(item.entity) ?? new Set<string>();
        set.add(item.row_id);
        toRestore.set(item.entity, set);
      }
    });
  }

  /** Put the server's copy back on the device (after a conflict). */
  private async restoreFromServer(entity: SyncedEntity, ids: string[]): Promise<void> {
    const rows = await this.transport.fetchRows(entity, ids);
    await this.storeServerRows(rows.map((row) => ({ entity, change_seq: Number(row.change_seq ?? 0), row })), true);
  }

  // ---------------------------------------------------------------------------
  // Pull
  // ---------------------------------------------------------------------------
  private async pull(): Promise<void> {
    let cursor = await this.db.getMeta<number>("pull_cursor", 0);
    for (;;) {
      const page = await this.transport.pull(this.deviceId, cursor, PULL_PAGE);
      await this.storeServerRows(page.changes, false);
      cursor = page.cursor;
      await this.db.setMeta("pull_cursor", cursor);
      if (!page.has_more) break;
    }
    await this.transport.ackPull(this.deviceId, cursor).catch(() => {});
  }

  private async storeServerRows(changes: PullChange[], force: boolean): Promise<void> {
    if (changes.length === 0) return;
    const entities = [...new Set(changes.map((c) => c.entity))];
    const tables = entities.map((e) => this.db.table_(e));
    await this.db.transaction("rw", [...tables, this.db.postings], async () => {
      for (const { entity, row } of changes) {
        const table = this.db.table_(entity);
        const local = await table.get(row.id);
        const { postings, ...fields } = row as typeof row & { postings?: Posting[] };
        if (local?._pending && !force) {
          // keep the person's unsent change visible; remember the server copy
          await table.put({ ...local, _server: row });
          continue;
        }
        await table.put({ ...(fields as LocalRow), _pending: 0, _server: null });
        if (entity === "journal_entries" && Array.isArray(postings)) {
          await this.db.postings.where("entry_id").equals(row.id).delete();
          await this.db.postings.bulkPut(postings.map((p) => ({ ...p, entry_id: row.id })));
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Sync Center actions
  // ---------------------------------------------------------------------------

  /** Drop a rejected change and put the last server copy back. */
  async discardRejected(seq: number): Promise<void> {
    const item = await this.db.outbox.get(seq);
    if (!item || item.status !== "rejected") return;
    await this.db.outbox.delete(seq);
    const remaining = await this.db.outbox.where("[entity+row_id]").equals([item.entity, item.row_id]).count();
    if (remaining > 0) return;
    const table = this.db.table_(item.entity);
    const row = await table.get(item.row_id);
    if (!row) return;
    if (row.version == null) {
      await table.delete(item.row_id);
      if (item.entity === "journal_entries") await this.db.postings.where("entry_id").equals(item.row_id).delete();
    } else {
      await this.restoreFromServer(item.entity, [item.row_id]);
    }
    this.onChange(await this.snapshot());
  }
}
