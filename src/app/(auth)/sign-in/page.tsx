"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { useAuth } from "@/features/auth/auth-provider";
import { NotConfigured } from "@/features/auth/not-configured";
import { emailSchema, firstError, friendlyAuthError } from "@/features/auth/validation";

/** Why the person is here again; in both cases nothing on this device was removed. */
function AgainNote() {
  const params = useSearchParams();
  const text = params.get("locked") === "1"
    ? "For your security, sign in with your password to unlock BudgetBook."
    : params.get("again") === "1"
      ? "Your session ended. Sign in with the same account and the changes waiting on this device will sync."
      : null;
  if (!text) return null;
  return <p role="status" className="rounded-xl bg-secondary px-3 py-2.5 text-sm">{text}</p>;
}

export default function SignInPage() {
  const router = useRouter();
  const { user, configured } = useAuth();

  useEffect(() => {
    if (user) router.replace("/dashboard/");
  }, [user, router]);

  if (!configured) return <NotConfigured />;

  return (
    <AuthForm
      title="Welcome back"
      subtitle="Sign in to your accounts, cards and budgets."
      submitLabel="Sign in"
      onSubmit={async (form) => {
        const email = emailSchema.safeParse(form.get("email"));
        if (!email.success) throw new Error(firstError(email)!);
        const password = String(form.get("password") ?? "");
        if (!password) throw new Error("Enter your password.");
        const { error } = await supabase().auth.signInWithPassword({ email: email.data, password });
        if (error) throw new Error(friendlyAuthError(error.message));
        router.replace("/dashboard/");
      }}
      footer={
        <div className="flex flex-col gap-2">
          <Link href="/reset-password/" className="text-primary hover:underline">Forgot your password?</Link>
          <span>
            New here? <Link href="/sign-up/" className="font-medium text-primary hover:underline">Create an account</Link>
          </span>
        </div>
      }
    >
      <Suspense fallback={null}>
        <AgainNote />
      </Suspense>
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
    </AuthForm>
  );
}
