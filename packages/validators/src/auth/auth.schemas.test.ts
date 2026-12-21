import { describe, expect, it } from "vitest";
import {
  mfaEnrollInputSchema,
  mfaUnenrollInputSchema,
  mfaVerifyInputSchema,
  TOTP_CODE_LENGTH,
  totpCodeSchema,
} from "./auth.schemas";

describe("TOTP MFA auth schemas (story 14-13)", () => {
  it("normalizes whitespace and accepts valid 6-digit TOTP codes", () => {
    expect(TOTP_CODE_LENGTH).toBe(6);
    expect(totpCodeSchema.parse("123456")).toBe("123456");
    expect(totpCodeSchema.parse(" 123 456 ")).toBe("123456");
    expect(totpCodeSchema.parse("000 001")).toBe("000001");
  });

  it("rejects non-6-digit or non-numeric TOTP codes", () => {
    for (const bad of ["", "12345", "1234567", "12a456", "abcdef", "12-345"]) {
      const parsed = totpCodeSchema.safeParse(bad);
      expect(parsed.success).toBe(false);
    }
  });

  it("validates mfaVerifyInputSchema and mfaUnenrollInputSchema", () => {
    expect(mfaVerifyInputSchema.parse({ factorId: " fac-1 ", code: "123 456" })).toEqual({
      factorId: "fac-1",
      code: "123456",
    });
    expect(mfaVerifyInputSchema.safeParse({ factorId: "", code: "123456" }).success).toBe(false);
    expect(mfaUnenrollInputSchema.parse({ factorId: "fac-1" })).toEqual({ factorId: "fac-1" });
    expect(mfaUnenrollInputSchema.safeParse({ factorId: "   " }).success).toBe(false);
  });

  it("validates optional friendlyName on mfaEnrollInputSchema", () => {
    expect(mfaEnrollInputSchema.parse({})).toEqual({});
    expect(mfaEnrollInputSchema.parse({ friendlyName: "  1Password  " })).toEqual({
      friendlyName: "1Password",
    });
    expect(mfaEnrollInputSchema.safeParse({ friendlyName: "x".repeat(65) }).success).toBe(false);
  });
});
