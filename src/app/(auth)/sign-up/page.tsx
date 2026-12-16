"use client";

import { Loader2, TicketX } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { useAuth } from "@/features/auth/auth-provider";
import { NotConfigured } from "@/features/auth/not-configured";
import { PinInput } from "@/features/auth/pin-input";
import { checkInvite, inviteFromSearch, inviteProblem, type InviteCheck } from "@/features/invites/invites";
import { firstError, friendlyAuthError, pinSchema, usernameSchema, usernameToEmail } from "@/features/auth/validation";

const signInLink = (
  <span>
    Already have an account? <Link href="/sign-in/" className="font-medium text-primary hover:underline">Sign in</Link>
  </span>
);

/**
 * New accounts need a one-time invite link (/sign-up/?invite=...). The link is
 * checked first so a used or forwarded link says so before the form is filled in;
 * the database checks it again, for real, when the account is made.
 */
export default function SignUpPage() {
  const { configured } = useAuth();
  if (!configured) return <NotConfigured />;
  return <InviteGate />;
}

function InviteGate() {
  const [state, setState] = useState<{ token: string | null; check: InviteCheck | "offline" } | null>(null);

  useEffect(() => {
    const token = inviteFromSearch(window.location.search);
    checkInvite(token).then(
      (check) => setState({ token, check }),
      () => setState({ token, check: "offline" }),
    );
  }, []);

  if (state === null) {
    return (
      <Card className="items-center gap-3 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin" /> Checking your invite link…
      </Card>
    );
  }
  const { token, check } = state;

  const problem =
    check === "offline" ? "No connection. Creating an account needs the internet. Connect and open the link again." : inviteProblem(check);
  if (problem) {
    return (
      <Card className="gap-4 p-6">
        <span className="grid size-11 place-items-center rounded-2xl bg-destructive/12 text-destructive"><TicketX className="size-5" /></span>
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">Can&apos;t create an account</h1>
          <p role="alert" className="text-sm text-muted-foreground">{problem}</p>
        </div>
        <div className="text-sm text-muted-foreground">{signInLink}</div>
      </Card>
    );
  }
  return <SignUpForm token={token} />;
}

function SignUpForm({ token }: { token: string | null }) {
  return (
    <AuthForm
      title="Create your account"
      subtitle="Pick a username and a 6-digit PIN. No email needed. Your data is private to you."
      submitLabel="Create account"
      onSubmit={async (form) => {
        const username = usernameSchema.safeParse(form.get("username"));
        if (!username.success) throw new Error(firstError(username)!);
        const pin = pinSchema.safeParse(form.get("pin"));
        if (!pin.success) throw new Error(firstError(pin)!);
        if (form.get("pin") !== form.get("confirm")) throw new Error("The PINs do not match.");

        const { data, error } = await supabase().auth.signUp({
          email: usernameToEmail(username.data),
          password: pin.data,
          options: { data: token ? { username: username.data, invite: token } : { username: username.data } },
        });
        if (error) throw new Error(friendlyAuthError(error.message));
        // No session means Supabase still wants an email confirmation, which can never arrive.
        if (!data.session) throw new Error(friendlyAuthError("email not confirmed"));
        window.location.replace("/dashboard/");
      }}
      footer={signInLink}
    >
      <div className="grid gap-2">
        <Label htmlFor="username">Username</Label>
        <Input id="username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required aria-describedby="user-hint" />
        <p id="user-hint" className="text-xs text-muted-foreground">3 to 40 letters or numbers. You can also use - and _.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="pin">PIN</Label>
        <PinInput id="pin" name="pin" autoComplete="new-password" aria-describedby="pin-hint" />
        <p id="pin-hint" className="text-xs text-muted-foreground">6 digits. Avoid easy ones like 123456 or 111111. There is no email reset, so keep it somewhere safe.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="confirm">Confirm PIN</Label>
        <PinInput id="confirm" name="confirm" autoComplete="new-password" />
      </div>
    </AuthForm>
  );
}
