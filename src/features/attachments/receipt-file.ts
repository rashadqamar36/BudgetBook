/**
 * Receipt files: which files are accepted, shrinking phone photos before they are
 * kept, and where they live in storage. The rules match the attachments table and
 * the receipts bucket (supabase/migrations), so a file accepted here is accepted there.
 */
import type { BudgetBookDB, LocalFile } from "@/data/local/db";
import type { LocalWrite } from "@/data/local/mutations";
import { newId } from "@/domain/ids";
import type { Attachment } from "@/domain/types";

export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/heic", "image/webp", "application/pdf"] as const;
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const MAX_RECEIPTS_PER_ENTRY = 5;
/** What the file picker offers. iPhone photos arrive as JPEG or HEIC. */
export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/heic,image/heif,image/webp,application/pdf";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp", "application/pdf": "pdf" };

/** The stored type for a picked file; browsers sometimes leave HEIC files untyped. */
export function receiptType(file: { type: string; name?: string }): string {
  const t = file.type.toLowerCase();
  if (t === "image/heif" || t === "image/heic-sequence" || t === "image/heif-sequence") return "image/heic";
  if (t === "image/jpg" || t === "image/pjpeg") return "image/jpeg";
  if (!t && file.name) {
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext === "heic" || ext === "heif") return "image/heic";
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "pdf") return "application/pdf";
  }
  return t;
}

/** Null when the file can be kept, otherwise what to tell the person. */
export function checkReceipt(file: { type: string; size: number; name?: string }, alreadyAttached = 0): string | null {
  if (alreadyAttached >= MAX_RECEIPTS_PER_ENTRY) return `Up to ${MAX_RECEIPTS_PER_ENTRY} receipts per transaction.`;
  if (!(RECEIPT_TYPES as readonly string[]).includes(receiptType(file))) return "Attach a photo (JPEG, PNG, HEIC, WebP) or a PDF.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_RECEIPT_BYTES) return "Receipts can be up to 10 MB.";
  return null;
}

export function receiptPath(userId: string, entryId: string, attachmentId: string, mimeType: string): string {
  return `${userId}/${entryId}/${attachmentId}.${EXT[mimeType] ?? "bin"}`;
}

export interface PreparedReceipt {
  blob: Blob;
  mimeType: string;
  name: string | null;
}

const MAX_SIDE = 2000;
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;

/**
 * Phone photos are large. Big images are scaled to at most 2000 px and saved as
 * JPEG, which keeps receipts readable at a fraction of the size. PDFs, small
 * images and anything the browser cannot decode are kept as they are.
 */
export async function prepareReceipt(file: File): Promise<PreparedReceipt> {
  const mimeType = receiptType(file);
  const keep = { blob: file as Blob, mimeType, name: file.name || null };
  if (!mimeType.startsWith("image/") || typeof createImageBitmap !== "function") return keep;
  if (file.size <= SHRINK_ABOVE_BYTES && mimeType !== "image/heic") return keep;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return keep; // e.g. HEIC outside Safari: keep the original
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return keep;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return keep;
    return { blob, mimeType: "image/jpeg", name: file.name ? file.name.replace(/\.\w+$/, ".jpg") : null };
  } finally {
    bitmap.close();
  }
}

async function sha256Hex(blob: Blob): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null; // no WebCrypto (insecure context): the hash is optional
  }
}

type Write = (change: LocalWrite) => Promise<void>;

/**
 * Keep a receipt for an entry. The file is stored on the device first; the sync
 * engine uploads it and only then sends the attachment row.
 */
export async function addReceipt(db: BudgetBookDB, write: Write, userId: string, entryId: string, receipt: PreparedReceipt): Promise<string> {
  const id = newId();
  const storage_path = receiptPath(userId, entryId, id, receipt.mimeType);
  const file: LocalFile = {
    id,
    entry_id: entryId,
    storage_path,
    mime_type: receipt.mimeType,
    size_bytes: receipt.blob.size,
    name: receipt.name,
    bytes: await receipt.blob.arrayBuffer(),
    status: "upload",
    created_at: new Date().toISOString(),
  };
  await db.files.put(file);
  try {
    await write({
      entity: "attachments",
      id,
      op: "upsert",
      data: { entry_id: entryId, storage_path, mime_type: receipt.mimeType, size_bytes: receipt.blob.size, sha256: await sha256Hex(receipt.blob) },
    });
  } catch (e) {
    await db.files.delete(id);
    throw e;
  }
  return id;
}

/** Remove a receipt: the row is deleted, and the file is deleted from storage on the next sync. */
export async function removeReceipt(db: BudgetBookDB, write: Write, attachment: Pick<Attachment, "id" | "entry_id" | "storage_path" | "mime_type" | "size_bytes">): Promise<void> {
  const local = await db.files.get(attachment.id);
  if (local && (local.status === "upload" || local.status === "failed")) {
    await db.files.delete(attachment.id); // never reached storage
  } else {
    await db.files.put({
      id: attachment.id,
      entry_id: attachment.entry_id,
      storage_path: attachment.storage_path,
      mime_type: attachment.mime_type,
      size_bytes: attachment.size_bytes,
      name: local?.name ?? null,
      bytes: null,
      status: "remove",
      created_at: local?.created_at ?? new Date().toISOString(),
    });
  }
  await write({ entity: "attachments", id: attachment.id, op: "delete" });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
