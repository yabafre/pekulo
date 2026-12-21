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

export interface DemoAccount {
  id: string;
  label: string;
  category: string;
  balanceEur: number;
  sharePct: number;
}

export interface DemoMilestoneSeed {
  id: string;
  label: string;
  targetCapital: number;
  offsetYears: number;
}

export interface DemoMilestoneView {
  id: string;
  label: string;
  targetCapital: number;
  targetYear: number;
  status: "reached" | "next" | "upcoming";
  progressPct: number;
  deltaEur: number;
}

export interface DemoMonthlyDigestPreview {
  monthLabel: string;
  incomeEur: number;
  expensesEur: number;
  savedEur: number;
  savingsRatePct: number;
  deltaVsPlanEur: number;
}

export interface DemoAssumptions {
  objectif: number;
  horizonYears: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: HypothesisDisplayMode;
}

export interface DemoDashboardState {
  totalWealthEur: number;
  progressRatio: number;
  remainingEur: number;
  targetYear: number;
  milestones: DemoMilestoneView[];
  nextMilestone: DemoMilestoneView | null;
  projection: ProjectionResult;
  gap: HypothesisGapDto;
  chart: ProjectionChartModel;
  deltaAtCapEur: number;
  reachesCap: boolean;
  digest: DemoMonthlyDigestPreview;
}

const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: "demo-pea",
    label: "PEA — ETF MSCI World",
    category: "Bourse",
    balanceEur: 108_500,
    sharePct: 60.1,
  },
  {
    id: "demo-cto",
    label: "CTO — Actions & obligations",
    category: "Bourse",
    balanceEur: 34_200,
    sharePct: 19.0,
  },
  {
    id: "demo-livrets",
    label: "Livret A + LDDS",
    category: "Épargne de précaution",
    balanceEur: 24_900,
    sharePct: 13.8,
  },
  {
    id: "demo-av",
    label: "Assurance-vie — Fonds euro",
    category: "Épargne longue",
    balanceEur: 12_800,
    sharePct: 7.1,
  },
] as const;

const DEMO_MILESTONES: readonly DemoMilestoneSeed[] = [
  { id: "demo-ms-1", label: "Premier 100 k€", targetCapital: 100_000, offsetYears: -2 },
  { id: "demo-ms-2", label: "Mi-parcours", targetCapital: 250_000, offsetYears: 5 },
  { id: "demo-ms-3", label: "Dernier palier avant cap", targetCapital: 400_000, offsetYears: 12 },
] as const;

export const DEMO_PORTFOLIO = {
  personaLabel: "Patrimoine fictif d'exemple",
  totalWealthEur: 180_400,
  accounts: DEMO_ACCOUNTS,
  milestones: DEMO_MILESTONES,
  digest: {
    monthLabel: "Dernier mois clôturé (exemple)",
    incomeEur: 3_650,
    expensesEur: 2_380,
    savedEur: 1_270,
    savingsRatePct: 34.8,
    deltaVsPlanEur: 2_781,
  } satisfies DemoMonthlyDigestPreview,
} as const;

export const DEFAULT_DEMO_ASSUMPTIONS: DemoAssumptions = {
  objectif: 500_000,
  horizonYears: 16,
  monthlyContribution: 1_200,
  annualRate: 0.07,
  annualFeeDrag: 0.004,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real",
};

/**
 * Pure client-side computation for `/demo` (Story 14-6, AC-2).
 * Uses `@pekulo/finance` directly with zero network calls or mutations.
 */
export function computeDemoDashboardState(
  assumptions: DemoAssumptions,
  baseYear: number = new Date().getUTCFullYear(),
): DemoDashboardState {
  const totalWealthEur = DEMO_PORTFOLIO.totalWealthEur;
  const objectif = Math.max(1, assumptions.objectif);
  const horizonYears = Math.max(2, Math.min(50, Math.round(assumptions.horizonYears)));

  const projection = computeProjection({
    currentWealthEur: totalWealthEur,
    monthlyContribution: Math.max(0, assumptions.monthlyContribution),
    annualRate: assumptions.annualRate,
    annualFeeDrag: assumptions.annualFeeDrag,
    inflationRate: assumptions.inflationRate,
    scenarioSpread: assumptions.scenarioSpread,
    horizonYears,
    displayMode: "real",
  });

  const requiredPoints = computeRequiredCurve({
    currentWealthEur: totalWealthEur,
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

  const chart = buildChartModel(projection, gap, baseYear, totalWealthEur, assumptions.displayMode);

  let foundNext = false;
  const milestones: DemoMilestoneView[] = DEMO_PORTFOLIO.milestones.map((ms) => {
    const targetYear = Math.min(baseYear + horizonYears - 1, baseYear + ms.offsetYears);
    const reached = totalWealthEur >= ms.targetCapital;
    let status: DemoMilestoneView["status"];
    if (reached) {
      status = "reached";
    } else if (!foundNext) {
      status = "next";
      foundNext = true;
    } else {
      status = "upcoming";
    }
    return {
      id: ms.id,
      label: ms.label,
      targetCapital: ms.targetCapital,
      targetYear,
      status,
      progressPct: Math.min(100, (totalWealthEur / ms.targetCapital) * 100),
      deltaEur: Math.max(0, ms.targetCapital - totalWealthEur),
    };
  });

  const nextMilestone = milestones.find((m) => m.status === "next") ?? null;

  return {
    totalWealthEur,
    progressRatio: Math.min(1, totalWealthEur / objectif),
    remainingEur: Math.max(0, objectif - totalWealthEur),
    targetYear: baseYear + horizonYears,
    milestones,
    nextMilestone,
    projection,
    gap,
    chart,
    deltaAtCapEur,
    reachesCap: deltaAtCapEur >= 0,
    digest: DEMO_PORTFOLIO.digest,
  };
}

export function buildDemoSignupHref(assumptions: DemoAssumptions): string {
  const qs = serializeOnboardingPrefill({
    objectif: assumptions.objectif,
    horizonYears: assumptions.horizonYears,
    monthlyContribution: assumptions.monthlyContribution,
    annualRate: assumptions.annualRate,
    annualFeeDrag: assumptions.annualFeeDrag,
    inflationRate: assumptions.inflationRate,
    scenarioSpread: assumptions.scenarioSpread,
    displayMode: assumptions.displayMode,
  });
  return qs ? `/signup?${qs}` : "/signup";
}
