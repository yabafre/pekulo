import { FinanceError } from "./errors";
import {
  DEFAULT_DISPLAY_MODE,
  DEFAULT_FEE_DRAG,
  DEFAULT_INFLATION_RATE,
  DEFAULT_SCENARIO_SPREAD,
  MONTHS_PER_YEAR,
  compoundMinusOne,
  effectiveMonthlyRate,
  fisherRealRate,
  type DisplayMode,
} from "./math";

export interface ProjectionInput {
  currentWealthEur: number;
  monthlyContribution: number;
  /** Gross nominal annual return assumed by the user. */
  annualRate: number;
  /** Annual fee drag, range [0, 0.10]. Defaults to 0. */
  annualFeeDrag?: number;
  /** Annual inflation, range [0, 0.15]. Defaults to 0.02. */
  inflationRate?: number;
  /** Symmetric deterministic band spread, range [0, 0.10]. Defaults to 0.02. */
  scenarioSpread?: number;
  horizonYears: number;
  /** Defaults to "real" (constant today's euros). */
  displayMode?: DisplayMode;
}

export interface ProjectionPoint {
  year: number;
  eur: number;
}

export interface ScenarioCurve {
  /** Gross nominal annual return for this scenario (net + fee drag). */
  annualRate: number;
  /** Net-of-fees nominal annual rate. */
  netRate: number;
  /** Fisher real annual rate. */
  realRate: number;
  /** Curve in the requested display mode. */
  points: ProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
}

export interface ProjectionResult {
  currentWealthEur: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: DisplayMode;
  netRate: number;
  realRate: number;
  horizonYears: number;
  points: ProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
  scenarios: {
    pessimistic: ScenarioCurve;
    realistic: ScenarioCurve;
    optimistic: ScenarioCurve;
  };
}

interface NormalizedInput {
  currentWealthEur: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  horizonYears: number;
  displayMode: DisplayMode;
}

function validate(input: NormalizedInput): void {
  if (!Number.isFinite(input.currentWealthEur)) {
    throw new FinanceError("INVALID_WEALTH", "currentWealthEur must be finite");
  }
  if (!Number.isFinite(input.monthlyContribution) || input.monthlyContribution < 0) {
    throw new FinanceError("INVALID_INPUT", "monthlyContribution must be finite >= 0");
  }
  if (!Number.isFinite(input.annualRate) || input.annualRate <= -0.5 || input.annualRate > 1) {
    throw new FinanceError("INVALID_RATE", "annualRate must be finite in (-0.5, 1]");
  }
  if (
    !Number.isFinite(input.annualFeeDrag) ||
    input.annualFeeDrag < 0 ||
    input.annualFeeDrag > 0.1
  ) {
    throw new FinanceError("INVALID_RATE", "annualFeeDrag must be finite in [0, 0.10]");
  }
  if (
    !Number.isFinite(input.inflationRate) ||
    input.inflationRate < 0 ||
    input.inflationRate > 0.15
  ) {
    throw new FinanceError("INVALID_RATE", "inflationRate must be finite in [0, 0.15]");
  }
  if (
    !Number.isFinite(input.scenarioSpread) ||
    input.scenarioSpread < 0 ||
    input.scenarioSpread > 0.1
  ) {
    throw new FinanceError("INVALID_RATE", "scenarioSpread must be finite in [0, 0.10]");
  }
  if (!Number.isInteger(input.horizonYears) || input.horizonYears < 1 || input.horizonYears > 50) {
    throw new FinanceError("INVALID_HORIZON", "horizonYears must be an integer in [1, 50]");
  }
  if (input.displayMode !== "real" && input.displayMode !== "nominal") {
    throw new FinanceError("INVALID_INPUT", "displayMode must be 'real' or 'nominal'");
  }
}

