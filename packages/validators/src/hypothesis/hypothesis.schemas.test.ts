import { describe, expect, test } from "vitest";
import {
  defaultHypotheses,
  hypothesesSchema,
  hypothesisProjectionSchema,
  recordProjectionSchema,
} from "./hypothesis.schemas";

describe("hypothesis.schemas — AC-6 & AC-7 bounds", () => {
  test("AC-6: recordProjectionSchema defaults additive real-euros fields for 4-field callers", () => {
    const parsed = recordProjectionSchema.parse({
      objectif: 500_000,
      horizonYears: 20,
      monthlyContribution: 1_000,
      perfEtfAnnuelle: 0.05,
    });
    expect(parsed.annualFeeDrag).toBe(0);
    expect(parsed.inflationRate).toBe(0.02);
    expect(parsed.scenarioSpread).toBe(0.02);
    expect(parsed.displayMode).toBe("real");
  });

  test("AC-7: recordProjectionSchema accepts (-0.5, 1] while hypothesesSchema stays [0, 1]", () => {
    expect(
      recordProjectionSchema.safeParse({
        objectif: 500_000,
        horizonYears: 20,
        monthlyContribution: 1_000,
        perfEtfAnnuelle: -0.49,
      }).success,
    ).toBe(true);
    expect(
      recordProjectionSchema.safeParse({
        objectif: 500_000,
        horizonYears: 20,
        monthlyContribution: 1_000,
        perfEtfAnnuelle: -0.5,
      }).success,
    ).toBe(false);
    expect(
      recordProjectionSchema.safeParse({
        objectif: 500_000,
        horizonYears: 20,
        monthlyContribution: 1_000,
        perfEtfAnnuelle: 1,
      }).success,
    ).toBe(true);
    expect(
      recordProjectionSchema.safeParse({
        objectif: 500_000,
        horizonYears: 20,
        monthlyContribution: 1_000,
        perfEtfAnnuelle: 1.01,
      }).success,
    ).toBe(false);
    expect(hypothesisProjectionSchema.shape.annualRate.safeParse(-0.49).success).toBe(true);
    expect(hypothesisProjectionSchema.shape.annualRate.safeParse(-0.5).success).toBe(false);
    expect(hypothesisProjectionSchema.shape.annualRate.safeParse(1.01).success).toBe(false);
    expect(
      hypothesesSchema.safeParse({ ...defaultHypotheses, perfEtfAnnuelle: -0.01 }).success,
    ).toBe(false);
    expect(hypothesesSchema.safeParse({ ...defaultHypotheses, perfEtfAnnuelle: 0 }).success).toBe(
      true,
    );
  });
});
