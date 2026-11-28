// Story 13-1 (ADR-0019 Step 1, NFR-14). Shape + strength rule for
// ADVISORY_ENCRYPTION_KEY, shared by the boot validator (config/env.ts) and
// the encryptor factory (modules/advisory/advisory-encryption.ts) so both
// refuse exactly the same values. Generate a key with `openssl rand -hex 32`.
export const ADVISORY_KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

// A random 32-byte key shows ~16 distinct hex digits; fewer than 8 means a
// hand-typed or patterned value ("0000…", "abab…"), never a random one.
export const ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS = 8;

export function isStrongAdvisoryKeyHex(value: string): boolean {
  if (!ADVISORY_KEY_HEX_PATTERN.test(value)) return false;
  return new Set(value.toLowerCase()).size >= ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS;
}
