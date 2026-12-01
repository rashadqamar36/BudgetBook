/**
 * Web Push on this device. On iPhone this works only in the app added to the Home
 * Screen (iOS 16.4 or later), and only after the person taps a button: Safari
 * refuses permission prompts that are not a direct response to a tap.
 *
 * The browser gives an endpoint and two public keys; they are saved through the
 * save_push_subscription RPC. The server's VAPID private key never reaches the app.
 */
import { supabase } from "@/data/remote/supabase";

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export type PushSupport =
  /** Push can be turned on here */
  | "ready"
  /** iPhone or iPad in Safari: add to the Home Screen first */
  | "needs-home-screen"
  /** This browser has no Web Push */
  | "unsupported"
  /** The app was built without a VAPID public key */
  | "not-configured";

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  const hasApi = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (isIos() && !isStandalone()) return "needs-home-screen";
  if (!hasApi) return "unsupported";
  if (!VAPID_PUBLIC_KEY) return "not-configured";
  return "ready";
}

/** The VAPID key as the bytes PushManager expects. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error("The app is still installing. Try again in a moment.");
  return reg;
}

/** The subscription this device has now, if any. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "ready") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Ask permission (from a tap), subscribe, and save the subscription for this person. */
export async function enablePush(deviceId: string | null): Promise<void> {
  const support = pushSupport();
  if (support !== "ready") throw new Error(support === "needs-home-screen" ? "Add BudgetBook to your Home Screen first." : "Notifications are not available here.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked. Allow them in Settings > Notifications > BudgetBook.");
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY) }));
  const json = sub.toJSON();
  const { error } = await supabase().rpc("save_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? "",
    p_auth: json.keys?.auth ?? "",
    p_device_id: deviceId,
  });
  if (error) throw new Error(error.message);
}

/** Stop push on this device. */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const { error } = await supabase().rpc("delete_push_subscription", { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
  if (error) throw new Error(error.message);
}
