// send-reminders: sends the Web Push reminders that are due, once each.
//
// Called every 30 minutes by a scheduled job (pg_cron + pg_net, see docs/DEPLOYMENT.md)
// with the header  Authorization: Bearer <CRON_SECRET>. Nothing else can trigger it.
//
// Secrets (supabase secrets set ...), never in the app or the repository:
//   CRON_SECRET          a long random string shared with the scheduled job
//   VAPID_PUBLIC_KEY     the same public key the app is built with
//   VAPID_PRIVATE_KEY    its private half
//   VAPID_SUBJECT        mailto: or https: contact for the push services
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

interface Reminder {
  user_id: string;
  key: string;
  title: string;
  body: string;
  url: string;
}

interface Subscription {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const env = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

/** Constant-time comparison, so the secret cannot be guessed byte by byte. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!given || !sameSecret(given, env("CRON_SECRET"))) return new Response("Unauthorized", { status: 401 });

  webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  const { data: due, error } = await db.rpc("due_reminders");
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const reminders = (due ?? []) as Reminder[];
  if (reminders.length === 0) return Response.json({ due: 0, sent: 0 });

  const users = [...new Set(reminders.map((r) => r.user_id))];
  const { data: subs, error: subError } = await db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", users);
  if (subError) return Response.json({ error: subError.message }, { status: 500 });
  const byUser = new Map<string, Subscription[]>();
  for (const s of (subs ?? []) as Subscription[]) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

  const sent: { user_id: string; key: string }[] = [];
  const gone: string[] = [];
  let failed = 0;
  for (const r of reminders) {
    let delivered = false;
    for (const s of byUser.get(r.user_id) ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: r.title, body: r.body, url: r.url, tag: r.key }),
          { TTL: 60 * 60 * 24, urgency: "normal" },
        );
        delivered = true;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(s.id); // the browser dropped this subscription
        else failed++;
      }
    }
    // Mark it sent once any device got it; a reminder no device took is tried next run.
    if (delivered) sent.push({ user_id: r.user_id, key: r.key });
  }

  if (sent.length) {
    const { error: markError } = await db.rpc("mark_reminders_sent", { p_items: sent });
    if (markError) return Response.json({ error: markError.message, sent: sent.length }, { status: 500 });
  }
  if (gone.length) await db.from("push_subscriptions").delete().in("id", [...new Set(gone)]);
  await db.rpc("prune_reminder_log");

  // Counts only: no titles, amounts or ids in the logs.
  return Response.json({ due: reminders.length, sent: sent.length, failed, removed: gone.length });
});
