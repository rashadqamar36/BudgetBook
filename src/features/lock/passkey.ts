/**
 * Face ID / Touch ID unlock through a passkey made on this device (WebAuthn, platform
 * authenticator, user verification required). It is a local unlock gate on top of the
 * signed-in session, not a sign-in: the passkey never leaves the device and is never
 * sent to the server. Nothing about the person (name, email) goes into it.
 */

const b64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** Whether this device can unlock with Face ID, Touch ID or another built-in check. */
export async function passkeyAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== "undefined" && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

/** Make the unlock passkey. Returns its id, kept with the lock settings on this device. */
export async function createPasskey(): Promise<string> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "BudgetBook" },
      user: { id: random(16), name: "BudgetBook unlock", displayName: "BudgetBook unlock" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      attestation: "none",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Face ID / Touch ID was not set up.");
  return b64url(cred.rawId);
}

/** Ask for Face ID / Touch ID. True only when the device confirms it checked the person. */
export async function unlockWithPasskey(id: string): Promise<boolean> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id: fromB64url(id), transports: ["internal"] }],
      userVerification: "required",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred || b64url(cred.rawId) !== id) return false;
  const data = new Uint8Array((cred.response as AuthenticatorAssertionResponse).authenticatorData);
  return (data[32] & 0x04) !== 0; // the "user verified" flag
}
