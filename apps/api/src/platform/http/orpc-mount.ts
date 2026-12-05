// apps/api/src/platform/http/orpc-mount.ts
// Mount the oRPC fetch handler at /rpc/v1/* on an Elysia app. Builds a fresh
// RPCHandler from the assembled router (one per process), threads the JWT
// verification + per-user rate limit (story 13-3, ADR-0022) + structured
// request log timer around handler.handle.

import type { AnyElysia } from "elysia";
import { RPCHandler } from "@orpc/server/fetch";

import { PekuloError, attachRequestId } from "../../common/errors";
import { mapErrorToOrpcResponse } from "./error-mapper";
import { RateLimitedError, type UserRateLimitBucket, type UserRateLimiter } from "./rate-limit";
import { ANONYMOUS_USER, logRpcRequest } from "./request-log";
import { requireUserContext, type JwtVerifier, type UserContext } from "../security";

export type PekuloRpcContext = UserContext;
export type PekuloRpcRouter = ConstructorParameters<typeof RPCHandler<PekuloRpcContext>>[0];

export interface MountOrpcDeps {
  jwtVerifier: JwtVerifier;
  orpcRouter: PekuloRpcRouter;
  userRateLimiter?: UserRateLimiter;
}

/**
 * Map a `<module>.<method>` oRPC route key to its per-user rate-limit bucket
 * (story 13-3, ADR-0022): tighter budgets for sensitive endpoints, baseline
 * default for all other procedures.
 */
export function resolveRpcRateLimitBucket(route: string): UserRateLimitBucket {
  if (route === "bankaggregator.refreshConnection") return "bank_refresh";
  if (route.startsWith("advisory.")) return "advisory";
  return "default";
}

function createPekuloRpcHandler(router: PekuloRpcRouter): RPCHandler<PekuloRpcContext> {
  return new RPCHandler(router);
}

/**
 * Mount /rpc/v1/* on the provided Elysia app and return the app for chaining.
 *
 * L2 enforcement: `app: AnyElysia` (no bare `Elysia`), return type INFERRED
 * (no annotation).
 */
export function mountOrpc(app: AnyElysia, deps: MountOrpcDeps) {
  const handler = createPekuloRpcHandler(deps.orpcRouter);

  return app.all("/rpc/v1/*", async ({ request }) => {
    const requestId = crypto.randomUUID();
    const startedAt = performance.now();
    const url = new URL(request.url);
    const routeSegments = url.pathname.replace(/^\/rpc\/v1\//, "").split("/");
    const route =
      routeSegments.length >= 2 ? `${routeSegments[0]}.${routeSegments[1]}` : url.pathname;
    const bucket = resolveRpcRateLimitBucket(route);

    let userContext: UserContext | undefined;
    try {
      userContext = await requireUserContext(request.headers, deps.jwtVerifier, {
        rateLimiter: deps.userRateLimiter,
        bucket,
      });
      const { matched, response } = await handler.handle(request, {
        prefix: "/rpc/v1",
        context: userContext,
      });
      if (!matched) {
        throw new PekuloError("NOT_FOUND", `no oRPC procedure matched ${url.pathname}`);
      }
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      logRpcRequest({
        requestId,
        route,
        userId: userContext.userId,
        durationMs,
        status: response.status,
      });
      return response;
    } catch (err) {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      const mapped = mapErrorToOrpcResponse(err, requestId);
      // For UNAUTHORIZED the user is unknown (auth failed), so log
      // ANONYMOUS_USER. For RateLimitedError thrown inside requireUserContext
      // the JWT was already verified, so recover err.userId for hashed audit
      // logging (NFR-25, story 13-2 / 13-3).
      const errorCode = mapped.body.code;
      const resolvedUserId =
        userContext?.userId ?? (err instanceof RateLimitedError ? err.userId : undefined);
      const userId =
        errorCode === "UNAUTHORIZED" ? ANONYMOUS_USER : (resolvedUserId ?? ANONYMOUS_USER);
      const cause =
        err && typeof err === "object" && "cause" in err
          ? (err as { cause?: unknown }).cause
          : undefined;
      const reasonClass =
        cause && typeof cause === "object" && cause.constructor?.name
          ? cause.constructor.name
          : undefined;
      logRpcRequest({
        requestId,
        route,
        userId,
        durationMs,
        status: mapped.status,
        errorCode,
        reasonClass,
      });
      attachRequestId(err, requestId);
      throw err;
    }
  });
}
