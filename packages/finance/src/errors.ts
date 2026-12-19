/**
 * Package-local error type (ADR-0023 decision 1). The package is framework-
 * agnostic: it returns a typed `code` instead of importing API-coupled
 * `HypothesisError` / `CompassError` subclasses. Consumers translate with
 * `apps/api/src/common/finance-error.ts`.
 */
export type FinanceErrorCode =
  | "INVALID_INPUT"
  | "INVALID_RATE"
  | "INVALID_HORIZON"
  | "INVALID_WEALTH"
  | "INVALID_TARGET"
  | "OVERFLOW";

export class FinanceError extends Error {
  override readonly name = "FinanceError";

  constructor(
    readonly code: FinanceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export function isFinanceError(error: unknown): error is FinanceError {
  return error instanceof FinanceError;
}
