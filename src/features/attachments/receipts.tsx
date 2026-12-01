"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { CloudUpload, FileText, ImageOff, Loader2, Paperclip, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Attachment } from "@/domain/types";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { checkReceipt, formatBytes, MAX_RECEIPTS_PER_ENTRY, prepareReceipt, RECEIPT_ACCEPT, type PreparedReceipt } from "./receipt-file";

type Shown = Pick<Attachment, "id" | "entry_id" | "storage_path" | "mime_type" | "size_bytes">;

/** An object URL for a receipt: from the device, or downloaded once (and kept) when online. */
function useReceiptUrl(attachment: Shown | null): { url: string | null; failed: boolean } {
  const { engine } = useSync();
  const [state, setState] = useState<{ id: string | null; url: string | null; failed: boolean }>({ id: null, url: null, failed: false });
  useEffect(() => {
    if (!attachment || !engine) return;
    let url: string | null = null;
    let cancelled = false;
    engine
      .receiptFile(attachment)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setState({ id: attachment.id, url, failed: false });
      })
      .catch(() => !cancelled && setState({ id: attachment.id, url: null, failed: true }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment, engine]);
  return state.id === attachment?.id ? { url: state.url, failed: state.failed } : { url: null, failed: false };
}

/** Upload state of receipts saved on this device. */
function useFileStates(ids: string[]): Map<string, { status: string; error?: string }> {
  const { db } = useSync();
  const key = ids.join(",");
  const rows = useLiveQuery(async () => (db && ids.length ? db.files.where("id").anyOf(ids).toArray() : []), [db, key]);
  return new Map((rows ?? []).map((r) => [r.id, { status: r.status, error: r.error }]));
}

function Thumb({ attachment, onOpen }: { attachment: Shown; onOpen: (url: string) => void }) {
  const { url, failed } = useReceiptUrl(attachment);
  const isPdf = attachment.mime_type === "application/pdf";
  const label = isPdf ? "Open PDF receipt" : "Open receipt photo";
  if (isPdf) {
    return (
      <a href={url ?? undefined} target="_blank" rel="noreferrer" aria-label={label} aria-disabled={!url}
        className="flex size-20 flex-col items-center justify-center gap-1 rounded-xl border bg-secondary text-xs text-muted-foreground">
        <FileText className="size-6" /> PDF
      </a>
    );
  }
  return (
    <button type="button" aria-label={label} disabled={!url} onClick={() => url && onOpen(url)}
      className="grid size-20 place-items-center overflow-hidden rounded-xl border bg-secondary text-muted-foreground">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable asset
        <img src={url} alt="" className="size-full object-cover" />
      ) : failed ? (
        <ImageOff className="size-5" />
      ) : (
        <Loader2 className="size-5 animate-spin" />
      )}
    </button>
  );
}

