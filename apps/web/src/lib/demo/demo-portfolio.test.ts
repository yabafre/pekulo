import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEMO_ASSUMPTIONS,
  DEMO_PORTFOLIO,
  buildDemoSignupHref,
  computeDemoDashboardState,
} from "./demo-portfolio";

describe("fictional French FIRE demo portfolio engine (story 14-6, AC-2)", () => {
  it("sums fictional accounts consistently and computes realistic compass progress + milestones", () => {
    const accountsSum = DEMO_PORTFOLIO.accounts.reduce((acc, item) => acc + item.balanceEur, 0);
    expect(accountsSum).toBe(DEMO_PORTFOLIO.totalWealthEur);
    expect(accountsSum).toBe(180_400);

    const state = computeDemoDashboardState(DEFAULT_DEMO_ASSUMPTIONS, 2026);
    expect(state.totalWealthEur).toBe(180_400);
    expect(state.progressRatio).toBeCloseTo(180_400 / 500_000, 6);
    expect(state.remainingEur).toBe(500_000 - 180_400);
    expect(state.milestones).toHaveLength(3);
    expect(state.milestones[0]?.status).toBe("reached");
    expect(state.milestones[1]?.status).toBe("next");
    expect(state.milestones[1]?.deltaEur).toBe(250_000 - 180_400);
    expect(state.nextMilestone?.targetCapital).toBe(250_000);
  });

  it("keeps verdict anchored in constant real euros when toggling between real and nominal display modes", () => {
    const realState = computeDemoDashboardState(
      { ...DEFAULT_DEMO_ASSUMPTIONS, displayMode: "real" },
      2026,
    );
    const nominalState = computeDemoDashboardState(
      { ...DEFAULT_DEMO_ASSUMPTIONS, displayMode: "nominal" },
      2026,
    );

    expect(nominalState.gap.reachesCap).toBe(realState.gap.reachesCap);
    expect(nominalState.gap.gapEurPerMonth).toBeCloseTo(realState.gap.gapEurPerMonth, 8);
    expect(nominalState.gap.projectedFinalEur).toBeCloseTo(realState.gap.projectedFinalEur, 8);
    // Nominal curve points inflate by (1 + inflation)^k relative to real curve
    const lastIdx = realState.chart.actual.length - 1;
    const expectedNominal =
      realState.chart.actual[lastIdx]! *
      (1 + DEFAULT_DEMO_ASSUMPTIONS.inflationRate) ** DEFAULT_DEMO_ASSUMPTIONS.horizonYears;
    expect(nominalState.chart.actual[lastIdx]).toBeCloseTo(expectedNominal, 2);
  });

  it("switches verdict from on-track to shortfall when monthly contribution drops sharply", () => {
    const comfortable = computeDemoDashboardState(
      { ...DEFAULT_DEMO_ASSUMPTIONS, monthlyContribution: 2_000 },
      2026,
    );
    const tight = computeDemoDashboardState(
      { ...DEFAULT_DEMO_ASSUMPTIONS, monthlyContribution: 100 },
      2026,
    );

    expect(comfortable.gap.reachesCap).toBe(true);
    expect(comfortable.gap.gapEurPerMonth).toBe(0);
    expect(tight.gap.reachesCap).toBe(false);
    expect(tight.gap.gapEurPerMonth).toBeGreaterThan(0);
  });

  it("builds a zero-PII /signup href carrying the visitor's demo assumptions", () => {
    const href = buildDemoSignupHref({
      ...DEFAULT_DEMO_ASSUMPTIONS,
      objectif: 650_000,
      horizonYears: 18,
      monthlyContribution: 1_400,
    });
    expect(href).toContain("/signup?");
    expect(href).toContain("objectif=650000");
    expect(href).toContain("horizon=18");
    expect(href).toContain("monthly=1400");
    expect(href).not.toMatch(/email|name|camille/i);
  });
});
