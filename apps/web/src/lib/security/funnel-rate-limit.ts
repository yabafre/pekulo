import { createWebIpRateLimiter, extractWebClientIp } from "./waitlist-rate-limit";

const FUNNEL_WEB_RATE_LIMIT_MAX_REQUESTS = 30;
const FUNNEL_WEB_RATE_LIMIT_WINDOW_MS = 60_000;
const FUNNEL_WEB_RATE_LIMIT_MAX_ENTRIES = 10_000;

const funnelLimiter = createWebIpRateLimiter({
  maxRequests: FUNNEL_WEB_RATE_LIMIT_MAX_REQUESTS,
  windowMs: FUNNEL_WEB_RATE_LIMIT_WINDOW_MS,
  maxEntries: FUNNEL_WEB_RATE_LIMIT_MAX_ENTRIES,
});

export { extractWebClientIp };

export function checkFunnelWebRateLimit(
  ip: string,
  nowMs = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  return funnelLimiter.check(ip, nowMs);
}

export function resetFunnelWebRateLimiterForTests(): void {
  funnelLimiter.resetForTests();
}
