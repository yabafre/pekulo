import type {
  HypothesisDisplayMode,
  HypothesisGapDto,
  HypothesisProjectionDto,
} from "@pekulo/validators";

export interface ProjectionChartModel {
  years: number[];
  actual: number[];
  required: number[];
  pessimistic: number[];
  optimistic: number[];
  nowMarker: { year: number; value: number };
  capMarker: { year: number; value: number };
}

function toMode(
  points: { year: number; eur: number }[],
  from: HypothesisDisplayMode,
  to: HypothesisDisplayMode,
  inflationRate: number,
): number[] {
  if (from === to) return points.map((p) => p.eur);
  return points.map((p) => {
    const factor = (1 + inflationRate) ** p.year;
    return to === "nominal" ? p.eur * factor : p.eur / factor;
  });
}

// Story 7-4 (AC-9) + Story 14-1: map offset-indexed curves onto a calendar
// axis and resolve the requested display basis client-side (no refetch). The
// `required` ramp is always derived in real euros, then converted to `target`.
export function buildChartModel(
  projection: HypothesisProjectionDto,
  gap: HypothesisGapDto,
  baseYear: number,
  currentWealthEur: number,
  targetMode: HypothesisDisplayMode = projection.displayMode,
): ProjectionChartModel {
  const years = gap.requiredPoints.map((p) => baseYear + p.year);
  const length = years.length;
  const convert = (points: { year: number; eur: number }[], from: HypothesisDisplayMode) =>
    toMode(points, from, targetMode, projection.inflationRate).slice(0, length);

  const required = toMode(gap.requiredPoints, "real", targetMode, projection.inflationRate);

  const fallbackCapValue =
    targetMode === "nominal"
      ? gap.requiredFinalEur * (1 + projection.inflationRate) ** gap.horizonYears
      : gap.requiredFinalEur;

  return {
    years,
    actual: convert(projection.scenarios.realistic.points, projection.displayMode),
    pessimistic: convert(projection.scenarios.pessimistic.points, projection.displayMode),
    optimistic: convert(projection.scenarios.optimistic.points, projection.displayMode),
    required,
    nowMarker: { year: baseYear, value: currentWealthEur },
    capMarker: {
      year: baseYear + gap.horizonYears,
      value: required[required.length - 1] ?? fallbackCapValue,
    },
  };
}
