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
  if (!(annualRate > -1)) {
    throw new FinanceError("INVALID_RATE", "annualRate must be > -1 for monthly compounding");
  }
  return Math.expm1(Math.log1p(annualRate) / MONTHS_PER_YEAR);
}

/** (1 + monthlyRate)^months - 1, numerically stable near 0. */
export function compoundMinusOne(monthlyRate: number, months: number): number {
  return Math.expm1(months * Math.log1p(monthlyRate));
}

/** Fisher real annual rate: (1 + net) / (1 + inflation) - 1. */
export function fisherRealRate(netRate: number, inflationRate: number): number {
  return (1 + netRate) / (1 + inflationRate) - 1;
}