/**
 * One scenario at a fixed net annual rate.
 *
 * Real curve (base currency = today's euros):
 *   i_m       = (1 + r_real)^(1/12) - 1
 *   growth_m  = (1 + i_m)^m - 1        (via expm1/log1p)
 *   FV(k)     = P+ · (1 + growth) + C · growth / i_m   + debtOffset
 *   P+        = max(0, P)              (P < 0 guard — debt never compounds)
 *   debtOffset= min(0, P)              (added uncompounded)
 * Linear limit (|i_m| < 1e-12): P+ + C·m + debtOffset.
 *
 * Nominal curve is the SAME real curve inflated by (1 + inflation)^year,
 * which makes the AC-1 parity identity exact by construction.
 */
function computeScenarioCurve(netRate: number, input: NormalizedInput): ScenarioCurve {
  const realRate = fisherRealRate(netRate, input.inflationRate);
  if (!(realRate > -1)) {
    throw new FinanceError("INVALID_RATE", "resolved real rate must be > -1");
  }

  const principal = Math.max(0, input.currentWealthEur);
  const debtOffset = Math.min(0, input.currentWealthEur);
  const monthlyRate = effectiveMonthlyRate(realRate);
  const linear = Math.abs(monthlyRate) < 1e-12;

  const realPoints: ProjectionPoint[] = Array.from(
    { length: input.horizonYears + 1 },
    (_unused, year) => {
      const months = MONTHS_PER_YEAR * year;
      let eur: number;
      if (linear) {
        eur = principal + input.monthlyContribution * months;
      } else {
        const growth = compoundMinusOne(monthlyRate, months);
        eur = principal * (1 + growth) + input.monthlyContribution * (growth / monthlyRate);
      }
      eur += debtOffset;
      if (!Number.isFinite(eur)) {
        throw new FinanceError("OVERFLOW", "projected wealth overflowed to a non-finite value");
      }
      return { year, eur };
    },
  );

  const points =
    input.displayMode === "nominal"
      ? realPoints.map(({ year, eur }) => {
          const nominalEur = eur * (1 + input.inflationRate) ** year;
          if (!Number.isFinite(nominalEur)) {
            throw new FinanceError(
              "OVERFLOW",
              "projected nominal wealth overflowed to a non-finite value",
            );
          }
          return { year, eur: nominalEur };
        })
      : realPoints;

  const lastReal = realPoints[realPoints.length - 1]!;
  const lastDisplayed = points[points.length - 1]!;

  return {
    annualRate: netRate + input.annualFeeDrag,
    netRate,
    realRate,
    points,
    finalEur: lastDisplayed.eur,
    realFinalEur: lastReal.eur,
  };
}

export function computeProjection(raw: ProjectionInput): ProjectionResult {
  const input: NormalizedInput = {
    currentWealthEur: raw.currentWealthEur,
    monthlyContribution: raw.monthlyContribution,
    annualRate: raw.annualRate,
    annualFeeDrag: raw.annualFeeDrag ?? DEFAULT_FEE_DRAG,
    inflationRate: raw.inflationRate ?? DEFAULT_INFLATION_RATE,
    scenarioSpread: raw.scenarioSpread ?? DEFAULT_SCENARIO_SPREAD,
    horizonYears: raw.horizonYears,
    displayMode: raw.displayMode ?? DEFAULT_DISPLAY_MODE,
  };
  validate(input);

  const netRate = input.annualRate - input.annualFeeDrag;
  const pessimistic = computeScenarioCurve(netRate - input.scenarioSpread, input);
  const realistic = computeScenarioCurve(netRate, input);
  const optimistic = computeScenarioCurve(netRate + input.scenarioSpread, input);

  return {
    currentWealthEur: input.currentWealthEur,
    monthlyContribution: input.monthlyContribution,
    annualRate: input.annualRate,
    annualFeeDrag: input.annualFeeDrag,
    inflationRate: input.inflationRate,
    scenarioSpread: input.scenarioSpread,
    displayMode: input.displayMode,
    netRate,
    realRate: realistic.realRate,
    horizonYears: input.horizonYears,
    points: realistic.points,
    finalEur: realistic.finalEur,
    realFinalEur: realistic.realFinalEur,
    scenarios: { pessimistic, realistic, optimistic },
  };
}
