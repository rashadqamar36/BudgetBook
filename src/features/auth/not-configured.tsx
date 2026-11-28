import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function NotConfigured() {
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>Connect Supabase to continue</CardTitle>
          <CardDescription>
            Copy <code>.env.example</code> to <code>.env.local</code>, add your Supabase URL and publishable key, then
            restart <code>pnpm dev</code>. The README walks through it step by step.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
