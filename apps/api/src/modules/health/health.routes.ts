import { Elysia } from "elysia";
import type { ProbeResult } from "../../bootstrap/readiness";
import { rateLimitedResponse } from "../../platform/http/rate-limit";
import type { HealthModuleDeps } from "./health.module";

function publicProbeView(probes: Record<string, ProbeResult>): Record<string, { ok: boolean }> {
  return Object.fromEntries(Object.entries(probes).map(([name, r]) => [name, { ok: r.ok }]));
}

export function healthRoutes(deps: HealthModuleDeps) {
  return new Elysia({ name: "health" })
    .get("/health", ({ request, set }) => {
      if (deps.ipRateLimiter) {
        const decision = deps.ipRateLimiter.checkRequest(request);
        if (!decision.allowed) {
          set.status = 429;
          return rateLimitedResponse(decision);
        }
      }
      return { status: "ok" };
    })
    .get("/ready", async ({ request, set }) => {
      if (deps.ipRateLimiter) {
        const decision = deps.ipRateLimiter.checkRequest(request);
        if (!decision.allowed) {
          set.status = 429;
          return rateLimitedResponse(decision);
        }
      }
      const report = await deps.readiness.check();
      const probes = publicProbeView(report.probes);
      if (!report.ready) {
        set.status = 503;
        return { ready: false, probes };
      }
      return { ready: true, probes };
    });
}
