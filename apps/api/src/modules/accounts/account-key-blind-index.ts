// Story 13-2 (ADR-0019 Step 1, NFR-14). User-scoped HMAC-SHA-256 blind index
// for IBAN-keyed provider accounts. The Bridge provider builds the in-memory
// key `iban:<raw IBAN>`; this module turns it into the value persisted in
// accounts.provider_account_key, so the raw IBAN never reaches Postgres and a
// joint-account IBAN cannot be correlated across users (the userId is part of
// the HMAC message). Equality lookups still work: same user + same IBAN →
// same digest. Story 14-16 later swaps the global key for an HKDF subkey of
// the user's DEK (crypto-shredded with it).
import { createHmac } from "node:crypto";
import { isStrongHexKey32 } from "../../config/strong-hex-key";

const IBAN_KEY_PREFIX = "iban:";
const IBAN_HMAC_KEY_PREFIX = "iban_hmac:";

export function normalizeIban(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export interface AccountKeyBlindIndex {
  /**
   * Provider key (in memory, e.g. `iban:FR76…`) → the value stored in
   * accounts.provider_account_key. Only `iban:` keys are transformed; card
   * keys (`pid:…`) and already-indexed keys pass through unchanged.
   */
  toStoredKey(userId: string, providerAccountKey: string): string;
}

export function createAccountKeyBlindIndex(keyHex: string): AccountKeyBlindIndex {
  if (!isStrongHexKey32(keyHex)) {
    throw new Error("IBAN_HMAC_KEY must be 64 strong hex characters (`openssl rand -hex 32`)");
  }
  const key = Buffer.from(keyHex, "hex");
  return {
    toStoredKey(userId, providerAccountKey) {
      if (!providerAccountKey.startsWith(IBAN_KEY_PREFIX)) return providerAccountKey;
      if (!userId.trim()) {
        throw new Error("userId is required to compute an IBAN blind index");
      }
      const iban = normalizeIban(providerAccountKey.slice(IBAN_KEY_PREFIX.length));
      if (iban.length === 0) {
        throw new Error("IBAN value must be non-empty");
      }
      const digest = createHmac("sha256", key).update(`${userId}:${iban}`).digest("hex");
      return `${IBAN_HMAC_KEY_PREFIX}${digest}`;
    },
  };
}
