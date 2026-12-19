import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetFunnelWebRateLimiterForTests } from "@/lib/security/funnel-rate-limit";
import { POST } from "./route";

describe("POST /v1/analytics/funnel web proxy (story 14-3, AC-2)", () => {
  const originalApiBase = process.env.API_BASE_URL;
  const originalProxySecret = process.env.WAITLIST_PROXY_SECRET;

  beforeEach(() => {
    resetFunnelWebRateLimiterForTests();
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

  const requestWithBody = (body: string, ip = "203.0.113.1") =>
    new NextRequest("https://pekulo.app/v1/analytics/funnel", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": ip },
      body,
    });

  it("returns 503 when API_BASE_URL is missing", async () => {
    process.env.API_BASE_URL = "   ";
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await POST(requestWithBody(JSON.stringify({ event: "landing_view" })));
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON, null/array/empty bodies, unknown events, and extra PII fields with 400", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect((await POST(requestWithBody("{not-json"))).status).toBe(400);
    expect((await POST(requestWithBody(""))).status).toBe(400);
    expect((await POST(requestWithBody("null"))).status).toBe(400);
    expect((await POST(requestWithBody("[]"))).status).toBe(400);
    expect((await POST(requestWithBody(JSON.stringify({ event: "nope" })))).status).toBe(400);
    expect(
      (
        await POST(
          requestWithBody(JSON.stringify({ event: "landing_view", email: "alex@pekulo.app" })),
        )
      ).status,
    ).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects oversized payloads with 413 before parsing JSON", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const req = new NextRequest("https://pekulo.app/v1/analytics/funnel", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-real-ip": "203.0.113.2",
      },
      body: JSON.stringify({ event: "landing_view", pad: "x".repeat(1_100) }),
    });
    expect((await POST(req)).status).toBe(413);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("omits proxy-secret headers when WAITLIST_PROXY_SECRET is unset", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    delete process.env.WAITLIST_PROXY_SECRET;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "recorded" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );

    expect((await POST(requestWithBody(JSON.stringify({ event: "landing_view" })))).status).toBe(
      202,
    );
    const [, init] = fetchSpy.mock.calls[0]!;
    const headers = init?.headers as Record<string, string>;
    expect(headers["x-pekulo-proxy-secret"]).toBeUndefined();
    expect(headers["x-pekulo-client-ip"]).toBeUndefined();
  });

  it("forwards upstream retry-after on 429, handles bodyless 204, and returns 503 on network failure", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
          status: 429,
          headers: { "retry-after": "17" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockRejectedValueOnce(new Error("connect ECONNREFUSED"));

    const limited = await POST(requestWithBody(JSON.stringify({ event: "landing_view" })));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("17");

    const noContent = await POST(requestWithBody(JSON.stringify({ event: "landing_view" })));
    expect(noContent.status).toBe(204);

    const unavailable = await POST(requestWithBody(JSON.stringify({ event: "landing_view" })));
    expect(unavailable.status).toBe(503);
  });

  it("isolates rate-limit buckets per trusted IP and ignores spoofed x-forwarded-for", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ status: "recorded" }), { status: 202 }),
    );
    const body = JSON.stringify({ event: "landing_view" });
    for (let i = 0; i < 30; i += 1) {
      const req = new NextRequest("https://pekulo.app/v1/analytics/funnel", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.10",
          "x-forwarded-for": `10.0.0.${i}`,
        },
        body,
      });
      expect((await POST(req)).status).toBe(202);
    }
    const blocked = await POST(requestWithBody(body, "198.51.100.10"));
    expect(blocked.status).toBe(429);
    const otherIp = await POST(requestWithBody(body, "198.51.100.11"));
    expect(otherIp.status).toBe(202);
  });

  it("forwards valid events with the proxy secret and returns upstream 202", async () => {
    process.env.API_BASE_URL = "http://api.internal/";
    process.env.WAITLIST_PROXY_SECRET = "shared-secret-value-1234";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "recorded" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );

    const res = await POST(requestWithBody(JSON.stringify({ event: "cap_set" })));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "recorded" });

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://api.internal/v1/analytics/funnel");
    const headers = init?.headers as Record<string, string>;
    expect(headers["x-pekulo-proxy-secret"]).toBe("shared-secret-value-1234");
    expect(headers["x-pekulo-client-ip"]).toBe("203.0.113.1");
    expect(init?.body).toBe(JSON.stringify({ event: "cap_set" }));
  });

  it("returns 502 when a 2xx upstream payload is malformed", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "weird" }), { status: 202 }),
    );
    const res = await POST(requestWithBody(JSON.stringify({ event: "landing_view" })));
    expect(res.status).toBe(502);
  });

  it("enforces a per-IP web rate limit with 429 and Retry-After", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ status: "recorded" }), { status: 202 }),
    );

    const body = JSON.stringify({ event: "landing_view" });
    for (let i = 0; i < 30; i += 1) {
      expect((await POST(requestWithBody(body))).status).toBe(202);
    }
    const blocked = await POST(requestWithBody(body));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });
});
