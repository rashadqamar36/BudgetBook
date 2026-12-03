import {
  Banknote,
  Briefcase,
  Building2,
  Coins,
  CreditCard,
  HandCoins,
  Landmark,
  PiggyBank,
  Shield,
  Smartphone,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { createElement } from "react";
import type { AccountKind } from "@/domain/types";
import { cn } from "@/lib/utils";

/** Icons a person can pick for an account. Stored by name. */
export const ACCOUNT_ICON_CHOICES: Record<string, LucideIcon> = {
  landmark: Landmark,
  "building-2": Building2,
  "piggy-bank": PiggyBank,
  wallet: Wallet,
  banknote: Banknote,
  coins: Coins,
  smartphone: Smartphone,
  "credit-card": CreditCard,
  briefcase: Briefcase,
  shield: Shield,
};

export const DEFAULT_ICON: Record<AccountKind, string> = {
  bank: "landmark",
  savings: "piggy-bank",
  current: "building-2",
  cash: "wallet",
  credit_card: "credit-card",
  loan_payable: "coins",
  loan_receivable: "coins",
  other_asset: "smartphone",
  other_liability: "coins",
  equity: "wallet",
};

const KIND_FALLBACK: Partial<Record<AccountKind, LucideIcon>> = { loan_payable: HandCoins, loan_receivable: HandCoins };

export function accountIcon(kind: AccountKind, icon: string | null | undefined): LucideIcon {
  return (icon && ACCOUNT_ICON_CHOICES[icon]) || KIND_FALLBACK[kind] || ACCOUNT_ICON_CHOICES[DEFAULT_ICON[kind]] || Wallet;
}

/** Account colours: distinct in light and dark mode, with white icons readable on each. */
export const ACCOUNT_COLORS = ["#2563eb", "#0d9488", "#16a34a", "#ca8a04", "#ea580c", "#dc2626", "#db2777", "#7c3aed", "#475569", "#0f172a"] as const;

export const KIND_LABELS: Record<AccountKind, string> = {
  bank: "Bank account",
  savings: "Savings account",
  current: "Current account",
  cash: "Cash wallet",
  credit_card: "Credit card",
  loan_payable: "Loan taken",
  loan_receivable: "Loan given",
  other_asset: "Other",
  other_liability: "Other liability",
  equity: "Equity",
};

export const NETWORK_LABELS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  unionpay: "UnionPay",
  paypak: "PayPak",
  amex: "American Express",
  other: "Other",
};

/** The round account badge: its colour, or a neutral tile when none is set. */
export function AccountBadge({ kind, icon, color, size = "md", className }: { kind: AccountKind; icon?: string | null; color?: string | null; size?: "md" | "lg"; className?: string }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        size === "lg" ? "size-12" : "size-11",
        color ? "text-white" : "bg-secondary text-secondary-foreground",
        className,
      )}
      style={color ? { background: `linear-gradient(140deg, color-mix(in oklch, ${color}, white 14%), ${color})` } : undefined}
    >
      {createElement(accountIcon(kind, icon), { className: size === "lg" ? "size-6" : "size-[18px]" })}
    </span>
  );
}
