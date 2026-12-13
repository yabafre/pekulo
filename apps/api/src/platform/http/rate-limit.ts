// apps/api/src/platform/http/rate-limit.ts
// Story 13-3 (ADR-0022). Single-container bounded-LRU in-memory rate limiters:
//   1. createBoundedRateLimiter — fixed-window LRU Map (O(1) hit + eviction).
//   2. createUserRateLimiter    — per-userId multi-bucket limiter invoked inside
//      requireUserContext (avoids shared Vercel NAT IP false positives).
//   3. createPublicIpRateLimiter — Caddy-pinned client-IP limiter for public
//      routes (/v1/logos, /health, /ready, future 14-2 /v1/waitlist).
//
// Single-container Dokploy assumption (ADR-0022 §Consequences / §Pivot):
// if apps/api ever scales to >= 2 replicas, swap the backing store for shared
// Redis/Valkey behind these exact interfaces.

import { timingSafeEqual } from "node:crypto";
import { PekuloError } from "../../common/errors";

const DEFAULT_RATE_LIMIT_MAX_ENTRIES = 10_000;

export class RateLimitedError extends PekuloError {
  readonly retryAfterSeconds: number;
  readonly userId?: string;

  constructor(message: string, options: { retryAfterSeconds: number; userId?: string }) {
    super("RATE_LIMITED", message);
    this.retryAfterSeconds = Math.max(1, Math.ceil(options.retryAfterSeconds));
    this.userId = options.userId;
  }
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export interface RateLimitBudget {
  maxRequests: number;
  windowMs: number;
}

export interface BoundedRateLimiter {
  check(key: string): RateLimitDecision;
  peek(key: string): RateLimitDecision;
  reset(): void;
  size(): number;
}

export function createBoundedRateLimiter(config: {
  maxRequests: number;
  windowMs: number;
  maxEntries?: number;
  now?: () => number;
}): BoundedRateLimiter {
  const maxEntries = config.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES;
  if (!Number.isInteger(config.maxRequests) || config.maxRequests <= 0) {
    throw new RangeError("maxRequests must be a positive integer");
  }
  if (!Number.isFinite(config.windowMs) || config.windowMs <= 0) {
    throw new RangeError("windowMs must be a positive number");
  }
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new RangeError("maxEntries must be a positive integer");
  }

  const now = config.now ?? Date.now;
  const entries = new Map<string, { count: number; resetAtMs: number }>();

  return {
    check(key: string): RateLimitDecision {
      const nowMs = now();
      const existing = entries.get(key);
      if (existing) {
        // Promote to MRU tail (JS Map preserves insertion order).
        entries.delete(key);
        if (existing.resetAtMs <= nowMs) {
          const resetAtMs = nowMs + config.windowMs;
          entries.set(key, { count: 1, resetAtMs });
          return {
            allowed: true,
            remaining: config.maxRequests - 1,
            resetAtMs,
            retryAfterSeconds: 0,
          };
        }
        entries.set(key, existing);
        if (existing.count >= config.maxRequests) {
          const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
          return {
            allowed: false,
            remaining: 0,
            resetAtMs: existing.resetAtMs,
            retryAfterSeconds,
          };
        }
        existing.count += 1;
        return {
          allowed: true,
          remaining: config.maxRequests - existing.count,
          resetAtMs: existing.resetAtMs,
          retryAfterSeconds: 0,
        };
      }

      if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) entries.delete(oldestKey);
      }
      const resetAtMs = nowMs + config.windowMs;
      entries.set(key, { count: 1, resetAtMs });
      return {
        allowed: true,
        remaining: config.maxRequests - 1,
        resetAtMs,
        retryAfterSeconds: 0,
      };
    },
    peek(key: string): RateLimitDecision {
      const nowMs = now();
      const existing = entries.get(key);
      if (!existing || existing.resetAtMs <= nowMs) {
        return {
          allowed: true,
          remaining: config.maxRequests,
          resetAtMs: nowMs + config.windowMs,
          retryAfterSeconds: 0,
        };
      }
      if (existing.count >= config.maxRequests) {
        const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
        return {
          allowed: false,
          remaining: 0,
          resetAtMs: existing.resetAtMs,
          retryAfterSeconds,
        };
      }
      return {
        allowed: true,
        remaining: config.maxRequests - existing.count,
        resetAtMs: existing.resetAtMs,
        retryAfterSeconds: 0,
      };
    },
    reset(): void {
      entries.clear();
    },
    size(): number {
      return entries.size;
    },
  };
}

export type UserRateLimitBucket = "default" | "export" | "advisory" | "bank_refresh" | "llm_attest";

