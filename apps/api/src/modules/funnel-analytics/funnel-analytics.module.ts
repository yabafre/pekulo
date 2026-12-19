import type { PrismaService } from "../../database";
import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
import { createFunnelAnalyticsRepository } from "./funnel-analytics.repository";
import { registerFunnelAnalyticsRoutes } from "./funnel-analytics.routes";

interface FunnelAnalyticsModuleDeps {
  prismaService: PrismaService;
  ipRateLimiter?: PublicIpRateLimiter;
}

export function createFunnelAnalyticsModule(deps: FunnelAnalyticsModuleDeps) {
  const repository = createFunnelAnalyticsRepository({ prismaService: deps.prismaService });
  const routes = registerFunnelAnalyticsRoutes({
    repository,
    ipRateLimiter: deps.ipRateLimiter,
  });
  return { repository, routes };
}
