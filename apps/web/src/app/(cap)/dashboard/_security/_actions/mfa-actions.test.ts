import { beforeEach, describe, expect, it, vi } from "vitest";

const { getUser, listFactors, enroll, challenge, verify, unenroll } = vi.hoisted(() => ({
  getUser: vi.fn(),
  listFactors: vi.fn(),
  enroll: vi.fn(),
  challenge: vi.fn(),
  verify: vi.fn(),
  unenroll: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser,
      mfa: {
        listFactors,
        enroll,
        challenge,
        verify,
        unenroll,
      },
    },
  })),
}));

import { enrollTotpMfa, unenrollTotpMfa, verifyTotpEnrollment } from "./mfa-actions";

describe("Settings Security MFA server actions (story 14-13, AC-1)", () => {
  beforeEach(() => {
    getUser.mockReset();
    listFactors.mockReset();
    enroll.mockReset();
    challenge.mockReset();
    verify.mockReset();
    unenroll.mockReset();
    getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    listFactors.mockResolvedValue({ data: { totp: [], all: [] }, error: null });
  });

  describe("enrollTotpMfa", () => {
    it("rejects unauthenticated callers", async () => {
      getUser.mockResolvedValue({ data: { user: null }, error: null });
      const res = await enrollTotpMfa();
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("UNAUTHORIZED");
      expect(enroll).not.toHaveBeenCalled();
    });

    it("returns ALREADY_ENROLLED if a verified TOTP factor exists", async () => {
      listFactors.mockResolvedValue({
        data: {
          totp: [{ id: "fac-live", factor_type: "totp", status: "verified" }],
          all: [{ id: "fac-live", factor_type: "totp", status: "verified" }],
        },
        error: null,
      });

      const res = await enrollTotpMfa();

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("ALREADY_ENROLLED");
      expect(enroll).not.toHaveBeenCalled();
    });

    it("cleans up stale unverified TOTP factors before enrolling and normalizes the QR SVG", async () => {
      listFactors.mockResolvedValue({
        data: {
          totp: [],
          all: [{ id: "fac-stale", factor_type: "totp", status: "unverified" }],
        },
        error: null,
      });
      unenroll.mockResolvedValue({ data: { id: "fac-stale" }, error: null });
      enroll.mockResolvedValue({
        data: {
          id: "fac-new",
          type: "totp",
          totp: {
            qr_code: 'data:image/svg+xml;utf-8,<svg fill="#000"></svg>',
            secret: "JBSWY3DPEHPK3PXP",
            uri: "otpauth://totp/Pekulo:alex@pekulo.app?secret=JBSWY3DPEHPK3PXP&issuer=Pekulo",
          },
        },
        error: null,
      });

      const res = await enrollTotpMfa();

      expect(unenroll).toHaveBeenCalledWith({ factorId: "fac-stale" });
      expect(enroll).toHaveBeenCalledWith({
        factorType: "totp",
        issuer: "Pekulo",
        friendlyName: "Pekulo",
      });
      expect(res).toEqual({
        ok: true,
        factorId: "fac-new",
        qrCode: `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg fill="#000"></svg>')}`,
        secret: "JBSWY3DPEHPK3PXP",
      });
    });

    it("sanitises Supabase enroll errors", async () => {
      enroll.mockResolvedValue({
        data: null,
        error: { message: "internal gotrue factor limit exceeded" },
      });

      const res = await enrollTotpMfa();

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("MFA_ERROR");
        expect(res.message).not.toMatch(/gotrue/i);
      }
    });
  });

  describe("verifyTotpEnrollment", () => {
    it("rejects malformed TOTP codes without calling Supabase", async () => {
      const res = await verifyTotpEnrollment({ factorId: "fac-1", code: "abc" });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("INVALID_FORMAT");
      expect(challenge).not.toHaveBeenCalled();
    });

    it("challenges and verifies a valid 6-digit code with space normalization", async () => {
      challenge.mockResolvedValue({ data: { id: "chal-1" }, error: null });
      verify.mockResolvedValue({ data: { access_token: "aal2" }, error: null });

      const res = await verifyTotpEnrollment({ factorId: "fac-new", code: "654 321" });

      expect(res).toEqual({ ok: true });
      expect(challenge).toHaveBeenCalledWith({ factorId: "fac-new" });
      expect(verify).toHaveBeenCalledWith({
        factorId: "fac-new",
        challengeId: "chal-1",
        code: "654321",
      });
    });

    it("returns INVALID_CODE with sanitised message when verify fails", async () => {
      challenge.mockResolvedValue({ data: { id: "chal-1" }, error: null });
      verify.mockResolvedValue({ data: null, error: { message: "bad totp secret mismatch" } });

      const res = await verifyTotpEnrollment({ factorId: "fac-new", code: "000000" });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("INVALID_CODE");
        expect(res.message).not.toMatch(/secret mismatch/i);
      }
    });
  });

  describe("unenrollTotpMfa", () => {
    it("rejects empty factorId", async () => {
      const res = await unenrollTotpMfa({ factorId: "  " });
      expect(res.ok).toBe(false);
      expect(unenroll).not.toHaveBeenCalled();
    });

    it("unenrolls the factor when valid", async () => {
      unenroll.mockResolvedValue({ data: { id: "fac-1" }, error: null });

      const res = await unenrollTotpMfa({ factorId: "fac-1" });

      expect(res).toEqual({ ok: true });
      expect(unenroll).toHaveBeenCalledWith({ factorId: "fac-1" });
    });
  });
});
