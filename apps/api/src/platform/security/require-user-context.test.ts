import { describe, expect, test } from "bun:test";
import type { JwtVerifier } from "./jwt-verifier";
import { requireUserContext } from "./require-user-context";
import { RateLimitedError, createUserRateLimiter } from "../http/rate-limit";

function fakeVerifier(behaviour: "ok" | "throw"): JwtVerifier {
  return {
    verify: async (_token: string) => {
      if (behaviour === "throw") throw new Error("simulated verify failure");
      return {
        sub: "11111111-1111-1111-1111-111111111111",
        email: "alex@pekulo.app",
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
    },
  };
}

describe("requireUserContext", () => {
  test("missing header throws UNAUTHORIZED", async () => {
    const headers = new Headers();
    await expect(requireUserContext(headers, fakeVerifier("ok"))).rejects.toMatchObject({
      name: "PekuloError",
      code: "UNAUTHORIZED",
    });
  });

  test("malformed scheme throws UNAUTHORIZED", async () => {
    const headers = new Headers({ authorization: "not-a-bearer xyz" });
    await expect(requireUserContext(headers, fakeVerifier("ok"))).rejects.toMatchObject({
      name: "PekuloError",
      code: "UNAUTHORIZED",
    });
  });

  test("invalid token (verifier throws) → UNAUTHORIZED", async () => {
    const headers = new Headers({ authorization: "Bearer eyInvalid" });
    await expect(requireUserContext(headers, fakeVerifier("throw"))).rejects.toMatchObject({
      name: "PekuloError",
      code: "UNAUTHORIZED",
    });
  });

  test("valid token resolves to { userId, email }", async () => {
    const headers = new Headers({ authorization: "Bearer eyValidStub" });
    const ctx = await requireUserContext(headers, fakeVerifier("ok"));
    expect(ctx.userId).toBe("11111111-1111-1111-1111-111111111111");
    expect(ctx.email).toBe("alex@pekulo.app");
  });
});

// AC-2 (verbatim from story 13-3-api-cors-and-rate-limiting:24-25):
//   Given an authenticated user exceeding their per-minute quota ... apps/api
//   returns HTTP 429 with a Retry-After header ... without throttling other
//   users sharing the same Vercel egress IP.
//   (a) missing or invalid Bearer tokens still fail with HTTP 401 in < 100 ms
//   (NFR-9) without consuming any rate-limit state.
describe("requireUserContext — per-user rate limiting (story 13-3 / AC-2)", () => {
  function verifierFor(userId: string): JwtVerifier {
    return {
      verify: async () => ({
        sub: userId,
        email: `${userId}@pekulo.app`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    };
  }

  test("throws RateLimitedError with userId and retryAfterSeconds when quota exceeded", async () => {
    const rateLimiter = createUserRateLimiter({
      budgets: { default: { maxRequests: 2, windowMs: 60_000 } },
    });
    const headers = new Headers({ authorization: "Bearer valid" });
    const verifier = verifierFor("11111111-1111-4111-8111-111111111111");

    await requireUserContext(headers, verifier, { rateLimiter });
    await requireUserContext(headers, verifier, { rateLimiter });

    let caught: unknown;
    try {
      await requireUserContext(headers, verifier, { rateLimiter });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RateLimitedError);
    const rateErr = caught as RateLimitedError;
    expect(rateErr.code).toBe("RATE_LIMITED");
    expect(rateErr.userId).toBe("11111111-1111-4111-8111-111111111111");
    expect(rateErr.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  test("isolates quotas across distinct users on the same bucket", async () => {
    const rateLimiter = createUserRateLimiter({
      budgets: { export: { maxRequests: 1, windowMs: 60_000 } },
    });
    const headers = new Headers({ authorization: "Bearer valid" });

    await requireUserContext(headers, verifierFor("user-a"), {
      rateLimiter,
      bucket: "export",
    });
    await expect(
      requireUserContext(headers, verifierFor("user-a"), {
        rateLimiter,
        bucket: "export",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const ctxB = await requireUserContext(headers, verifierFor("user-b"), {
      rateLimiter,
      bucket: "export",
    });
    expect(ctxB.userId).toBe("user-b");
  });

  test("rejects invalid JWT with UNAUTHORIZED without consuming any rate-limit slot", async () => {
    let consumed = false;
    const rateLimiter = {
      consume: () => {
        consumed = true;
        return {
          allowed: true,
          remaining: 10,
          resetAtMs: Date.now() + 60_000,
          retryAfterSeconds: 0,
        };
      },
      reset: () => {},
    };
    const headers = new Headers({ authorization: "Bearer bad" });
    await expect(
      requireUserContext(headers, fakeVerifier("throw"), { rateLimiter }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(consumed).toBe(false);
  });
});
