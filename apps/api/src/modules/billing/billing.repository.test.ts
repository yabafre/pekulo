import { describe, expect, test } from "bun:test";
import type { PrismaService } from "../../database";
import {
  FOUNDER_ADVISORY_LOCK_KEY,
  FOUNDER_ADVISORY_LOCK_NS,
  createBillingRepository,
} from "./billing.repository";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("createBillingRepository (story 14-4)", () => {
  test("reserveFounderSpot acquires pg_advisory_xact_lock, expires stale rows, and enforces 100-spot cap", async () => {
    const executedSql: string[] = [];
    const executedParams: unknown[][] = [];
    let occupiedCount = 99;

    const fakeTx = {
      $executeRaw: async (strings: TemplateStringsArray, ...params: unknown[]) => {
        executedSql.push(strings.join("?"));
        executedParams.push(params);
        return 1;
      },
      $queryRaw: async () => [{ occupied: occupiedCount }],
      subscriptionGrant: {
        findMany: async ({ where }: { where: { userId: string } }) => {
          expect(where.userId).toBe(USER_A);
          return [];
        },
      },
      founderReservation: {
        findFirst: async ({ where }: { where: { userId: string } }) => {
          expect(where.userId).toBe(USER_A);
          return null;
        },
        create: async ({ data }: { data: Record<string, unknown> }) => ({
          id: "fndr_100",
          stripeSessionId: null,
          ...data,
        }),
      },
    };

    const prismaService = {
      client: {
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakeTx),
      },
    } as unknown as PrismaService;

    const repo = createBillingRepository({ prismaService });
    const now = new Date("2026-12-20T18:00:00.000Z");
    const expiresAt = new Date("2026-12-20T18:30:00.000Z");

    const ok = await repo.reserveFounderSpot({
      userId: USER_A,
      withdrawalWaivedAt: now,
      expiresAt,
      now,
    });
    expect(ok.outcome).toBe("reserved");
    expect(executedSql[0]).toContain("pg_advisory_xact_lock");
    expect(executedParams[0]).toEqual([FOUNDER_ADVISORY_LOCK_NS, FOUNDER_ADVISORY_LOCK_KEY]);
    expect(executedSql[1]).toContain('UPDATE "founder_reservations"');

    // When 100 spots are occupied, 101st fails closed with sold_out
    occupiedCount = 100;
    const full = await repo.reserveFounderSpot({
      userId: USER_A,
      withdrawalWaivedAt: now,
      expiresAt,
      now,
    });
    expect(full.outcome).toBe("sold_out");
  });

  test("sweepExpiredFounderReservations executes bounded expiry UPDATE", async () => {
    let sql = "";
    const prismaService = {
      client: {
        $executeRaw: async (strings: TemplateStringsArray) => {
          sql = strings.join("?");
          return 3;
        },
      },
    } as unknown as PrismaService;

    const repo = createBillingRepository({ prismaService });
    const swept = await repo.sweepExpiredFounderReservations(new Date("2026-12-20T18:00:00.000Z"));
    expect(swept).toBe(3);
    expect(sql).toContain("SET status = 'expired'");
  });
});
