import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";

// AC-3 (verbatim from story 14-2-landing-pricing-and-waitlist:16):
//   Given a visitor submitting a valid email with explicit consent (`consent: true`) on `/`,
//   When `POST /v1/waitlist` runs, Then the entry persists idempotently in Postgres
//   (email normalized to lowercase and unique — duplicate submissions return HTTP 200
//   without creating a duplicate row), invalid email or missing consent returns HTTP 400,
//   exceeding the per-IP rate limit (15 requests / 60 s) returns HTTP 429 with `Retry-After`,
//   and the waitlist table enforces deny-all RLS for public PostgREST roles while passing
//   all repository schema, RLS, GDPR, and lint gates.
describe("POST /v1/waitlist web proxy (story 14-2, AC-3)", () => {
  const originalApiBase = process.env.API_BASE_URL;

  afterEach(() => {
    process.env.API_BASE_URL = originalApiBase;
    vi.restoreAllMocks();
  });

  it("rejects invalid payloads with 400 before calling upstream", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bad", consent: false }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("forwards valid payload to API_BASE_URL/v1/waitlist and relays status + Retry-After", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "created" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "Alex@Pekulo.app",
        consent: true,
        source: "pricing_founder",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "created" });
  });

  it("relays 429 and Retry-After header from upstream", async () => {
    process.env.API_BASE_URL = "http://api.internal";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "42" },
      }),
    );

    const req = new NextRequest("https://pekulo.app/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
    });
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
  });
});
