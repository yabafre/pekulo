// Story 13-2 (ADR-0019 Step 1, NFR-14) — AC-2 / AC-3.
// AC-2 (verbatim from story 13-2:24-25): provider_account_key stores
//   `iban_hmac:<hex>` scoped to userId … `<hex>` = 64 lowercase hex =
//   HMAC-SHA256(key = hex-decoded IBAN_HMAC_KEY (32 bytes), message =
//   "${userId}:${normalizedIban}"), with normalizedIban =
//   raw.trim().toUpperCase().replace(/\s+/g, "").
// AC-3 (verbatim from story 13-2:26): Given two different users sharing a
//   joint-account IBAN, When both link the account, Then their
//   provider_account_key HMAC digests differ.
import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { IBAN_HMAC_KEY_FIXTURE, OTHER_IBAN_HMAC_KEY_FIXTURE } from "../../test/fakes/iban-hmac-key";
import { createAccountKeyBlindIndex, normalizeIban } from "./account-key-blind-index";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const IBAN = "FR7630006000011234567890189";

describe("normalizeIban", () => {
  test("trims, upper-cases and strips every whitespace", () => {
    expect(normalizeIban("  fr76 3000 6000\t0112 3456 7890 189 ")).toBe(IBAN);
  });
});

describe("createAccountKeyBlindIndex", () => {
  const index = createAccountKeyBlindIndex(IBAN_HMAC_KEY_FIXTURE);

  test("maps an IBAN key to iban_hmac:<64 lowercase hex> without the raw IBAN", () => {
    const stored = index.toStoredKey(USER_A, `iban:${IBAN}`);
    expect(stored).toMatch(/^iban_hmac:[0-9a-f]{64}$/);
    expect(stored).not.toContain(IBAN);
  });

  test("pins the formula HMAC-SHA256(hex-decoded key, `${userId}:${normalizedIban}`)", () => {
    const expected = createHmac("sha256", Buffer.from(IBAN_HMAC_KEY_FIXTURE, "hex"))
      .update(`${USER_A}:${IBAN}`)
      .digest("hex");
    expect(index.toStoredKey(USER_A, `iban:${IBAN}`)).toBe(`iban_hmac:${expected}`);
  });

  test("is deterministic and normalization-insensitive", () => {
    expect(index.toStoredKey(USER_A, "iban:fr76 3000 6000 0112 3456 7890 189")).toBe(
      index.toStoredKey(USER_A, `iban:${IBAN}`),
    );
  });

  test("AC-3: two users sharing a joint-account IBAN get different digests", () => {
    expect(index.toStoredKey(USER_A, `iban:${IBAN}`)).not.toBe(
      index.toStoredKey(USER_B, `iban:${IBAN}`),
    );
  });

  test("depends on the key", () => {
    const other = createAccountKeyBlindIndex(OTHER_IBAN_HMAC_KEY_FIXTURE);
    expect(other.toStoredKey(USER_A, `iban:${IBAN}`)).not.toBe(
      index.toStoredKey(USER_A, `iban:${IBAN}`),
    );
  });

  test("passes card keys (pid:) and already-indexed keys through unchanged", () => {
    expect(index.toStoredKey(USER_A, "pid:574:Carte **** 1234")).toBe("pid:574:Carte **** 1234");
    const stored = index.toStoredKey(USER_A, `iban:${IBAN}`);
    expect(index.toStoredKey(USER_A, stored)).toBe(stored);
  });

  test("refuses a weak key", () => {
    expect(() => createAccountKeyBlindIndex("ab".repeat(32))).toThrow();
  });

  test("fails closed on empty userId or empty/whitespace IBAN", () => {
    expect(() => index.toStoredKey("", `iban:${IBAN}`)).toThrow();
    expect(() => index.toStoredKey("   ", `iban:${IBAN}`)).toThrow();
    expect(() => index.toStoredKey(USER_A, "iban:")).toThrow();
    expect(() => index.toStoredKey(USER_A, "iban:   \t ")).toThrow();
  });
});
