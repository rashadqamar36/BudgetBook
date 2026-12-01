"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { useAuth } from "@/features/auth/auth-provider";
import { NotConfigured } from "@/features/auth/not-configured";
import { PinInput } from "@/features/auth/pin-input";
import { firstError, friendlyAuthError, pinSchema, usernameSchema, usernameToEmail } from "@/features/auth/validation";

export default function SignUpPage() {
  const { configured } = useAuth();
  if (!configured) return <NotConfigured />;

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
          options: { data: { username: username.data } },
        });
        if (error) throw new Error(friendlyAuthError(error.message));
        // No session means Supabase still wants an email confirmation, which can never arrive.
        if (!data.session) throw new Error(friendlyAuthError("email not confirmed"));
        window.location.replace("/dashboard/");
      }}
      footer={
        <span>
          Already have an account? <Link href="/sign-in/" className="font-medium text-primary hover:underline">Sign in</Link>
        </span>
      }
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
