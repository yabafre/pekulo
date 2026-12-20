// Story 13-3 (ADR-0022) — Full-stack HTTP perimeter proof over the real
// createApp() chain: @elysiajs/cors + elysiaOtelHttpPlugin + .onError +
// health + bridge-webhook (onParse raw Uint8Array) + llm-attest + logos +
// settings-export + mountOrpc.
// AC-1 / AC-2 / AC-3 / AC-4 (verbatim from story 13-3-api-cors-and-rate-limiting:22-28):
//   AC-1: strict CORS allowlist + missing Origin allowed.
//   AC-2: bounded-LRU per-user rate limiting across /rpc/v1/*, GET /v1/export,
//         POST /internal/llm/attest without throttling other users sharing the
//         same Vercel egress IP.
//   AC-3: Bridge webhook POST /internal/bridge/webhook carrying raw JSON bytes
//         and a valid HMAC signature succeeds (204) under active CORS and is
//         exempt from both user and IP rate limiters.
//   AC-4: GET /v1/logos enforces Caddy-pinned IP cap and ignores X-Forwarded-For.
import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { implement } from "@orpc/server";
import { hypothesisContract } from "@pekulo/contracts";
import { defaultHypotheses } from "@pekulo/validators";
import { createApp } from "./app";
import { createReadiness } from "./bootstrap/readiness";
import type { Env } from "./config/env";
import type { ExtendedPrismaClient } from "./database";
import { createBridgeWebhookRouter } from "./modules/bank-aggregator/services/bridge-webhook-router";
import { createStripeWebhookRouter } from "./modules/billing/services/stripe-webhook-router";
import { createHealthModule } from "./modules/health/health.module";
import { createLlmAttestRouter } from "./modules/llm/llm.attest-router";
import type { LlmService } from "./modules/llm/llm.service";
import { registerLogoRoutes } from "./modules/logos/logos.routes";
import { registerWaitlistRoutes } from "./modules/waitlist/waitlist.routes";
import { registerFunnelAnalyticsRoutes } from "./modules/funnel-analytics/funnel-analytics.routes";
import type { LogosService } from "./modules/logos/logos.service";
import { registerSettingsExportRoutes } from "./modules/settings/settings.export-routes";
import type { PekuloRpcRouter } from "./platform/http/orpc-mount";
import { createPublicIpRateLimiter, createUserRateLimiter } from "./platform/http/rate-limit";
import type { JwtVerifier } from "./platform/security";

