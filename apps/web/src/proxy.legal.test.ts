import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createServerClientMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { config, proxy } from "./proxy";

// AC-1 (verbatim from story 10-7-store-compliance-and-agent-testers:27):
//   Given an unauthenticated or authenticated visitor, When they request
//   `/privacy`, `/terms`, `/support`, or `/account-deletion` on the web app,
//   Then the edge proxy serves the exact path with HTTP 200 and full
//   security/CSP headers without calling Supabase authentication or redirecting
//   to `/login` (while non-exact sibling paths remain protected)
describe("proxy public legal routes (story 10-7, AC-1)", () => {
  it.each(["/privacy", "/terms", "/support", "/account-deletion"])(
    "allows anonymous GET %s with full security/CSP headers and zero Supabase round-trip",
    async (pathname) => {
      createServerClientMock.mockClear();
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("default-src");
      expect(csp).toMatch(/'nonce-[^']+'/);
      expect(createServerClientMock).not.toHaveBeenCalled();
    },
  );

  it.each(["/privacy/", "/terms/", "/support/", "/account-deletion/"])(
    "canonically redirects trailing-slash %s with 308 and CSP headers without calling Supabase",
    async (pathname) => {
      createServerClientMock.mockClear();
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(`https://pekulo.app${pathname.slice(0, -1)}`);
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("default-src");
      expect(csp).toMatch(/'nonce-[^']+'/);
      expect(createServerClientMock).not.toHaveBeenCalled();
    },
  );

  it.each(["/privacy-internal", "/privacy/extra"])(
    "does not widen the bypass to non-exact sibling path %s",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      });
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
    },
  );
});

// AC-4 (verbatim from story 14-2-landing-pricing-and-waitlist:17):
//   Given an unauthenticated request to `/`, `/securite`, or `/v1/waitlist`,
//   When the edge auth gate evaluates the request, Then those exact paths are
//   served without an auth redirect or session lookup, `/securite/` redirects
//   canonically with HTTP 308 to `/securite`, non-exact sibling paths
//   (`/securite-internal`, `/securite/extra`, `/v1/waitlist/extra`) remain
//   auth-protected, and every response carries full edge security headers
//   (enforced nonce CSP, HSTS, X-Frame-Options, X-Content-Type-Options).
describe("proxy public landing, security, and waitlist routes (story 14-2, AC-4)", () => {
  it.each(["/", "/securite", "/v1/waitlist"])(
    "allows anonymous access to %s with security/CSP headers and zero Supabase round-trip",
    async (pathname) => {
      createServerClientMock.mockClear();
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("strict-transport-security")).toBeTruthy();
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("default-src");
      expect(csp).toMatch(/'nonce-[^']+'/);
      expect(createServerClientMock).not.toHaveBeenCalled();
    },
  );

  it("canonically redirects /securite/ with 308 without calling Supabase", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/securite/");
    const response = await proxy(request);

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://pekulo.app/securite");
    expect(response.headers.get("content-security-policy")).toContain("default-src");
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it.each(["/securite-internal", "/securite/extra", "/v1/waitlist/extra"])(
    "keeps non-exact sibling path %s auth-protected",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      });
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
    },
  );
});

