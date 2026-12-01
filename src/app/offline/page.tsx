import { CloudOff } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";

export default function OfflinePage() {
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <EmptyState icon={CloudOff} title="You're offline">
        This screen hasn&apos;t been opened on this device yet. Screens you&apos;ve used before work offline.
      </EmptyState>
    </div>
  );
}
