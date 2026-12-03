import { ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

/** The platform's own picker (the wheel on iPhone), styled to match the inputs. */
export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className="relative min-w-0">
      <select
        data-slot="select"
        className={cn(
          // long option text is cut with an ellipsis; Safari would otherwise let it widen the page
          "flex h-11 w-full min-w-0 appearance-none overflow-hidden text-ellipsis whitespace-nowrap rounded-xl border border-transparent bg-secondary py-2 pl-3.5 pr-10 text-base  outline-none",
          "focus-visible:border-ring focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-ring/30",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
