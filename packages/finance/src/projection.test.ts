import { describe, expect, test } from "vitest";
import { computeProjection } from "./projection";
import { FinanceError } from "./errors";

const base = {
  currentWealthEur: 100_000,
  monthlyContribution: 1_000,
  annualRate: 0.03,
  annualFeeDrag: 0.005,
  inflationRate: 0.03,
  scenarioSpread: 0.02,
  horizonYears: 30,
} as const;

function expectRelClose(actual: number, expected: number, rel = 1e-9): void {
  const tolerance = Math.max(1, Math.abs(expected)) * rel;
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

describe("computeProjection", () => {
  test("AC-1: real ↔ nominal parity for every year, negative real rate supported", () => {
    const real = computeProjection({ ...base, displayMode: "real" });
    const nominal = computeProjection({ ...base, displayMode: "nominal" });
    expect(real.realRate).toBeLessThan(0);

    for (let k = 0; k <= base.horizonYears; k++) {
      const factor = (1 + base.inflationRate) ** k;
      expectRelClose(real.points[k]!.eur, nominal.points[k]!.eur / factor);
    }
    expect(real.points[0]!.eur).toBe(base.currentWealthEur);
  });

  test("AC-2: P < 0 keeps monotonic bands and starts at P", () => {
    const out = computeProjection({ ...base, currentWealthEur: -5_000 });
    const { pessimistic, realistic, optimistic } = out.scenarios;
    for (let k = 0; k <= base.horizonYears; k++) {
      expect(pessimistic.points[k]!.eur).toBeLessThanOrEqual(realistic.points[k]!.eur);
      expect(realistic.points[k]!.eur).toBeLessThanOrEqual(optimistic.points[k]!.eur);
    }
    expect(out.points[0]!.eur).toBe(-5_000);
  });

  test("AC-4: near-zero real rate takes the linear limit", () => {
    const out = computeProjection({
      ...base,
      annualRate: 0.03,
      annualFeeDrag: 0,
      inflationRate: 0.03,
      scenarioSpread: 0,
    });
    expect(out.realRate).toBe(0);
    expect(out.finalEur).toBe(
      base.currentWealthEur + base.monthlyContribution * 12 * base.horizonYears,
    );
    expect(Number.isFinite(out.finalEur)).toBe(true);
  });

  test("AC-5: scenario net rates are net ± spread", () => {
    const out = computeProjection(base);
    const net = base.annualRate - base.annualFeeDrag;
    expect(out.netRate).toBeCloseTo(net, 12);
    expect(out.scenarios.pessimistic.netRate).toBeCloseTo(net - base.scenarioSpread, 12);
    expect(out.scenarios.realistic.netRate).toBeCloseTo(net, 12);
    expect(out.scenarios.optimistic.netRate).toBeCloseTo(net + base.scenarioSpread, 12);
  });

  test("AC-10: 50-year horizon yields horizonYears + 1 points per scenario", () => {
    const out = computeProjection({ ...base, horizonYears: 50 });
    for (const scenario of [
      out.scenarios.pessimistic,
      out.scenarios.realistic,
      out.scenarios.optimistic,
    ]) {
      expect(scenario.points).toHaveLength(51);
    }
  });

  test("guard: invalid rate throws FinanceError", () => {
    expect(() => computeProjection({ ...base, annualRate: -0.6 })).toThrow(FinanceError);
  });

  test("guard: invalid horizon throws FinanceError", () => {
    expect(() => computeProjection({ ...base, horizonYears: 0 })).toThrow(FinanceError);
  });

  test("guard: overflow throws FinanceError", () => {
    expect(() =>
      computeProjection({
        ...base,
        currentWealthEur: 1e308,
        monthlyContribution: 1e308,
        annualRate: 1,
        horizonYears: 50,
      }),
    ).toThrow(FinanceError);
  });

  test("determinism: same inputs produce deeply-equal output", () => {
    expect(computeProjection(base)).toEqual(computeProjection(base));
  });
});
