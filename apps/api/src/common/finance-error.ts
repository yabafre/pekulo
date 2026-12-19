// Translates the framework-agnostic @pekulo/finance FinanceError into the
// module-bound PekuloError subclasses the oRPC error mapper understands.
import { isFinanceError } from "@pekulo/finance";
import { CompassError } from "../modules/compass/compass.errors";
import { HypothesisError } from "../modules/hypothesis/hypothesis.errors";

export function toHypothesisError(error: unknown): never {
  if (isFinanceError(error)) {
    throw new HypothesisError("HYPOTHESIS_INVALID_INPUT", error.message, { cause: error });
  }
  throw error;
}

export function toCompassError(error: unknown): never {
  if (isFinanceError(error)) {
    if (error.code === "INVALID_WEALTH") {
      throw new CompassError("INVALID_WEALTH", error.message, { cause: error });
    }
    // CompassError exposes INVALID_WEALTH | INVALID_TARGET (both HTTP 400);
    // collapse remaining FinanceError codes (INVALID_INPUT, OVERFLOW, etc.) to INVALID_TARGET.
    throw new CompassError("INVALID_TARGET", error.message, { cause: error });
  }
  throw error;
}
