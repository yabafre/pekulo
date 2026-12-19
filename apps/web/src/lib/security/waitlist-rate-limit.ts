const WEB_RATE_LIMIT_MAX_REQUESTS = 15;
const WEB_RATE_LIMIT_WINDOW_MS = 60_000;
const WEB_RATE_LIMIT_MAX_ENTRIES = 10_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

interface WebIpRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  maxEntries: number;
}

/**
 * Extract the visitor IP from platform-overwritten headers (`x-real-ip` or
 * `x-vercel-forwarded-for`). Never reads client-spoofable `x-forwarded-for`.
 */
export function extractWebClientIp(headers: Headers): string {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const vercelIp = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  return "direct";
}

export function createWebIpRateLimiter(options: WebIpRateLimiterOptions) {
  const ipBuckets = new Map<string, RateLimitBucket>();

  return {
    check(
      ip: string,
      nowMs = Date.now(),
    ): {
      allowed: boolean;
      retryAfterSeconds: number;
    } {
      const existing = ipBuckets.get(ip);
      if (existing && nowMs < existing.resetAt) {
        // Refresh LRU order
        ipBuckets.delete(ip);
        ipBuckets.set(ip, existing);
        if (existing.count >= options.maxRequests) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1_000)),
          };
        }
        existing.count += 1;
        return { allowed: true, retryAfterSeconds: 0 };
      }

      if (existing) {
        ipBuckets.delete(ip);
      } else if (ipBuckets.size >= options.maxEntries) {
        // Prefer evicting an expired bucket before dropping an active LRU entry.
        let evicted = false;
        for (const [key, bucket] of ipBuckets) {
          if (nowMs >= bucket.resetAt) {
            ipBuckets.delete(key);
            evicted = true;
            break;
          }
        }
        if (!evicted) {
          const oldestKey = ipBuckets.keys().next().value;
          if (oldestKey !== undefined) ipBuckets.delete(oldestKey);
        }
      }

      ipBuckets.set(ip, { count: 1, resetAt: nowMs + options.windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    },
    resetForTests(): void {
      ipBuckets.clear();
    },
  };
}

const waitlistLimiter = createWebIpRateLimiter({
  maxRequests: WEB_RATE_LIMIT_MAX_REQUESTS,
  windowMs: WEB_RATE_LIMIT_WINDOW_MS,
  maxEntries: WEB_RATE_LIMIT_MAX_ENTRIES,
});

export function checkWebIpRateLimit(
  ip: string,
  nowMs = Date.now(),
): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  return waitlistLimiter.check(ip, nowMs);
}

export function resetWaitlistWebRateLimiterForTests(): void {
  waitlistLimiter.resetForTests();
}
