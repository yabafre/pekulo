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

  test("invalid objectif throws FinanceError(INVALID_TARGET)", () => {
    expect(() =>
      computeCompassCurve({
        compass: { objectif: 0, horizonYears: 25 },
        startDate,
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
  });
});
