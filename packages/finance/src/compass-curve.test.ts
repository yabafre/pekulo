import { describe, expect, test } from "vitest";
import { computeCompassCurve } from "./compass-curve";
import { FinanceError } from "./errors";

describe("computeCompassCurve (migrated)", () => {
  const startDate = new Date("2025-01-01T00:00:00Z");
  const today = new Date("2026-01-01T00:00:00Z");
  const compass = { objectif: 800_000, horizonYears: 25 };

  test("plan anchors + actual mirrored dates", () => {
    const snapshots = [{ at: new Date("2025-07-01T00:00:00Z"), totalEur: 20_000 }];
    const out = computeCompassCurve({ compass, startDate, today, snapshots });
    expect(out.actual).toEqual([{ at: snapshots[0]!.at, eur: 20_000 }]);
    expect(out.plan[0]!.eur).toBe(0);
    expect(out.plan[out.plan.length - 1]!.eur).toBe(800_000);
    expect(out.plan.some((p) => p.at.getTime() === snapshots[0]!.at.getTime())).toBe(true);
  });

  test("sorts out-of-order snapshots, deduplicates coincident dates, and clamps clock skew", () => {
    const earlier = new Date("2024-06-01T00:00:00Z");
    const mid1 = new Date("2025-07-01T00:00:00Z");
    const mid2 = new Date("2025-02-01T00:00:00Z");
    const out = computeCompassCurve({
      compass,
      startDate,
      today: earlier, // clock skew: today before startDate
      snapshots: [
        { at: mid1, totalEur: 20_000 },
        { at: startDate, totalEur: 5_000 }, // coincides with plan anchor
        { at: mid2, totalEur: 10_000 },
      ],
    });
    expect(out.actual.map((p) => p.eur)).toEqual([5_000, 10_000, 20_000]);
    expect(out.plan[0]!.eur).toBe(0);
    // Deduplicated: startDate appears once in plan
    expect(out.plan.filter((p) => p.at.getTime() === startDate.getTime())).toHaveLength(1);
    // Sorted ascending
    for (let i = 1; i < out.plan.length; i++) {
      expect(out.plan[i]!.at.getTime()).toBeGreaterThan(out.plan[i - 1]!.at.getTime());
    }
  });

  test("invalid dates and degenerate spans throw FinanceError", () => {
    expect(() =>
      computeCompassCurve({
        compass,
        startDate: new Date("invalid"),
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
    expect(() =>
      computeCompassCurve({
        compass,
        startDate,
        today,
        snapshots: [{ at: new Date("invalid"), totalEur: 100 }],
      }),
    ).toThrow(FinanceError);
    expect(() =>
      computeCompassCurve({
        compass: { objectif: 800_000, horizonYears: 1e-300 },
        startDate,
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
    expect(() =>
      computeCompassCurve({
        compass: { objectif: 800_000, horizonYears: 1e12 },
        startDate,
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
  });

  test("invalid objectif or negative snapshot throws FinanceError", () => {
    expect(() =>
      computeCompassCurve({
        compass: { objectif: 0, horizonYears: 25 },
        startDate,
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
    expect(() =>
      computeCompassCurve({
        compass,
        startDate,
        today,
        snapshots: [{ at: today, totalEur: -1 }],
      }),
    ).toThrow(FinanceError);
  });
});
