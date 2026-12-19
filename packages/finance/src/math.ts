import { FinanceError } from "./errors";

export type DisplayMode = "real" | "nominal";

export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = 365.25;
export const MS_PER_DAY = 86_400_000;

export const DEFAULT_INFLATION_RATE = 0.02;
export const DEFAULT_FEE_DRAG = 0;
export const DEFAULT_SCENARIO_SPREAD = 0.02;
export const DEFAULT_DISPLAY_MODE: DisplayMode = "real";

/**
 * Exact effective monthly rate: i_m = (1 + r)^(1/12) - 1.
 * Requires r > -1 (so 1 + r > 0). Using expm1/log1p keeps precision near 0.
 */
export function effectiveMonthlyRate(annualRate: number): number {
  if (!Number.isFinite(annualRate) || annualRate <= -1) {
    throw new FinanceError(
      "INVALID_RATE",
      "annualRate must be finite and > -1 for monthly compounding",
    );
  }
  return Math.expm1(Math.log1p(annualRate) / MONTHS_PER_YEAR);
}

/** (1 + monthlyRate)^months - 1, numerically stable near 0. */
export function compoundMinusOne(monthlyRate: number, months: number): number {
  if (!Number.isFinite(monthlyRate) || monthlyRate <= -1) {
    throw new FinanceError("INVALID_RATE", "monthlyRate must be finite and > -1");
  }
  if (!Number.isFinite(months)) {
    throw new FinanceError("INVALID_INPUT", "months must be finite");
  }
  return Math.expm1(months * Math.log1p(monthlyRate));
}

/** Fisher real annual rate: (1 + net) / (1 + inflation) - 1. */
export function fisherRealRate(netRate: number, inflationRate: number): number {
  if (!Number.isFinite(netRate)) {
    throw new FinanceError("INVALID_RATE", "netRate must be finite");
  }
  if (!Number.isFinite(inflationRate) || inflationRate <= -1) {
    throw new FinanceError("INVALID_RATE", "inflationRate must be finite and > -1");
  }
  return (1 + netRate) / (1 + inflationRate) - 1;
}

/**
 * Inflate a constant-euros (real) amount by (1 + inflationRate)^year to obtain
 * the matching current-euros (nominal) value. Shared between the projection
 * engine and client-side real ↔ nominal display toggles (AC-1 / AC-8).
 */
export function scaleByInflation(realEur: number, inflationRate: number, year: number): number {
  if (!Number.isFinite(realEur)) {
    throw new FinanceError("OVERFLOW", "realEur must be finite");
  }
  if (!Number.isFinite(inflationRate) || inflationRate <= -1) {
    throw new FinanceError("INVALID_RATE", "inflationRate must be finite and > -1");
  }
  if (!Number.isFinite(year) || year < 0) {
    throw new FinanceError("INVALID_HORIZON", "year must be finite and >= 0");
  }
  const nominalEur = realEur * (1 + inflationRate) ** year;
  if (!Number.isFinite(nominalEur)) {
    throw new FinanceError("OVERFLOW", "inflated wealth overflowed to a non-finite value");
  }
  return nominalEur;
}
