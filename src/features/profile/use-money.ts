"use client";

import { useMemo } from "react";
import { formatCompact, formatMoney } from "@/domain/money";
import { todayIn } from "@/domain/periods";
import { useProfile } from "./use-profile";

/** Money formatting and "today" in the person's own settings. */
export function useMoney() {
  const { profile, moneyFormat } = useProfile();
  const timeZone = profile?.timezone || "Asia/Karachi";
  const formatKey = JSON.stringify(moneyFormat);
  return useMemo(
    () => ({
      currency: profile?.base_currency || "PKR",
      format: moneyFormat,
      today: todayIn(timeZone),
      money: (minor: number) => formatMoney(minor, moneyFormat),
      compact: (minor: number) => formatCompact(minor, moneyFormat),
      axis: (minor: number) => formatCompact(minor, moneyFormat, { showSymbol: false }),
    }),
    // moneyFormat is a fresh object each render; its JSON is the stable identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile?.base_currency, timeZone, formatKey],
  );
}
