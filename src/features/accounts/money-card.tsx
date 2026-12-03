import { createElement } from "react";
import Link from "next/link";
import { maskedNumber } from "@/domain/accounts";
import type { Account, CreditCardDetails } from "@/domain/types";
import { colorFor } from "@/features/categories/appearance";
import { cn } from "@/lib/utils";
import { accountIcon, KIND_LABELS, NETWORK_LABELS } from "./appearance";

/** The account's own colour, or a steady one picked from its name. */
export function accountColor(account: Pick<Account, "color" | "name">): string {
  return account.color || colorFor(account.name);
}

/** A vivid gradient from one colour, with a soft highlight in the corner. */
export function cardGradient(color: string): string {
  return [
    "radial-gradient(130% 120% at 100% 0%, rgb(255 255 255 / 0.22) 0%, transparent 42%)",
    "radial-gradient(90% 80% at 0% 100%, rgb(0 0 0 / 0.18) 0%, transparent 60%)",
    `linear-gradient(140deg, color-mix(in oklch, ${color}, white 10%) 0%, ${color} 45%, color-mix(in oklch, ${color}, black 38%) 100%)`,
  ].join(", ");
}

function NetworkMark({ network }: { network: string | null | undefined }) {
  if (network === "mastercard") {
    return (
      <span aria-label="Mastercard" role="img" className="flex">
        <span className="size-5 rounded-full bg-[#eb001b]/90" />
        <span className="-ml-2 size-5 rounded-full bg-[#f79e1b]/90 mix-blend-screen" />
      </span>
    );
  }
  if (!network) return null;
  return <span className="text-sm font-extrabold italic tracking-tight">{network === "visa" ? "VISA" : NETWORK_LABELS[network] ?? network}</span>;
}

/**
 * An account drawn as a bank card: gradient in the account's colour, name on top,
 * the figure that matters in large type, and the masked number at the bottom.
 * As a tile it links to the account; as a hero it heads the account's page.
 */
export function MoneyCard({
  account,
  card,
  amountLabel,
  amount,
  amountTestId,
  footnote,
  href,
  variant = "tile",
  className,
}: {
  account: Account;
  card?: CreditCardDetails | null;
  amountLabel: string;
  amount: string;
  amountTestId?: string;
  footnote?: string | null;
  href?: string;
  variant?: "tile" | "hero";
  className?: string;
}) {
  const hero = variant === "hero";
  const masked = maskedNumber(account.number_last4);
  const subtitle = account.institution_name || card?.card_name || KIND_LABELS[account.kind];
  const body = (
    <>
      <span aria-hidden className="pointer-events-none absolute -right-10 -bottom-14 size-40 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -right-2 -bottom-24 size-40 rounded-full bg-white/8" />
      <span className="relative flex items-start justify-between gap-2">
        <span className="min-w-0">
          {createElement(hero ? "h1" : "span", { className: cn("block truncate font-bold tracking-tight uppercase", hero ? "text-lg" : "text-[13px]") }, account.name)}
          <span className={cn("block truncate font-medium text-white/75 uppercase", hero ? "text-xs" : "text-[10px]")}>{subtitle}</span>
        </span>
        <span className={cn("grid shrink-0 place-items-center rounded-full bg-white/18 backdrop-blur", hero ? "size-10" : "size-7")}>
          {createElement(accountIcon(account.kind, account.icon), { className: hero ? "size-5" : "size-3.5" })}
        </span>
      </span>
      <span className="relative mt-auto block min-w-0">
        <span className={cn("block font-semibold text-white/70 uppercase", hero ? "text-xs" : "text-[10px]")}>{amountLabel}</span>
        <span data-testid={amountTestId} className={cn("block truncate font-bold tracking-tight tabular-nums", hero ? "text-[2rem] leading-tight" : "text-lg")}>
          {amount}
        </span>
        <span className="mt-1 flex items-center justify-between gap-2">
          <span className={cn("min-w-0 truncate font-medium text-white/75", hero ? "text-sm" : "text-[11px]")}>
            {[masked, footnote].filter(Boolean).join(" · ") || " "}
          </span>
          {account.kind === "credit_card" && <NetworkMark network={card?.network} />}
        </span>
      </span>
    </>
  );
  const classes = cn(
    "relative isolate flex flex-col overflow-hidden text-white shadow-lg ring-1 ring-black/5",
    hero ? "min-h-52 gap-6 rounded-[1.75rem] p-6" : "aspect-[1.25] min-h-36 gap-3 rounded-3xl p-4 transition-transform active:scale-[0.98]",
    account.archived_at && "opacity-60 grayscale",
    className,
  );
  const style = { backgroundImage: cardGradient(accountColor(account)), boxShadow: `0 14px 30px -14px ${accountColor(account)}` };
  return href ? (
    <Link href={href} className={classes} style={style}>
      {body}
    </Link>
  ) : (
    <div className={classes} style={style}>
      {body}
    </div>
  );
}
