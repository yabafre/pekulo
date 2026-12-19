import type { FunnelEvent } from "@pekulo/validators";
import type { PrismaService } from "../../database";

export interface FunnelAnalyticsRepository {
  record(input: { event: FunnelEvent }): Promise<{ status: "recorded" }>;
}

export function createFunnelAnalyticsRepository(deps: {
  prismaService: PrismaService;
}): FunnelAnalyticsRepository {
  return {
    async record(input) {
      await deps.prismaService.client.funnelEvent.create({
        // `id` is injected at runtime by the prefixed-ids Prisma extension ("fte_<base62>").
        data: { event: input.event } as unknown as Parameters<
          typeof deps.prismaService.client.funnelEvent.create
        >[0]["data"],
      });
      return { status: "recorded" };
    },
  };
}
