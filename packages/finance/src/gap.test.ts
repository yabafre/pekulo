import { describe, expect, test } from "vitest";
import { computeMonthlyGap, computeRequiredCurve } from "./gap";
import { FinanceError } from "./errors";

describe("computeMonthlyGap (real basis)", () => {
  test("AC-3: closes the shortfall on the real rate", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 700_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0.0194,
    });
    expect(out.reachesCap).toBe(false);
    expect(out.shortfallEur).toBe(100_000);
    expect(out.gapEurPerMonth).toBeGreaterThan(0);
  });

  test("AC-3: reaching the cap yields a zero gap", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 820_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0.02,
    });
    expect(out).toEqual({ gapEurPerMonth: 0, shortfallEur: 0, reachesCap: true });
  });

  test("AC-3: zero real rate splits the shortfall linearly", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 700_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0,
    });
    expect(out.gapEurPerMonth).toBeCloseTo(100_000 / 360, 10);
  });

  test("guard: real rate <= -1 throws", () => {
    expect(() =>
      computeMonthlyGap({
        projectedFinalEur: 700_000,
        objectif: 800_000,
        horizonYears: 30,
        realAnnualRate: -1,
      }),
    ).toThrow(FinanceError);
  });
});

describe("computeRequiredCurve", () => {
  test("linear ramp endpoints", () => {
    const points = computeRequiredCurve({
      currentWealthEur: 60_000,
      objectif: 800_000,
      horizonYears: 30,
    });
    expect(points).toHaveLength(31);
    expect(points[0]).toEqual({ year: 0, eur: 60_000 });
    expect(points[30]).toEqual({ year: 30, eur: 800_000 });
  });
});
