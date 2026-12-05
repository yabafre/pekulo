// apps/api/src/modules/llm/llm.attest-router.ts
// Elysia-native private listener for iOS FoundationModels attestation
// (ADR-0008). JWT-verified (NOT oRPC). Story 13-3 (ADR-0022) wires the
// per-userId rate limiter via requireUserContext (bucket: "llm_attest") and
// maps RateLimitedError to HTTP 429 + Retry-After instead of swallowing it as 401.
import { Elysia } from "elysia";
import { attestLlmCallSchema } from "@pekulo/validators";
import { RateLimitedError, type UserRateLimiter } from "../../platform/http/rate-limit";
import { requireUserContext, type JwtVerifier } from "../../platform/security";
import type { LlmService } from "./llm.service";

export function createLlmAttestRouter(deps: {
  jwtVerifier: JwtVerifier;
  service: LlmService;
  userRateLimiter?: UserRateLimiter;
}) {
  return new Elysia({ name: "llm-attest" }).post(
    "/internal/llm/attest",
    async ({ request, body, set }) => {
      let ctx;
      try {
        ctx = await requireUserContext(request.headers, deps.jwtVerifier, {
          rateLimiter: deps.userRateLimiter,
          bucket: "llm_attest",
        });
      } catch (err) {
        if (err instanceof RateLimitedError) {
          set.status = 429;
          set.headers["retry-after"] = String(err.retryAfterSeconds);
          return new Response(null, {
            status: 429,
            headers: { "retry-after": String(err.retryAfterSeconds) },
          });
        }
        set.status = 401;
        return new Response(null, { status: 401 });
      }
      const parsed = attestLlmCallSchema.safeParse(body);
      if (!parsed.success) {
        set.status = 400;
        return new Response(null, { status: 400 });
      }
      const { callId, route, latencyMs, outcome, labelHash } = parsed.data;
      await deps.service.recordLlmCallPair(ctx.userId, [
        { phase: "intent", callId, route, labelHash },
        { phase: "outcome", callId, route, labelHash, latencyMs, outcome },
      ]);
      set.status = 204;
      return new Response(null, { status: 204 });
    },
  );
}
