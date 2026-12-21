import { trace } from "@opentelemetry/api";
import { openapi } from "@elysiajs/openapi";
import { Elysia, type AnyElysia } from "elysia";
import { loadEnv, type Env } from "./config/env";
import { createRuntimeDependencies } from "./bootstrap/runtime-dependencies";
import { registerLifecycle } from "./bootstrap/lifecycle";
import { startSchedulers, stopSchedulers } from "./bootstrap/schedulers";
import { createHealthModule } from "./modules/health/health.module";
import { createCorsPlugin } from "./platform/http/cors";
import { mapErrorToOrpcResponse } from "./platform/http/error-mapper";
import { mountOrpc, type PekuloRpcRouter } from "./platform/http/orpc-mount";
import { RateLimitedError, type UserRateLimiter } from "./platform/http/rate-limit";
import type { JwtVerifier } from "./platform/security";
import { extractRequestId } from "./common/errors";
import {
  captureApiError,
  elysiaOtelHttpPlugin,
  endHttpServerSpan,
  shutdownOtel,
} from "./platform/observability";

export interface ServerHandle {
  stop: () => Promise<void>;
}

export interface CreateAppDeps {
  nodeEnv: Env["NODE_ENV"];
  corsOrigins: ReadonlySet<string>;
  healthRouter: AnyElysia;
  webhookRouter: AnyElysia;
  stripeWebhookRouter: AnyElysia;
  attestRouter: AnyElysia;
  logoRoutes: AnyElysia;
  exportRoutes: AnyElysia;
  waitlistRoutes: AnyElysia;
  funnelAnalyticsRoutes: AnyElysia;
  jwtVerifier: JwtVerifier;
  orpcRouter: PekuloRpcRouter;
  userRateLimiter: UserRateLimiter;
}

/**
 * Assemble the Elysia HTTP pipeline without binding a socket or starting
 * schedulers. Inferred return type (lesson 2026-05-04 — never annotate bare
 * `: Elysia`).
 *
 * Hook order (load-bearing):
 *   1. `createCorsPlugin` FIRST — handles OPTIONS preflights cleanly before
 *      OTel starts a SERVER span (avoids un-ended spans on preflight) and
 *      attaches CORS headers to every normal + error response without reading
 *      request bodies (preserves `bridge-webhook-router.ts` `onParse` raw
 *      `Uint8Array` capture — AC-3).
 *   2. `elysiaOtelHttpPlugin` — opens SERVER span for non-preflight requests.
 *   3. Global `.onError` — shapes oRPC error body, attaches `Retry-After` on
 *      `RateLimitedError` (429), captures 5xx to GlitchTip, closes OTel span.
 *   4. Elysia-native routers BEFORE `mountOrpc` so `/rpc/v1/*` never shadows them.
 */
export function createApp(deps: CreateAppDeps) {
  const app = new Elysia()
    .use(createCorsPlugin(deps.corsOrigins))
    .use(
      openapi({
        enabled: deps.nodeEnv === "development",
        path: "/openapi",
        provider: "scalar",
        documentation: {
          info: {
            title: "Pekulo API",
            version: "v1",
            description:
              "Pekulo domain API — Bun + Elysia + oRPC. Direct REST routes documented here ; per-procedure oRPC docs via /rpc/v1/* not yet generated (see ADR-0009).",
          },
        },
        exclude: { methods: ["options", "head"] },
      }),
    )
    .use(elysiaOtelHttpPlugin())
    .onError(({ error, set, request, route }) => {
      const requestId =
        extractRequestId(error) ??
        trace.getActiveSpan()?.spanContext().traceId ??
        crypto.randomUUID();
      const mapped = mapErrorToOrpcResponse(error, requestId);
      const status = typeof mapped.status === "number" ? mapped.status : 500;
      if (error instanceof RateLimitedError) {
        set.headers["retry-after"] = String(error.retryAfterSeconds);
      }
      if (status >= 500) {
        console.error("[api] error", {
          requestId,
          code: mapped.body.code,
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      try {
        captureApiError({ error, request, route, statusCode: status, requestId });
      } catch (captureErr) {
        console.error("[observability] captureApiError failed fail-open", captureErr);
      }
      set.status = mapped.status;
      endHttpServerSpan({
        request,
        error,
        route,
        statusCode: status,
      });
      return mapped.body;
    })
    .use(deps.healthRouter)
    .use(deps.webhookRouter)
    .use(deps.stripeWebhookRouter)
    .use(deps.attestRouter)
    .use(deps.logoRoutes)
    .use(deps.exportRoutes)
    .use(deps.waitlistRoutes)
    .use(deps.funnelAnalyticsRoutes);

  mountOrpc(app, {
    jwtVerifier: deps.jwtVerifier,
    orpcRouter: deps.orpcRouter,
    userRateLimiter: deps.userRateLimiter,
  });

  return app;
}

export async function startServer(): Promise<ServerHandle> {
  const env = loadEnv();
  const deps = await createRuntimeDependencies({ env });
  const healthModule = createHealthModule({
    readiness: deps.readiness,
    ipRateLimiter: deps.healthIpRateLimiter,
  });

  const app = createApp({
    nodeEnv: env.NODE_ENV,
    corsOrigins: deps.corsOrigins,
    healthRouter: healthModule.router,
    webhookRouter: deps.bankAggregatorModule.webhookRouter,
    stripeWebhookRouter: deps.billingModule.webhookRouter,
    attestRouter: deps.llmModule.attestRouter,
    logoRoutes: deps.logosModule.routes,
    exportRoutes: deps.settingsModule.exportRoutes,
    waitlistRoutes: deps.waitlistModule.routes,
    funnelAnalyticsRoutes: deps.funnelAnalyticsModule.routes,
    jwtVerifier: deps.jwtVerifier,
    orpcRouter: deps.orpcRouter,
    userRateLimiter: deps.userRateLimiter,
  });

  startSchedulers(deps);

  await registerLifecycle(
    app,
    { shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS },
    {
      prismaService: deps.prismaService,
      shutdownOtel,
      onShutdown: async () => {
        stopSchedulers(deps);
      },
    },
  );

  app.listen({ port: env.PORT, hostname: env.HOST }, (server) => {
    console.log(`[api] listening on http://${server.hostname}:${server.port}`);
  });

  return {
    stop: async () => {
      await app.stop();
    },
  };
}
