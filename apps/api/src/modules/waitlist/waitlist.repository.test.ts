import { describe, expect, it } from "bun:test";
import type { PrismaService } from "../../database";
import { prefixedIdsHandlers } from "../../database/prefixed-ids.extension";
import { createWaitlistRepository } from "./waitlist.repository";

interface StoredWaitlistRow {
  id: string;
  email: string;
  consentedAt: Date;
  source: string;
}

function createPrefixedInMemoryPrismaService() {
  const rowsByEmail = new Map<string, StoredWaitlistRow>();

  const prismaService = {
    client: {
      waitlistEntry: {
        async findUnique(args: { where: { email: string } }) {
          const existing = rowsByEmail.get(args.where.email);
          return existing ? { id: existing.id } : null;
        },
        async create(args: { data: Record<string, unknown> }) {
          // Exercise the real prefixedIdsHandlers.create extension hook so
          // WaitlistEntry -> "wle_<base62>" ID injection is verified (lesson 2026-06-05).
          return prefixedIdsHandlers.create({
            model: "WaitlistEntry",
            args,
            query: async (injectedArgs) => {
              const row = injectedArgs.data as StoredWaitlistRow;
              if (rowsByEmail.has(row.email)) {
                const err = Object.assign(new Error("Unique constraint failed"), {
                  code: "P2002",
                });
                throw err;
              }
              rowsByEmail.set(row.email, row);
              return { id: row.id };
            },
          });
        },
      },
    },
  } as unknown as PrismaService;

  return { prismaService, rowsByEmail };
}

describe("createWaitlistRepository (story 14-2, AC-3, lesson 2026-06-05)", () => {
  it("injects a wle_ prefixed ID on create and returns already_registered idempotently", async () => {
    const { prismaService, rowsByEmail } = createPrefixedInMemoryPrismaService();
    const repo = createWaitlistRepository({ prismaService });
    const consentedAt = new Date("2026-12-13T16:00:00.000Z");

    const first = await repo.register({
      email: "alex@pekulo.app",
      consentedAt,
      source: "pricing_founder",
    });
    expect(first).toEqual({ status: "created" });

    const stored = rowsByEmail.get("alex@pekulo.app");
    expect(stored).toBeDefined();
    expect(stored?.id).toMatch(/^wle_[0-9A-Za-z]{21}$/);
    expect(stored?.source).toBe("pricing_founder");
    expect(stored?.consentedAt).toEqual(consentedAt);

    const second = await repo.register({
      email: "alex@pekulo.app",
      consentedAt: new Date("2026-12-13T16:05:00.000Z"),
      source: "landing_waitlist",
    });
    expect(second).toEqual({ status: "already_registered" });
    expect(rowsByEmail.size).toBe(1);
  });

  it("handles concurrent P2002 unique-constraint race by returning already_registered", async () => {
    const prismaService = {
      client: {
        waitlistEntry: {
          async findUnique() {
            // Simulate concurrent request before the winner commits
            return null;
          },
          async create() {
            throw Object.assign(new Error("Unique constraint failed on the fields: (`email`)"), {
              code: "P2002",
            });
          },
        },
      },
    } as unknown as PrismaService;

    const repo = createWaitlistRepository({ prismaService });
    const result = await repo.register({
      email: "race@pekulo.app",
      consentedAt: new Date(),
      source: "landing_waitlist",
    });
    expect(result).toEqual({ status: "already_registered" });
  });

  it("rethrows non-P2002 database errors", async () => {
    const prismaService = {
      client: {
        waitlistEntry: {
          async findUnique() {
            return null;
          },
          async create() {
            throw new Error("connection lost");
          },
        },
      },
    } as unknown as PrismaService;

    const repo = createWaitlistRepository({ prismaService });
    await expect(
      repo.register({
        email: "err@pekulo.app",
        consentedAt: new Date(),
        source: "landing_waitlist",
      }),
    ).rejects.toThrow("connection lost");
  });
});
