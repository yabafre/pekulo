import {
  MAX_OBJECTIF_EUR,
  MIN_HORIZON_YEARS,
  hypothesisDisplayModeSchema,
  type HypothesisDisplayMode,
} from "@pekulo/validators";

// Onboarding intersects compass horizon [2, 60] with hypothesis projection [1, 50]
// so both Step 1 writes always succeed and at least one milestone year exists.
export const ONBOARDING_MIN_HORIZON_YEARS = MIN_HORIZON_YEARS;
export const ONBOARDING_MAX_HORIZON_YEARS = 50;
export const ONBOARDING_MAX_MONTHLY_CONTRIBUTION_EUR = 1_000_000;
export const ONBOARDING_MIN_EXPENSES_MULTIPLIER = 10;
export const ONBOARDING_MAX_EXPENSES_MULTIPLIER = 50;
export const ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER = 25;
export const ONBOARDING_EXPENSES_PRESETS = [20, 25, 30, 33] as const;

export interface OnboardingPrefill {
  objectif?: number;
  horizonYears?: number;
  monthlyContribution?: number;
  annualRate?: number;
  annualFeeDrag?: number;
  inflationRate?: number;
  scenarioSpread?: number;
  displayMode?: HypothesisDisplayMode;
  monthlyExpensesEur?: number;
  expensesMultiplier?: number;
}

type SearchParamSource =
  | URLSearchParams
  | ReadonlyURLSearchParamsLike
  | Record<string, string | string[] | undefined>;

interface ReadonlyURLSearchParamsLike {
  get(name: string): string | null;
}

function readParam(source: SearchParamSource, key: string): string | null {
  if (typeof (source as ReadonlyURLSearchParamsLike).get === "function") {
    return (source as ReadonlyURLSearchParamsLike).get(key);
  }
  const raw = (source as Record<string, string | string[] | undefined>)[key];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === "string" ? raw : null;
}

function parseBoundedNumber(
  raw: string | null,
  bounds: { min?: number; minExclusive?: number; max: number; integer?: boolean },
): number | undefined {
  if (raw == null || raw.trim() === "") return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  if (bounds.integer && !Number.isInteger(n)) return undefined;
  if (bounds.min !== undefined && n < bounds.min) return undefined;
  if (bounds.minExclusive !== undefined && n <= bounds.minExclusive) return undefined;
  if (n > bounds.max) return undefined;
  return n;
}

/**
 * Parses strictly allowlisted, non-sensitive hypothesis assumptions from URL
 * query parameters (Story 14-6 AC-1/AC-3, forward-compatible with 14-7 `/calculateur`).
 * Any unknown, PII-bearing, or out-of-range key is silently ignored.
 */
export function parseOnboardingPrefill(source: SearchParamSource): OnboardingPrefill {
  const out: OnboardingPrefill = {};

  const objectif = parseBoundedNumber(readParam(source, "objectif"), {
    minExclusive: 0,
    max: MAX_OBJECTIF_EUR,
  });
  if (objectif !== undefined) out.objectif = objectif;

  const horizonYears = parseBoundedNumber(readParam(source, "horizon"), {
    min: ONBOARDING_MIN_HORIZON_YEARS,
    max: ONBOARDING_MAX_HORIZON_YEARS,
    integer: true,
  });
  if (horizonYears !== undefined) out.horizonYears = horizonYears;

  const monthlyContribution = parseBoundedNumber(readParam(source, "monthly"), {
    min: 0,
    max: ONBOARDING_MAX_MONTHLY_CONTRIBUTION_EUR,
  });
  if (monthlyContribution !== undefined) out.monthlyContribution = monthlyContribution;

  const annualRate = parseBoundedNumber(readParam(source, "rate"), {
    minExclusive: -0.5,
    max: 1,
  });
  if (annualRate !== undefined) out.annualRate = annualRate;

  const annualFeeDrag = parseBoundedNumber(readParam(source, "fees"), {
    min: 0,
    max: 0.1,
  });
  if (annualFeeDrag !== undefined) out.annualFeeDrag = annualFeeDrag;

  const inflationRate = parseBoundedNumber(readParam(source, "inflation"), {
    min: 0,
    max: 0.15,
  });
  if (inflationRate !== undefined) out.inflationRate = inflationRate;

  const scenarioSpread = parseBoundedNumber(readParam(source, "spread"), {
    min: 0,
    max: 0.1,
  });
  if (scenarioSpread !== undefined) out.scenarioSpread = scenarioSpread;

  const rawMode = readParam(source, "mode");
  if (rawMode !== null) {
    const parsedMode = hypothesisDisplayModeSchema.safeParse(rawMode);
    if (parsedMode.success) out.displayMode = parsedMode.data;
  }

  const monthlyExpensesEur = parseBoundedNumber(readParam(source, "expenses"), {
    minExclusive: 0,
    max: ONBOARDING_MAX_MONTHLY_CONTRIBUTION_EUR,
  });
  if (monthlyExpensesEur !== undefined) out.monthlyExpensesEur = monthlyExpensesEur;

  const expensesMultiplier = parseBoundedNumber(readParam(source, "multiple"), {
    min: ONBOARDING_MIN_EXPENSES_MULTIPLIER,
    max: ONBOARDING_MAX_EXPENSES_MULTIPLIER,
  });
  if (expensesMultiplier !== undefined) out.expensesMultiplier = expensesMultiplier;

  return out;
}