/** Receipts of a saved entry, for the details view. */
export function ReceiptGallery({ attachments }: { attachments: Shown[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const states = useFileStates(attachments.map((a) => a.id));
  if (!attachments.length) return null;
  const waiting = attachments.filter((a) => states.get(a.id)?.status === "upload").length;
  const failed = attachments.filter((a) => states.get(a.id)?.status === "failed");
  return (
    <div className="flex flex-col gap-2" data-testid="receipts">
      <div className="flex flex-wrap gap-2">
        {attachments.map((a) => (
          <Thumb key={a.id} attachment={a} onOpen={setOpen} />
        ))}
      </div>
      {waiting > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CloudUpload className="size-3.5" /> {waiting === 1 ? "Receipt uploads" : `${waiting} receipts upload`} when you are online.
        </p>
      )}
      {failed.map((a) => (
        <p key={a.id} className="flex items-center gap-1.5 text-xs text-destructive">
          <TriangleAlert className="size-3.5" /> A receipt could not be uploaded: {states.get(a.id)?.error}. Remove it and try another file.
        </p>
      ))}
      {open && (
        <div role="dialog" aria-label="Receipt" className="fixed inset-0 z-[60] flex flex-col bg-black/90 p-4 pt-[max(1rem,env(safe-area-inset-top))]" onClick={() => setOpen(null)}>
          <button type="button" aria-label="Close receipt" className="ml-auto grid size-10 place-items-center rounded-full bg-white/15 text-white" onClick={() => setOpen(null)}>
            <X className="size-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
          <img src={open} alt="Receipt" className="m-auto max-h-[85dvh] max-w-full rounded-lg object-contain" />
        </div>
      )}
    </div>
  );
}

export interface DraftReceipt extends PreparedReceipt {
  key: string;
  preview: string | null;
}

/** Pick receipts in a form. New files are kept until the form is saved; saved ones can be marked for removal. */
export function ReceiptPicker({
  saved,
  removed,
  onToggleRemove,
  drafts,
  onDrafts,
}: {
  saved: Shown[];
  removed: Set<string>;
  onToggleRemove: (id: string) => void;
  drafts: DraftReceipt[];
  onDrafts: (next: DraftReceipt[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = saved.filter((a) => !removed.has(a.id)).length + drafts.length;

  useEffect(() => () => drafts.forEach((d) => d.preview && URL.revokeObjectURL(d.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setBusy(true);
    const next = [...drafts];
    try {
      for (const file of Array.from(files)) {
        const problem = checkReceipt(file, count + (next.length - drafts.length));
        if (problem) {
          setError(problem);
          break;
        }
        const prepared = await prepareReceipt(file);
        const tooBig = checkReceipt({ type: prepared.mimeType, size: prepared.blob.size });
        if (tooBig) {
          setError(tooBig);
          break;
        }
        next.push({ ...prepared, key: `${Date.now()}-${next.length}`, preview: prepared.mimeType.startsWith("image/") ? URL.createObjectURL(prepared.blob) : null });
      }
    } finally {
      setBusy(false);
      onDrafts(next);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {saved.map((a) => (
          <div key={a.id} className={cn("relative", removed.has(a.id) && "opacity-40")}>
            <Thumb attachment={a} onOpen={() => {}} />
            <button type="button" onClick={() => onToggleRemove(a.id)} aria-label={removed.has(a.id) ? "Keep receipt" : "Remove receipt"}
              className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full border bg-card shadow-sm">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        {drafts.map((d) => (
          <div key={d.key} className="relative">
            <div className="grid size-20 place-items-center overflow-hidden rounded-xl border bg-secondary text-xs text-muted-foreground">
              {d.preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local object URL
                <img src={d.preview} alt="" className="size-full object-cover" />
              ) : (
                <span className="flex flex-col items-center gap-1"><FileText className="size-6" /> PDF</span>
              )}
            </div>
            <span className="absolute inset-x-0 bottom-0 rounded-b-xl bg-black/55 px-1 text-center text-[10px] text-white">{formatBytes(d.blob.size)}</span>
            <button type="button" aria-label="Remove new receipt"
              onClick={() => {
                if (d.preview) URL.revokeObjectURL(d.preview);
                onDrafts(drafts.filter((x) => x.key !== d.key));
              }}
              className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full border bg-card shadow-sm">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        {count < MAX_RECEIPTS_PER_ENTRY && (
          <Button type="button" variant="outline" className="h-20 w-20 flex-col gap-1 rounded-xl text-xs" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="animate-spin" /> : <Paperclip />} {count ? "Add" : "Attach"}
          </Button>
        )}
      </div>
      <input ref={input} type="file" accept={RECEIPT_ACCEPT} multiple className="sr-only" tabIndex={-1} aria-label="Receipt file" onChange={(e) => void pick(e.target.files)} />
      {error ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : (
        <p className="text-xs text-muted-foreground">A photo or PDF, up to 10 MB. Large photos are made smaller. Stored privately.</p>
      )}
    </div>
  );
}
