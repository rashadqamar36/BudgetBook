import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BudgetBookDB, type SyncedEntity } from "@/data/local/db";
import { writeLocal } from "@/data/local/mutations";
import { retryDelay, SyncEngine } from "../engine";
import { FileRefusedError, OfflineError, type ConflictResolution, type FileTransport, type PullChange, type PushMutation, type PushResult, type ServerConflict, type SyncTransport } from "../types";

/** A tiny in-memory stand-in for sync_push / sync_pull with the same rules. */
class FakeServer implements SyncTransport {
  rows = new Map<string, Record<string, unknown> & { id: string; version: number; change_seq: number }>();
  entityOf = new Map<string, SyncedEntity>();
  applied = new Map<string, PushResult>();
  seq = 0;
  offline = false;
  conflictCount = 0;
  conflicts = new Map<string, ServerConflict & { resolution?: ConflictResolution }>();

  async push(_device: string, mutations: PushMutation[]): Promise<PushResult[]> {
    if (this.offline) throw new OfflineError();
    return mutations.map((m) => {
      const done = this.applied.get(m.mutation_id);
      if (done) return { ...done, replayed: true } as PushResult;
      const res = this.apply(m);
      if (res.status !== "rejected") this.applied.set(m.mutation_id, res);
      return res;
    });
  }

  private apply(m: PushMutation): PushResult {
    const base = { mutation_id: m.mutation_id, id: m.id, entity: m.entity };
    if (m.data.name === "BAD") return { ...base, status: "rejected", error: "name not allowed" };
    const cur = this.rows.get(m.id);
    if (cur && m.base_version == null && m.entity === "journal_entries" && m.data.recurring_rule_id) {
      // like the server: a recurring occurrence another device already wrote is not a duplicate
      return { ...base, status: "applied", version: cur.version, change_seq: cur.change_seq, restore: true };
    }
    if (cur && cur.version !== m.base_version) {
      const financial = ["type", "occurred_on", "status", "postings"];
      if (m.entity === "journal_entries" && (m.op === "delete" || cur.deleted_at || m.changed.some((c) => financial.includes(c)))) {
        return this.conflict(m, cur.version);
      }
    }
    const next = {
      ...(cur ?? {}),
      ...(m.op === "delete" ? { deleted_at: "2026-11-28T00:00:00Z" } : { ...m.data, deleted_at: null }),
      id: m.id,
      version: cur ? cur.version + 1 : 1,
      change_seq: ++this.seq,
    };
    this.rows.set(m.id, next);
    this.entityOf.set(m.id, m.entity);
    return { ...base, status: "applied", version: next.version, change_seq: next.change_seq };
  }

  private conflict(m: PushMutation, serverVersion: number): PushResult {
    const id = `c-${++this.conflictCount}`;
    this.conflicts.set(id, {
      id, entity: m.entity, entity_id: m.id, base_version: m.base_version, server_version: serverVersion,
      client_payload: { op: m.op, data: m.data, base_version: m.base_version }, device_id: null, created_at: "2026-11-28T00:00:00Z",
    });
    return { mutation_id: m.mutation_id, id: m.id, entity: m.entity, status: "conflict", conflict_id: id, server_version: serverVersion };
  }

  async openConflicts() {
    if (this.offline) throw new OfflineError();
    return [...this.conflicts.values()].filter((c) => !c.resolution);
  }

