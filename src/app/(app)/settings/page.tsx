import { AccountSection } from "@/features/settings/account-section";
import { ProfileSection } from "@/features/settings/profile-section";
import { SyncCenter } from "@/features/sync/sync-center";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <ProfileSection />
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>Follows your phone by default.</CardDescription>
        </CardHeader>
        <ThemeToggle />
      </Card>
      <SyncCenter />
      <AccountSection />
    </div>
  );
}
