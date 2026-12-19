import { describe, expect, it } from "bun:test";
import type { PrismaService } from "../../database";
import { prefixedIdsHandlers } from "../../database/prefixed-ids.extension";
import { createFunnelAnalyticsRepository } from "./funnel-analytics.repository";

describe("createFunnelAnalyticsRepository (story 14-3, AC-2)", () => {
  it("injects an fte_ prefixed ID and persists only the event name", async () => {
    const rows: Array<{ id: string; event: string }> = [];
    const prismaService = {
      client: {
        funnelEvent: {
          async create(args: { data: Record<string, unknown> }) {
            return prefixedIdsHandlers.create({
              model: "FunnelEvent",
              args,
              query: async (injectedArgs) => {
                const row = injectedArgs.data as { id: string; event: string };
                rows.push(row);
                return { id: row.id };
              },
            });
          },
        },
      },
    } as unknown as PrismaService;

    const repo = createFunnelAnalyticsRepository({ prismaService });
    await expect(repo.record({ event: "cap_set" })).resolves.toEqual({ status: "recorded" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toMatch(/^fte_[0-9A-Za-z]{21}$/);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(["event", "id"]);
    expect(rows[0]?.event).toBe("cap_set");
  });
});
