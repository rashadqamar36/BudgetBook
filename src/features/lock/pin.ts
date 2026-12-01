/**
 * The optional app lock's PIN. It never leaves the device: only a salted PBKDF2
 * hash is kept, in this person's local database. A short PIN can be guessed from a
 * copy of the hash, so the real protection is the attempt limit: after
 * MAX_ATTEMPTS wrong PINs the app asks for the account sign-in (username and PIN) instead.
 */

export const MAX_ATTEMPTS = 5;
const ITERATIONS = 210_000;

export interface LockSettings {
  salt: string;
  hash: string;
  iterations: number;
  /** Minutes away (or idle) before the app locks; 0 locks every time it is left. */
  lockAfterMinutes: number;
  failedAttempts: number;
  /** Face ID / Touch ID: a passkey on this device, used only to unlock */
  passkeyId: string | null;
  /** Set after too many wrong PINs; cleared by signing in again */
  requirePassword: boolean;
}

export const LOCK_META_KEY = "app_lock";
export const LOCK_AFTER_CHOICES = [0, 1, 5, 15] as const;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return hex(new Uint8Array(bits));
}

/** Why a PIN cannot be used, or null when it is fine. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return "Use 4 to 6 digits.";
  if (/^(\d)\1+$/.test(pin)) return "Avoid repeating one digit.";
  const digits = [...pin].map(Number);
  const steps = digits.slice(1).map((d, i) => d - digits[i]);
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return "Avoid a run like 1234.";
  return null;
}

export async function hashPin(pin: string, iterations = ITERATIONS): Promise<Pick<LockSettings, "salt" | "hash" | "iterations">> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: hex(salt), hash: await derive(pin, salt, iterations), iterations };
}

export async function verifyPin(pin: string, stored: Pick<LockSettings, "salt" | "hash" | "iterations">): Promise<boolean> {
  const candidate = await derive(pin, unhex(stored.salt), stored.iterations);
  // compare every character, so the time taken does not hint at how much matched
  let diff = candidate.length ^ stored.hash.length;
  for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ (stored.hash.charCodeAt(i) || 0);
  return diff === 0;
}

/** Whether the app should lock now, given when it was last used or left. */
export function shouldLock(lastActive: number, now: number, lockAfterMinutes: number): boolean {
  return now - lastActive >= Math.max(0, lockAfterMinutes) * 60_000;
}
