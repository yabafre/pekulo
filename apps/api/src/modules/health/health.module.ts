import type { Readiness } from "../../bootstrap/readiness";
import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
import { healthRoutes } from "./health.routes";

export interface HealthModuleDeps {
  readiness: Readiness;
  ipRateLimiter?: PublicIpRateLimiter;
}

// ADR-0009 module factory contract: returns `{ router, service? }`.
export function createHealthModule(deps: HealthModuleDeps) {
  return {
    router: healthRoutes(deps),
  };
}
