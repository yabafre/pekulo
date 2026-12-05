// Story 13-3 (ADR-0022) — AC-2 / AC-4: bounded-LRU fixed-window rate limiters,
// per-user multi-bucket limiter, and Caddy-pinned client-IP extraction.
// Lesson 2026-06-02: window expiry is tested with an injected clock, never sleep.
// AC-2 (verbatim from story 13-3-api-cors-and-rate-limiting:24-25):
//   Given an authenticated user exceeding their per-minute quota on /rpc/v1/*
//   (120/60s), GET /v1/export (5/60s), /rpc/v1/advisory/* (10/60s),
//   /rpc/v1/bankaggregator/refreshConnection (10/60s), or POST
//   /internal/llm/attest (60/60s), When the next request arrives, Then apps/api
//   returns HTTP 429 with a Retry-After header (and canonical oRPC error body
//   code: "RATE_LIMITED" on oRPC / /v1/export) without throttling other users
//   sharing the same Vercel egress IP.
//   all in-memory rate limiters cap stored keys at 10 000 via LRU eviction.
// AC-4 (verbatim from story 13-3-api-cors-and-rate-limiting:27-28):
//   client IP is read exclusively from the reverse-proxy header configured by
//   TRUSTED_CLIENT_IP_HEADER (default x-real-ip); spoofable X-Forwarded-For
//   values are ignored.
import { describe, expect, test } from "bun:test";
import { isPekuloError } from "../../common/errors";
import {
  RateLimitedError,
  createBoundedRateLimiter,
  createPublicIpRateLimiter,
  createUserRateLimiter,
  extractTrustedClientIp,
} from "./rate-limit";

describe("RateLimitedError", () => {
  test("extends PekuloError with RATE_LIMITED code and Retry-After seconds", () => {
    const err = new RateLimitedError("too many requests", {
      retryAfterSeconds: 42,
      userId: "user-1",
    });
    expect(isPekuloError(err)).toBe(true);
    expect(err.code).toBe("RATE_LIMITED");
    expect(err.retryAfterSeconds).toBe(42);
    expect(err.userId).toBe("user-1");
  });
});

describe("createBoundedRateLimiter", () => {
  test("allows up to maxRequests within the window and rejects the next with retryAfterSeconds", () => {
    let nowMs = 1_000_000;
    const limiter = createBoundedRateLimiter({
      maxRequests: 3,
      windowMs: 60_000,
      maxEntries: 100,
      now: () => nowMs,
    });

    expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 2 });
    expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 0 });

    nowMs += 15_000;
    const blocked = limiter.check("u1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(45);
  });

  test("resets quota once the window elapses (injected clock)", () => {
    let nowMs = 1_000_000;
    const limiter = createBoundedRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      maxEntries: 100,
      now: () => nowMs,
    });

    expect(limiter.check("u1").allowed).toBe(true);
    expect(limiter.check("u1").allowed).toBe(true);
    expect(limiter.check("u1").allowed).toBe(false);

    nowMs += 60_000;
    expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 1 });
  });

  test("isolates keys independently", () => {
    const limiter = createBoundedRateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
      maxEntries: 100,
    });
    expect(limiter.check("user-a").allowed).toBe(true);
    expect(limiter.check("user-a").allowed).toBe(false);
    expect(limiter.check("user-b").allowed).toBe(true);
  });

  test("enforces maxEntries via LRU eviction (memory bounded)", () => {
    const limiter = createBoundedRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      maxEntries: 2,
    });
    limiter.check("k1"); // [k1]
    limiter.check("k2"); // [k1, k2]
    limiter.check("k1"); // touch k1 → [k2, k1] (k1 at 2/2)
    limiter.check("k3"); // evicts LRU k2 → [k1, k3]

    expect(limiter.size()).toBe(2);
    // k1 was MRU and stayed evicted-free → still blocked at 2/2
    expect(limiter.check("k1").allowed).toBe(false);
    // k2 was evicted → fresh window (also evicts k3)
    expect(limiter.check("k2").allowed).toBe(true);
    expect(limiter.size()).toBe(2);
  });

  test("rejects non-positive config values", () => {
    expect(() =>
      createBoundedRateLimiter({ maxRequests: 0, windowMs: 60_000, maxEntries: 10 }),
    ).toThrow(RangeError);
    expect(() => createBoundedRateLimiter({ maxRequests: 1, windowMs: 0, maxEntries: 10 })).toThrow(
      RangeError,
    );
    expect(() =>
      createBoundedRateLimiter({ maxRequests: 1, windowMs: 60_000, maxEntries: 0 }),
    ).toThrow(RangeError);
  });
});

