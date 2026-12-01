"use client";

import { useLedger } from "@/features/ledger/use-ledger";
import { ReportsScreen } from "@/features/reports/reports-screen";

/** Reports and analytics, with PDF, Excel and CSV exports. */
export default function ReportsPage() {
  const ledger = useLedger();
  if (!ledger) return null;
  return <ReportsScreen ledger={ledger} />;
}