// AC-1 + AC-2 (story 14-3): French legal pages, security.txt, and the
// privacy-first funnel analytics proxy are public exact paths with full edge
// security headers and no Supabase round-trip.
describe("proxy legal pages, security.txt, and funnel analytics (story 14-3, AC-1, AC-2)", () => {
  it.each(["/mentions-legales", "/cgv", "/.well-known/security.txt"])(
    "allows anonymous GET access to %s with full security/CSP headers and zero Supabase round-trip",
    async (pathname) => {
      createServerClientMock.mockClear();
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("strict-transport-security")).toBe(
        "max-age=63072000; includeSubDomains; preload",
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("default-src");
      expect(csp).toMatch(/'nonce-[^']+'/);
      expect(createServerClientMock).not.toHaveBeenCalled();
    },
  );

  it("allows anonymous POST access to /v1/analytics/funnel with full security/CSP headers and zero Supabase round-trip", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/v1/analytics/funnel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "landing_view" }),
    });
    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    const csp = response.headers.get("content-security-policy");
    expect(csp).toContain("default-src");
    expect(csp).toMatch(/'nonce-[^']+'/);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("includes legal pages, security.txt, and funnel endpoint in config.matcher", () => {
    const matcherPattern = config.matcher[0]!;
    const regex = new RegExp(`^${matcherPattern}$`);
    for (const pathname of [
      "/mentions-legales",
      "/cgv",
      "/.well-known/security.txt",
      "/v1/analytics/funnel",
    ]) {
      expect(regex.test(pathname)).toBe(true);
    }
  });

  it.each(["/mentions-legales/", "/cgv/"])(
    "canonically redirects trailing-slash %s with 308 and security headers without calling Supabase",
    async (pathname) => {
      createServerClientMock.mockClear();
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(`https://pekulo.app${pathname.slice(0, -1)}`);
      expect(response.headers.get("strict-transport-security")).toBe(
        "max-age=63072000; includeSubDomains; preload",
      );
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("default-src");
      expect(csp).toMatch(/'nonce-[^']+'/);
      expect(createServerClientMock).not.toHaveBeenCalled();
    },
  );

  it.each(["/mentions-legales-internal", "/cgv/extra", "/v1/analytics/funnel/extra"])(
    "keeps non-exact sibling path %s auth-protected",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      });
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
    },
  );
});

// AC-1 (story 14-7): exact public `/calculateur` path served with full edge
// security headers and zero Supabase round-trip; canonical 308 for trailing
// slash; non-exact sibling prefixes stay auth-protected.
describe("proxy public /calculateur route (story 14-7, AC-1)", () => {
  it("allows anonymous GET access to /calculateur with security/CSP/HSTS headers and zero Supabase round-trip", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/calculateur");
    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain("default-src");
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("includes /calculateur in config.matcher", () => {
    const matcherPattern = config.matcher[0]!;
    const regex = new RegExp(`^${matcherPattern}$`);
    expect(regex.test("/calculateur")).toBe(true);
  });

  it("canonically redirects /calculateur/ with 308 without calling Supabase", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/calculateur/");
    const response = await proxy(request);

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://pekulo.app/calculateur");
    expect(response.headers.get("content-security-policy")).toContain("default-src");
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it.each(["/calculateur-internal", "/calculateur/extra"])(
    "keeps non-exact sibling path %s auth-protected",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      });
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
    },
  );
});

// AC-2 + AC-3 (story 14-6): exact public `/demo` path served with full edge
// security headers and zero Supabase round-trip; authenticated `/signup?...`
// redirect preserves only sanitized non-PII onboarding prefill parameters.
describe("proxy public /demo route and signup prefill carry-through (story 14-6, AC-2, AC-3)", () => {
  it("allows anonymous GET access to /demo with security/CSP/HSTS headers and zero Supabase round-trip", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/demo");
    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    const csp = response.headers.get("content-security-policy");
    expect(csp).toContain("default-src");
    expect(csp).toMatch(/'nonce-[^']+'/);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("includes /demo in config.matcher", () => {
    const matcherPattern = config.matcher[0]!;
    const regex = new RegExp(`^${matcherPattern}$`);
    expect(regex.test("/demo")).toBe(true);
  });

  it("canonically redirects /demo/ with 308 without calling Supabase", async () => {
    createServerClientMock.mockClear();
    const request = new NextRequest("https://pekulo.app/demo/");
    const response = await proxy(request);

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://pekulo.app/demo");
    expect(response.headers.get("content-security-policy")).toContain("default-src");
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it.each(["/demo-internal", "/demo/extra"])(
    "keeps non-exact sibling path %s auth-protected",
    async (pathname) => {
      createServerClientMock.mockReset();
      createServerClientMock.mockReturnValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      });
      const request = new NextRequest(`https://pekulo.app${pathname}`);
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://pekulo.app/login");
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
    },
  );

  it("preserves sanitized onboarding prefill params (dropping PII) when bouncing signed-in users from /signup", async () => {
    createServerClientMock.mockReset();
    createServerClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } } }) },
    });
    const request = new NextRequest(
      "https://pekulo.app/signup?objectif=600000&horizon=20&email=leak@pekulo.app",
    );
    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://pekulo.app/dashboard?objectif=600000&horizon=20",
    );
  });
});
