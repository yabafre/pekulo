import { describe, expect, test } from "bun:test";
import { FinanceError } from "@pekulo/finance";
import { CompassError } from "../modules/compass/compass.errors";
import { HypothesisError } from "../modules/hypothesis/hypothesis.errors";
import { toCompassError, toHypothesisError } from "./finance-error";

describe("finance-error translation seam", () => {
  test("toHypothesisError wraps any FinanceError as HYPOTHESIS_INVALID_INPUT with cause", () => {
    const err = new FinanceError("INVALID_RATE", "bad rate");
    let caught: unknown;
    try {
      toHypothesisError(err);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(HypothesisError);
    expect((caught as HypothesisError).code).toBe("HYPOTHESIS_INVALID_INPUT");
    expect((caught as HypothesisError).message).toBe("bad rate");
    expect((caught as HypothesisError).cause).toBe(err);
  });

  test("toHypothesisError rethrows non-FinanceError unchanged", () => {
    const boom = new Error("boom");
    expect(() => toHypothesisError(boom)).toThrow(boom);
  });

  test("toCompassError maps INVALID_WEALTH directly and collapses other codes to INVALID_TARGET", () => {
    const wealthErr = new FinanceError("INVALID_WEALTH", "negative wealth");
    let caughtWealth: unknown;
    try {
      toCompassError(wealthErr);
    } catch (e) {
      caughtWealth = e;
    }
    expect(caughtWealth).toBeInstanceOf(CompassError);
    expect((caughtWealth as CompassError).code).toBe("INVALID_WEALTH");
    expect((caughtWealth as CompassError).cause).toBe(wealthErr);

    for (const code of ["INVALID_INPUT", "OVERFLOW", "INVALID_TARGET"] as const) {
      const targetErr = new FinanceError(code, `bad ${code}`);
      let caught: unknown;
      try {
        toCompassError(targetErr);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(CompassError);
      expect((caught as CompassError).code).toBe("INVALID_TARGET");
      expect((caught as CompassError).cause).toBe(targetErr);
    }
  });

  test("toCompassError rethrows non-FinanceError unchanged", () => {
    const boom = new Error("boom");
    expect(() => toCompassError(boom)).toThrow(boom);
  });
});
