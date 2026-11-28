"use client";

import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/** Shared frame for the sign-in, sign-up and password screens. */
export function AuthForm({
  title,
  subtitle,
  submitLabel,
  onSubmit,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  submitLabel: string;
  onSubmit: (form: FormData) => Promise<string | void>;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await onSubmit(new FormData(e.currentTarget));
      if (message) setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="gap-6 p-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      <form onSubmit={handle} className="flex flex-col gap-4" noValidate>
        {children}
        {error && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-success/10 px-3 py-2.5 text-sm text-success">{notice}</p>}
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} {submitLabel}
        </Button>
      </form>
      {footer && <div className="text-center text-sm text-muted-foreground">{footer}</div>}
    </Card>
  );
}
