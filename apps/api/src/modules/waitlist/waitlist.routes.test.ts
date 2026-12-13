import { describe, expect, it } from "bun:test";
import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
import { registerWaitlistRoutes } from "./waitlist.routes";
import type { WaitlistRepository } from "./waitlist.repository";

function createInMemoryWaitlistRepo(): WaitlistRepository & { emails: Set<string> } {
  const emails = new Set<string>();
  return {
    emails,
    async register(input) {
      if (emails.has(input.email)) return { status: "already_registered" };
      emails.add(input.email);
      return { status: "created" };
    },
  };
}

// AC-3 (verbatim from story 14-2-landing-pricing-and-waitlist:16):
//   Given a visitor submitting a valid email with explicit consent (`consent: true`) on `/`,
//   When `POST /v1/waitlist` runs, Then the entry persists idempotently in Postgres
//   (email normalized to lowercase and unique — duplicate submissions return HTTP 200
//   without creating a duplicate row), invalid email or missing consent returns HTTP 400,
//   exceeding the per-IP rate limit (15 requests / 60 s) returns HTTP 429 with `Retry-After`,
//   and the waitlist table enforces deny-all RLS for public PostgREST roles while passing
//   all repository schema, RLS, GDPR, and lint gates.
describe("POST /v1/waitlist (story 14-2, AC-3)", () => {
  it("persists a valid email with explicit consent and returns 201, then 200 idempotently", async () => {
    const repo = createInMemoryWaitlistRepo();
    const app = registerWaitlistRoutes({ repository: repo });

    const first = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "Alex@Pekulo.APP",
          consent: true,
          source: "pricing_founder",
        }),
      }),
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ status: "created" });
    expect(repo.emails.has("alex@pekulo.app")).toBe(true);

    const second = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "alex@pekulo.app",
          consent: true,
        }),
      }),
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "already_registered" });
    expect(repo.emails.size).toBe(1);
  });

  it("rejects missing consent or invalid email with 400", async () => {
    const repo = createInMemoryWaitlistRepo();
    const app = registerWaitlistRoutes({ repository: repo });

    const noConsent = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "alex@pekulo.app", consent: false }),
      }),
    );
    expect(noConsent.status).toBe(400);

    const badEmail = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "invalid", consent: true }),
      }),
    );
    expect(badEmail.status).toBe(400);
    expect(repo.emails.size).toBe(0);
  });

  it("enforces Caddy-pinned IP rate limit and returns 429 with Retry-After", async () => {
    const repo = createInMemoryWaitlistRepo();
    const ipRateLimiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });
    const app = registerWaitlistRoutes({ repository: repo, ipRateLimiter });

    const send = (ip: string, email: string) =>
      app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": ip },
          body: JSON.stringify({ email, consent: true }),
        }),
      );

    expect((await send("203.0.113.10", "a@pekulo.app")).status).toBe(201);
    expect((await send("203.0.113.10", "b@pekulo.app")).status).toBe(201);
    const blocked = await send("203.0.113.10", "c@pekulo.app");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    // Distinct IP is unaffected
    expect((await send("203.0.113.11", "d@pekulo.app")).status).toBe(201);
  });

  it("keys rate limit on x-pekulo-client-ip when x-pekulo-proxy-secret matches, ignoring unauthenticated spoofing", async () => {
    const repo = createInMemoryWaitlistRepo();
    const ipRateLimiter = createPublicIpRateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
      trustedProxy: { secret: "shared-secret-value-1234" },
    });
    const app = registerWaitlistRoutes({ repository: repo, ipRateLimiter });

    // Authenticated web proxy forwards two distinct visitors over the same Vercel NAT IP
    const visitor1 = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "76.76.21.21",
          "x-pekulo-proxy-secret": "shared-secret-value-1234",
          "x-pekulo-client-ip": "198.51.100.1",
        },
        body: JSON.stringify({ email: "v1@pekulo.app", consent: true }),
      }),
    );
    expect(visitor1.status).toBe(201);

    // Same visitor over same NAT IP is rate-limited
    const visitor1Second = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "76.76.21.21",
          "x-pekulo-proxy-secret": "shared-secret-value-1234",
          "x-pekulo-client-ip": "198.51.100.1",
        },
        body: JSON.stringify({ email: "v1b@pekulo.app", consent: true }),
      }),
    );
    expect(visitor1Second.status).toBe(429);

    // Second distinct visitor over the SAME Vercel NAT IP is NOT blocked
    const visitor2 = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "76.76.21.21",
          "x-pekulo-proxy-secret": "shared-secret-value-1234",
          "x-pekulo-client-ip": "198.51.100.2",
        },
        body: JSON.stringify({ email: "v2@pekulo.app", consent: true }),
      }),
    );
    expect(visitor2.status).toBe(201);

    // Direct attacker without valid secret cannot spoof x-pekulo-client-ip (falls back to x-real-ip)
    const spoof1 = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.99",
          "x-pekulo-proxy-secret": "wrong-secret",
          "x-pekulo-client-ip": "198.51.100.50",
        },
        body: JSON.stringify({ email: "s1@pekulo.app", consent: true }),
      }),
    );
    expect(spoof1.status).toBe(201);

    const spoof2 = await app.handle(
      new Request("http://localhost/v1/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.99",
          "x-pekulo-proxy-secret": "wrong-secret",
          "x-pekulo-client-ip": "198.51.100.51",
        },
        body: JSON.stringify({ email: "s2@pekulo.app", consent: true }),
      }),
    );
    expect(spoof2.status).toBe(429);
  });
});
