import { describe, expect, it } from "vitest";
import { allocate, formatMoney, MAX_AMOUNT, parseAmount, PKR_FORMAT } from "../money";

describe("formatMoney", () => {
  it("formats PKR as Rs. 125,000.00", () => {
    expect(formatMoney(12_500_000)).toBe("Rs. 125,000.00");
  });
  it("formats small and zero amounts", () => {
    expect(formatMoney(0)).toBe("Rs. 0.00");
    expect(formatMoney(5)).toBe("Rs. 0.05");
    expect(formatMoney(99)).toBe("Rs. 0.99");
  });
  it("formats negatives with a leading minus", () => {
    expect(formatMoney(-50_000)).toBe("-Rs. 500.00");
  });
  it("supports lakh grouping as a setting", () => {
    expect(formatMoney(12_500_000, { ...PKR_FORMAT, grouping: "lakh" })).toBe("Rs. 1,25,000.00");
    expect(formatMoney(1_234_567_800, { ...PKR_FORMAT, grouping: "lakh" })).toBe("Rs. 1,23,45,678.00");
  });
  it("can hide the symbol", () => {
    expect(formatMoney(100_000, PKR_FORMAT, { showSymbol: false })).toBe("1,000.00");
  });
  it("formats the maximum amount exactly", () => {
    expect(formatMoney(MAX_AMOUNT)).toBe("Rs. 999,999,999,999.99");
  });
  it("refuses non-integer money", () => {
    expect(() => formatMoney(1.5)).toThrow();
  });
});

describe("parseAmount", () => {
  it.each([
    ["125000", 12_500_000],
    ["125,000.00", 12_500_000],
    ["Rs. 1,250.5", 125_050],
    ["0.1", 10],
    ["0.01", 1],
    ["007", 700],
    ["  42 ", 4_200],
  ])("parses %s", (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each(["", "abc", "-5", "1.234", "1.2.3", "1e5", "9999999999999999"])("rejects %s", (input) => {
    expect(parseAmount(input)).toBeNull();
  });

  it("avoids floating point errors", () => {
    // 0.1 + 0.2 style inputs stay exact
    expect(parseAmount("0.29")).toBe(29);
    expect(parseAmount("1.15")).toBe(115);
  });
});

describe("allocate", () => {
  it("splits exactly with the largest remainder", () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
  });
  it("always sums to the total", () => {
    const parts = allocate(12_345_67, [3, 7, 11, 13]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(12_345_67);
  });
  it("handles negative totals", () => {
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
  });
  it("rejects bad weights", () => {
    expect(() => allocate(100, [])).toThrow();
    expect(() => allocate(100, [0, 0])).toThrow();
    expect(() => allocate(100, [-1, 2])).toThrow();
  });
});

describe("formatCompact and niceTicks", () => {
  it("shortens amounts for axes", async () => {
    const { formatCompact, PKR_FORMAT } = await import("../money");
    expect(formatCompact(12_500_000)).toBe("Rs. 125K");
    expect(formatCompact(250_000_000)).toBe("Rs. 2.5M");
    expect(formatCompact(250_000_000, { ...PKR_FORMAT, grouping: "lakh" })).toBe("Rs. 25L");
    expect(formatCompact(5_000_000_000, { ...PKR_FORMAT, grouping: "lakh" })).toBe("Rs. 5Cr");
    expect(formatCompact(-45_000, PKR_FORMAT, { showSymbol: false })).toBe("-450");
  });

  it("picks round ticks that cover the maximum", async () => {
    const { niceTicks } = await import("../money");
    expect(niceTicks(23_000_000)).toEqual([0, 10_000_000, 20_000_000, 30_000_000]);
    expect(niceTicks(19_000_000)).toEqual([0, 5_000_000, 10_000_000, 15_000_000, 20_000_000]);
    expect(niceTicks(0)).toEqual([0, 25, 50, 75, 100]);
  });
});

describe("minorToInput", () => {
  it("round-trips with parseAmount", async () => {
    const { minorToInput, parseAmount } = await import("../money");
    expect(minorToInput(1_234_550)).toBe("12345.50");
    expect(minorToInput(5)).toBe("0.05");
    expect(parseAmount(minorToInput(98_765_432_10))).toBe(98_765_432_10);
  });
});
