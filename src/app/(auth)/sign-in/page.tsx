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
import { friendlyAuthError, loginIdentifier } from "@/features/auth/validation";

/** Why the person is here again; in both cases nothing on this device was removed. */
function AgainNote() {
  const params = useSearchParams();
  const text = params.get("locked") === "1"
    ? "For your security, sign in with your username and PIN to unlock BudgetBook."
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
        const login = loginIdentifier(form.get("username"));
        if ("error" in login) throw new Error(login.error);
        const pin = String(form.get("pin") ?? "");
        if (!pin) throw new Error("Enter your PIN.");
        const { error } = await supabase().auth.signInWithPassword({ email: login.email, password: pin });
        if (error) throw new Error(friendlyAuthError(error.message));
        router.replace("/dashboard/");
      }}
      footer={
        <div className="flex flex-col gap-2">
          <span>
            New here? Open the invite link you were sent to <Link href="/sign-up/" className="font-medium text-primary hover:underline">create an account</Link>.
          </span>
          <span className="text-xs">Forgot your PIN? It can&apos;t be reset by email. Ask whoever runs this BudgetBook to reset it.</span>
        </div>
      }
    >
      <Suspense fallback={null}>
        <AgainNote />
      </Suspense>
      <div className="grid gap-2">
        <Label htmlFor="username">Username</Label>
        <Input id="username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="pin">PIN</Label>
        {/* no maxLength here so older email accounts can still type their password */}
        <Input id="pin" name="pin" type="password" inputMode="numeric" autoComplete="current-password" required />
      </div>
    </AuthForm>
  );
}
