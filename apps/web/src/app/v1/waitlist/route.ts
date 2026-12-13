import { type NextRequest, NextResponse } from "next/server";
import { joinWaitlistResponseSchema, joinWaitlistSchema } from "@pekulo/validators";

const UPSTREAM_TIMEOUT_MS = 6_000;
const WEB_RATE_LIMIT_MAX_REQUESTS = 15;
const WEB_RATE_LIMIT_WINDOW_MS = 60_000;
const WEB_RATE_LIMIT_MAX_ENTRIES = 10_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, RateLimitBucket>();

/**
 * Extract the visitor IP from platform-overwritten headers (`x-real-ip` or
 * `x-vercel-forwarded-for`). Never reads client-spoofable `x-forwarded-for`.
 */
function extractWebClientIp(headers: Headers): string {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const vercelIp = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  return "direct";
}

function checkWebIpRateLimit(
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
    if (existing.count >= WEB_RATE_LIMIT_MAX_REQUESTS) {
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
  } else if (ipBuckets.size >= WEB_RATE_LIMIT_MAX_ENTRIES) {
    const oldestKey = ipBuckets.keys().next().value;
    if (oldestKey !== undefined) ipBuckets.delete(oldestKey);
  }

  ipBuckets.set(ip, { count: 1, resetAt: nowMs + WEB_RATE_LIMIT_WINDOW_MS });
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetWaitlistWebRateLimiterForTests(): void {
  ipBuckets.clear();
}

export async function POST(request: NextRequest) {
  const apiBase = process.env.API_BASE_URL?.trim();
  if (!apiBase) {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
      { status: 503 },
    );
  }

  const clientIp = extractWebClientIp(request.headers);
  const decision = checkWebIpRateLimit(clientIp);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        message: "Trop de tentatives. Réessaie dans quelques instants.",
      },
      {
        status: 429,
        headers: { "retry-after": String(decision.retryAfterSeconds) },
      },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { code: "BAD_REQUEST", message: "Corps JSON invalide" },
      { status: 400 },
    );
  }

  const parsed = joinWaitlistSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        code: "BAD_REQUEST",
        message: parsed.error.issues[0]?.message ?? "Requête invalide",
      },
      { status: 400 },
    );
  }

  const upstream = `${apiBase.replace(/\/$/, "")}/v1/waitlist`;
  const upstreamHeaders: Record<string, string> = {
    "content-type": "application/json",
  };
  const proxySecret = process.env.WAITLIST_PROXY_SECRET?.trim();
  if (proxySecret) {
    upstreamHeaders["x-pekulo-proxy-secret"] = proxySecret;
    upstreamHeaders["x-pekulo-client-ip"] = clientIp;
  }

  try {
    const res = await fetch(upstream, {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const payload = await res.json().catch(() => null);
    if (res.ok) {
      const validated = joinWaitlistResponseSchema.safeParse(payload);
      if (!validated.success) {
        return NextResponse.json(
          { code: "BAD_GATEWAY", message: "Réponse invalide du service waitlist" },
          { status: 502 },
        );
      }
      return NextResponse.json(validated.data, { status: res.status });
    }

    const headers = new Headers();
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);

    return NextResponse.json(payload ?? {}, { status: res.status, headers });
  } catch {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service temporairement indisponible" },
      { status: 503 },
    );
  }
}
