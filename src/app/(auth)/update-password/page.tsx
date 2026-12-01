"use client";

import { supabase } from "@/data/remote/supabase";
import { Label } from "@/components/ui/label";
import { AuthForm } from "@/features/auth/auth-form";
import { AuthGate } from "@/features/auth/auth-gate";
import { PinInput } from "@/features/auth/pin-input";
import { firstError, friendlyAuthError, pinSchema } from "@/features/auth/validation";

/** Change the 6-digit sign-in PIN while signed in. */
export default function UpdatePasswordPage() {
  return (
    <AuthGate>
      <AuthForm
        title="Change your PIN"
        subtitle="Use the new PIN next time you sign in, on every device."
        submitLabel="Save PIN"
        onSubmit={async (form) => {
          const pin = pinSchema.safeParse(form.get("pin"));
          if (!pin.success) throw new Error(firstError(pin)!);
          if (form.get("pin") !== form.get("confirm")) throw new Error("The PINs do not match.");
          const { error } = await supabase().auth.updateUser({ password: pin.data });
          if (error) throw new Error(friendlyAuthError(error.message));
          window.location.replace("/settings/");
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="pin">New PIN</Label>
          <PinInput id="pin" name="pin" autoComplete="new-password" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirm">Confirm new PIN</Label>
          <PinInput id="confirm" name="confirm" autoComplete="new-password" />
        </div>
      </AuthForm>
    </AuthGate>
  );
}
