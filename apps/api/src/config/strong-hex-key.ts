// Story 13-2 (extracted from story 13-1's advisory-encryption-key.ts).
// Shape + strength rule shared by every 32-byte hex secret validated at boot
// (ADVISORY_ENCRYPTION_KEY, IBAN_HMAC_KEY), so the boot validator and the
// factories that consume the keys refuse exactly the same values.
// Generate a key with `openssl rand -hex 32`.
export const HEX_KEY_32_PATTERN = /^[0-9a-fA-F]{64}$/;

// A random 32-byte key shows ~16 distinct hex digits; fewer than 8 means a
// hand-typed or patterned value ("0000…", "abab…"), never a random one.
export const HEX_KEY_MIN_DISTINCT_DIGITS = 8;

export function isStrongHexKey32(value: string): boolean {
  if (!HEX_KEY_32_PATTERN.test(value)) return false;
  return new Set(value.toLowerCase()).size >= HEX_KEY_MIN_DISTINCT_DIGITS;
}