  /** Same rules as resolve_conflict in Postgres. */
  async resolveConflict(id: string, resolution: ConflictResolution) {
    if (this.offline) throw new OfflineError();
    const c = this.conflicts.get(id)!;
    if (c.resolution) {
      if (c.resolution === resolution) return;
      throw new Error("already resolved");
    }
    const cur = this.rows.get(c.entity_id)!;
    const op = c.client_payload.op ?? "upsert";
    if (resolution === "kept_client") {
      this.apply({ mutation_id: `${id}-m`, entity: c.entity, op, id: c.entity_id, base_version: cur.version, data: c.client_payload.data ?? {}, changed: [] });
    } else if (resolution === "kept_both") {
      if (op !== "upsert") throw new Error("only an edited transaction can be kept twice");
      const { id: _id, version: _v, change_seq: _s, ...fields } = cur;
      void _id; void _v; void _s;
      this.apply({ mutation_id: `${id}-m`, entity: c.entity, op: "upsert", id: `${c.entity_id}-copy`, base_version: null, data: { ...fields, ...c.client_payload.data, deleted_at: null }, changed: [] });
    }
    c.resolution = resolution;
  }

  /** Simulate another device changing a row directly on the server. */
  serverEdit(entity: SyncedEntity, id: string, data: Record<string, unknown>) {
    const cur = this.rows.get(id)!;
    this.rows.set(id, { ...cur, ...data, version: cur.version + 1, change_seq: ++this.seq });
    this.entityOf.set(id, entity);
  }

  async pull(_device: string, since: number, limit: number) {
    if (this.offline) throw new OfflineError();
    const all: PullChange[] = [...this.rows.values()]
      .filter((r) => r.change_seq > since)
      .sort((a, b) => a.change_seq - b.change_seq)
      .map((row) => ({ entity: this.entityOf.get(row.id)!, change_seq: row.change_seq, row }));
    const page = all.slice(0, limit);
    return { changes: page, cursor: page.at(-1)?.change_seq ?? since, has_more: all.length > limit };
  }

  async ackPull() {}

  async fetchRows(_entity: SyncedEntity, ids: string[]) {
    return ids.map((id) => this.rows.get(id)!).filter(Boolean);
  }
}

let db: BudgetBookDB;
let server: FakeServer;
let engine: SyncEngine;
let n = 0;

beforeEach(async () => {
  db = new BudgetBookDB(`test-${++n}`);
  await db.open();
  server = new FakeServer();
  engine = new SyncEngine(db, server, "device-1");
});

afterEach(async () => {
  db.close();
  await db.delete();
});

const ACC = "0190a000-0000-7000-8000-000000000001";
const ENTRY = "0190a000-0000-7000-8000-000000000002";