describe("createUserRateLimiter", () => {
  test("applies tighter route bucket caps while enforcing the global per-user cap", () => {
    let nowMs = 5_000_000;
    const limiter = createUserRateLimiter({
      now: () => nowMs,
      budgets: {
        default: { maxRequests: 4, windowMs: 60_000 },
        export: { maxRequests: 2, windowMs: 60_000 },
        advisory: { maxRequests: 2, windowMs: 60_000 },
        bank_refresh: { maxRequests: 2, windowMs: 60_000 },
        llm_attest: { maxRequests: 3, windowMs: 60_000 },
      },
    });

    // Two export calls succeed (export 2/2, default 2/4).
    expect(limiter.consume("user-a", "export").allowed).toBe(true);
    expect(limiter.consume("user-a", "export").allowed).toBe(true);
    // 3rd export call fails export cap without consuming default quota.
    expect(limiter.consume("user-a", "export").allowed).toBe(false);
    // user-a still has 2 remaining default calls.
    expect(limiter.consume("user-a", "default").allowed).toBe(true);
    expect(limiter.consume("user-a", "default").allowed).toBe(true);
    // 5th total call hits global default cap even on a different bucket.
    expect(limiter.consume("user-a", "advisory").allowed).toBe(false);
    // user-b is completely unaffected.
    expect(limiter.consume("user-b", "export").allowed).toBe(true);

    nowMs += 60_000;
    expect(limiter.consume("user-a", "export").allowed).toBe(true);
  });

  test("does not consume stricter bucket quota when global default bucket is already exhausted", () => {
    let nowMs = 1_000_000;
    const limiter = createUserRateLimiter({
      now: () => nowMs,
      budgets: {
        default: { maxRequests: 2, windowMs: 60_000 },
        export: { maxRequests: 2, windowMs: 60_000 },
      },
    });

    // Exhaust default at t = 0.
    expect(limiter.consume("user-a", "default").allowed).toBe(true);
    expect(limiter.consume("user-a", "default").allowed).toBe(true);

    // At t = 59s, rejected export calls must not open or burn the export bucket.
    nowMs += 59_000;
    expect(limiter.consume("user-a", "export").allowed).toBe(false);
    expect(limiter.consume("user-a", "export").allowed).toBe(false);

    // At t = 60s, default resets and export must still have its full 2-request quota.
    nowMs += 1_000;
    expect(limiter.consume("user-a", "export").allowed).toBe(true);
    expect(limiter.consume("user-a", "export").allowed).toBe(true);
  });
});

describe("extractTrustedClientIp & createPublicIpRateLimiter", () => {
  test("reads exclusively the configured Caddy header and ignores spoofed X-Forwarded-For", () => {
    const headers = new Headers({
      "x-real-ip": "203.0.113.5",
      "x-forwarded-for": "198.51.100.99, 10.0.0.1",
    });
    expect(extractTrustedClientIp(headers, "x-real-ip")).toBe("203.0.113.5");
  });

  test("falls back to 'direct' when trusted header is absent — never reads X-Forwarded-For", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.99" });
    expect(extractTrustedClientIp(headers, "x-real-ip")).toBe("direct");
  });

  test("rate-limits by trusted Caddy IP and ignores rotating X-Forwarded-For values", () => {
    const limiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });
    const req1 = new Request("http://localhost/v1/logos?ref=a", {
      headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "1.1.1.1" },
    });
    const req2 = new Request("http://localhost/v1/logos?ref=a", {
      headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "2.2.2.2" },
    });
    const req3 = new Request("http://localhost/v1/logos?ref=a", {
      headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "3.3.3.3" },
    });
    const otherIp = new Request("http://localhost/v1/logos?ref=a", {
      headers: { "x-real-ip": "203.0.113.6" },
    });

    expect(limiter.checkRequest(req1).allowed).toBe(true);
    expect(limiter.checkRequest(req2).allowed).toBe(true);
    expect(limiter.checkRequest(req3).allowed).toBe(false);
    expect(limiter.checkRequest(otherIp).allowed).toBe(true);
  });
});
