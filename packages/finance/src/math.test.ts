import { describe, expect, test } from "vitest";
import { compoundMinusOne, effectiveMonthlyRate, fisherRealRate } from "./math";
import { FinanceError } from "./errors";

describe("math", () => {
  test("effectiveMonthlyRate matches (1+r)^(1/12)-1", () => {
    expect(effectiveMonthlyRate(0.05)).toBeCloseTo(1.05 ** (1 / 12) - 1, 12);
  });

  test("effectiveMonthlyRate(0) === 0", () => {
    expect(effectiveMonthlyRate(0)).toBe(0);
  });

  test("effectiveMonthlyRate throws for r <= -1 or non-finite inputs", () => {
    expect(() => effectiveMonthlyRate(-1)).toThrow(FinanceError);
    expect(() => effectiveMonthlyRate(Number.POSITIVE_INFINITY)).toThrow(FinanceError);
    expect(() => effectiveMonthlyRate(Number.NaN)).toThrow(FinanceError);
  });

  test("compoundMinusOne is stable at 0 and guards domain", () => {
    expect(compoundMinusOne(0, 360)).toBe(0);
    expect(compoundMinusOne(0.004074, 0)).toBe(0);
    expect(() => compoundMinusOne(-1, 12)).toThrow(FinanceError);
    expect(() => compoundMinusOne(Number.POSITIVE_INFINITY, 12)).toThrow(FinanceError);
    expect(() => compoundMinusOne(0.01, Number.NaN)).toThrow(FinanceError);
  });

  test("fisherRealRate is exact and guards domain", () => {
    expect(fisherRealRate(0.05, 0.02)).toBeCloseTo(1.05 / 1.02 - 1, 14);
    expect(() => fisherRealRate(0.05, -1)).toThrow(FinanceError);
    expect(() => fisherRealRate(Number.POSITIVE_INFINITY, 0.02)).toThrow(FinanceError);
    expect(() => fisherRealRate(0.05, Number.POSITIVE_INFINITY)).toThrow(FinanceError);
  });
});