describe("SyncEngine", () => {
  it("a change made offline stays queued, then reaches the server when back online", async () => {
    server.offline = true;
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "Wallet" } });
    expect((await db.accounts.get(ACC))?.name).toBe("Wallet");

    const offline = await engine.sync();
    expect(offline.state).toBe("offline");
    expect(offline.pending).toBe(1);

    server.offline = false;
    const online = await engine.sync();
    expect(online.state).toBe("idle");
    expect(online.pending).toBe(0);
    expect(server.rows.get(ACC)?.name).toBe("Wallet");
    expect((await db.accounts.get(ACC))?.version).toBe(1);
    expect((await db.accounts.get(ACC))?._pending).toBe(0);
  });

  it("coalesces several offline edits of one row into one mutation", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "A" } });
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { name: "B" } });
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { color: "#112233" } });
    expect(await db.outbox.count()).toBe(1);
    await engine.sync();
    expect(server.rows.get(ACC)).toMatchObject({ kind: "cash", name: "B", color: "#112233", version: 1 });
  });

  it("a row created and deleted offline never reaches the server", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "Temp" } });
    await writeLocal(db, { entity: "accounts", op: "delete", id: ACC });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.accounts.get(ACC)).toBeUndefined();
  });

  it("does not overwrite a pending local change during pull", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "Mine" } });
    await engine.sync();
    server.offline = true;
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { notes: "local note" } });
    server.offline = false;
    server.serverEdit("accounts", ACC, { name: "Renamed elsewhere" });
    // settings rows merge field by field: both changes survive
    await engine.sync();
    expect(server.rows.get(ACC)).toMatchObject({ name: "Renamed elsewhere", notes: "local note" });
    const local = await db.accounts.get(ACC);
    expect(local).toMatchObject({ name: "Renamed elsewhere", notes: "local note", _pending: 0 });
  });

  it("a conflicting edit to an entry keeps the server version and saves the local one for review", async () => {
    const postings = (amount: number) => [
      { id: "p1", account_id: ACC, amount: -amount, currency: "PKR" },
      { id: "p2", category_id: "food", amount, currency: "PKR" },
    ];
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { type: "expense", occurred_on: "2026-11-01", postings: postings(500) } });
    await engine.sync();

    // another device changes the amount on the server
    server.serverEdit("journal_entries", ENTRY, { postings: postings(700) });
    // this device, not yet pulled, edits the amount too
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { postings: postings(900) } });

    const snap = await engine.sync();
    expect(snap.state).toBe("needs_attention");
    expect(snap.conflicts).toBe(1);
    const conflict = (await db.conflicts.toArray())[0];
    expect(conflict.entity_id).toBe(ENTRY);
    // the device now shows the server's amount; nothing was silently lost
    const local = await db.postings.where("entry_id").equals(ENTRY).toArray();
    expect(local.find((p) => p.category_id)?.amount).toBe(700);
    expect((conflict.client_data.postings as { amount: number }[])[1].amount).toBe(900);
  });

  it("a recurring occurrence generated on two devices is kept once, with no conflict", async () => {
    const occurrence = (description: string) => ({
      type: "expense", occurred_on: "2026-11-01", recurring_rule_id: "rule-1", recurrence_date: "2026-11-01", description,
      postings: [
        { id: `${description}-1`, account_id: ACC, amount: -500, currency: "PKR" },
        { id: `${description}-2`, category_id: "food", amount: 500, currency: "PKR" },
      ],
    });
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: occurrence("first") });
    await engine.sync();

    const db2 = new BudgetBookDB(`test-${++n}`);
    await db2.open();
    try {
      const engine2 = new SyncEngine(db2, server, "device-2");
      // device 2 was offline and generated the same occurrence before it ever pulled
      await writeLocal(db2, { entity: "journal_entries", op: "upsert", id: ENTRY, data: occurrence("second") });
      const snap = await engine2.sync();
      expect(snap.state).toBe("idle");
      expect(snap.conflicts).toBe(0);
      expect(await db2.journal_entries.get(ENTRY)).toMatchObject({ description: "first", version: 1, _pending: 0 });
      expect((await db2.postings.where("entry_id").equals(ENTRY).toArray()).map((p) => p.id).sort()).toEqual(["first-1", "first-2"]);
    } finally {
      db2.close();
      await db2.delete();
    }
  });

  it("a rejected change stays visible until the person fixes or discards it", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "BAD" } });
    const snap = await engine.sync();
    expect(snap.state).toBe("needs_attention");
    expect(snap.rejected).toBe(1);
    const [item] = await db.outbox.toArray();
    expect(item.error).toBe("name not allowed");

    await engine.discardRejected(item.seq!);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.accounts.get(ACC)).toBeUndefined();
  });

  it("retries after a dropped connection are applied only once", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "Once" } });
    const [item] = await db.outbox.toArray();
    // the server applied it but the response was lost
    await server.push("device-1", [{ mutation_id: item.mutation_id, entity: "accounts", op: "upsert", id: ACC, base_version: null, data: item.data, changed: item.changed }]);
    await engine.sync();
    expect(server.rows.get(ACC)?.version).toBe(1);
    expect(await db.outbox.count()).toBe(0);
  });

  it("pulls in pages and stores entries with their postings", async () => {
    for (let i = 0; i < 3; i++) {
      server.rows.set(`id-${i}`, { id: `id-${i}`, kind: "cash", name: `A${i}`, version: 1, change_seq: ++server.seq });
      server.entityOf.set(`id-${i}`, "accounts");
    }
    server.rows.set(ENTRY, {
      id: ENTRY, type: "transfer", occurred_on: "2026-11-02", version: 1, change_seq: ++server.seq,
      postings: [{ id: "x1", entry_id: ENTRY, account_id: "id-0", amount: -5, currency: "PKR" },
                 { id: "x2", entry_id: ENTRY, account_id: "id-1", amount: 5, currency: "PKR" }],
    });
    server.entityOf.set(ENTRY, "journal_entries");
    await engine.sync();
    expect(await db.accounts.count()).toBe(3);
    expect(await db.postings.where("entry_id").equals(ENTRY).count()).toBe(2);
    expect(await db.getMeta("pull_cursor", 0)).toBe(4);
  });
});

