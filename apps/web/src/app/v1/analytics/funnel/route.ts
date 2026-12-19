import { type NextRequest, NextResponse } from "next/server";
import { recordFunnelEventResponseSchema, recordFunnelEventSchema } from "@pekulo/validators";
import { checkFunnelWebRateLimit, extractWebClientIp } from "@/lib/security/funnel-rate-limit";

const UPSTREAM_TIMEOUT_MS = 4_000;
const MAX_BODY_BYTES = 1_024;
const BODYLESS_STATUSES = new Set([204, 205, 304]);

export async function POST(request: NextRequest) {
  const apiBase = process.env.API_BASE_URL?.trim();
  if (!apiBase) {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
      { status: 503 },
    );
  }

  const clientIp = extractWebClientIp(request.headers);
  const decision = checkFunnelWebRateLimit(clientIp);
  if (!decision.allowed) {
    return NextResponse.json(
      { code: "RATE_LIMITED", message: "Trop de requêtes" },
      {
        status: 429,
        headers: { "retry-after": String(decision.retryAfterSeconds) },
      },
    );
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { code: "PAYLOAD_TOO_LARGE", message: "Corps de requête trop volumineux" },
        { status: 413 },
      );
    }
  }

  let rawBody: unknown;
  try {
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { code: "PAYLOAD_TOO_LARGE", message: "Corps de requête trop volumineux" },
        { status: 413 },
      );
    }
    rawBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { code: "BAD_REQUEST", message: "Corps JSON invalide" },
      { status: 400 },
    );
  }

  const parsed = recordFunnelEventSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "BAD_REQUEST", message: parsed.error.issues[0]?.message ?? "Événement invalide" },
      { status: 400 },
    );
  }

  const upstreamHeaders: Record<string, string> = { "content-type": "application/json" };
  const proxySecret = process.env.WAITLIST_PROXY_SECRET?.trim();
  if (proxySecret) {
    upstreamHeaders["x-pekulo-proxy-secret"] = proxySecret;
    upstreamHeaders["x-pekulo-client-ip"] = clientIp;
  }

  try {
    const res = await fetch(`${apiBase.replace(/\/$/, "")}/v1/analytics/funnel`, {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const headers = new Headers();
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);

    if (BODYLESS_STATUSES.has(res.status)) {
      return new NextResponse(null, { status: res.status, headers });
    }

    const payload = await res.json().catch(() => null);
    if (res.ok) {
      const validated = recordFunnelEventResponseSchema.safeParse(payload);
      if (!validated.success) {
        return NextResponse.json(
          { code: "BAD_GATEWAY", message: "Réponse invalide du service analytics" },
          { status: 502 },
        );
      }
      return NextResponse.json(validated.data, { status: res.status, headers });
    }
    return NextResponse.json(payload ?? {}, { status: res.status, headers });
  } catch {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service temporairement indisponible" },
      { status: 503 },
    );
  }
}
