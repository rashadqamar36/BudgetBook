import { BackupSection } from "@/features/backup/backup-section";
import { LockSection } from "@/features/lock/lock-section";
import { InvitesSection } from "@/features/invites/invites-section";
import { AccountSection } from "@/features/settings/account-section";
import { ProfileSection } from "@/features/settings/profile-section";
import { RemindersSection } from "@/features/reminders/reminders-section";
import { SyncCenter } from "@/features/sync/sync-center";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChevronRight, FileUp, Tags } from "lucide-react";
import Link from "next/link";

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
      <Link href="/settings/categories/" className="block">
        <Card className="flex-row items-center gap-3 transition-colors hover:bg-accent/40">
          <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground"><Tags className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold">Categories</p>
            <p className="text-sm text-muted-foreground">Add your own, group them, archive the ones you do not use.</p>
          </div>
          <ChevronRight className="size-5 text-muted-foreground" />
        </Card>
      </Link>
      <Link href="/settings/import/" className="block">
        <Card className="flex-row items-center gap-3 transition-colors hover:bg-accent/40">
          <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground"><FileUp className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold">Import a statement</p>
            <p className="text-sm text-muted-foreground">Bring in a bank or card statement saved as CSV. Duplicates are skipped.</p>
          </div>
          <ChevronRight className="size-5 text-muted-foreground" />
        </Card>
      </Link>
      <RemindersSection />
      <LockSection />
      <SyncCenter />
      <BackupSection />
      <InvitesSection />
      <AccountSection />
    </div>
  );
}
