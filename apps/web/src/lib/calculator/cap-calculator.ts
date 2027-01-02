import {
  computeMonthlyGap,
  computeProjection,
  computeRequiredCurve,
  type ProjectionResult,
} from "@pekulo/finance";
import type { HypothesisDisplayMode, HypothesisGapDto } from "@pekulo/validators";
import {
  buildChartModel,
  type ProjectionChartModel,
} from "@/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model";
import { serializeOnboardingPrefill } from "@/lib/onboarding/prefill";

export interface CapCalculatorInput {
  currentWealthEur: number;
  monthlyContribution: number;
  objectif: number;
  horizonYears: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: HypothesisDisplayMode;
}

export interface CapCalculatorState {
  objectif: number;
  horizonYears: number;
  targetYear: number;
  projection: ProjectionResult;
  gap: HypothesisGapDto;
  chart: ProjectionChartModel;
  deltaAtCapEur: number;
  reachesCap: boolean;
}

/**
 * Slider/input bounds kept inside @pekulo/finance validation ranges so every
 * UI value yields a valid projection (story 14-7, AC-1).
 */
export const CAP_CALCULATOR_BOUNDS = {
  currentWealthEur: { min: 0, max: 5_000_000, step: 1_000 },
  monthlyContribution: { min: 0, max: 20_000, step: 50 },
  objectif: { min: 10_000, max: 10_000_000, step: 1_000 },
  horizonYears: { min: 2, max: 50, step: 1 },
  annualRatePct: { min: 0, max: 12, step: 0.1 },
  annualFeeDragPct: { min: 0, max: 3, step: 0.05 },
  inflationRatePct: { min: 0, max: 8, step: 0.1 },
  scenarioSpreadPct: { min: 0, max: 10, step: 0.1 },
} as const;

export const DEFAULT_CAP_CALCULATOR_INPUT: CapCalculatorInput = {
  currentWealthEur: 100_000,
  monthlyContribution: 1_000,
  objectif: 600_000,
  horizonYears: 15,
  annualRate: 0.07,
  annualFeeDrag: 0.004,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real",
};

export const DEFAULT_MONTHLY_EXPENSES_EUR = 2_000;

export interface CapCalculatorExpensesHelper {
  monthlyExpensesEur: number;
  expensesMultiplier: number;
}

/**
 * Pure client-side Cap calculator state backed by @pekulo/finance — exact
 * numeric parity with apps/api (story 14-7, AC-1). The verdict and monthly
 * gap stay anchored in real euros while the chart follows displayMode.
 */
function clampFinite(
  value: number,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const n = Number.isNaN(value) ? fallback : value;
  return Math.min(bounds.max, Math.max(bounds.min, n));
}

export function computeCapCalculatorState(
  input: CapCalculatorInput,
  baseYear: number = new Date().getUTCFullYear(),
): CapCalculatorState {
  const bounds = CAP_CALCULATOR_BOUNDS;
  const defaults = DEFAULT_CAP_CALCULATOR_INPUT;
  const objectif = clampFinite(input.objectif, defaults.objectif, bounds.objectif);
  const horizonYears = Math.round(
    clampFinite(input.horizonYears, defaults.horizonYears, bounds.horizonYears),
  );
  const currentWealthEur = clampFinite(
    input.currentWealthEur,
    defaults.currentWealthEur,
    bounds.currentWealthEur,
  );
  const monthlyContribution = clampFinite(
    input.monthlyContribution,
    defaults.monthlyContribution,
    bounds.monthlyContribution,
  );
  const annualRate =
    clampFinite(input.annualRate * 100, defaults.annualRate * 100, bounds.annualRatePct) / 100;
  const annualFeeDrag =
    clampFinite(input.annualFeeDrag * 100, defaults.annualFeeDrag * 100, bounds.annualFeeDragPct) /
    100;
  const inflationRate =
    clampFinite(input.inflationRate * 100, defaults.inflationRate * 100, bounds.inflationRatePct) /
    100;
  const scenarioSpread =
    clampFinite(
      input.scenarioSpread * 100,
      defaults.scenarioSpread * 100,
      bounds.scenarioSpreadPct,
    ) / 100;

  const projection = computeProjection({
    currentWealthEur,
    monthlyContribution,
    annualRate,
    annualFeeDrag,
    inflationRate,
    scenarioSpread,
    horizonYears,
    displayMode: input.displayMode,
  });

  const requiredPoints = computeRequiredCurve({
    currentWealthEur,
    objectif,
    horizonYears,
  });

  const monthlyGap = computeMonthlyGap({
    projectedFinalEur: projection.realFinalEur,
    objectif,
    horizonYears,
    realAnnualRate: projection.realRate,
  });

  const deltaAtCapEur = projection.realFinalEur - objectif;
  const gap: HypothesisGapDto = {
    gapEurPerMonth: monthlyGap.gapEurPerMonth,
    reachesCap: monthlyGap.reachesCap,
    projectedFinalEur: projection.realFinalEur,
    requiredFinalEur: objectif,
    deltaAtCapEur,
    horizonYears,
    requiredPoints,
  };

  const chart = buildChartModel(projection, gap, baseYear, currentWealthEur, input.displayMode);

  return {
    objectif,
    horizonYears,
    targetYear: baseYear + horizonYears,
    projection,
    gap,
    chart,
    deltaAtCapEur,
    reachesCap: deltaAtCapEur >= 0,
  };
}

/**
 * Serializes only allowlisted non-PII hypothesis parameters into `/signup`
 * so onboarding Step 1 prefills without any pre-signup storage (AC-2).
 */
export function buildCapCalculatorSignupHref(
  input: CapCalculatorInput,
  helper?: CapCalculatorExpensesHelper,
): string {
  const qs = serializeOnboardingPrefill({
    objectif: input.objectif,
    horizonYears: input.horizonYears,
    monthlyContribution: input.monthlyContribution,
    annualRate: input.annualRate,
    annualFeeDrag: input.annualFeeDrag,
    inflationRate: input.inflationRate,
    scenarioSpread: input.scenarioSpread,
    displayMode: input.displayMode,
    monthlyExpensesEur: helper?.monthlyExpensesEur,
    expensesMultiplier: helper?.expensesMultiplier,
  });
  return qs ? `/signup?${qs}` : "/signup";
}
