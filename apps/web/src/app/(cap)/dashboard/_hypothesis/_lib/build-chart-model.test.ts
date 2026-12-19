import { describe, expect, it } from "vitest";
import { buildChartModel } from "./build-chart-model";

const scenarios = {
  pessimistic: { year0: 60_000, year1: 70_000, year2: 80_000 },
  realistic: { year0: 60_000, year1: 80_000, year2: 100_000 },
  optimistic: { year0: 60_000, year1: 90_000, year2: 120_000 },
};

function curve(values: { year0: number; year1: number; year2: number }) {
  return [
    { year: 0, eur: values.year0 },
    { year: 1, eur: values.year1 },
    { year: 2, eur: values.year2 },
  ];
}

const projection = {
  currentWealthEur: 60_000,
  monthlyContribution: 1_000,
  annualRate: 0.05,
  annualFeeDrag: 0,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real" as const,
  netRate: 0.05,
  realRate: 0.0294,
  horizonYears: 2,
  points: curve(scenarios.realistic),
  finalEur: 100_000,
  realFinalEur: 100_000,
  scenarios: {
    pessimistic: {
      annualRate: 0.03,
      netRate: 0.03,
      realRate: 0.0098,
      points: curve(scenarios.pessimistic),
      finalEur: 80_000,
      realFinalEur: 80_000,
    },
    realistic: {
      annualRate: 0.05,
      netRate: 0.05,
      realRate: 0.0294,
      points: curve(scenarios.realistic),
      finalEur: 100_000,
      realFinalEur: 100_000,
    },
    optimistic: {
      annualRate: 0.07,
      netRate: 0.07,
      realRate: 0.049,
      points: curve(scenarios.optimistic),
      finalEur: 120_000,
      realFinalEur: 120_000,
    },
  },
};

const gap = {
  gapEurPerMonth: 120,
  reachesCap: false,
  projectedFinalEur: 100_000,
  requiredFinalEur: 200_000,
  deltaAtCapEur: -100_000,
  horizonYears: 2,
  requiredPoints: [
    { year: 0, eur: 60_000 },
    { year: 1, eur: 130_000 },
    { year: 2, eur: 200_000 },
  ],
};

describe("buildChartModel", () => {
  it("maps offsets to calendar years and exposes the 3 bands (AC-9)", () => {
    const model = buildChartModel(projection, gap, 2026, 60_000);
    expect(model.years).toEqual([2026, 2027, 2028]);
    expect(model.actual).toEqual([60_000, 80_000, 100_000]);
    expect(model.pessimistic).toEqual([60_000, 70_000, 80_000]);
    expect(model.optimistic).toEqual([60_000, 90_000, 120_000]);
    expect(model.required).toEqual([60_000, 130_000, 200_000]);
    expect(model.nowMarker).toEqual({ year: 2026, value: 60_000 });
    expect(model.capMarker).toEqual({ year: 2028, value: 200_000 });
  });

  it("inflates every series when the target mode is nominal (no refetch)", () => {
    const model = buildChartModel(projection, gap, 2026, 60_000, "nominal");
    expect(model.actual[2]).toBeCloseTo(100_000 * 1.02 ** 2, 6);
    expect(model.required[2]).toBeCloseTo(200_000 * 1.02 ** 2, 6);
    expect(model.pessimistic[1]).toBeCloseTo(70_000 * 1.02, 6);
  });

  it("clamps all scenario curves to the required-ramp length on a horizon mismatch (F2)", () => {
    const fourPoints = (base: number) => [
      { year: 0, eur: base },
      { year: 1, eur: base + 10_000 },
      { year: 2, eur: base + 20_000 },
      { year: 3, eur: base + 30_000 },
    ];
    const longer = {
      ...projection,
      horizonYears: 3,
      points: fourPoints(60_000),
      scenarios: {
        pessimistic: { ...projection.scenarios.pessimistic, points: fourPoints(50_000) },
        realistic: { ...projection.scenarios.realistic, points: fourPoints(60_000) },
        optimistic: { ...projection.scenarios.optimistic, points: fourPoints(70_000) },
      },
    };
    const model = buildChartModel(longer, gap, 2026, 60_000);
    expect(model.actual).toEqual([60_000, 70_000, 80_000]);
    expect(model.pessimistic).toEqual([50_000, 60_000, 70_000]);
    expect(model.optimistic).toEqual([70_000, 80_000, 90_000]);
  });

  it("converts capMarker fallback to nominal when requiredPoints is empty", () => {
    const emptyGap = { ...gap, requiredPoints: [] };
    const model = buildChartModel(projection, emptyGap, 2026, 60_000, "nominal");
    expect(model.capMarker.value).toBeCloseTo(200_000 * 1.02 ** 2, 6);
  });

  it("aligns years and required length when projection is shorter than gap", () => {
    const shorter = {
      ...projection,
      horizonYears: 1,
      points: projection.points.slice(0, 2),
      scenarios: {
        pessimistic: {
          ...projection.scenarios.pessimistic,
          points: projection.scenarios.pessimistic.points.slice(0, 2),
        },
        realistic: {
          ...projection.scenarios.realistic,
          points: projection.scenarios.realistic.points.slice(0, 2),
        },
        optimistic: {
          ...projection.scenarios.optimistic,
          points: projection.scenarios.optimistic.points.slice(0, 2),
        },
      },
    };
    const model = buildChartModel(shorter, gap, 2026, 60_000);
    expect(model.years).toEqual([2026, 2027]);
    expect(model.actual).toHaveLength(2);
    expect(model.required).toHaveLength(2);
    expect(model.pessimistic).toHaveLength(2);
    expect(model.optimistic).toHaveLength(2);
  });
});
