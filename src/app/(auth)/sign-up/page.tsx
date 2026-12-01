"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { useAuth } from "@/features/auth/auth-provider";
import { NotConfigured } from "@/features/auth/not-configured";
import { emailSchema, firstError, friendlyAuthError, passwordSchema } from "@/features/auth/validation";

export default function SignUpPage() {
  const { configured } = useAuth();
  if (!configured) return <NotConfigured />;

  return (
    <AuthForm
      title="Create your account"
      subtitle="Your data is private to you and protected on the server by row-level security."
      submitLabel="Create account"
      onSubmit={async (form) => {
        const email = emailSchema.safeParse(form.get("email"));
        if (!email.success) throw new Error(firstError(email)!);
        const password = passwordSchema.safeParse(form.get("password"));
        if (!password.success) throw new Error(firstError(password)!);
        if (form.get("password") !== form.get("confirm")) throw new Error("Passwords do not match.");

        const { data, error } = await supabase().auth.signUp({
          email: email.data,
          password: password.data,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback/` },
        });
        if (error) throw new Error(friendlyAuthError(error.message));
        if (!data.session) return "Check your email and tap the link to confirm your account.";
        window.location.replace("/dashboard/");
      }}
      footer={
        <span>
          Already have an account? <Link href="/sign-in/" className="font-medium text-primary hover:underline">Sign in</Link>
        </span>
      }
    >
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" required aria-describedby="pw-hint" />
        <p id="pw-hint" className="text-xs text-muted-foreground">At least 10 characters with an uppercase letter, a lowercase letter and a number.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="confirm">Confirm password</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </div>
    </AuthForm>
  );
}
