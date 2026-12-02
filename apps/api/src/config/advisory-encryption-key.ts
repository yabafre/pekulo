// Story 13-1 (ADR-0019 Step 1, NFR-14). Shape + strength rule for
// ADVISORY_ENCRYPTION_KEY. Story 13-2 moved the rule to ./strong-hex-key so
// IBAN_HMAC_KEY shares it; these aliases keep the 13-1 import names stable.
export { HEX_KEY_32_PATTERN as ADVISORY_KEY_HEX_PATTERN } from "./strong-hex-key";
export { isStrongHexKey32 as isStrongAdvisoryKeyHex } from "./strong-hex-key";
