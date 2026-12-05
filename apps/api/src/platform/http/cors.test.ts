// Story 13-3 (ADR-0022) — AC-1: strict exact-origin CORS plugin.
// AC-1 (verbatim from story 13-3-api-cors-and-rate-limiting:22):
//   Given a browser request with a disallowed Origin (including a scheme
//   downgrade such as http:// when only https:// is allowlisted), When it hits
//   apps/api (simple request or OPTIONS preflight), Then no permissive
//   Access-Control-Allow-Origin header is returned (neither * nor echoed
//   origin) and Access-Control-Allow-Credentials is never emitted
//   (credentials: false), while exact configured web origins receive
//   Access-Control-Allow-Origin: <origin> + Vary: Origin, and requests without
//   Origin (Next.js SSR Server Actions, native mobile fetch, Bridge webhooks)
//   succeed without Access-Control-Allow-Origin.
import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { createCorsPlugin } from "./cors";

function buildApp(origins: string[]) {
  return new Elysia()
    .use(createCorsPlugin(new Set(origins)))
    .get("/ping", () => ({ ok: true }))
    .post("/echo", async ({ request }) => ({ text: await request.text() }));
}

describe("createCorsPlugin (story 13-3 / AC-1)", () => {
  test("allows exact configured origin with credentials: false and Vary: Origin", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const res = await app.handle(
      new Request("http://localhost/ping", {
        headers: { origin: "https://pekulo.app" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("vary")).toContain("Origin");
  });

  test("preflight OPTIONS from allowed origin returns 204 with explicit headers", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const res = await app.handle(
      new Request("http://localhost/ping", {
        method: "OPTIONS",
        headers: {
          origin: "https://pekulo.app",
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type",
        },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    const allowedHeaders = (res.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    expect(allowedHeaders).toContain("authorization");
    expect(allowedHeaders).toContain("content-type");
    expect(allowedHeaders).toContain("traceparent");
  });

  test("omits Access-Control-Allow-Origin for disallowed origin (GET and OPTIONS)", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const getRes = await app.handle(
      new Request("http://localhost/ping", {
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(getRes.headers.get("access-control-allow-origin")).toBeNull();
    expect(getRes.headers.get("access-control-allow-credentials")).toBeNull();

    const optRes = await app.handle(
      new Request("http://localhost/ping", {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": "POST",
        },
      }),
    );
    expect(optRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("does not downgrade https allowlist to http (exact scheme match)", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const res = await app.handle(
      new Request("http://localhost/ping", {
        headers: { origin: "http://pekulo.app" },
      }),
    );
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("omits Access-Control-Allow-Origin for Origin: null", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const res = await app.handle(
      new Request("http://localhost/ping", {
        headers: { origin: "null" },
      }),
    );
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  test("permits requests with no Origin header (SSR Server Actions, mobile, webhooks)", async () => {
    const app = buildApp(["https://pekulo.app"]);
    const res = await app.handle(
      new Request("http://localhost/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hello: "world" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.json()).toEqual({ text: '{"hello":"world"}' });
  });

  test("empty allowlist (production default before env set) blocks all browser origins", async () => {
    const app = buildApp([]);
    const browserRes = await app.handle(
      new Request("http://localhost/ping", {
        headers: { origin: "https://pekulo.app" },
      }),
    );
    expect(browserRes.headers.get("access-control-allow-origin")).toBeNull();

    const ssrRes = await app.handle(new Request("http://localhost/ping"));
    expect(ssrRes.status).toBe(200);
  });
});
