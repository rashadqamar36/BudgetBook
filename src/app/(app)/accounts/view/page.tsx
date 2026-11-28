"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { AccountDetail } from "@/features/accounts/account-detail";

/** /accounts/view/?id=… (a query string, because the app is a static export). */
function AccountView() {
  const id = useSearchParams().get("id") ?? "";
  return <AccountDetail key={id} id={id} />;
}

export default function AccountViewPage() {
  return (
    <Suspense>
      <AccountView />
    </Suspense>
  );
}
