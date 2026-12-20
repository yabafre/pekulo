import { describe, expect, it } from "vitest";
import {
  buildNextDashboardUrl,
  computeTargetFromExpenses,
  parseOnboardingPrefill,
  sanitizeOnboardingNextPath,
  serializeOnboardingPrefill,
} from "./prefill";

describe("onboarding URL prefill & 25x helper (story 14-6, AC-1, AC-3)", () => {
  it("parses valid non-sensitive hypothesis parameters from URLSearchParams", () => {
    const params = new URLSearchParams(
      "objectif=600000&horizon=20&monthly=1500&rate=0.07&fees=0.004&inflation=0.02&spread=0.02&mode=nominal&expenses=2000&multiple=25",
    );
    expect(parseOnboardingPrefill(params)).toEqual({
      objectif: 600_000,
      horizonYears: 20,
      monthlyContribution: 1_500,
      annualRate: 0.07,
      annualFeeDrag: 0.004,
      inflationRate: 0.02,
      scenarioSpread: 0.02,
      displayMode: "nominal",
      monthlyExpensesEur: 2_000,
      expensesMultiplier: 25,
    });
  });

  it("silently drops invalid, out-of-range, and unknown/PII parameters while keeping valid ones", () => {
    const params = new URLSearchParams(
      "objectif=500000&horizon=1&monthly=-10&rate=9&fees=0.5&inflation=NaN&mode=bogus&email=alex@pekulo.app&name=Alex&iban=FR76123",
    );
    expect(parseOnboardingPrefill(params)).toEqual({
      objectif: 500_000,
    });
  });

  it("serializes only valid whitelisted non-PII parameters", () => {
    const qs = serializeOnboardingPrefill({
      objectif: 500_000,
      horizonYears: 18,
      monthlyContribution: 1_200,
      annualRate: 0.065,
      annualFeeDrag: 0.004,
      inflationRate: 0.02,
      displayMode: "real",
    });
    expect(qs).toBe(
      "objectif=500000&horizon=18&monthly=1200&rate=0.065&fees=0.004&inflation=0.02&mode=real",
    );
    expect(buildNextDashboardUrl({})).toBe("/dashboard");
    expect(buildNextDashboardUrl({ objectif: 450_000, horizonYears: 15 })).toBe(
      "/dashboard?objectif=450000&horizon=15",
    );
  });

  it("sanitizes nextPath strictly to /dashboard with allowlisted prefill params (CWE-601 guard)", () => {
    expect(sanitizeOnboardingNextPath(undefined)).toBeUndefined();
    expect(sanitizeOnboardingNextPath("")).toBeUndefined();
    expect(sanitizeOnboardingNextPath("/dashboard")).toBeUndefined();
    expect(
      sanitizeOnboardingNextPath("https://evil.example/dashboard?objectif=500000"),
    ).toBeUndefined();
    expect(sanitizeOnboardingNextPath("//evil.example/dashboard?objectif=500000")).toBeUndefined();
    expect(sanitizeOnboardingNextPath("/settings?objectif=500000")).toBeUndefined();
    expect(sanitizeOnboardingNextPath("/dashboard?email=leak@pekulo.app")).toBeUndefined();
    expect(
      sanitizeOnboardingNextPath(
        "/dashboard?objectif=600000&horizon=20&email=leak@pekulo.app&monthly=1200",
      ),
    ).toBe("/dashboard?objectif=600000&horizon=20&monthly=1200");
  });

  it("computes adjustable annual-expenses target (default 25x rule) cleanly", () => {
    expect(computeTargetFromExpenses(2_000, 25)).toBe(600_000);
    expect(computeTargetFromExpenses(2_500, 30)).toBe(900_000);
    expect(computeTargetFromExpenses(0, 25)).toBe(0);
    expect(computeTargetFromExpenses(-100, 25)).toBe(0);
    expect(computeTargetFromExpenses(2_000, 0)).toBe(0);
  });
});
