// Story 13-3 (ADR-0022) — AC-4: public IP rate limiting on /health and /ready.
// AC-4 (verbatim from story 13-3-api-cors-and-rate-limiting:27):
//   Given unauthenticated requests hitting public routes (GET /v1/logos at
//   240/60s; GET /health and GET /ready at 120/60s), When a single client IP
//   exceeds its quota, Then apps/api returns HTTP 429 with a Retry-After header
//   without hitting upstream logo CDNs or DB readiness probes.
import { describe, expect, test } from "bun:test";
import { createReadiness } from "../../bootstrap/readiness";
import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
import { healthRoutes } from "./health.routes";

describe("healthRoutes — Caddy-pinned IP rate limit (story 13-3 / AC-4)", () => {
  test("returns 429 + Retry-After on /health and /ready when IP quota is exceeded", async () => {
    let probeCalls = 0;
    const readiness = createReadiness();
    readiness.register("prisma", async () => {
      probeCalls += 1;
      return { ok: true };
    });
    const ipRateLimiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });
    const app = healthRoutes({ readiness, ipRateLimiter });

    const headers = { "x-real-ip": "203.0.113.20" };
    expect((await app.handle(new Request("http://localhost/health", { headers }))).status).toBe(
      200,
    );
    expect((await app.handle(new Request("http://localhost/ready", { headers }))).status).toBe(200);
    expect(probeCalls).toBe(1);

    const blockedReady = await app.handle(new Request("http://localhost/ready", { headers }));
    expect(blockedReady.status).toBe(429);
    expect(Number(blockedReady.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    // DB readiness probe was NOT executed for the throttled request.
    expect(probeCalls).toBe(1);

    const blockedHealth = await app.handle(new Request("http://localhost/health", { headers }));
    expect(blockedHealth.status).toBe(429);
  });
});