/**
 * Serializes only validated, whitelisted non-PII onboarding prefill parameters.
 */
export function serializeOnboardingPrefill(prefill: OnboardingPrefill): string {
  const params = new URLSearchParams();
  if (
    prefill.objectif !== undefined &&
    Number.isFinite(prefill.objectif) &&
    prefill.objectif > 0 &&
    prefill.objectif <= MAX_OBJECTIF_EUR
  ) {
    params.set("objectif", String(Math.round(prefill.objectif)));
  }
  if (
    prefill.horizonYears !== undefined &&
    Number.isInteger(prefill.horizonYears) &&
    prefill.horizonYears >= ONBOARDING_MIN_HORIZON_YEARS &&
    prefill.horizonYears <= ONBOARDING_MAX_HORIZON_YEARS
  ) {
    params.set("horizon", String(prefill.horizonYears));
  }
  if (
    prefill.monthlyContribution !== undefined &&
    Number.isFinite(prefill.monthlyContribution) &&
    prefill.monthlyContribution >= 0 &&
    prefill.monthlyContribution <= ONBOARDING_MAX_MONTHLY_CONTRIBUTION_EUR
  ) {
    params.set("monthly", String(Math.round(prefill.monthlyContribution)));
  }
  if (
    prefill.annualRate !== undefined &&
    Number.isFinite(prefill.annualRate) &&
    prefill.annualRate > -0.5 &&
    prefill.annualRate <= 1
  ) {
    params.set("rate", String(Number(prefill.annualRate.toFixed(4))));
  }
  if (
    prefill.annualFeeDrag !== undefined &&
    Number.isFinite(prefill.annualFeeDrag) &&
    prefill.annualFeeDrag >= 0 &&
    prefill.annualFeeDrag <= 0.1
  ) {
    params.set("fees", String(Number(prefill.annualFeeDrag.toFixed(4))));
  }
  if (
    prefill.inflationRate !== undefined &&
    Number.isFinite(prefill.inflationRate) &&
    prefill.inflationRate >= 0 &&
    prefill.inflationRate <= 0.15
  ) {
    params.set("inflation", String(Number(prefill.inflationRate.toFixed(4))));
  }
  if (
    prefill.scenarioSpread !== undefined &&
    Number.isFinite(prefill.scenarioSpread) &&
    prefill.scenarioSpread >= 0 &&
    prefill.scenarioSpread <= 0.1
  ) {
    params.set("spread", String(Number(prefill.scenarioSpread.toFixed(4))));
  }
  if (prefill.displayMode === "real" || prefill.displayMode === "nominal") {
    params.set("mode", prefill.displayMode);
  }
  if (
    prefill.monthlyExpensesEur !== undefined &&
    Number.isFinite(prefill.monthlyExpensesEur) &&
    prefill.monthlyExpensesEur > 0 &&
    prefill.monthlyExpensesEur <= ONBOARDING_MAX_MONTHLY_CONTRIBUTION_EUR
  ) {
    params.set("expenses", String(Math.round(prefill.monthlyExpensesEur)));
  }
  if (
    prefill.expensesMultiplier !== undefined &&
    Number.isFinite(prefill.expensesMultiplier) &&
    prefill.expensesMultiplier >= ONBOARDING_MIN_EXPENSES_MULTIPLIER &&
    prefill.expensesMultiplier <= ONBOARDING_MAX_EXPENSES_MULTIPLIER
  ) {
    params.set("multiple", String(Number(prefill.expensesMultiplier.toFixed(2))));
  }
  return params.toString();
}

export function buildNextDashboardUrl(prefill: OnboardingPrefill): string {
  const qs = serializeOnboardingPrefill(prefill);
  return qs ? `/dashboard?${qs}` : "/dashboard";
}

export function resolveOnboardingNextPathFromSearch(search: string): string | undefined {
  const qs = serializeOnboardingPrefill(parseOnboardingPrefill(new URLSearchParams(search)));
  return qs ? `/dashboard?${qs}` : undefined;
}

/**
 * Strictly constrains a signup redirect target to `/dashboard?<sanitized-prefill>`.
 * Returns `undefined` when no valid prefill params are present or when the path
 * is not `/dashboard`, preventing open redirects (CWE-601) and PII smuggling.
 */
export function sanitizeOnboardingNextPath(
  nextPath: string | null | undefined,
): string | undefined {
  if (!nextPath) return undefined;
  if (!nextPath.startsWith("/dashboard?")) return undefined;
  if (nextPath.includes("\\")) return undefined;
  for (let i = 0; i < nextPath.length; i++) {
    const code = nextPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return undefined;
  }
  const query = nextPath.slice("/dashboard?".length);
  const sanitized = serializeOnboardingPrefill(parseOnboardingPrefill(new URLSearchParams(query)));
  return sanitized ? `/dashboard?${sanitized}` : undefined;
}

/**
 * Adjustable 25× annual-expenses helper ("Calcule ton cap à partir de tes dépenses").
 * Returns 0 for non-positive or non-finite inputs.
 */
export function computeTargetFromExpenses(monthlyExpensesEur: number, multiplier: number): number {
  if (
    !Number.isFinite(monthlyExpensesEur) ||
    !Number.isFinite(multiplier) ||
    monthlyExpensesEur <= 0 ||
    multiplier <= 0
  ) {
    return 0;
  }
  return Math.min(MAX_OBJECTIF_EUR, Math.round(monthlyExpensesEur * 12 * multiplier));
}
