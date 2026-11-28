/**
 * Money is always an integer number of minor units (paisa for PKR).
 * Rs. 125,000.00 is stored as 12_500_000. Floating-point money never appears.
 *
 * JavaScript numbers hold integers exactly up to 2^53, far above MAX_AMOUNT,
 * so plain `number` is safe as long as every value passes `assertMinor`.
 */

/** Largest amount accepted for one line: Rs. 999,999,999,999.99 */
export const MAX_AMOUNT = 99_999_999_999_999;

export type Grouping = "international" | "lakh";

export interface MoneyFormat {
  symbol: string;
  symbolPosition: "before" | "after";
  space: boolean;
  decimals: number;
  grouping: Grouping;
}

/** Default PKR format: "Rs. 125,000.00" */
export const PKR_FORMAT: MoneyFormat = {
  symbol: "Rs.",
  symbolPosition: "before",
  space: true,
  decimals: 2,
  grouping: "international",
};

export function isMinor(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    Math.abs(value) <= MAX_AMOUNT
  );
}

export function assertMinor(value: unknown, label = "amount"): asserts value is number {
  if (!isMinor(value)) {
    throw new RangeError(`${label} must be a whole number of minor units within range`);
  }
}

function groupDigits(digits: string, grouping: Grouping): string {
  if (grouping === "international" || digits.length <= 3) {
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  // South Asian grouping: last 3 digits, then groups of 2 (12,50,000)
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/**
 * Format minor units for display.
 * formatMoney(12_500_000) === "Rs. 125,000.00"
 * formatMoney(-50_000) === "-Rs. 500.00"
 */
export function formatMoney(
  minor: number,
  format: MoneyFormat = PKR_FORMAT,
  options: { showSymbol?: boolean } = {},
): string {
  assertMinor(minor);
  const { decimals } = format;
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const factor = 10 ** decimals;
  const whole = Math.floor(abs / factor);
  const frac = abs % factor;
  let number = groupDigits(String(whole), format.grouping);
  if (decimals > 0) number += "." + String(frac).padStart(decimals, "0");

  const showSymbol = options.showSymbol ?? true;
  let out = number;
  if (showSymbol) {
    const sep = format.space ? " " : "";
    out =
      format.symbolPosition === "before"
        ? `${format.symbol}${sep}${number}`
        : `${number}${sep}${format.symbol}`;
  }
  return negative ? `-${out}` : out;
}

/**
 * Parse what a person typed into minor units. Accepts "125000", "125,000.5",
 * "Rs. 1,250.00". Returns null for empty, negative, malformed, too many
 * decimals, or out-of-range input. Never goes through floating point.
 */
export function parseAmount(input: string, decimals = 2): number | null {
  const cleaned = input
    .trim()
    .replace(/^rs\.?\s*/i, "")
    .replace(/^pkr\s*/i, "")
    .replace(/[\s,]/g, "");
  if (cleaned === "") return null;
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return null;
  const [, wholePart, fracPart = ""] = match;
  if (fracPart.length > decimals) return null;
  const digits = wholePart.replace(/^0+(?=\d)/, "") + fracPart.padEnd(decimals, "0");
  if (digits.length > 16) return null;
  const value = Number(digits);
  return isMinor(value) ? value : null;
}

/**
 * Split a total into parts proportional to weights, using the largest-remainder
 * method, so the parts always add up exactly to the total.
 * allocate(1000, [1, 1, 1]) -> [334, 333, 333]
 */
export function allocate(total: number, weights: number[]): number[] {
  assertMinor(total, "total");
  if (weights.length === 0) throw new RangeError("weights must not be empty");
  if (weights.some((w) => !(w >= 0) || !Number.isFinite(w))) {
    throw new RangeError("weights must be finite and non-negative");
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) throw new RangeError("weights must not all be zero");

  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * w) / sum);
  const parts = raw.map(Math.floor);
  let remainder = abs - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0; k = (k + 1) % order.length, remainder--) {
    parts[order[k].i] += 1;
  }
  return parts.map((p) => p * sign);
}

export function sumMinor(values: number[]): number {
  const total = values.reduce((a, b) => a + b, 0);
  assertMinor(total, "sum");
  return total;
}

/**
 * Short form for chart axes and tight spaces, in whole units:
 * international 1.2K / 3.4M / 5B, lakh 1.2K / 3.4L / 5Cr.
 * formatCompact(12_500_000) === "Rs. 125K"
 */
export function formatCompact(minor: number, format: MoneyFormat = PKR_FORMAT, options: { showSymbol?: boolean } = {}): string {
  assertMinor(minor);
  const units = Math.abs(minor) / 10 ** format.decimals;
  const steps: [number, string][] =
    format.grouping === "lakh"
      ? [[1e7, "Cr"], [1e5, "L"], [1e3, "K"]]
      : [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  let text = String(Math.round(units));
  for (const [size, suffix] of steps) {
    if (units >= size) {
      const v = units / size;
      text = `${v >= 100 ? Math.round(v) : Number(v.toFixed(1))}${suffix}`;
      break;
    }
  }
  if (options.showSymbol ?? true) {
    const sep = format.space ? " " : "";
    text = format.symbolPosition === "before" ? `${format.symbol}${sep}${text}` : `${text}${sep}${format.symbol}`;
  }
  return minor < 0 ? `-${text}` : text;
}

/** Round chart-axis ticks (in minor units) from 0 up to at least `max`. */
export function niceTicks(max: number, decimals = 2, count = 4): number[] {
  const factor = 10 ** decimals;
  const top = Math.max(max / factor, 1);
  const raw = top / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let v = 0; v < top + step * 0.999; v += step) ticks.push(Math.round(v * factor));
  return ticks;
}

/** Minor units as plain text for an input field: 1234550 -> "12345.50". */
export function minorToInput(minor: number, decimals = 2): string {
  assertMinor(minor);
  const abs = Math.abs(minor);
  const factor = 10 ** decimals;
  const text = decimals > 0 ? `${Math.floor(abs / factor)}.${String(abs % factor).padStart(decimals, "0")}` : String(abs);
  return minor < 0 ? `-${text}` : text;
}
