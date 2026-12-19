import { scaleByInflation } from "@pekulo/finance";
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
  return points.map((p) =>
    to === "nominal"
      ? scaleByInflation(p.eur, inflationRate, p.year)
      : p.eur / (1 + inflationRate) ** p.year,
  );
}

// Story 7-4 (AC-9) + Story 14-1 (AC-8): map offset-indexed curves onto a
// calendar axis and resolve the requested display basis client-side (no
// refetch) using @pekulo/finance's shared inflation helper. The `required`
// ramp is always derived in real euros, then converted to `target`.
export function buildChartModel(
  projection: HypothesisProjectionDto,
  gap: HypothesisGapDto,
  baseYear: number,
  currentWealthEur: number,
  targetMode: HypothesisDisplayMode = projection.displayMode,
): ProjectionChartModel {
  const sharedLength = Math.min(
    gap.requiredPoints.length,
    projection.scenarios.realistic.points.length,
  );
  const alignedRequiredPoints = gap.requiredPoints.slice(0, sharedLength);
  const years = alignedRequiredPoints.map((p) => baseYear + p.year);
  const convert = (points: { year: number; eur: number }[], from: HypothesisDisplayMode) =>
    toMode(points, from, targetMode, projection.inflationRate).slice(0, sharedLength);

  const required = toMode(alignedRequiredPoints, "real", targetMode, projection.inflationRate);

  const fallbackCapValue =
    targetMode === "nominal"
      ? scaleByInflation(gap.requiredFinalEur, projection.inflationRate, gap.horizonYears)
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
