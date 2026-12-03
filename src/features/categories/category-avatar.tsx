import { createElement } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { categoryColor, categoryIcon } from "./appearance";

/** A round, coloured category badge with a white icon, as in the transaction lists. */
export function CategoryAvatar({
  category,
  fallbackIcon,
  size = "md",
  className,
}: {
  category?: { name: string; icon?: string | null; color?: string | null } | null;
  /** Icon used when there is no category, e.g. a transfer */
  fallbackIcon?: LucideIcon;
  size?: "sm" | "md";
  className?: string;
}) {
  const box = size === "sm" ? "size-9" : "size-11";
  const glyph = size === "sm" ? "size-4" : "size-[18px]";
  if (!category) {
    return (
      <span className={cn("grid shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground", box, className)}>
        {fallbackIcon && createElement(fallbackIcon, { className: glyph })}
      </span>
    );
  }
  return (
    <span
      className={cn("grid shrink-0 place-items-center rounded-full text-white shadow-sm", box, className)}
      style={{ background: `linear-gradient(140deg, color-mix(in oklch, ${categoryColor(category)}, white 12%), ${categoryColor(category)})` }}
    >
      {createElement(categoryIcon(category.icon), { className: glyph, strokeWidth: 2.2 })}
    </span>
  );
}