const DEFAULT_USER_RATE_LIMIT_BUDGETS: Record<UserRateLimitBucket, RateLimitBudget> = {
  default: { maxRequests: 120, windowMs: 60_000 },
  export: { maxRequests: 5, windowMs: 60_000 },
  advisory: { maxRequests: 10, windowMs: 60_000 },
  bank_refresh: { maxRequests: 10, windowMs: 60_000 },
  llm_attest: { maxRequests: 60, windowMs: 60_000 },
};

export interface UserRateLimiter {
  consume(userId: string, bucket?: UserRateLimitBucket): RateLimitDecision;
  reset(): void;
}

export function createUserRateLimiter(options?: {
  budgets?: Partial<Record<UserRateLimitBucket, RateLimitBudget>>;
  maxEntries?: number;
  now?: () => number;
}): UserRateLimiter {
  const merged: Record<UserRateLimitBucket, RateLimitBudget> = {
    ...DEFAULT_USER_RATE_LIMIT_BUDGETS,
    ...options?.budgets,
  };
  const maxEntries = options?.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES;
  const now = options?.now;

  const limiters: Record<UserRateLimitBucket, BoundedRateLimiter> = {
    default: createBoundedRateLimiter({ ...merged.default, maxEntries, now }),
    export: createBoundedRateLimiter({ ...merged.export, maxEntries, now }),
    advisory: createBoundedRateLimiter({ ...merged.advisory, maxEntries, now }),
    bank_refresh: createBoundedRateLimiter({ ...merged.bank_refresh, maxEntries, now }),
    llm_attest: createBoundedRateLimiter({ ...merged.llm_attest, maxEntries, now }),
  };

  return {
    consume(userId: string, bucket: UserRateLimitBucket = "default"): RateLimitDecision {
      if (bucket === "default") {
        return limiters.default.check(userId);
      }
      if (!limiters[bucket].peek(userId).allowed) {
        return limiters[bucket].check(userId);
      }
      if (!limiters.default.peek(userId).allowed) {
        return limiters.default.check(userId);
      }
      limiters[bucket].check(userId);
      return limiters.default.check(userId);
    },
    reset(): void {
      for (const limiter of Object.values(limiters)) {
        limiter.reset();
      }
    },
  };
}

/**
 * Read the client IP exclusively from the Caddy-overwritten header
 * (TRUSTED_CLIENT_IP_HEADER, default `x-real-ip`). Never reads
 * `x-forwarded-for`. Falls back to `"direct"` in local dev / tests where no
 * reverse proxy sets the header.
 */
function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export interface TrustedProxyIpConfig {
  secret: string;
  secretHeader?: string;
  clientIpHeader?: string;
}

export function extractTrustedClientIp(
  headers: Headers,
  trustedIpHeader: string,
  trustedProxy?: TrustedProxyIpConfig,
): string {
  if (trustedProxy?.secret) {
    const secretHeader = trustedProxy.secretHeader ?? "x-pekulo-proxy-secret";
    const clientIpHeader = trustedProxy.clientIpHeader ?? "x-pekulo-client-ip";
    const providedSecret = headers.get(secretHeader)?.trim();
    const forwardedIp = headers.get(clientIpHeader)?.trim();
    if (
      providedSecret &&
      forwardedIp &&
      timingSafeStringEqual(providedSecret, trustedProxy.secret)
    ) {
      return forwardedIp;
    }
  }
  const raw = headers.get(trustedIpHeader)?.trim();
  if (!raw) return "direct";
  return raw;
}

export interface PublicIpRateLimiter {
  checkRequest(request: Request): RateLimitDecision;
  reset(): void;
}

export function createPublicIpRateLimiter(config: {
  maxRequests: number;
  windowMs: number;
  trustedIpHeader: string;
  trustedProxy?: TrustedProxyIpConfig;
  maxEntries?: number;
  now?: () => number;
}): PublicIpRateLimiter {
  const limiter = createBoundedRateLimiter({
    maxRequests: config.maxRequests,
    windowMs: config.windowMs,
    maxEntries: config.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES,
    now: config.now,
  });

  return {
    checkRequest(request: Request): RateLimitDecision {
      const ip = extractTrustedClientIp(
        request.headers,
        config.trustedIpHeader,
        config.trustedProxy,
      );
      return limiter.check(ip);
    },
    reset(): void {
      limiter.reset();
    },
  };
}

export function rateLimitedResponse(decision: RateLimitDecision): Response {
  return new Response(
    JSON.stringify({
      defined: false,
      code: "RATE_LIMITED",
      status: 429,
      message: `rate limit exceeded — retry in ${decision.retryAfterSeconds}s`,
      data: { requestId: crypto.randomUUID() },
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "retry-after": String(decision.retryAfterSeconds),
      },
    },
  );
}
