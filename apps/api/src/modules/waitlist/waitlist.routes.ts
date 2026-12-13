import { Elysia } from "elysia";
import { joinWaitlistSchema } from "@pekulo/validators";
import { rateLimitedResponse, type PublicIpRateLimiter } from "../../platform/http/rate-limit";
import type { WaitlistRepository } from "./waitlist.repository";

export function registerWaitlistRoutes(deps: {
  repository: WaitlistRepository;
  ipRateLimiter?: PublicIpRateLimiter;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  return new Elysia({ name: "waitlist" }).post("/v1/waitlist", async ({ body, request, set }) => {
    if (deps.ipRateLimiter) {
      const decision = deps.ipRateLimiter.checkRequest(request);
      if (!decision.allowed) {
        set.status = 429;
        return rateLimitedResponse(decision);
      }
    }

    const parsed = joinWaitlistSchema.safeParse(body);
    if (!parsed.success) {
      set.status = 400;
      return {
        code: "BAD_REQUEST",
        message: parsed.error.issues[0]?.message ?? "Requête invalide",
      };
    }

    const result = await deps.repository.register({
      email: parsed.data.email,
      consentedAt: now(),
      source: parsed.data.source,
    });

    set.status = result.status === "created" ? 201 : 200;
    return result;
  });
}
