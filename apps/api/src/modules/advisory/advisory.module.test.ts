// AC-1, AC-8 (verbatim from story 12-1-advisory-access-gate):
//   AC-1 (deny before compute) — Given a signed-in user who is neither an owner nor
//   the holder of an active advisory_access row, When they call any /rpc/v1/advisory/*
//   procedure, Then the API answers 403 FORBIDDEN within the 100 ms gate budget, the
//   procedure handler never runs, and no advisory data is read or computed.
//   AC-8 (owner operations) — Given an owner configured in the environment, When
//   they call status, list, grant or ban, Then the calls succeed; an active non-owner
//   calling list, grant or ban gets 403; granting or banning an owner returns 400
//   BAD_REQUEST; the owner is implicitly allowed without a record; and granted_by is
//   the owner from the JWT, never a client-supplied value.

import { describe, expect, test } from "bun:test";
import type { PrismaService } from "../../database";
import { createAdvisoryEncryptor } from "./advisory-encryption";
import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../../test/fakes/advisory-key";
import { createAdvisoryModule } from "./advisory.module";

describe("createAdvisoryModule", () => {
  test("wires repository, services and router with owner set", () => {
    const prismaService = {
      client: {
        advisoryAccess: {},
        advisorySession: {},
      },
    } as unknown as PrismaService;

    const mod = createAdvisoryModule({
      prismaService,
      ownerUserIds: new Set(["owner-1"]),
      encryptor: createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE }),
      listAccounts: async () => [],
      listHoldings: async () => [],
      resolveQuote: async () => {
        throw new Error("unused");
      },
      getRates: async () => ({
        base: "EUR",
        date: "2026-10-27",
        rates: { EUR: 1, USD: 1.08, GBP: 0.85, CHF: 0.95 },
      }),
      getTotalEquity: async () => ({ totalEquityEur: 0, perProperty: [] }),
      listProperties: async () => [],
      getCompass: async () => null,
      getMonthly: async (_userId, input) => ({
        source: "derived",
        record: {
          year: input.year,
          monthNum: input.monthNum,
          incomeEur: 0,
          spendingEur: 0,
          transfersEur: 0,
          netChangeEur: 0,
          signedOffAt: null,
        },
      }),
    });

    expect(mod).toHaveProperty("service");
    expect(mod).toHaveProperty("analysis");
    expect(mod).toHaveProperty("llm");
    expect(mod).toHaveProperty("sessionRepository");
    expect(mod).toHaveProperty("router");
    expect(mod.service.isOwner("owner-1")).toBe(true);
    expect(mod.service.isOwner("other")).toBe(false);
  });
});
