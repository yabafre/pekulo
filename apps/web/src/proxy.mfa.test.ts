import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createServerClientMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { proxy } from "./proxy";

const VERIFIED_TOTP_USER = {
  id: "user-1",
  email: "alex@pekulo.app",
  factors: [{ id: "fac-totp-1", factor_type: "totp", status: "verified" }],
};

describe("proxy AAL2 MFA gating (story 14-13, AC-2)", () => {
  it.each(["/dashboard", "/dashboard/parametres", "/dashboard/transactions"])(
    "redirects AAL1 user with verified TOTP away from %s to /login",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: VERIFIED_TOTP_USER } }),
          getClaims: vi.fn().mockResolvedValue({ data: { claims: { aal: "aal1" } }, error: null }),
        },
      });

      const response = await proxy(new NextRequest(`https://pekulo.app${pathname}`));

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
    },
  );

  it("returns 401 on /v1/export for an AAL1 user with verified TOTP", async () => {
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: VERIFIED_TOTP_USER } }),
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { aal: "aal1" } }, error: null }),
      },
    });

    const response = await proxy(new NextRequest("https://pekulo.app/v1/export"));

    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
  });

  it("keeps /login accessible when MFA verification is pending (does not bounce to /dashboard)", async () => {
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: VERIFIED_TOTP_USER } }),
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { aal: "aal1" } }, error: null }),
      },
    });

    const response = await proxy(new NextRequest("https://pekulo.app/login"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("redirects /signup to /login when MFA verification is pending", async () => {
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: VERIFIED_TOTP_USER } }),
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { aal: "aal1" } }, error: null }),
      },
    });

    const response = await proxy(new NextRequest("https://pekulo.app/signup"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://pekulo.app/login");
  });

  it("allows AAL2 user with verified TOTP onto /dashboard and bounces them off /login", async () => {
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: VERIFIED_TOTP_USER } }),
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { aal: "aal2" } }, error: null }),
      },
    });

    const dashRes = await proxy(new NextRequest("https://pekulo.app/dashboard"));
    expect(dashRes.status).toBe(200);
    expect(dashRes.headers.get("location")).toBeNull();

    const loginRes = await proxy(new NextRequest("https://pekulo.app/login"));
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe("https://pekulo.app/dashboard");
  });

  it("allows non-MFA user onto /dashboard without calling getClaims", async () => {
    const getClaims = vi.fn();
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({
            data: { user: { id: "user-2", email: "b@pekulo.app", factors: [] } },
          }),
        getClaims,
      },
    });

    const response = await proxy(new NextRequest("https://pekulo.app/dashboard"));

    expect(response.status).toBe(200);
    expect(getClaims).not.toHaveBeenCalled();
  });
});
