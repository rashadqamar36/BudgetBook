"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { maskedNumber } from "@/domain/accounts";
import { displayBalance } from "@/domain/reports";
import { accountClassOf, type Account, type CreditCardDetails } from "@/domain/types";
import { cn } from "@/lib/utils";
import { AccountBadge, KIND_LABELS } from "./appearance";

export function accountHref(id: string) {
  return `/accounts/view/?id=${encodeURIComponent(id)}`;
}

/** One account in a list: badge, name, masked number, balance or amount owed. Opens the account. */
export function AccountRow({
  account,
  signedBalance,
  card,
  baseCurrency,
  money,
}: {
  account: Account;
  signedBalance: number;
  card?: CreditCardDetails;
  baseCurrency: string;
  money: (minor: number) => string;
}) {
  const shown = displayBalance(account, signedBalance);
  const liability = accountClassOf(account.kind) === "liability";
  const available = card && card.credit_limit > 0 ? card.credit_limit - shown : null;
  const masked = maskedNumber(account.number_last4);
  return (
    <li>
      <Link href={accountHref(account.id)} className="-mx-2 flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-secondary/70">
        <AccountBadge kind={account.kind} icon={account.icon} color={account.color} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{account.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[
              account.institution_name || KIND_LABELS[account.kind],
              masked,
              available != null ? `${money(available)} available` : liability ? "Owed" : null,
              account.archived_at ? "Archived" : null,
              account.currency !== baseCurrency ? `${account.currency}, not in totals` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <span className={cn("shrink-0 text-sm font-semibold tabular-nums", shown < 0 && "text-destructive")}>{money(shown)}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
