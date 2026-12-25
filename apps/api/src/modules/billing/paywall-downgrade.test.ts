// apps/api/src/modules/billing/paywall-downgrade.test.ts
// Story 14-5 (AC-1, AC-2, ADR-0021):
//   - Server-authoritative UPGRADE_REQUIRED (HTTP 403) gates on Free users
//     (3rd milestone, createProperty, Bridge connect/complete/refresh/reconnect,
//      monthly signOff).
//   - Non-destructive downgrade safety: expired former-Plus users retain full
//     read/edit/delete/revoke access to existing milestones (> 2), real-estate
//     properties, monthly records, and bank connections, while automated Bridge
//     sync (6 h refreshAll cron + item.refreshed webhook) pauses cleanly with
//     zero provider calls and without revoking bank consent.

import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import { isORPCErrorJson } from "@orpc/client";
import type { Milestone, PlusEntitlementReader } from "@pekulo/types";
import type { BankConnection, MonthlyRecord, RealEstate } from "@pekulo/validators";
import { extractRequestId, isPekuloError } from "../../common/errors";
import { mapErrorToOrpcResponse } from "../../platform/http/error-mapper";
import { mountOrpc, type PekuloRpcRouter } from "../../platform/http/orpc-mount";
import { createJwtVerifier } from "../../platform/security";
import { createMilestoneService } from "../milestones/milestones.service";
import { createMilestonesRouter } from "../milestones/milestones.routes";
import type { MilestoneRepository } from "../milestones/milestones.repository";
import { createRealestateService } from "../realestate/realestate.service";
import { createRealestateRouter } from "../realestate/realestate.routes";
import type { RealestateRepository } from "../realestate/realestate.repository";
import { createMonthlyService } from "../monthly/monthly.service";
import { createMonthlyRouter } from "../monthly/monthly.routes";
import type { MonthlyRepository } from "../monthly/monthly.repository";
import { createBankAggregatorService } from "../bank-aggregator/bank-aggregator.service";
import { createBankAggregatorRouter } from "../bank-aggregator/bank-aggregator.routes";
import type { BankAggregatorRepository } from "../bank-aggregator/bank-aggregator.repository";
import type { BankProvider } from "../bank-aggregator/bank-provider";
import type { AccountService } from "../accounts/accounts.service";
import type { TransactionsService } from "../transactions/transactions.service";

const SECRET = "paywall-downgrade-integration-secret-32chars";
const ISSUER = "https://paywall.supabase.co/auth/v1";
const AUDIENCE = "authenticated";
const USER_FREE = "11111111-1111-4111-8111-111111111111";
const USER_PLUS = "22222222-2222-4222-8222-222222222222";
const PORT = 15245;