/** Storage stand-in: records uploads and removals; can be offline or refuse a file. */
class FakeStorage implements FileTransport {
  files = new Map<string, Blob>();
  offline = false;
  refuse = false;
  async upload(path: string, blob: Blob) {
    if (this.offline) throw new OfflineError();
    if (this.refuse) throw new FileRefusedError("mime type not supported");
    this.files.set(path, blob);
  }
  async remove(paths: string[]) {
    if (this.offline) throw new OfflineError();
    for (const p of paths) this.files.delete(p);
  }
  async download(path: string) {
    const b = this.files.get(path);
    if (!b) throw new Error("not found");
    return b;
  }
}

describe("SyncEngine receipts", () => {
  const ATT = "0190a000-0000-7000-8000-000000000009";
  const PATH = `u/${ENTRY}/${ATT}.jpg`;
  let storage: FakeStorage;

  beforeEach(() => {
    storage = new FakeStorage();
    engine = new SyncEngine(db, server, "device-1", () => {}, storage);
  });

  async function queueReceipt() {
    await db.files.put({ id: ATT, entry_id: ENTRY, storage_path: PATH, mime_type: "image/jpeg", size_bytes: 3, name: "r.jpg", bytes: await new Blob(["abc"]).arrayBuffer(), status: "upload", created_at: "" });
    await writeLocal(db, { entity: "attachments", op: "upsert", id: ATT, data: { entry_id: ENTRY, storage_path: PATH, mime_type: "image/jpeg", size_bytes: 3 } });
  }

  it("uploads the file first, then sends the attachment row", async () => {
    await queueReceipt();
    const snap = await engine.sync();
    expect(snap.pending).toBe(0);
    expect(await storage.files.get(PATH)?.text()).toBe("abc");
    expect(server.rows.get(ATT)?.storage_path).toBe(PATH);
    expect((await db.files.get(ATT))?.status).toBe("uploaded");
  });

  it("a refused file holds back only its row; everything else still syncs", async () => {
    storage.refuse = true;
    await queueReceipt();
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "cash", name: "Wallet" } });
    const snap = await engine.sync();
    expect(server.rows.has(ACC)).toBe(true);
    expect(server.rows.has(ATT)).toBe(false);
    expect(snap.pending).toBe(1);
    expect(await db.files.get(ATT)).toMatchObject({ status: "failed", error: "mime type not supported" });
  });

  it("offline: nothing is lost, and the next sync uploads", async () => {
    storage.offline = true;
    await queueReceipt();
    expect((await engine.sync()).state).toBe("offline");
    expect(server.rows.has(ATT)).toBe(false);
    storage.offline = false;
    await engine.sync();
    expect(storage.files.has(PATH)).toBe(true);
    expect(server.rows.has(ATT)).toBe(true);
  });

  it("a removed receipt is deleted from storage after sync", async () => {
    await queueReceipt();
    await engine.sync();
    await db.files.update(ATT, { status: "remove", bytes: null });
    await writeLocal(db, { entity: "attachments", op: "delete", id: ATT });
    await engine.sync();
    expect(storage.files.has(PATH)).toBe(false);
    expect(server.rows.get(ATT)?.deleted_at).toBeTruthy();
    expect(await db.files.get(ATT)).toBeUndefined();
  });

  it("a receipt from another device is downloaded once and then kept for offline use", async () => {
    storage.files.set(PATH, new Blob(["xyz"]));
    const blob = await engine.receiptFile({ id: ATT, entry_id: ENTRY, storage_path: PATH, mime_type: "image/jpeg", size_bytes: 3 });
    expect(await blob.text()).toBe("xyz");
    storage.files.clear();
    expect(await (await engine.receiptFile({ id: ATT, entry_id: ENTRY, storage_path: PATH, mime_type: "image/jpeg", size_bytes: 3 })).text()).toBe("xyz");
  });
});

