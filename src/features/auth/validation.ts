import { z } from "zod";

/**
 * Sign-in is a username and a 6-digit PIN. Supabase Auth still keys accounts by
 * email, so each username maps to an internal address on a reserved domain
 * (RFC 2606 ".invalid") that can never receive mail. Nothing is ever emailed to
 * it: "Confirm email" must be off in the Supabase dashboard.
 */
export const USERNAME_DOMAIN = "users.budgetbook.invalid";

export const PIN_LENGTH = 6;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Use at least 3 characters for your username.")
  .max(40, "Use at most 40 characters for your username.")
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use only letters, numbers, - and _ in your username, starting with a letter or number.");

/** True for PINs that are guessed first: one digit repeated, or a straight run like 123456 / 654321. */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const steps = new Set<number>();
  for (let i = 1; i < pin.length; i++) steps.add((Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  return steps.size === 1 && (steps.has(1) || steps.has(9));
}

export const pinSchema = z
  .string()
  .regex(new RegExp(`^\\d{${PIN_LENGTH}}$`), `Your PIN must be exactly ${PIN_LENGTH} digits.`)
  .refine((pin) => !isWeakPin(pin), "That PIN is too easy to guess. Avoid repeated digits and runs like 123456.");

export function usernameToEmail(username: string): string {
  return `${username}@${USERNAME_DOMAIN}`;
}

/**
 * What to sign in with. Accounts made before usernames used a real email and a
 * password, so anything with an "@" is still treated as an email.
 */
export function loginIdentifier(raw: unknown): { email: string } | { error: string } {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return { error: "Enter your username." };
  if (value.includes("@")) {
    const email = z.string().email().safeParse(value);
    return email.success ? { email: email.data } : { error: "Enter your username." };
  }
  const username = usernameSchema.safeParse(value);
  return username.success ? { email: usernameToEmail(username.data) } : { error: "Username or PIN is incorrect." };
}

/** The name to show for a signed-in user: their username, or the email of an older account. */
export function displayLogin(email: string | null | undefined): string {
  if (!email) return "";
  const suffix = `@${USERNAME_DOMAIN}`;
  return email.endsWith(suffix) ? email.slice(0, -suffix.length) : email;
}

export function firstError(result: { success: boolean; error?: z.ZodError }): string | null {
  return result.success ? null : (result.error?.issues[0]?.message ?? "Check your details.");
}

/** Supabase error messages, said plainly. */
export function friendlyAuthError(message: string): string {
  // Sign-up refused by the invite check (Supabase Auth usually hides the reason behind "Database error").
  if (/BB_INVITE_REQUIRED/.test(message))
    return "You need an invite link to create an account. Ask the person who runs this BudgetBook to send you one.";
  if (/BB_INVITE_USED|database error saving new user/i.test(message))
    return "This invite link has already been used, has expired or was cancelled. Each link works only once. Ask for a new one.";
  if (/invalid login credentials/i.test(message)) return "Username or PIN is incorrect.";
  if (/already registered|already exists/i.test(message)) return "That username is taken. Pick another, or sign in if it's yours.";
  if (/email not confirmed|email address .* is invalid|error sending confirmation/i.test(message))
    return "Sign-up isn't finished being set up: in Supabase, turn off \"Confirm email\" and try again.";
  if (/password should|weak/i.test(message))
    return "Supabase rejected the PIN. In Supabase, set the minimum password length to 6 with no character requirements.";
  if (/rate limit|too many/i.test(message)) return "Too many attempts. Please wait a few minutes and try again.";
  if (/fetch|network/i.test(message)) return "No connection. Signing in needs the internet the first time.";
  return message;
}
