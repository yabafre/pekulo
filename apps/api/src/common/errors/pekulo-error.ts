// apps/api/src/common/errors/pekulo-error.ts
// Domain error base class — every typed error thrown by apps/api services
// (CompassError, MilestoneError, LlmRoutingError, …) extends PekuloError.
// The error-mapper matches on `code` to derive the HTTP status.

/**
 * Stable error codes for the V1 (a) personal-use phase. The list will grow
 * as feature stories add module-specific errors (e.g. `INVALID_LOT`,
 * `LLM_ROUTE_DOWN`). Keep the union sorted alphabetically for readability.
 *
 * Discipline (review F9): every new code MUST update both `PekuloErrorCode`
 * AND `ORPC_HTTP_STATUS_BY_CODE` in the same commit, with the HTTP status
 * reviewed against RFC-7231/RFC-6585. The `Record<PekuloErrorCode, number>`
 * type on `ORPC_HTTP_STATUS_BY_CODE` is the compile-time guard.
 */
export type PekuloErrorCode =
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_PARTIALLY_ERASED"
  | "ACCOUNT_REFERENCED_FK"
  | "BAD_REQUEST"
  | "BANK_CONNECTION_ALREADY_EXISTS"
  | "BANK_CONNECTION_NOT_FOUND"
  | "BANK_CONNECTION_REVOKED"
  | "BANK_PROVIDER_UNAVAILABLE"
  | "BANK_SCA_REQUIRED"
  | "BANK_WEBHOOK_INVALID_SIGNATURE"
  | "BILLING_NOT_CONFIGURED"
  | "BILLING_PROVIDER_UNAVAILABLE"
  | "COMPASS_NOT_FOUND"
  | "COMPASS_REQUIRED"
  | "CONFLICT"
  | "FORBIDDEN"
  | "FOUNDER_SOLD_OUT"
  | "HOLDING_CLOSED"
  | "HOLDING_NOT_FOUND"
  | "HYPOTHESIS_INVALID_INPUT"
  | "INTERNAL"
  | "INVALID_CSV"
  | "INVALID_TARGET"
  | "INVALID_WEALTH"
  | "LLM_OPT_IN_REQUIRED"
  | "LLM_PROVIDER_UNAVAILABLE"
  | "LLM_ROUTING_ERROR"
  | "MILESTONE_INVALID_CAPITAL"
  | "MILESTONE_LIMIT_EXCEEDED"
  | "MILESTONE_NOT_FOUND"
  | "MILESTONE_YEAR_OUT_OF_RANGE"
  | "MONTHLY_NOT_FOUND"
  | "MONTHLY_OUT_OF_WINDOW"
  | "MONTHLY_SIGNED_OFF"
  | "MORTGAGE_ALREADY_ATTACHED"
  | "MORTGAGE_NOT_FOUND"
  | "NOT_FOUND"
  | "NO_VALID_ROWS"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "REALESTATE_NOT_FOUND"
  | "RENTAL_ALREADY_ATTACHED"
  | "RENTAL_NOT_FOUND"
  | "SUBSCRIPTION_ALREADY_ACTIVE"
  | "SUBSCRIPTION_NOT_FOUND"
  | "TRANSACTION_FAILED"
  | "TRANSACTION_NOT_FOUND"
  | "TRANSACTION_PAIR_RACE"
  | "UNAUTHORIZED"
  | "UPGRADE_REQUIRED";

const PEKULO_ERROR_CODES: ReadonlySet<PekuloErrorCode> = new Set<PekuloErrorCode>([
  "ACCOUNT_NOT_FOUND",
  "ACCOUNT_PARTIALLY_ERASED",
  "ACCOUNT_REFERENCED_FK",
  "BAD_REQUEST",
  "BANK_CONNECTION_ALREADY_EXISTS",
  "BANK_CONNECTION_NOT_FOUND",
  "BANK_CONNECTION_REVOKED",
  "BANK_PROVIDER_UNAVAILABLE",
  "BANK_SCA_REQUIRED",
  "BANK_WEBHOOK_INVALID_SIGNATURE",
  "BILLING_NOT_CONFIGURED",
  "BILLING_PROVIDER_UNAVAILABLE",
  "COMPASS_NOT_FOUND",
  "COMPASS_REQUIRED",
  "CONFLICT",
  "FORBIDDEN",
  "FOUNDER_SOLD_OUT",
  "HOLDING_CLOSED",
  "HOLDING_NOT_FOUND",
  "HYPOTHESIS_INVALID_INPUT",
  "INTERNAL",
  "INVALID_CSV",
  "INVALID_TARGET",
  "INVALID_WEALTH",
  "LLM_OPT_IN_REQUIRED",
  "LLM_PROVIDER_UNAVAILABLE",
  "LLM_ROUTING_ERROR",
  "MILESTONE_INVALID_CAPITAL",
  "MILESTONE_LIMIT_EXCEEDED",
  "MILESTONE_NOT_FOUND",
  "MILESTONE_YEAR_OUT_OF_RANGE",
  "MONTHLY_NOT_FOUND",
  "MONTHLY_OUT_OF_WINDOW",
  "MONTHLY_SIGNED_OFF",
  "MORTGAGE_ALREADY_ATTACHED",
  "MORTGAGE_NOT_FOUND",
  "NOT_FOUND",
  "NO_VALID_ROWS",
  "PAYLOAD_TOO_LARGE",
  "RATE_LIMITED",
  "REALESTATE_NOT_FOUND",
  "RENTAL_ALREADY_ATTACHED",
  "RENTAL_NOT_FOUND",
  "SUBSCRIPTION_ALREADY_ACTIVE",
  "SUBSCRIPTION_NOT_FOUND",
  "TRANSACTION_FAILED",
  "TRANSACTION_NOT_FOUND",
  "TRANSACTION_PAIR_RACE",
  "UNAUTHORIZED",
  "UPGRADE_REQUIRED",
]);

export class PekuloError extends Error {
  // Typed `string` (not the literal "PekuloError") so subclasses like
  // CompassError can narrow it to their own literal name without TS2416.
  // Runtime duck-type in isPekuloError() still demands exact equality, so
  // cross-realm payloads with mutated names cannot pass through.
  override readonly name: string = "PekuloError";
  readonly code: PekuloErrorCode;

  constructor(code: PekuloErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/**
 * Type guard. Use in `catch` blocks: `if (isPekuloError(err)) ...`.
 *
 * In-realm: `instanceof PekuloError` covers it (same goes for subclasses
 * like CompassError extends PekuloError).
 *
 * Cross-realm fallback (Bun workers, queue redelivery, IPC re-throws):
 * the duck-type requires `name === "PekuloError"`, `code` to be a known
 * `PekuloErrorCode`, AND `message` to be a string — so a malformed payload
 * with `{ name: "PekuloError", code: "BOGUS" }` or no `message` cannot
 * pass and reach the mapper with an undefined HTTP status (review F4).
 */
export function isPekuloError(err: unknown): err is PekuloError {
  if (err instanceof PekuloError) return true;
  if (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    "code" in err &&
    "message" in err &&
    (err as { name: unknown }).name === "PekuloError" &&
    typeof (err as { message: unknown }).message === "string" &&
    typeof (err as { code: unknown }).code === "string" &&
    PEKULO_ERROR_CODES.has((err as { code: PekuloErrorCode }).code)
  ) {
    return true;
  }
  return false;
}
