import { Elysia } from "elysia";
import { recordFunnelEventSchema } from "@pekulo/validators";
import { rateLimitedResponse, type PublicIpRateLimiter } from "../../platform/http/rate-limit";
import type { FunnelAnalyticsRepository } from "./funnel-analytics.repository";

export function registerFunnelAnalyticsRoutes(deps: {
  repository: FunnelAnalyticsRepository;
  ipRateLimiter?: PublicIpRateLimiter;
}) {
  return new Elysia({ name: "funnel-analytics" }).post(
    "/v1/analytics/funnel",
    async ({ body, request, set }) => {
      if (deps.ipRateLimiter) {
        const decision = deps.ipRateLimiter.checkRequest(request);
        if (!decision.allowed) {
          set.status = 429;
          return rateLimitedResponse(decision);
        }
      }

      const parsed = recordFunnelEventSchema.safeParse(body);
      if (!parsed.success) {
        set.status = 400;
        return {
          code: "BAD_REQUEST",
          message: parsed.error.issues[0]?.message ?? "Événement analytique invalide",
        };
      }

      const result = await deps.repository.record({ event: parsed.data.event });
      set.status = 202;
      return result;
    },
  );
}
