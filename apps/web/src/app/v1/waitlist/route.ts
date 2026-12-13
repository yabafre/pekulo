import { type NextRequest, NextResponse } from "next/server";
import { joinWaitlistSchema } from "@pekulo/validators";

const UPSTREAM_TIMEOUT_MS = 6_000;

export async function POST(request: NextRequest) {
  const apiBase = process.env.API_BASE_URL;
  if (!apiBase) {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
      { status: 503 },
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
  try {
    const res = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const payload = await res.json().catch(() => ({}));
    const headers = new Headers();
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);

    return NextResponse.json(payload, { status: res.status, headers });
  } catch {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service temporairement indisponible" },
      { status: 503 },
    );
  }
}
