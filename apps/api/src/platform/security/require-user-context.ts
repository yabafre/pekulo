// apps/api/src/platform/security/require-user-context.ts
// Single chokepoint mapping `Headers → { userId, email }` for the apps/api
// request path. Throws PekuloError("UNAUTHORIZED", ...) on every auth failure
// mode (missing header, malformed scheme, invalid token) BEFORE touching any
// rate-limit state (NFR-9: 401 < 100 ms). Once verified, enforces the injected
// per-userId bounded-LRU rate limiter (story 13-3, ADR-0022), throwing
// RateLimitedError (HTTP 429) on overflow.

import { PekuloError } from "../../common/errors";
import {
  RateLimitedError,
  type UserRateLimitBucket,
  type UserRateLimiter,
} from "../http/rate-limit";
import type { JwtVerifier } from "./jwt-verifier";

export interface UserContext {
  userId: string;
  email: string | null;
}

export interface RequireUserContextOptions {
  rateLimiter?: UserRateLimiter;
  bucket?: UserRateLimitBucket;
}

export async function requireUserContext(
  headers: Headers,
  verifier: JwtVerifier,
  options?: RequireUserContextOptions,
): Promise<UserContext> {
  const auth = headers.get("authorization") ?? "";
  if (!auth) {
    throw new PekuloError("UNAUTHORIZED", "missing Authorization header");
  }
  // RFC 7235 §2.1: auth-scheme is case-insensitive.
  const sep = auth.indexOf(" ");
  const scheme = sep > 0 ? auth.slice(0, sep) : auth;
  if (scheme.toLowerCase() !== "bearer") {
    throw new PekuloError("UNAUTHORIZED", "Authorization header must use Bearer scheme");
  }
  const token = auth.slice(sep + 1).trim();
  if (token.length === 0) {
    throw new PekuloError("UNAUTHORIZED", "Bearer token is empty");
  }
  let payload;
  try {
    payload = await verifier.verify(token);
  } catch (err) {
    throw new PekuloError("UNAUTHORIZED", "invalid Bearer token", { cause: err });
  }

  if (options?.rateLimiter) {
    const decision = options.rateLimiter.consume(payload.sub, options.bucket ?? "default");
    if (!decision.allowed) {
      throw new RateLimitedError(`rate limit exceeded — retry in ${decision.retryAfterSeconds}s`, {
        retryAfterSeconds: decision.retryAfterSeconds,
        userId: payload.sub,
      });
    }
  }

  return { userId: payload.sub, email: payload.email };
}
