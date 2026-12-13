import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetWaitlistWebRateLimiterForTests } from "@/lib/security/waitlist-rate-limit";
import { POST } from "./route";

describe("POST /v1/waitlist web proxy (story 14-2, AC-3)", () => {
  const originalApiBase = process.env.API_BASE_URL;
  const originalProxySecret = process.env.WAITLIST_PROXY_SECRET;

  beforeEach(() => {
    resetWaitlistWebRateLimiterForTests();
  });

  afterEach(() => {
    process.env.API_BASE_URL = originalApiBase;
    if (originalProxySecret === undefined) {
      delete process.env.WAITLIST_PROXY_SECRET;
    } else {
      process.env.WAITLIST_PROXY_SECRET = originalProxySecret;
    }
    vi.restoreAllMocks();
  });

  it("returns 503 when API_BASE_URL is missing or whitespace-only", async () => {
    process.env.API_BASE_URL = "   ";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.1" },
      body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON bodies with 400 before calling upstream", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.2" },
      body: "{not-json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects invalid payloads with 400 before calling upstream", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.3" },
      body: JSON.stringify({ email: "bad", consent: false }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("forwards valid payload and authenticated client IP headers when WAITLIST_PROXY_SECRET is set", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    process.env.WAITLIST_PROXY_SECRET = "test-shared-secret-123456";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "created" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-real-ip": "198.51.100.42",
        "x-forwarded-for": "10.0.0.1",
      },
      body: JSON.stringify({
        email: "Alex@Pekulo.app",
        consent: true,
        source: "pricing_founder",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "created" });

    const [, init] = fetchSpy.mock.calls[0]!;
    const forwardedHeaders = init?.headers as Record<string, string>;
    expect(forwardedHeaders["x-pekulo-proxy-secret"]).toBe("test-shared-secret-123456");
    expect(forwardedHeaders["x-pekulo-client-ip"]).toBe("198.51.100.42");
  });

  it("enforces per-IP rate limiting (15 req / 60 s), keeps distinct IPs isolated, and ignores spoofed x-forwarded-for", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ status: "created" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    for (let i = 0; i < 15; i += 1) {
      const req = new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
          // Attacker rotates x-forwarded-for — must be ignored
          "x-forwarded-for": `192.0.2.${i}`,
        },
        body: JSON.stringify({ email: `u${i}@pekulo.app`, consent: true }),
      });
      expect((await POST(req)).status).toBe(201);
    }

    const blocked = await POST(
      new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
          "x-forwarded-for": "192.0.2.99",
        },
        body: JSON.stringify({ email: "overflow@pekulo.app", consent: true }),
      }),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

    // Distinct client IP is completely unaffected
    const otherIp = await POST(
      new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.51",
        },
        body: JSON.stringify({ email: "other@pekulo.app", consent: true }),
      }),
    );
    expect(otherIp.status).toBe(201);
  });

  it("returns 502 when upstream returns a malformed 2xx payload instead of faking success", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<html>ok</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.60" },
      body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
    });
    const res = await POST(req);
    expect(res.status).toBe(502);
  });

  it("relays 429 and Retry-After header from upstream", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "42" },
      }),
    );

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.70" },
      body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
    });
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
  });

  it("returns 503 when upstream fetch rejects or times out", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.80" },
      body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
  });
});
