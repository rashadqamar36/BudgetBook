"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/data/remote/supabase";
import { AuthForm } from "@/features/auth/auth-form";
import { AuthGate } from "@/features/auth/auth-gate";
import { firstError, friendlyAuthError, passwordSchema } from "@/features/auth/validation";

export default function UpdatePasswordPage() {
  return (
    <AuthGate>
      <AuthForm
        title="Choose a new password"
        submitLabel="Save password"
        onSubmit={async (form) => {
          const password = passwordSchema.safeParse(form.get("password"));
          if (!password.success) throw new Error(firstError(password)!);
          if (form.get("password") !== form.get("confirm")) throw new Error("Passwords do not match.");
          const { error } = await supabase().auth.updateUser({ password: password.data });
          if (error) throw new Error(friendlyAuthError(error.message));
          window.location.replace("/dashboard/");
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="password">New password</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
        </div>
      </AuthForm>
    </AuthGate>
  );
}
