import { describe, expect, test } from "vitest";
import { computeMonthlyGap, computeRequiredCurve } from "./gap";
import { FinanceError } from "./errors";

describe("computeMonthlyGap (real basis)", () => {
  test("AC-3: closes the shortfall on the real rate (closed-form oracle)", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 700_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0.0194,
    });
    const monthlyRate = 1.0194 ** (1 / 12) - 1;
    const expectedGap = (100_000 * monthlyRate) / ((1 + monthlyRate) ** 360 - 1);
    expect(out.reachesCap).toBe(false);
    expect(out.shortfallEur).toBe(100_000);
    expect(out.gapEurPerMonth).toBeCloseTo(expectedGap, 8);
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

  test("AC-3: zero and near-zero real rates split the shortfall linearly", () => {
    for (const realAnnualRate of [0, 1e-13, -1e-13]) {
      const out = computeMonthlyGap({
        projectedFinalEur: 700_000,
        objectif: 800_000,
        horizonYears: 30,
        realAnnualRate,
      });
      expect(out.gapEurPerMonth).toBeCloseTo(100_000 / 360, 8);
    }
  });

  test("guard: real rate <= -1 or non-finite throws INVALID_RATE", () => {
    for (const badRate of [-1, -1.5, Number.POSITIVE_INFINITY, Number.NaN]) {
      try {
        computeMonthlyGap({
          projectedFinalEur: 700_000,
          objectif: 800_000,
          horizonYears: 30,
          realAnnualRate: badRate,
        });
        expect.unreachable(`expected INVALID_RATE for ${badRate}`);
      } catch (err) {
        expect(err).toBeInstanceOf(FinanceError);
        expect((err as FinanceError).code).toBe("INVALID_RATE");
      }
    }
  });
});

describe("computeRequiredCurve", () => {
  test("linear ramp endpoints and negative starting wealth", () => {
    const points = computeRequiredCurve({
      currentWealthEur: 60_000,
      objectif: 800_000,
      horizonYears: 30,
    });
    expect(points).toHaveLength(31);
    expect(points[0]).toEqual({ year: 0, eur: 60_000 });
    expect(points[30]).toEqual({ year: 30, eur: 800_000 });

    const underwater = computeRequiredCurve({
      currentWealthEur: -50_000,
      objectif: 50_000,
      horizonYears: 10,
    });
    expect(underwater[0]).toEqual({ year: 0, eur: -50_000 });
    expect(underwater[5]).toEqual({ year: 5, eur: 0 });
    expect(underwater[10]).toEqual({ year: 10, eur: 50_000 });
  });

  test("guard: extreme wealth/target handles overflow cleanly", () => {
    expect(() =>
      computeRequiredCurve({
        currentWealthEur: Number.NaN,
        objectif: 800_000,
        horizonYears: 10,
      }),
    ).toThrow(FinanceError);
    expect(() =>
      computeRequiredCurve({
        currentWealthEur: 0,
        objectif: 800_000,
        horizonYears: 2.5,
      }),
    ).toThrow(FinanceError);
    // Midpoint interpolation avoids spurious overflow when currentWealth = -1e308, objectif = 1e308
    const extreme = computeRequiredCurve({
      currentWealthEur: -1e308,
      objectif: 1e308,
      horizonYears: 2,
    });
    expect(extreme[1]!.eur).toBe(0);
    expect(Number.isFinite(extreme[1]!.eur)).toBe(true);
  });
});