async function signFor(userId: string): Promise<string> {
  return new SignJWT({ email: `${userId}@pekulo.local` })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function makeMilestoneRepo(seed: Milestone[] = []): MilestoneRepository {
  const rows = [...seed];
  let seq = seed.length;
  return {
    async add(userId, input) {
      seq += 1;
      const m: Milestone = {
        id: `mst_${seq}`,
        userId,
        targetCapital: input.targetCapital,
        targetYear: input.targetYear,
        label: input.label ?? null,
        position: 0,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      };
      rows.push(m);
      return m;
    },
    async addEnforcingCap(userId, input, cap) {
      const count = rows.filter((r) => r.userId === userId).length;
      if (count >= cap) return { capExceeded: true };
      return this.add(userId, input);
    },
    async update(userId, id, input) {
      const idx = rows.findIndex((r) => r.id === id && r.userId === userId);
      if (idx === -1) return null;
      rows[idx] = { ...rows[idx]!, ...input, updatedAt: new Date() };
      return rows[idx]!;
    },
    async delete(userId, id) {
      const idx = rows.findIndex((r) => r.id === id && r.userId === userId);
      if (idx === -1) return false;
      rows.splice(idx, 1);
      return true;
    },
    async listByUser(userId) {
      return rows.filter((r) => r.userId === userId);
    },
    async findByIdForUser(userId, id) {
      return rows.find((r) => r.id === id && r.userId === userId) ?? null;
    },
    async countByUser(userId) {
      return rows.filter((r) => r.userId === userId).length;
    },
    async hasAny(userId) {
      return rows.some((r) => r.userId === userId);
    },
  };
}

function makeRealestateRepo(seed: RealEstate[] = []): RealestateRepository {
  const rows = [...seed];
  let seq = seed.length;
  return {
    async createProperty(userId, input) {
      seq += 1;
      const prop: RealEstate = {
        id: `res_${seq}`,
        userId,
        label: input.label,
        propertyType: input.propertyType,
        currentValuation: input.currentValuation,
        lastValuedOn: input.lastValuedOn,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      };
      rows.push(prop);
      return prop;
    },
    async findByIdForUser(userId, id) {
      return rows.find((r) => r.id === id && r.userId === userId) ?? null;
    },
    async listByUser(userId) {
      return rows.filter((r) => r.userId === userId);
    },
    async findMortgageForUser() {
      return null;
    },
    async findRentalForUser() {
      return null;
    },
    async attachMortgage(userId, input) {
      return {
        outcome: "ok",
        mortgage: {
          id: "rem_1",
          realEstateId: input.propertyId,
          userId,
          outstandingPrincipal: input.outstandingPrincipal,
          annualRate: input.annualRate,
          monthlyPayment: input.monthlyPayment,
          termMonths: input.termMonths,
          startDate: input.startDate,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      };
    },
    async updateMortgage() {
      return { outcome: "not-found" };
    },
    async detachMortgage() {
      return { ok: true };
    },
    async attachRental() {
      return { outcome: "duplicate" };
    },
    async updateRental() {
      return { outcome: "not-found" };
    },
    async detachRental() {
      return { ok: true };
    },
    async recordValuation(userId, input) {
      const found = rows.find((r) => r.id === input.propertyId && r.userId === userId);
      if (!found) return { outcome: "not-found" };
      found.currentValuation = input.amount;
      return { outcome: "ok", property: found };
    },
    async listValuations() {
      return [];
    },
    async deleteProperty(userId, input) {
      const idx = rows.findIndex((r) => r.id === input.id && r.userId === userId);
      if (idx >= 0) rows.splice(idx, 1);
      return { ok: true };
    },
    async findByIdWithChildrenForUser(userId, id) {
      const property = rows.find((r) => r.id === id && r.userId === userId);
      return property ? { property, mortgage: null, rental: null } : null;
    },
    async listWithChildrenForUser(userId) {
      return rows
        .filter((r) => r.userId === userId)
        .map((property) => ({ property, mortgage: null, rental: null }));
    },
  };
}

function makeMonthlyRepo(seed: MonthlyRecord[] = []): MonthlyRepository {
  const rows = [...seed];
  return {
    async findByMonth(_userId, year, monthNum) {
      return rows.find((r) => r.year === year && r.monthNum === monthNum) ?? null;
    },
    async upsertByMonth(_userId, input, opts) {
      const rec: MonthlyRecord = {
        id: `mth_${input.year}_${input.monthNum}`,
        ...input,
        signedOffAt: opts?.signedOffAt ? opts.signedOffAt.toISOString() : null,
        createdAt: new Date("2026-01-01T00:00:00Z").toISOString(),
      };
      const idx = rows.findIndex((r) => r.year === input.year && r.monthNum === input.monthNum);
      if (idx >= 0) rows[idx] = rec;
      else rows.push(rec);
      return rec;
    },
    async setSignedOffAt(_userId, year, monthNum, signedOffAt) {
      const found = rows.find((r) => r.year === year && r.monthNum === monthNum);
      if (!found) throw Object.assign(new Error("not found"), { code: "P2025" });
      found.signedOffAt = signedOffAt ? signedOffAt.toISOString() : null;
      return found;
    },
    async listPersistedInWindow() {
      return rows;
    },
    async listTransactionsForMonth() {
      return [];
    },
    async listTransactionsSince() {
      return [];
    },
  };
}

function makeBankFixtures(seedConnection?: BankConnection) {
  const connections: BankConnection[] = seedConnection ? [seedConnection] : [];
  const providerUsers = new Map<string, string>();
  if (seedConnection) {
    providerUsers.set(seedConnection.userId, "bridge-uuid-1");
  }

  const repository: BankAggregatorRepository = {
    async createConnection(input) {
      const c: BankConnection = {
        id: "bnk_new_1",
        userId: input.userId,
        provider: input.provider,
        providerItemId: input.providerItemId,
        displayName: input.displayName,
        status: "active",
        lastRefreshedAt: null,
        lastSyncedAt: null,
        createdAt: new Date("2026-01-01T00:00:00Z").toISOString(),
      };
      connections.push(c);
      return c;
    },
    async findByIdForUser(userId, id) {
      const connection = connections.find((c) => c.id === id && c.userId === userId);
      return connection ? { connection } : null;
    },
    async findByProviderItemId(userId, _provider, providerItemId) {
      const connection = connections.find(
        (c) => c.userId === userId && c.providerItemId === providerItemId,
      );
      return connection ? { connection } : null;
    },
    async findActiveByProviderId() {
      return false;
    },
    async findOwnersByProviderItemId(_provider, providerItemId) {
      return connections
        .filter((c) => c.providerItemId === providerItemId)
        .map((c) => ({ userId: c.userId, connectionId: c.id }));
    },
    async listByUser(userId) {
      return connections.filter((c) => c.userId === userId);
    },
    async setStatus(userId, id, status) {
      const found = connections.find((c) => c.id === id && c.userId === userId);
      if (found) found.status = status;
    },
    async setLastRefreshedAt() {},
    async setLastSyncedAt() {},
    async setDisplayName(userId, id, displayName) {
      const found = connections.find((c) => c.id === id && c.userId === userId);
      if (!found) return null;
      found.displayName = displayName;
      return { connection: found };
    },
    async findProviderUserUuid(userId) {
      return providerUsers.get(userId) ?? null;
    },
    async persistProviderUserUuid(userId, _provider, uuid) {
      providerUsers.set(userId, uuid);
    },
  };

  const createConnectSession = mock(async () => ({
    connectUrl: "https://connect.bridgeapi.io/session",
    sessionId: "sess_1",
  }));
  const listAccounts = mock(async () => []);
  const listTransactions = mock(async () => ({
    transactions: [],
    latestUpdatedAt: null,
    truncated: false,
    oldestUpdatedAt: null,
  }));
  const revokeItem = mock(async () => {});
  const deleteUser = mock(async () => {});

  const provider: BankProvider = {
    createUser: mock(async () => ({ providerUserUuid: "bridge-uuid-new" })),
    createConnectSession,
    getItem: mock(async () => ({
      providerItemId: "item_999",
      statusCode: 0,
      statusMessage: "",
      authenticationExpiresAt: null,
    })),
    listAccounts,
    listTransactions,
    revokeItem,
    deleteUser,
    getProviderLogo: mock(async () => ({ logoUrl: null })),
  };

  const accountsService = {
    findByProviderKey: mock(async () => null),
    findOrCreateAutoFromProvider: mock(async () => ({ id: "acc_1" })),
    listProviderIds: mock(async () => []),
  } as unknown as AccountService;

  const transactionsService = {
    importFromProvider: mock(async () => ({ persisted: 0, skipped: 0 })),
    listDistinctProviderLabels: mock(async () => []),
  } as unknown as TransactionsService;

  return {
    connections,
    repository,
    provider,
    accountsService,
    transactionsService,
    spies: { createConnectSession, listAccounts, listTransactions, revokeItem },
  };
}

describe("Story 14-5 — Server-side paywall & downgrade safety", () => {
  test("AC-1 & AC-2 (milestones): Free user capped at 2 (3rd -> UPGRADE_REQUIRED); downgraded user with 3 milestones can list/update/delete", async () => {
    const plusUsers = new Set<string>([USER_PLUS]);
    const entitlement: PlusEntitlementReader = {
      hasPlus: async (userId) => plusUsers.has(userId),
    };
    const repo = makeMilestoneRepo();
    const service = createMilestoneService({
      repository: repo,
      compassReader: { read: async () => ({ objectif: 500_000, horizonYears: 20 }) },
      entitlement,
      now: () => new Date("2026-06-01T00:00:00Z"),
    });

    // Free user can add 1st and 2nd milestones freely
    const m1 = await service.add(USER_FREE, { targetCapital: 100_000, targetYear: 2028 });
    const m2 = await service.add(USER_FREE, { targetCapital: 200_000, targetYear: 2030 });
    expect(m1.id).toBeTruthy();
    expect(m2.id).toBeTruthy();

    // 3rd milestone for Free user -> UPGRADE_REQUIRED
    try {
      await service.add(USER_FREE, { targetCapital: 300_000, targetYear: 2032 });
      expect.unreachable("should have thrown UPGRADE_REQUIRED");
    } catch (err) {
      expect(isPekuloError(err)).toBe(true);
      if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
    }

    // Plus user can add 3rd milestone, then downgrades to Free
    await service.add(USER_PLUS, { targetCapital: 100_000, targetYear: 2028 });
    await service.add(USER_PLUS, { targetCapital: 200_000, targetYear: 2030 });
    const m3 = await service.add(USER_PLUS, { targetCapital: 300_000, targetYear: 2032 });
    plusUsers.delete(USER_PLUS);

    // Downgraded user cannot add a 4th milestone
    try {
      await service.add(USER_PLUS, { targetCapital: 400_000, targetYear: 2034 });
      expect.unreachable("should have thrown UPGRADE_REQUIRED after downgrade");
    } catch (err) {
      expect(isPekuloError(err)).toBe(true);
      if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
    }

    // Downgraded user retains full read, edit, and delete access on all 3 existing milestones
    expect((await service.list(USER_PLUS)).length).toBe(3);
    const updated = await service.update(USER_PLUS, { id: m3.id, targetCapital: 320_000 });
    expect(updated.targetCapital).toBe(320_000);
    await expect(service.delete(USER_PLUS, m3.id)).resolves.toEqual({ id: m3.id });
    expect((await service.list(USER_PLUS)).length).toBe(2);
  });

  test("AC-1 & AC-2 (realestate): Free user blocked on createProperty; downgraded user retains read/edit/valuation/mortgage/delete", async () => {
    const plusUsers = new Set<string>([USER_PLUS]);
    const entitlement: PlusEntitlementReader = {
      hasPlus: async (userId) => plusUsers.has(userId),
    };
    const repo = makeRealestateRepo();
    const service = createRealestateService({ repository: repo, entitlement });

    // Free user rejected with UPGRADE_REQUIRED on creation
    try {
      await service.createProperty(USER_FREE, {
        label: "Appartement",
        propertyType: "residence-principale",
        currentValuation: 250_000,
        lastValuedOn: new Date("2026-06-01"),
      });
      expect.unreachable("should have thrown UPGRADE_REQUIRED");
    } catch (err) {
      expect(isPekuloError(err)).toBe(true);
      if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
    }

    // Plus user creates a property, then downgrades
    const created = await service.createProperty(USER_PLUS, {
      label: "Studio",
      propertyType: "locatif",
      currentValuation: 180_000,
      lastValuedOn: new Date("2026-06-01"),
    });
    plusUsers.delete(USER_PLUS);

    // Creation now rejected
    try {
      await service.createProperty(USER_PLUS, {
        label: "Maison",
        propertyType: "autre",
        currentValuation: 300_000,
        lastValuedOn: new Date("2026-06-01"),
      });
      expect.unreachable("should have thrown UPGRADE_REQUIRED");
    } catch (err) {
      expect(isPekuloError(err)).toBe(true);
      if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
    }

    // Existing property stays readable, editable (valuation + mortgage), and deletable
    expect((await service.listProperties(USER_PLUS)).length).toBe(1);
    const valUpdated = await service.recordValuation(USER_PLUS, {
      propertyId: created.id,
      amount: 195_000,
      valuedOn: new Date("2026-07-01"),
    });
    expect(valUpdated.currentValuation).toBe(195_000);
    await expect(
      service.attachMortgage(USER_PLUS, {
        propertyId: created.id,
        outstandingPrincipal: 120_000,
        annualRate: 0.025,
        monthlyPayment: 700,
        termMonths: 240,
        startDate: new Date("2024-01-01"),
      }),
    ).resolves.toBeTruthy();
    await expect(service.deleteProperty(USER_PLUS, { id: created.id })).resolves.toEqual({
      ok: true,
    });
  });

  test("AC-1 & AC-2 (monthly sign-off): Free user rejected on signOff; downgraded user can still read and reopen signed months", async () => {
    const plusUsers = new Set<string>([USER_PLUS]);
    const entitlement: PlusEntitlementReader = {
      hasPlus: async (userId) => plusUsers.has(userId),
    };
    const repo = makeMonthlyRepo();
    const closeDate = new Date("2026-06-30T12:00:00Z");
    const service = createMonthlyService({
      repository: repo,
      entitlement,
      clock: () => closeDate,
    });

    // Free user rejected on signOff
    try {
      await service.signOff(USER_FREE, {
        year: 2026,
        monthNum: 6,
        incomeEur: 4000,
        spendingEur: 2000,
        transfersEur: 500,
        netChangeEur: 2000,
      });
      expect.unreachable("should have thrown UPGRADE_REQUIRED");
    } catch (err) {
      expect(isPekuloError(err)).toBe(true);
      if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
    }

    // Plus user signs off, then downgrades
    const signed = await service.signOff(USER_PLUS, {
      year: 2026,
      monthNum: 6,
      incomeEur: 4000,
      spendingEur: 2000,
      transfersEur: 500,
      netChangeEur: 2000,
    });
    expect(signed.signedOffAt).not.toBeNull();
    plusUsers.delete(USER_PLUS);

    // Downgraded user retains read & reopen access
    const fetched = await service.getMonthly(USER_PLUS, { year: 2026, monthNum: 6 });
    expect(fetched.source).toBe("persisted");
    const reopened = await service.reopen(USER_PLUS, { year: 2026, monthNum: 6 });
    expect(reopened.signedOffAt).toBeNull();
  });

  test("AC-1 & AC-2 (bank-aggregator): Free user rejected on initiate/complete/refresh/reconnect; downgrade pauses refreshAll cron & webhook without revoking consent", async () => {
    const plusUsers = new Set<string>();
    const entitlement: PlusEntitlementReader = {
      hasPlus: async (userId) => plusUsers.has(userId),
    };
    const seedConnection: BankConnection = {
      id: "bnk_existing_1",
      userId: USER_FREE,
      provider: "bridge",
      providerItemId: "item_999",
      displayName: "Boursorama",
      status: "active",
      lastRefreshedAt: null,
      lastSyncedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const { connections, repository, provider, accountsService, transactionsService, spies } =
      makeBankFixtures(seedConnection);

    const service = createBankAggregatorService({
      repository,
      provider,
      transactionsService,
      accountsService,
      entitlement,
      listAllActiveConnections: async () =>
        connections
          .filter((c) => c.status === "active")
          .map((c) => ({ userId: c.userId, connectionId: c.id })),
    });

    // Interactive sync/connect RPCs rejected with UPGRADE_REQUIRED and 0 provider calls
    for (const call of [
      () => service.initiateConnection(USER_FREE, "free@pekulo.local", {}),
      () =>
        service.completeConnection(USER_FREE, "free@pekulo.local", {
          itemId: "item_new",
          userUuid: "bridge-uuid-1",
        }),
      () => service.refreshConnection(USER_FREE, { connectionId: seedConnection.id }),
      () => service.getReconnectUrl(USER_FREE, "free@pekulo.local", seedConnection.id),
    ]) {
      try {
        await call();
        expect.unreachable("should have thrown UPGRADE_REQUIRED");
      } catch (err) {
        expect(isPekuloError(err)).toBe(true);
        if (isPekuloError(err)) expect(err.code).toBe("UPGRADE_REQUIRED");
      }
    }
    expect(spies.createConnectSession).not.toHaveBeenCalled();
    expect(spies.listAccounts).not.toHaveBeenCalled();
    expect(spies.listTransactions).not.toHaveBeenCalled();

    // 6 h refreshAll cron skips downgraded user cleanly — zero provider calls, NOT revoked
    await service.refreshAll();
    expect(spies.listAccounts).not.toHaveBeenCalled();
    expect(spies.listTransactions).not.toHaveBeenCalled();
    expect(connections[0]?.status).toBe("active");

    // Bridge item.refreshed (status_code=0) webhook skips cleanly (no throw -> no inbox retry/DLQ) and NOT revoked
    await expect(
      service.handleWebhookEvent({
        type: "item.refreshed",
        content: { item_id: "item_999", status_code: 0 },
      }),
    ).resolves.toBeUndefined();
    expect(spies.listAccounts).not.toHaveBeenCalled();
    expect(spies.listTransactions).not.toHaveBeenCalled();
    expect(connections[0]?.status).toBe("active");

    // Downgraded user retains list, rename, and revoke access
    expect((await service.listConnections(USER_FREE)).length).toBe(1);
    const renamed = await service.renameConnection(USER_FREE, seedConnection.id, "BoursoBank");
    expect(renamed.displayName).toBe("BoursoBank");
    await expect(service.revokeConnection(USER_FREE, seedConnection.id)).resolves.toEqual({
      ok: true,
    });
    expect(connections[0]?.status).toBe("revoked");
  });
});

describe("Story 14-5 — HTTP oRPC UPGRADE_REQUIRED wire contract (HTTP 403)", () => {
  let app: ReturnType<typeof buildApp>;
  let freeToken = "";

  function buildApp() {
    const entitlement: PlusEntitlementReader = { hasPlus: async () => false };
    const milestoneSeed: Milestone[] = [
      {
        id: "mst_1",
        userId: USER_FREE,
        targetCapital: 100_000,
        targetYear: 2028,
        label: null,
        position: 0,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      },
      {
        id: "mst_2",
        userId: USER_FREE,
        targetCapital: 200_000,
        targetYear: 2030,
        label: null,
        position: 0,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      },
    ];
    const milestonesService = createMilestoneService({
      repository: makeMilestoneRepo(milestoneSeed),
      compassReader: { read: async () => ({ objectif: 500_000, horizonYears: 20 }) },
      entitlement,
      now: () => new Date("2026-06-01T00:00:00Z"),
    });
    const realestateService = createRealestateService({
      repository: makeRealestateRepo(),
      entitlement,
    });
    const monthlyService = createMonthlyService({
      repository: makeMonthlyRepo(),
      entitlement,
      clock: () => new Date("2026-06-30T12:00:00Z"),
    });
    const bankFixtures = makeBankFixtures();
    const bankService = createBankAggregatorService({
      repository: bankFixtures.repository,
      provider: bankFixtures.provider,
      transactionsService: bankFixtures.transactionsService,
      accountsService: bankFixtures.accountsService,
      entitlement,
      listAllActiveConnections: async () => [],
    });

    const orpcRouter = {
      milestones: createMilestonesRouter({ service: milestonesService }),
      realestate: createRealestateRouter({ service: realestateService }),
      monthly: createMonthlyRouter({ service: monthlyService }),
      bankaggregator: createBankAggregatorRouter({ service: bankService }),
    } as unknown as PekuloRpcRouter;

    const jwtVerifier = createJwtVerifier({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    const base = new Elysia().onError(({ error, request, set }) => {
      const requestId = extractRequestId(request) ?? "req-test";
      const mapped = mapErrorToOrpcResponse(error, requestId);
      set.status = mapped.status;
      return mapped.body;
    });
    return mountOrpc(base, { orpcRouter, jwtVerifier });
  }

  beforeAll(async () => {
    app = buildApp();
    app.listen(PORT);
    freeToken = await signFor(USER_FREE);
  });

  afterAll(() => {
    app.stop();
  });

  async function callRpc(path: string, json: unknown) {
    const res = await fetch(`http://localhost:${PORT}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${freeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ json }),
    });
    const body = (await res.json()) as { json?: unknown };
    return { status: res.status, body };
  }

  test("Free user receives canonical oRPC HTTP 403 UPGRADE_REQUIRED across milestones, realestate, bankaggregator, and monthly", async () => {
    const cases: Array<[string, unknown]> = [
      ["/rpc/v1/milestones/add", { targetCapital: 300_000, targetYear: 2032 }],
      [
        "/rpc/v1/realestate/createProperty",
        {
          label: "Appartement",
          propertyType: "residence-principale",
          currentValuation: 250_000,
          lastValuedOn: "2026-06-01T00:00:00.000Z",
        },
      ],
      ["/rpc/v1/bankaggregator/initiateConnection", {}],
      [
        "/rpc/v1/monthly/signOffMonthly",
        {
          year: 2026,
          monthNum: 6,
          incomeEur: 4000,
          spendingEur: 2000,
          transfersEur: 500,
          netChangeEur: 2000,
        },
      ],
    ];

    for (const [path, payload] of cases) {
      const res = await callRpc(path, payload);
      expect(res.status).toBe(403);
      expect(isORPCErrorJson(res.body.json)).toBe(true);
      expect((res.body.json as { code: string }).code).toBe("UPGRADE_REQUIRED");
    }
  });
});
