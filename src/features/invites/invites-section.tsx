"use client";

import { Check, Copy, Link2, Loader2, Share2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useAuth } from "@/features/auth/auth-provider";
import {
  cancelInvite,
  createInvite,
  INVITE_DAY_CHOICES,
  inviteLink,
  isAppOwner,
  listInvites,
  type Invite,
  type InviteStatus,
} from "./invites";

const STATUS: Record<InviteStatus, { label: string; variant: "primary" | "success" | "default" | "destructive" }> = {
  valid: { label: "Waiting", variant: "primary" },
  used: { label: "Used", variant: "success" },
  expired: { label: "Expired", variant: "default" },
  cancelled: { label: "Cancelled", variant: "destructive" },
};

const day = (iso: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(iso));

/**
 * The owner's invite links. Each link makes one account, then stops working, so a
 * link passed on to someone else is useless. Only the owner sees this section.
 * It needs the internet; offline it stays hidden.
 */
export function InvitesSection() {
  const { user } = useAuth();
  const [owner, setOwner] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [note, setNote] = useState("");
  const [days, setDays] = useState(3);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ link: string; note: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => setInvites(await listInvites()), []);

  useEffect(() => {
    if (!user) return;
    let live = true;
    isAppOwner()
      .then(async (yes) => {
        if (!live || !yes) return;
        setOwner(true);
        setInvites(await listInvites());
      })
      // Say why instead of hiding the section, so a setup problem can be seen.
      .catch((err) => {
        if (live && navigator.onLine !== false) setCheckError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      live = false;
    };
  }, [user]);

  if (!owner && checkError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Invite someone</CardTitle>
          <CardDescription>Invite links could not be loaded. Send a screenshot of this to whoever set up BudgetBook.</CardDescription>
        </CardHeader>
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2.5 font-mono text-xs break-all text-destructive">{checkError}</p>
      </Card>
    );
  }
  if (!owner) return null;

  async function make() {
    setBusy(true);
    try {
      const token = await createInvite(note, days);
      setFresh({ link: inviteLink(window.location.origin, token), note: note.trim() });
      setCopied(false);
      setNote("");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not make the link. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy. Press and hold the link to copy it.");
    }
  }

  async function share(link: string) {
    try {
      await navigator.share({ title: "BudgetBook invite", text: "Your BudgetBook invite. This link works only once.", url: link });
    } catch {
      /* closed the share sheet */
    }
  }

  async function cancel(id: string) {
    try {
      await cancelInvite(id);
      await refresh();
      toast.success("Link cancelled");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not cancel the link");
    }
  }

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite someone</CardTitle>
        <CardDescription>
          Each link works once. After one person makes an account with it, the link stops working, so it is no use to anyone they forward it to.
        </CardDescription>
      </CardHeader>

      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="invite-note">Who is it for? (only you see this)</Label>
          <Input id="invite-note" value={note} maxLength={60} placeholder="e.g. Ali" onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="invite-days">Link stops working after</Label>
          <NativeSelect id="invite-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {INVITE_DAY_CHOICES.map((d) => (
              <option key={d} value={d}>{d === 1 ? "1 day" : `${d} days`}</option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" disabled={busy} className="justify-self-start">
          {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Make invite link
        </Button>
      </form>

      {fresh && (
        <div role="status" className="grid gap-3 rounded-2xl bg-accent/50 p-3">
          <p className="text-sm font-medium">
            Link ready{fresh.note ? ` for ${fresh.note}` : ""}. Send it now: it is shown only this once.
          </p>
          <Input readOnly value={fresh.link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
          <div className="flex flex-wrap gap-2">
            {canShare && (
              <Button type="button" onClick={() => void share(fresh.link)}><Share2 /> Share</Button>
            )}
            <Button type="button" variant="outline" onClick={() => void copy(fresh.link)}>
              {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
        </div>
      )}

      {invites.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Your invite links">
          {invites.map((i) => {
            const s = STATUS[i.status];
            return (
              <li key={i.id} className="flex min-w-0 items-center gap-3 rounded-xl bg-secondary/60 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{i.note ?? "Invite link"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {i.status === "used" && i.used_at
                      ? `Account “${i.used_username ?? "?"}” made ${day(i.used_at)}`
                      : i.status === "valid"
                        ? `Works until ${day(i.expires_at)}`
                        : `Made ${day(i.created_at)}`}
                  </p>
                </div>
                <Badge variant={s.variant}>{s.label}</Badge>
                {i.status === "valid" && (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Cancel link${i.note ? ` for ${i.note}` : ""}`} onClick={() => void cancel(i.id)}>
                    <X />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
