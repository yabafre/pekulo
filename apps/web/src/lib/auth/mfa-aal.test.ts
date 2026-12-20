import { describe, expect, it, vi } from "vitest";
import {
  challengeAndVerifyTotp,
  getVerifiedTotpFactors,
  hasVerifiedMfaFactor,
  isMfaChallengeRequired,
  normalizeQrCodeDataUri,
} from "./mfa-aal";

describe("mfa-aal helpers (story 14-13)", () => {
  it("extracts only verified TOTP factors", () => {
    const user = {
      factors: [
        { id: "f-unverified", factor_type: "totp", status: "unverified" },
        { id: "f-phone", factor_type: "phone", status: "verified" },
        { id: "f-totp", factor_type: "totp", status: "verified", friendly_name: "Pekulo" },
      ],
    };

    expect(getVerifiedTotpFactors(user)).toEqual([
      { id: "f-totp", factor_type: "totp", status: "verified", friendly_name: "Pekulo" },
    ]);
    expect(hasVerifiedMfaFactor(user)).toBe(true);
    expect(hasVerifiedMfaFactor({ factors: [] })).toBe(false);
    expect(hasVerifiedMfaFactor(null)).toBe(false);
  });

  it("skips getClaims when the user has no verified MFA factor", async () => {
    const getClaims = vi.fn();
    const supabase = { auth: { getClaims } };

    expect(await isMfaChallengeRequired(supabase, { factors: [] })).toBe(false);
    expect(
      await isMfaChallengeRequired(supabase, {
        factors: [{ id: "f-1", factor_type: "totp", status: "unverified" }],
      }),
    ).toBe(false);
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("requires MFA challenge when verified factor exists and session is aal1", async () => {
    const getClaims = vi.fn().mockResolvedValue({
      data: { claims: { aal: "aal1" } },
      error: null,
    });
    const supabase = { auth: { getClaims } };
    const user = { factors: [{ id: "f-1", factor_type: "totp", status: "verified" }] };

    expect(await isMfaChallengeRequired(supabase, user)).toBe(true);
    expect(getClaims).toHaveBeenCalledTimes(1);
  });

  it("allows access when verified factor exists and session is aal2", async () => {
    const getClaims = vi.fn().mockResolvedValue({
      data: { claims: { aal: "aal2" } },
      error: null,
    });
    const supabase = { auth: { getClaims } };
    const user = { factors: [{ id: "f-1", factor_type: "totp", status: "verified" }] };

    expect(await isMfaChallengeRequired(supabase, user)).toBe(false);
  });

  it("fails closed (requires MFA) when getClaims errors or returns null", async () => {
    const user = { factors: [{ id: "f-1", factor_type: "totp", status: "verified" }] };

    const errored = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null, error: new Error("jwks timeout") }),
      },
    };
    expect(await isMfaChallengeRequired(errored, user)).toBe(true);

    const missingClaims = {
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null, error: null }) },
    };
    expect(await isMfaChallengeRequired(missingClaims, user)).toBe(true);
  });

  it("normalizes raw SVG QR data URIs and rejects non-SVG schemes", () => {
    const rawSvg =
      'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg" fill="#000"></svg>';
    const normalized = normalizeQrCodeDataUri(rawSvg);
    expect(normalized).toBe(
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" fill="#000"></svg>')}`,
    );
    expect(normalized).not.toContain("#000");

    const alreadyEncoded = "data:image/svg+xml;utf-8,%3Csvg%3E%3C/svg%3E";
    expect(normalizeQrCodeDataUri(alreadyEncoded)).toBe(alreadyEncoded);

    const base64Svg = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    expect(normalizeQrCodeDataUri(base64Svg)).toBe(base64Svg);

    expect(normalizeQrCodeDataUri("javascript:alert(1)")).toBeNull();
    expect(normalizeQrCodeDataUri("https://evil.example/qr.svg")).toBeNull();
  });

  it("distinguishes challenge vs verify failures in challengeAndVerifyTotp", async () => {
    const challenge = vi.fn().mockResolvedValue({ data: null, error: new Error("down") });
    const verify = vi.fn();
    expect(
      await challengeAndVerifyTotp({ auth: { mfa: { challenge, verify } } }, "f1", "123456"),
    ).toEqual({
      ok: false,
      stage: "challenge",
    });
    expect(verify).not.toHaveBeenCalled();

    challenge.mockResolvedValue({ data: { id: "c1" }, error: null });
    verify.mockResolvedValue({ error: new Error("wrong code") });
    expect(
      await challengeAndVerifyTotp({ auth: { mfa: { challenge, verify } } }, "f1", "123456"),
    ).toEqual({
      ok: false,
      stage: "verify",
    });

    verify.mockResolvedValue({ error: null });
    expect(
      await challengeAndVerifyTotp({ auth: { mfa: { challenge, verify } } }, "f1", "123456"),
    ).toEqual({
      ok: true,
    });
  });
});
