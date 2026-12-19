import { FinanceError } from "./errors";
import { MONTHS_PER_YEAR, compoundMinusOne, effectiveMonthlyRate } from "./math";
import type { ProjectionPoint } from "./projection";

export interface RequiredCurveInput {
  currentWealthEur: number;
  objectif: number;
  horizonYears: number;
}

export interface MonthlyGapInput {
  projectedFinalEur: number;
  objectif: number;
  horizonYears: number;
  /** Real (Fisher-deflated) annual rate — the gap is solved in real euros. */
  realAnnualRate: number;
}

export interface MonthlyGapResult {
  gapEurPerMonth: number;
  shortfallEur: number;
  reachesCap: boolean;
}

function assertHorizon(horizonYears: number): void {
  if (!Number.isInteger(horizonYears) || horizonYears < 1 || horizonYears > 50) {
    throw new FinanceError("INVALID_HORIZON", "horizonYears must be an integer in [1, 50]");
  }
}

function assertObjectif(objectif: number): void {
  if (!Number.isFinite(objectif) || objectif < 0) {
    throw new FinanceError("INVALID_TARGET", "objectif must be finite >= 0");
  }
}

/**
 * Linear compass-required ramp, offset-indexed (year 0 = today):
 *   point[k].eur = currentWealthEur + (objectif - currentWealthEur) * k / horizon
 */
export function computeRequiredCurve(input: RequiredCurveInput): ProjectionPoint[] {
  const { currentWealthEur, objectif, horizonYears } = input;
  if (!Number.isFinite(currentWealthEur)) {
    throw new FinanceError("INVALID_WEALTH", "currentWealthEur must be finite");
  }
  assertObjectif(objectif);
  assertHorizon(horizonYears);
  return Array.from({ length: horizonYears + 1 }, (_unused, k) => {
    const t = k / horizonYears;
    const eur = currentWealthEur * (1 - t) + objectif * t;
    if (!Number.isFinite(eur)) {
      throw new FinanceError("OVERFLOW", "required curve overflowed to a non-finite value");
    }
    return { year: k, eur };
  });
}

/**
 * Monthly contribution whose real future value closes the real shortfall:
 *   gap = shortfall · i_m / ((1 + i_m)^m - 1)   (linear limit when i_m ≈ 0)
 */
export function computeMonthlyGap(input: MonthlyGapInput): MonthlyGapResult {
  const { projectedFinalEur, objectif, horizonYears, realAnnualRate } = input;
  if (!Number.isFinite(projectedFinalEur)) {
    throw new FinanceError("INVALID_INPUT", "projectedFinalEur must be finite");
  }
  assertObjectif(objectif);
  assertHorizon(horizonYears);
  if (!Number.isFinite(realAnnualRate) || realAnnualRate <= -1) {
    throw new FinanceError("INVALID_RATE", "realAnnualRate must be finite and > -1");
  }

  const shortfall = objectif - projectedFinalEur;
  if (shortfall <= 0) {
    return { gapEurPerMonth: 0, shortfallEur: 0, reachesCap: true };
  }

  const monthlyRate = effectiveMonthlyRate(realAnnualRate);
  const months = MONTHS_PER_YEAR * horizonYears;
  const gap =
    Math.abs(monthlyRate) < 1e-12
      ? shortfall / months
      : (shortfall * monthlyRate) / compoundMinusOne(monthlyRate, months);

  if (!Number.isFinite(gap)) {
    throw new FinanceError("OVERFLOW", "gap computation overflowed to a non-finite value");
  }
  return { gapEurPerMonth: gap, shortfallEur: shortfall, reachesCap: false };
}
