import { newId } from "@/domain/ids";
import type { PostingInput } from "@/domain/types";
import type { BudgetBookDB, LocalRow, OutboxItem, SyncedEntity } from "./db";

/** Fields the device must never send: the server owns them. */
const SERVER_OWNED = new Set([
  "user_id", "version", "created_at", "updated_at", "change_seq", "last_device_id",
  "is_system", "system_key", "class", "_pending", "_server",
]);

function clientData(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => !SERVER_OWNED.has(k)));
}

function serverCopy(row: LocalRow | undefined): Record<string, unknown> | null {
  if (!row) return null;
  if (row._pending) return row._server ?? null;
  const { _pending: _p, _server: _s, ...rest } = row;
  void _p; void _s;
  return rest;
}

export interface LocalWrite {
  entity: SyncedEntity;
  id: string;
  op: "upsert" | "delete";
  /** Only the fields being set. For journal_entries include `postings`. */
  data?: Record<string, unknown>;
}

/**
 * Every change the person makes goes through here: one Dexie transaction writes the
 * row (and, for entries, its postings) and queues the change in the outbox. The UI
 * updates immediately; the sync engine sends the outbox when there is a connection.
 */
export async function writeLocal(db: BudgetBookDB, write: LocalWrite): Promise<void> {
  const { entity, id, op } = write;
  const data = clientData(write.data ?? {});
  const table = db.table_(entity);

  await db.transaction("rw", [table, db.outbox, db.postings], async () => {
    const existing = await table.get(id);
    const changed = Object.keys(data).filter((k) => k !== "id");

    // ---- local row ----
    if (op === "delete") {
      if (existing && existing.version == null) {
        // never reached the server: forget it entirely
        await table.delete(id);
        if (entity === "journal_entries") await db.postings.where("entry_id").equals(id).delete();
      } else if (existing) {
        await table.put({ ...existing, deleted_at: new Date().toISOString(), _pending: 1, _server: serverCopy(existing) });
      }
    } else {
      const { postings, ...fields } = data as { postings?: PostingInput[] } & Record<string, unknown>;
      await table.put({
        ...(existing ?? {}),
        ...fields,
        id,
        deleted_at: null,
        _pending: 1,
        _server: serverCopy(existing),
      } as LocalRow);
      if (entity === "journal_entries" && postings) {
        await db.postings.where("entry_id").equals(id).delete();
        await db.postings.bulkPut(postings.map((p) => ({ ...p, entry_id: id })));
      }
    }

    // ---- outbox (coalesce with a queued, unsent change to the same row) ----
    const queued = await db.outbox
      .where("[entity+row_id]")
      .equals([entity, id])
      .filter((o) => o.status === "pending")
      .last();

    if (queued) {
      if (op === "delete" && queued.base_version == null) {
        await db.outbox.delete(queued.seq!);  // created and deleted offline: nothing to send
        return;
      }
      await db.outbox.update(queued.seq!, {
        op,
        data: op === "delete" ? {} : { ...queued.data, ...data },
        changed: Array.from(new Set([...queued.changed, ...changed])),
      });
      return;
    }

    if (op === "delete" && (!existing || existing.version == null)) return;

    const item: OutboxItem = {
      mutation_id: newId(),
      entity,
      row_id: id,
      op,
      base_version: existing?.version ?? null,
      data: op === "delete" ? {} : data,
      changed: entity === "journal_entries" && "postings" in data ? changed : changed.filter((c) => c !== "postings"),
      status: "pending",
      created_at: new Date().toISOString(),
    };
    await db.outbox.add(item);
  });
}

export async function pendingCount(db: BudgetBookDB): Promise<number> {
  return db.outbox.where("status").anyOf("pending", "sending").count();
}
