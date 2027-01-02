import { describe, expect, it } from "vitest";
import { computeMonthlyGap, computeProjection, computeRequiredCurve } from "@pekulo/finance";
import { parseOnboardingPrefill } from "@/lib/onboarding/prefill";
import {
  CAP_CALCULATOR_BOUNDS,
  DEFAULT_CAP_CALCULATOR_INPUT,
  buildCapCalculatorSignupHref,
  computeCapCalculatorState,
  type CapCalculatorInput,
} from "./cap-calculator";

const BASE_YEAR = 2026;

const NOMINAL_INPUT: CapCalculatorInput = {
  ...DEFAULT_CAP_CALCULATOR_INPUT,
  currentWealthEur: 120_000,
  monthlyContribution: 1_500,
  objectif: 600_000,
  horizonYears: 20,
  annualRate: 0.08,
  annualFeeDrag: 0.005,
  inflationRate: 0.025,
  scenarioSpread: 0.03,
  displayMode: "nominal",
};

describe("cap-calculator lib (story 14-7, AC-1/AC-2)", () => {
  it("matches @pekulo/finance outputs exactly (numeric parity with apps/api)", () => {
    const state = computeCapCalculatorState(NOMINAL_INPUT, BASE_YEAR);

    const projection = computeProjection({
      currentWealthEur: NOMINAL_INPUT.currentWealthEur,
      monthlyContribution: NOMINAL_INPUT.monthlyContribution,
      annualRate: NOMINAL_INPUT.annualRate,
      annualFeeDrag: NOMINAL_INPUT.annualFeeDrag,
      inflationRate: NOMINAL_INPUT.inflationRate,
      scenarioSpread: NOMINAL_INPUT.scenarioSpread,
      horizonYears: NOMINAL_INPUT.horizonYears,
      displayMode: NOMINAL_INPUT.displayMode,
    });
    const requiredPoints = computeRequiredCurve({
      currentWealthEur: NOMINAL_INPUT.currentWealthEur,
      objectif: NOMINAL_INPUT.objectif,
      horizonYears: NOMINAL_INPUT.horizonYears,
    });
    const monthlyGap = computeMonthlyGap({
      projectedFinalEur: projection.realFinalEur,
      objectif: NOMINAL_INPUT.objectif,
      horizonYears: NOMINAL_INPUT.horizonYears,
      realAnnualRate: projection.realRate,
    });

    expect(state.projection).toEqual(projection);
    expect(state.projection.finalEur).toBe(projection.finalEur);
    expect(state.projection.realFinalEur).toBe(projection.realFinalEur);
    expect(state.gap.gapEurPerMonth).toBe(monthlyGap.gapEurPerMonth);
    expect(state.gap.reachesCap).toBe(monthlyGap.reachesCap);
    expect(state.gap.requiredPoints).toEqual(requiredPoints);
    expect(state.deltaAtCapEur).toBe(projection.realFinalEur - NOMINAL_INPUT.objectif);
    expect(state.reachesCap).toBe(state.deltaAtCapEur >= 0);
    expect(state.targetYear).toBe(BASE_YEAR + NOMINAL_INPUT.horizonYears);
    // Real-euro anchored verdict even when the chart is displayed in nominal euros.
    expect(state.chart.actual).toEqual(projection.scenarios.realistic.points.map((p) => p.eur));
  });

  it("clamps horizon to an integer within finance bounds and never throws on edge inputs", () => {
    const low = computeCapCalculatorState(
      {
        ...DEFAULT_CAP_CALCULATOR_INPUT,
        horizonYears: -3,
        objectif: 1,
        monthlyContribution: 0,
        currentWealthEur: 0,
      },
      BASE_YEAR,
    );
    expect(low.horizonYears).toBe(CAP_CALCULATOR_BOUNDS.horizonYears.min);
    expect(Number.isFinite(low.projection.realFinalEur)).toBe(true);
    expect(low.objectif).toBeGreaterThan(0);

    const high = computeCapCalculatorState(
      { ...DEFAULT_CAP_CALCULATOR_INPUT, horizonYears: 120.7 },
      BASE_YEAR,
    );
    expect(high.horizonYears).toBe(CAP_CALCULATOR_BOUNDS.horizonYears.max);
    expect(Number.isInteger(high.horizonYears)).toBe(true);
  });

  it("serializes only allowlisted non-PII hypothesis params (incl. expenses helper) into the signup CTA", () => {
    const href = buildCapCalculatorSignupHref(NOMINAL_INPUT, {
      monthlyExpensesEur: 2_500,
      expensesMultiplier: 33,
    });
    expect(href.startsWith("/signup?")).toBe(true);
    const params = new URLSearchParams(href.slice("/signup?".length));
    const allowed = new Set([
      "objectif",
      "horizon",
      "monthly",
      "rate",
      "fees",
      "inflation",
      "spread",
      "mode",
      "expenses",
      "multiple",
    ]);
    for (const key of params.keys()) {
      expect(allowed.has(key)).toBe(true);
    }
    expect(params.get("objectif")).toBe("600000");
    expect(params.get("horizon")).toBe("20");
    expect(params.get("monthly")).toBe("1500");
    expect(params.get("mode")).toBe("nominal");
    expect(params.get("expenses")).toBe("2500");
    expect(params.get("multiple")).toBe("33");
    // No email / name / wealth / patrimoine leakage.
    expect(href).not.toMatch(/email|name|wealth|patrimoine|wealthEur/i);

    const parsed = parseOnboardingPrefill(params);
    expect(parsed.objectif).toBe(600_000);
    expect(parsed.horizonYears).toBe(20);
    expect(parsed.monthlyContribution).toBe(1_500);
    expect(parsed.annualRate).toBe(0.08);
    expect(parsed.annualFeeDrag).toBe(0.005);
    expect(parsed.inflationRate).toBe(0.025);
    expect(parsed.scenarioSpread).toBe(0.03);
    expect(parsed.displayMode).toBe("nominal");
    expect(parsed.monthlyExpensesEur).toBe(2_500);
    expect(parsed.expensesMultiplier).toBe(33);
  });

  it("clamps every numeric input (including NaN/Infinity) to slider bounds", () => {
    const out = computeCapCalculatorState(
      {
        ...DEFAULT_CAP_CALCULATOR_INPUT,
        currentWealthEur: Number.POSITIVE_INFINITY,
        monthlyContribution: -50,
        objectif: 99_000_000_000,
        annualRate: 9,
        annualFeeDrag: -1,
        inflationRate: Number.NaN,
        scenarioSpread: 5,
        horizonYears: Number.NaN,
      },
      BASE_YEAR,
    );
    expect(out.objectif).toBe(CAP_CALCULATOR_BOUNDS.objectif.max);
    expect(out.horizonYears).toBe(DEFAULT_CAP_CALCULATOR_INPUT.horizonYears);
    expect(Number.isFinite(out.projection.realFinalEur)).toBe(true);
    expect(out.projection.currentWealthEur).toBe(CAP_CALCULATOR_BOUNDS.currentWealthEur.max);
    expect(out.projection.monthlyContribution).toBe(0);
    expect(out.projection.annualRate).toBe(CAP_CALCULATOR_BOUNDS.annualRatePct.max / 100);
    expect(out.projection.annualFeeDrag).toBe(0);
    expect(out.projection.inflationRate).toBe(DEFAULT_CAP_CALCULATOR_INPUT.inflationRate);
    expect(out.projection.scenarioSpread).toBe(CAP_CALCULATOR_BOUNDS.scenarioSpreadPct.max / 100);
  });

  it("computes the default state synchronously in < 16 ms", () => {
    // Warm up the JIT/Intl path, then measure a realistic horizon-50 update.
    const input = { ...DEFAULT_CAP_CALCULATOR_INPUT, horizonYears: 50 };
    for (let i = 0; i < 10; i++) computeCapCalculatorState(input, BASE_YEAR);
    const iterations = 50;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) computeCapCalculatorState(input, BASE_YEAR);
    const averageMs = (performance.now() - start) / iterations;
    expect(averageMs).toBeLessThan(16);
  });
});
