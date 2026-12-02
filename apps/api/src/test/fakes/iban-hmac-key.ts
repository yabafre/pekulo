// Story 13-2 — deterministic, NON-secret IBAN blind-index keys for tests only.
// Derived from a public seed instead of committed as a hex literal so the
// gitleaks generic-api-key rule never sees a high-entropy string.
import { createHash } from "node:crypto";

export const IBAN_HMAC_KEY_FIXTURE = createHash("sha256")
  .update("pekulo-test-iban-hmac-key")
  .digest("hex");

// A second, different key — proves the digest depends on the key.
export const OTHER_IBAN_HMAC_KEY_FIXTURE = createHash("sha256")
  .update("pekulo-test-iban-hmac-key-other")
  .digest("hex");
