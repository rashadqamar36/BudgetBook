"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { useAuth } from "@/features/auth/auth-provider";
import { NotConfigured } from "@/features/auth/not-configured";
import { emailSchema, firstError, friendlyAuthError } from "@/features/auth/validation";

export default function ResetPasswordPage() {
  const { configured } = useAuth();
  if (!configured) return <NotConfigured />;

  return (
    <AuthForm
      title="Reset your password"
      subtitle="We'll email you a link to choose a new one."
      submitLabel="Send reset link"
      onSubmit={async (form) => {
        const email = emailSchema.safeParse(form.get("email"));
        if (!email.success) throw new Error(firstError(email)!);
        const { error } = await supabase().auth.resetPasswordForEmail(email.data, {
          redirectTo: `${window.location.origin}/auth/callback/?next=/update-password/`,
        });
        if (error) throw new Error(friendlyAuthError(error.message));
        return "If an account exists for that email, a reset link is on its way.";
      }}
      footer={<Link href="/sign-in/" className="text-primary hover:underline">Back to sign in</Link>}
    >
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" required />
      </div>
    </AuthForm>
  );
}