// ---------------------------------------------------------------------------
// Two devices, one server: every conflict case in the architecture
// ---------------------------------------------------------------------------
describe("two devices", () => {
  let dbB: BudgetBookDB;
  let B: SyncEngine;
  const A = () => engine;
  const postings = (amount: number) => [
    { id: `p-${amount}-1`, account_id: ACC, amount: -amount, currency: "PKR" },
    { id: `p-${amount}-2`, category_id: "food", amount, currency: "PKR" },
  ];
  const amountOn = async (d: BudgetBookDB, id = ENTRY) => (await d.postings.where("entry_id").equals(id).toArray()).find((p) => p.category_id)?.amount;
  const entry = (amount: number, extra: Record<string, unknown> = {}) => ({ type: "expense", occurred_on: "2026-11-01", description: "Lunch", postings: postings(amount), ...extra });

  beforeEach(async () => {
    dbB = new BudgetBookDB(`test-b-${n}`);
    await dbB.open();
    B = new SyncEngine(dbB, server, "device-2");
  });
  afterEach(async () => {
    dbB.close();
    await dbB.delete();
  });

  /** An entry both devices have synced, at version 1. */
  async function shared() {
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: entry(500) });
    await A().sync();
    await B.sync();
    expect(await amountOn(dbB)).toBe(500);
  }

  it("new entries made offline on both devices are all kept", async () => {
    server.offline = true;
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: "e-a", data: entry(100) });
    await writeLocal(dbB, { entity: "journal_entries", op: "upsert", id: "e-b", data: entry(200) });
    expect((await A().sync()).state).toBe("offline");
    server.offline = false;
    await A().sync();
    await B.sync();
    await A().sync();
    for (const d of [db, dbB]) expect((await d.journal_entries.toArray()).map((e) => e.id).sort()).toEqual(["e-a", "e-b"]);
  });

  it("non-financial edits on both devices are merged, with no conflict", async () => {
    await shared();
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { description: "Team lunch" } });
    await writeLocal(dbB, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { notes: "Office canteen" } });
    await A().sync();
    expect((await B.sync()).conflicts).toBe(0);
    await A().sync();
    for (const d of [db, dbB]) expect(await d.journal_entries.get(ENTRY)).toMatchObject({ description: "Team lunch", notes: "Office canteen", _pending: 0 });
  });

  it("account settings edited on both devices are merged", async () => {
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { kind: "bank", name: "Meezan" } });
    await A().sync();
    await B.sync();
    await writeLocal(db, { entity: "accounts", op: "upsert", id: ACC, data: { name: "Meezan Salary" } });
    await writeLocal(dbB, { entity: "accounts", op: "upsert", id: ACC, data: { color: "#16a34a" } });
    await A().sync();
    await B.sync();
    await A().sync();
    for (const d of [db, dbB]) expect(await d.accounts.get(ACC)).toMatchObject({ name: "Meezan Salary", color: "#16a34a" });
  });

  describe("an amount changed on both devices", () => {
    beforeEach(async () => {
      await shared();
      await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { postings: postings(700) } });
      await writeLocal(dbB, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { postings: postings(900) } });
      await A().sync();
      const snap = await B.sync();
      expect(snap).toMatchObject({ state: "needs_attention", conflicts: 1 });
    });

    it("is never resolved on its own, and shows on every device", async () => {
      expect(await amountOn(dbB)).toBe(700); // the server's version shows
      expect((await A().sync()).conflicts).toBe(1);
      const c = (await db.conflicts.toArray())[0];
      expect(c.client_data).toMatchObject({ op: "upsert" });
      expect((c.client_data.postings as { amount: number }[])[1].amount).toBe(900);
    });

    it("keep this device's version", async () => {
      const [c] = await dbB.conflicts.toArray();
      expect((await B.resolveConflict(c.id, "kept_client")).conflicts).toBe(0);
      expect(await amountOn(dbB)).toBe(900);
      expect(await A().sync()).toMatchObject({ conflicts: 0 });
      expect(await amountOn(db)).toBe(900);
    });

    it("keep the version showing", async () => {
      const [c] = await dbB.conflicts.toArray();
      await B.resolveConflict(c.id, "kept_server");
      await A().sync();
      for (const d of [db, dbB]) {
        expect(await amountOn(d)).toBe(700);
        expect(await d.conflicts.count()).toBe(0);
      }
    });

    it("keep both as two transactions", async () => {
      const [c] = await dbB.conflicts.toArray();
      await B.resolveConflict(c.id, "kept_both");
      await A().sync();
      for (const d of [db, dbB]) {
        expect(await amountOn(d)).toBe(700);
        expect(await amountOn(d, `${ENTRY}-copy`)).toBe(900);
      }
    });

    it("resolved on one device, it disappears from the other", async () => {
      expect((await A().sync()).conflicts).toBe(1);
      const [c] = await dbB.conflicts.toArray();
      await B.resolveConflict(c.id, "kept_server");
      expect((await A().sync()).conflicts).toBe(0);
    });

    it("needs a connection to resolve, and nothing is lost offline", async () => {
      const [c] = await dbB.conflicts.toArray();
      server.offline = true;
      await expect(B.resolveConflict(c.id, "kept_client")).rejects.toBeInstanceOf(OfflineError);
      expect(await dbB.conflicts.count()).toBe(1);
    });
  });

  it("edited on one device and deleted on the other: the person chooses", async () => {
    await shared();
    await writeLocal(db, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { postings: postings(700) } });
    await writeLocal(dbB, { entity: "journal_entries", op: "delete", id: ENTRY });
    await A().sync();
    expect((await B.sync()).conflicts).toBe(1);
    expect((await dbB.journal_entries.get(ENTRY))?.deleted_at).toBeNull(); // still live
    const [c] = await dbB.conflicts.toArray();
    await B.resolveConflict(c.id, "kept_client");
    await A().sync();
    for (const d of [db, dbB]) expect((await d.journal_entries.get(ENTRY))?.deleted_at).toBeTruthy();
  });

  it("an amount changed on a transaction deleted elsewhere can be restored", async () => {
    await shared();
    await writeLocal(db, { entity: "journal_entries", op: "delete", id: ENTRY });
    await writeLocal(dbB, { entity: "journal_entries", op: "upsert", id: ENTRY, data: { postings: postings(900) } });
    await A().sync();
    expect((await B.sync()).conflicts).toBe(1);
    const [c] = await dbB.conflicts.toArray();
    await B.resolveConflict(c.id, "kept_client");
    await A().sync();
    for (const d of [db, dbB]) {
      expect((await d.journal_entries.get(ENTRY))?.deleted_at).toBeNull();
      expect(await amountOn(d)).toBe(900);
    }
  });
});

describe("retry after a failed sync", () => {
  it("backs off from 5 seconds to at most 5 minutes", () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4, 7, 20].map((f) => retryDelay(f, mid))).toEqual([5_000, 10_000, 20_000, 40_000, 300_000, 300_000]);
    expect(retryDelay(1, () => 0)).toBe(4_000);
    expect(retryDelay(1, () => 1)).toBe(6_000);
  });
});
