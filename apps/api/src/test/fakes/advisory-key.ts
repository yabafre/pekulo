// Story 13-1 — deterministic, NON-secret advisory key for tests only.
// Derived from a public seed instead of committed as a hex literal so the
// gitleaks generic-api-key rule never sees a high-entropy string.
import { createHash } from "node:crypto";

export const ADVISORY_ENCRYPTION_KEY_FIXTURE = createHash("sha256")
  .update("pekulo-test-advisory-key")
  .digest("hex");

// A second, different key — used to prove key-id mismatch / legacy reads.
export const OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE = createHash("sha256")
  .update("pekulo-test-advisory-key-other")
  .digest("hex");
