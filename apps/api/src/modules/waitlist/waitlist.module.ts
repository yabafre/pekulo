import type { PrismaService } from "../../database";
import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
import { createWaitlistRepository } from "./waitlist.repository";
import { registerWaitlistRoutes } from "./waitlist.routes";

export interface WaitlistModuleDeps {
  prismaService: PrismaService;
  ipRateLimiter?: PublicIpRateLimiter;
}

export function createWaitlistModule(deps: WaitlistModuleDeps) {
  const repository = createWaitlistRepository({ prismaService: deps.prismaService });
  const routes = registerWaitlistRoutes({
    repository,
    ipRateLimiter: deps.ipRateLimiter,
  });
  return { repository, routes };
}
