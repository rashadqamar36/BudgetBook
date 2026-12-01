"use client";

import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { PIN_LENGTH } from "./validation";

/** A masked number-pad field for the 6-digit sign-in PIN. */
export function PinInput(props: Omit<ComponentProps<typeof Input>, "type" | "inputMode" | "maxLength" | "pattern">) {
  return <Input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={PIN_LENGTH} required {...props} />;
}
