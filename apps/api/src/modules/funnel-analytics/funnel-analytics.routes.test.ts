import { describe, expect, it } from "bun:test";
import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
import type { FunnelAnalyticsRepository } from "./funnel-analytics.repository";
import { registerFunnelAnalyticsRoutes } from "./funnel-analytics.routes";

function createRecordingRepo(): FunnelAnalyticsRepository & { events: string[] } {
  const events: string[] = [];
  return {
    events,
    async record(input) {
      events.push(input.event);
      return { status: "recorded" };
    },
  };
}

describe("POST /v1/analytics/funnel (story 14-3, AC-2)", () => {
  it("records an allowlisted event and returns 202", async () => {
    const repo = createRecordingRepo();
    const app = registerFunnelAnalyticsRoutes({ repository: repo });

    const res = await app.handle(
      new Request("http://localhost/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "landing_view" }),
      }),
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "recorded" });
    expect(repo.events).toEqual(["landing_view"]);
  });

  it("rejects unknown events and extra PII fields with 400", async () => {
    const repo = createRecordingRepo();
    const app = registerFunnelAnalyticsRoutes({ repository: repo });

    const unknown = await app.handle(
      new Request("http://localhost/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "total_page_view" }),
      }),
    );
    expect(unknown.status).toBe(400);

    const pii = await app.handle(
      new Request("http://localhost/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "landing_view", email: "alex@pekulo.app" }),
      }),
    );
    expect(pii.status).toBe(400);
    expect(repo.events).toEqual([]);
  });

  it("enforces the public IP rate limit and returns 429 with Retry-After", async () => {
    const repo = createRecordingRepo();
    const ipRateLimiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });
    const app = registerFunnelAnalyticsRoutes({ repository: repo, ipRateLimiter });

    const send = (ip: string) =>
      app.handle(
        new Request("http://localhost/v1/analytics/funnel", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": ip },
          body: JSON.stringify({ event: "landing_view" }),
        }),
      );

    expect((await send("203.0.113.10")).status).toBe(202);
    expect((await send("203.0.113.10")).status).toBe(202);
    const blocked = await send("203.0.113.10");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect((await send("203.0.113.11")).status).toBe(202);
  });
});
