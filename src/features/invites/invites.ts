import { supabase } from "@/data/remote/supabase";

/**
 * One-time invite links (supabase/migrations/20261216000100_invite_links.sql).
 * A new account needs a link from the app's owner. Each link makes one account
 * and then stops working, so a forwarded link is useless. The database enforces
 * this on every sign-up; these helpers only talk to it.
 */

/** What the database says about a link, before anyone fills in the sign-up form. */
export type InviteCheck = "open" | "valid" | "used" | "expired" | "cancelled" | "unknown" | "required";

export type InviteStatus = "valid" | "used" | "expired" | "cancelled";

export type Invite = {
  id: string;
  note: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_username: string | null;
  revoked_at: string | null;
  status: InviteStatus;
};

export const INVITE_PARAM = "invite";

export const INVITE_DAY_CHOICES = [1, 3, 7, 30] as const;

/** Invite codes are 64 hex characters. Anything else in the address is ignored. */
export function inviteFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get(INVITE_PARAM)?.trim().toLowerCase() ?? "";
  return /^[0-9a-f]{64}$/.test(raw) ? raw : null;
}

export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/sign-up/?${INVITE_PARAM}=${token}`;
}

/** Why the sign-up form cannot be used, or null when it can. */
export function inviteProblem(check: InviteCheck): string | null {
  switch (check) {
    case "open":
    case "valid":
      return null;
    case "used":
      return "This invite link has already been used. Each link works only once. Ask the person who sent it for a new one.";
    case "expired":
      return "This invite link has expired. Ask the person who sent it for a new one.";
    case "cancelled":
      return "This invite link was cancelled. Ask the person who sent it for a new one.";
    case "unknown":
      return "This invite link isn't valid. Check that you opened the whole link, or ask for a new one.";
    case "required":
      return "You need an invite link to create an account. Ask the person who runs this BudgetBook to send you one.";
  }
}

export async function checkInvite(token: string | null): Promise<InviteCheck> {
  const { data, error } = await supabase().rpc("invite_check", { p_token: token });
  if (error) throw new Error(error.message);
  return data as InviteCheck;
}

export async function isAppOwner(): Promise<boolean> {
  const { data, error } = await supabase().rpc("is_app_owner");
  if (error) throw new Error(error.message);
  return data === true;
}

export async function createInvite(note: string, days: number): Promise<string> {
  const { data, error } = await supabase().rpc("invite_create", { p_note: note, p_days: days });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function listInvites(): Promise<Invite[]> {
  const { data, error } = await supabase().rpc("invite_list");
  if (error) throw new Error(error.message);
  return (data ?? []) as Invite[];
}

export async function cancelInvite(id: string): Promise<void> {
  const { error } = await supabase().rpc("invite_revoke", { p_id: id });
  if (error) throw new Error(error.message);
}
