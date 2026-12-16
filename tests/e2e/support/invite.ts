/**
 * New accounts need a one-time invite link. The tests mint one with the
 * server-only invite_create_admin function, using the local Supabase service
 * role key (never shipped in the app). CI exports it; locally run:
 *   eval "$(supabase status -o env)"; export SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
 */
export async function newInviteCode(): Promise<string> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.API_URL ?? "http://127.0.0.1:54321";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SERVICE_ROLE_KEY;
  if (!key) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY (from `supabase status -o env`) so the tests can make invite links.");
  const res = await fetch(`${url}/rest/v1/rpc/invite_create_admin`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_note: "e2e", p_days: 1 }),
  });
  if (!res.ok) throw new Error(`Could not make an invite link: ${res.status} ${await res.text()}`);
  return (await res.json()) as string;
}

/** The sign-up address with a fresh one-time invite. */
export async function signUpPath(): Promise<string> {
  return `/sign-up/?invite=${await newInviteCode()}`;
}
