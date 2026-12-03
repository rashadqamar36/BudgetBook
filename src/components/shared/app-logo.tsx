import { APP_NAME } from "@/lib/app";
import { cn } from "@/lib/utils";

export function AppLogo({ className, showName = true }: { className?: string; showName?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <span className="grid size-9 place-items-center rounded-xl bg-hero text-white shadow-md shadow-primary/30">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 1 4 16.5z" />
          <path d="M4 9h12a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-2" />
        </svg>
      </span>
      {showName && <span className="text-lg">{APP_NAME}</span>}
    </span>
  );
}