const WEBHOOK_SECRET = "fake-webhook-secret-for-13-3-perimeter";
const STRIPE_WEBHOOK_SECRET = "fake-stripe-webhook-secret-for-14-4-perimeter";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildPerimeterApp() {
  const userRateLimiter = createUserRateLimiter({
    budgets: {
      default: { maxRequests: 3, windowMs: 60_000 },
      export: { maxRequests: 1, windowMs: 60_000 },
      llm_attest: { maxRequests: 1, windowMs: 60_000 },
    },
  });
  const logosIpRateLimiter = createPublicIpRateLimiter({
    maxRequests: 2,
    windowMs: 60_000,
    trustedIpHeader: "x-real-ip",
  });
  const healthIpRateLimiter = createPublicIpRateLimiter({
    maxRequests: 2,
    windowMs: 60_000,
    trustedIpHeader: "x-real-ip",
  });

  const jwtVerifier: JwtVerifier = {
    verify: async (token) => {
      if (token === "tok-a") {
        return {
          sub: USER_A,
          email: "a@pekulo.app",
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      }
      if (token === "tok-b") {
        return {
          sub: USER_B,
          email: "b@pekulo.app",
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      }
      throw new Error("bad token");
    },
  };

  const readiness = createReadiness();
  readiness.register("prisma", async () => ({ ok: true }));
  const healthModule = createHealthModule({ readiness, ipRateLimiter: healthIpRateLimiter });

  let webhookDispatches = 0;
  const webhookRouter = createBridgeWebhookRouter({
    env: { BRIDGE_WEBHOOK_SIGNING_SECRET: WEBHOOK_SECRET } as unknown as Env,
    inbox: {
      enqueue: async () => {
        webhookDispatches += 1;
        return { inserted: true, id: `whk_${webhookDispatches}` };
      },
    },
  });

  let stripeWebhookDispatches = 0;
  const stripeWebhookRouter = createStripeWebhookRouter({
    env: { STRIPE_WEBHOOK_SECRET } as unknown as Env,
    inbox: {
      enqueue: async () => {
        stripeWebhookDispatches += 1;
        return { inserted: true, id: `whk_stripe_${stripeWebhookDispatches}` };
      },
    },
  });

  const llmService = {
    recordLlmCallPair: async () => {},
  } as unknown as LlmService;
  const attestRouter = createLlmAttestRouter({
    jwtVerifier,
    service: llmService,
    userRateLimiter,
  });

  const logosService = {
    refToUpstreamUrl: async () => null,
  } as unknown as LogosService;
  const logoRoutes = registerLogoRoutes({
    service: logosService,
    ipRateLimiter: logosIpRateLimiter,
  });

  const emptyClient = new Proxy(
    {},
    { get: () => ({ findMany: async () => [] }) },
  ) as unknown as ExtendedPrismaClient;
  const exportRoutes = registerSettingsExportRoutes({
    client: emptyClient,
    jwtVerifier,
    advisoryDecryptor: { decrypt: () => "{}" },
    userRateLimiter,
  });

  const hypImpl = implement(hypothesisContract).$context<{
    userId: string;
    email: string | null;
  }>();
  const orpcRouter: PekuloRpcRouter = {
    hypothesis: hypImpl.router({
      get: hypImpl.get.handler(async () => ({ ...defaultHypotheses })),
      save: hypImpl.save.handler(async () => {
        throw new Error("unused");
      }),
      recordProjection: hypImpl.recordProjection.handler(async () => {
        throw new Error("unused");
      }),
      getProjection: hypImpl.getProjection.handler(async () => {
        throw new Error("unused");
      }),
    }),
  };

  const waitlistEmails = new Set<string>();
  const waitlistIpRateLimiter = createPublicIpRateLimiter({
    maxRequests: 2,
    windowMs: 60_000,
    trustedIpHeader: "x-real-ip",
  });
  const waitlistRoutes = registerWaitlistRoutes({
    repository: {
      async register(input) {
        if (waitlistEmails.has(input.email)) return { status: "already_registered" };
        waitlistEmails.add(input.email);
        return { status: "created" };
      },
    },
    ipRateLimiter: waitlistIpRateLimiter,
  });

  const funnelEvents: string[] = [];
  const funnelAnalyticsRoutes = registerFunnelAnalyticsRoutes({
    repository: {
      async record(input) {
        funnelEvents.push(input.event);
        return { status: "recorded" };
      },
    },
  });

  const app = createApp({
    nodeEnv: "production",
    corsOrigins: new Set(["https://pekulo.app"]),
    healthRouter: healthModule.router,
    webhookRouter,
    stripeWebhookRouter,
    attestRouter,
    logoRoutes,
    exportRoutes,
    waitlistRoutes,
    funnelAnalyticsRoutes,
    jwtVerifier,
    orpcRouter,
    userRateLimiter,
  });

  return {
    app,
    getWebhookDispatches: () => webhookDispatches,
    getStripeWebhookDispatches: () => stripeWebhookDispatches,
    funnelEvents,
  };
}

describe("apps/api full perimeter (story 13-3)", () => {
  test("AC-1: CORS allows https://pekulo.app, withholds header for evil origin, allows missing Origin", async () => {
    const { app } = buildPerimeterApp();

    const allowed = await app.handle(
      new Request("http://localhost/health", {
        headers: { origin: "https://pekulo.app", "x-real-ip": "198.51.100.1" },
      }),
    );
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
    expect(allowed.headers.get("access-control-allow-credentials")).toBeNull();

    const disallowed = await app.handle(
      new Request("http://localhost/health", {
        headers: { origin: "https://evil.example", "x-real-ip": "198.51.100.2" },
      }),
    );
    expect(disallowed.headers.get("access-control-allow-origin")).toBeNull();

    const noOrigin = await app.handle(
      new Request("http://localhost/rpc/v1/hypothesis/get", {
        method: "POST",
        headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      }),
    );
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("AC-2: throttles user A across /rpc/v1/*, /v1/export, /internal/llm/attest without affecting user B", async () => {
    const { app } = buildPerimeterApp();

    // /v1/export bucket = 1/60s for user A
    const exp1 = await app.handle(
      new Request("http://localhost/v1/export", {
        headers: { authorization: "Bearer tok-a", "x-real-ip": "203.0.113.50" },
      }),
    );
    expect(exp1.status).toBe(200);
    await exp1.text();

    const exp2 = await app.handle(
      new Request("http://localhost/v1/export", {
        headers: { authorization: "Bearer tok-a", "x-real-ip": "203.0.113.50" },
      }),
    );
    expect(exp2.status).toBe(429);
    expect(Number(exp2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await exp2.json()).toMatchObject({ code: "RATE_LIMITED", status: 429 });

    // /internal/llm/attest bucket = 1/60s for user A
    const attestBody = JSON.stringify({
      callId: "c1",
      route: "foundation_models",
      latencyMs: 120,
      outcome: "success",
      labelHash: "abcd1234",
    });
    const att1 = await app.handle(
      new Request("http://localhost/internal/llm/attest", {
        method: "POST",
        headers: {
          authorization: "Bearer tok-a",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
        },
        body: attestBody,
      }),
    );
    expect(att1.status).toBe(204);

    const att2 = await app.handle(
      new Request("http://localhost/internal/llm/attest", {
        method: "POST",
        headers: {
          authorization: "Bearer tok-a",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
        },
        body: attestBody,
      }),
    );
    expect(att2.status).toBe(429);
    expect(Number(att2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

    // /rpc/v1/* default bucket = 3/60s (user A already used 2 via exp1 + att1)
    const rpc1 = await app.handle(
      new Request("http://localhost/rpc/v1/hypothesis/get", {
        method: "POST",
        headers: {
          authorization: "Bearer tok-a",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
        },
        body: JSON.stringify({ json: {} }),
      }),
    );
    expect(rpc1.status).toBe(200);

    const rpc2 = await app.handle(
      new Request("http://localhost/rpc/v1/hypothesis/get", {
        method: "POST",
        headers: {
          authorization: "Bearer tok-a",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
        },
        body: JSON.stringify({ json: {} }),
      }),
    );
    expect(rpc2.status).toBe(429);
    expect(Number(rpc2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

    // User B sharing the EXACT same Vercel NAT egress IP still succeeds on every route!
    const bRpc = await app.handle(
      new Request("http://localhost/rpc/v1/hypothesis/get", {
        method: "POST",
        headers: {
          authorization: "Bearer tok-b",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.50",
        },
        body: JSON.stringify({ json: {} }),
      }),
    );
    expect(bRpc.status).toBe(200);

    const bExp = await app.handle(
      new Request("http://localhost/v1/export", {
        headers: { authorization: "Bearer tok-b", "x-real-ip": "203.0.113.50" },
      }),
    );
    expect(bExp.status).toBe(200);
    await bExp.text();
  });

  test("AC-3: Bridge webhook POST preserves raw Uint8Array HMAC capture under CORS and is exempt from rate limits", async () => {
    const { app, getWebhookDispatches } = buildPerimeterApp();
    // Non-canonical whitespace in raw JSON bytes proves onParse passed raw bytes,
    // not a re-serialized JSON object.
    const rawBody =
      '{  "type": "item.refreshed" , "content": { "item_id": 42, "status_code": 0 } }';
    const hex = createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
    const nowSec = Math.floor(Date.now() / 1000);

    // Send 6 rapid webhooks from the same IP (> any public IP cap of 2) — all succeed.
    for (let i = 0; i < 6; i++) {
      const res = await app.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": `t=${nowSec},v1=${hex}`,
            "x-real-ip": "198.51.100.77",
          },
          body: rawBody,
        }),
      );
      expect(res.status).toBe(204);
    }
    expect(getWebhookDispatches()).toBe(6);
  });

  test("AC-4: /v1/logos enforces Caddy-pinned IP cap and ignores X-Forwarded-For", async () => {
    const { app } = buildPerimeterApp();
    const send = (xff: string) =>
      app.handle(
        new Request("http://localhost/v1/logos?ref=YjU3NA", {
          headers: { "x-real-ip": "198.51.100.88", "x-forwarded-for": xff },
        }),
      );

    expect((await send("10.0.0.1")).status).toBe(404);
    expect((await send("10.0.0.2")).status).toBe(404);
    const blocked = await send("10.0.0.3");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  // AC-3 (verbatim from story 14-2-landing-pricing-and-waitlist:16):
  //   Given a visitor submitting a valid email with explicit consent (`consent: true`) on `/`,
  //   When `POST /v1/waitlist` runs, Then the entry persists idempotently in Postgres...
  test("story 14-2 AC-3: POST /v1/waitlist enforces validation and Caddy-pinned IP rate limit in createApp", async () => {
    const { app } = buildPerimeterApp();
    const post = (body: unknown, ip: string, spoofedXff?: string) =>
      app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": ip,
            ...(spoofedXff ? { "x-forwarded-for": spoofedXff } : {}),
          },
          body: JSON.stringify(body),
        }),
      );

    const created = await post(
      { email: "alex@pekulo.app", consent: true },
      "203.0.113.10",
      "10.0.0.1",
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ status: "created" });

    const invalid = await post({ email: "bad", consent: false }, "203.0.113.10", "10.0.0.2");
    expect(invalid.status).toBe(400);

    // 3rd request from same x-real-ip hits rate limit (x-forwarded-for rotation ignored)
    const blocked = await post(
      { email: "other@pekulo.app", consent: true },
      "203.0.113.10",
      "10.0.0.3",
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  test("story 14-3 AC-2: funnel analytics endpoint persists allowlisted events and rejects unknown ones", async () => {
    const { app, funnelEvents } = buildPerimeterApp();

    const accepted = await app.handle(
      new Request("http://localhost/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "landing_view" }),
      }),
    );
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ status: "recorded" });
    expect(funnelEvents).toEqual(["landing_view"]);

    const rejected = await app.handle(
      new Request("http://localhost/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "nope" }),
      }),
    );
    expect(rejected.status).toBe(400);
  });

  test("story 14-4 AC-5: POST /internal/stripe/webhook verifies raw-body HMAC under active CORS without interfering with Bridge or JSON routes", async () => {
    const { app, getStripeWebhookDispatches } = buildPerimeterApp();
    const ts = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: "evt_perimeter_1",
      type: "customer.subscription.deleted",
      created: ts,
      data: { object: { id: "sub_perim_1", status: "canceled" } },
    });
    const sig = createHmac("sha256", STRIPE_WEBHOOK_SECRET).update(`${ts}.${body}`).digest("hex");

    // Bad signature -> 401, zero dispatches
    const invalid = await app.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${ts},v1=${"0".repeat(64)}`,
        },
        body,
      }),
    );
    expect(invalid.status).toBe(401);
    expect(getStripeWebhookDispatches()).toBe(0);

    // Valid signature -> 204, enqueued without being blocked by CORS or rate limits
    const valid = await app.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${ts},v1=${sig}`,
        },
        body,
      }),
    );
    expect(valid.status).toBe(204);
    expect(getStripeWebhookDispatches()).toBe(1);
  });
});
