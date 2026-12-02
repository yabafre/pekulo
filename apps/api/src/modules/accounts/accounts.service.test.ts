// Service unit tests with a stubbed repository. AC coverage:
//   - AC-1 / AC-3 (create + delete happy paths)
//   - AC-2 (delete throws ACCOUNT_REFERENCED_FK when holdings count > 0)
//   - AC-4 (cross-user update / delete throws ACCOUNT_NOT_FOUND)
//   - AC-7 (service layer rejection paths)
//
// The FK-probe + delete atomicity is exercised at the repository test
// (deleteWithFkProbe wraps both in a single $transaction). The service stub
// just returns a discriminated outcome that the service translates to an
// AccountError or a `{ ok: true }` payload.

import { beforeEach, describe, expect, test } from "bun:test";
import type { Account } from "@pekulo/validators";
import { AccountError } from "./accounts.errors";
import type { AccountRepository } from "./accounts.repository";
import { createAccountService } from "./accounts.service";
import { IBAN_HMAC_KEY_FIXTURE } from "../../test/fakes/iban-hmac-key";
import { createAccountKeyBlindIndex } from "./account-key-blind-index";

async function expectRejection(promise: Promise<unknown>): Promise<AccountError> {
  let err: unknown;
  try {
    await promise;
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(AccountError);
  return err as AccountError;
}

const USER_A = "11111111-1111-1111-1111-111111111111";
const TEST_ACCOUNT_KEY_INDEX = createAccountKeyBlindIndex(IBAN_HMAC_KEY_FIXTURE);
const USER_B = "22222222-2222-2222-2222-222222222222";

function stubRepo(seed?: {
  accounts?: Account[];
  holdingCountByAccount?: Record<string, number>;
}): AccountRepository {
  // Hold the seeded arrays by reference so the test can `push` to them and
  // observe the change inside repository methods.
  const accounts: Account[] = seed?.accounts ?? [];
  const countMap = seed?.holdingCountByAccount ?? {};
  let nextId = accounts.length;
  return {
    async create(userId, input) {
      const created: Account = {
        id: `acc_${String(nextId++).padStart(21, "0")}`,
        userId,
        label: input.label,
        type: input.type,
        currency: input.currency,
        cashBalance: input.cashBalance,
        notes: input.notes ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      accounts.push(created);
      return created;
    },
    async update(userId, id, patch) {
      const idx = accounts.findIndex((a) => a.id === id && a.userId === userId);
      if (idx < 0) return null;
      const row = accounts[idx]!;
      const updated: Account = {
        ...row,
        label: patch.label ?? row.label,
        type: patch.type ?? row.type,
        currency: patch.currency ?? row.currency,
        cashBalance: patch.cashBalance ?? row.cashBalance,
        notes: patch.notes !== undefined ? patch.notes : row.notes,
        updatedAt: new Date(),
      };
      accounts[idx] = updated;
      return updated;
    },
    async delete(userId, id) {
      const before = accounts.length;
      for (let i = accounts.length - 1; i >= 0; i--) {
        const a = accounts[i]!;
        if (a.id === id && a.userId === userId) accounts.splice(i, 1);
      }
      return accounts.length < before;
    },
    async deleteWithFkProbe(userId, id) {
      const holdingCount = countMap[id] ?? 0;
      if (holdingCount > 0) {
        return { outcome: "fk-blocked", holdingCount };
      }
      const before = accounts.length;
      for (let i = accounts.length - 1; i >= 0; i--) {
        const a = accounts[i]!;
        if (a.id === id && a.userId === userId) accounts.splice(i, 1);
      }
      if (accounts.length === before) {
        return { outcome: "not-found" };
      }
      return { outcome: "deleted" };
    },
    async listByUser(userId) {
      return accounts.filter((a) => a.userId === userId);
    },
    async findByIdForUser(userId, id) {
      return accounts.find((a) => a.id === id && a.userId === userId) ?? null;
    },
    async countHoldingsReferencing(_userId, accountId) {
      return countMap[accountId] ?? 0;
    },
    async accountExistsForUser(userId, accountId) {
      return accounts.some((a) => a.id === accountId && a.userId === userId);
    },
    async accountsExistForUser(userId, accountIds) {
      return new Set(
        accounts.filter((a) => a.userId === userId && accountIds.includes(a.id)).map((a) => a.id),
      );
    },
    async findAccountIdByLabelForUser(userId, label) {
      const matches = accounts.filter((a) => a.userId === userId && a.label === label);
      if (matches.length === 0) return { id: null, matchCount: 0 };
      if (matches.length > 1) return { id: null, matchCount: matches.length };
      return { id: matches[0]!.id, matchCount: 1 };
    },
    async recordBalanceChange() {
      // Not exercised through stubRepo's in-memory path — the dedicated
      // describe block below uses stubAccountRepository() + spread override
      // instead. Throw loudly if a future test reaches this branch.
      throw new Error("stubRepo.recordBalanceChange not implemented — use stubAccountRepository()");
    },
    async findByProviderKey() {
      throw new Error("stubRepo.findByProviderKey not implemented — use stubAccountRepository()");
    },
    async createAuto() {
      throw new Error("stubRepo.createAuto not implemented — use stubAccountRepository()");
    },
    async rekeyProviderAccount() {
      throw new Error(
        "stubRepo.rekeyProviderAccount not implemented — use stubAccountRepository()",
      );
    },
    async listProviderIds() {
      return [];
    },
  };
}

// Throw-everywhere stub for per-method override via spread. Mirrors
// milestones.service.test.ts's stubMilestonesRepository pattern.
function stubAccountRepository(): AccountRepository {
  const fail = (name: string) => async (): Promise<never> => {
    throw new Error(`stubAccountRepository.${name} not overridden`);
  };
  return {
    create: fail("create") as unknown as AccountRepository["create"],
    update: fail("update") as unknown as AccountRepository["update"],
    delete: fail("delete") as unknown as AccountRepository["delete"],
    deleteWithFkProbe: fail(
      "deleteWithFkProbe",
    ) as unknown as AccountRepository["deleteWithFkProbe"],
    listByUser: fail("listByUser") as unknown as AccountRepository["listByUser"],
    findByIdForUser: fail("findByIdForUser") as unknown as AccountRepository["findByIdForUser"],
    countHoldingsReferencing: fail(
      "countHoldingsReferencing",
    ) as unknown as AccountRepository["countHoldingsReferencing"],
    accountExistsForUser: fail(
      "accountExistsForUser",
    ) as unknown as AccountRepository["accountExistsForUser"],
    accountsExistForUser: fail(
      "accountsExistForUser",
    ) as unknown as AccountRepository["accountsExistForUser"],
    findAccountIdByLabelForUser: fail(
      "findAccountIdByLabelForUser",
    ) as unknown as AccountRepository["findAccountIdByLabelForUser"],
    recordBalanceChange: fail(
      "recordBalanceChange",
    ) as unknown as AccountRepository["recordBalanceChange"],
    findByProviderKey: fail(
      "findByProviderKey",
    ) as unknown as AccountRepository["findByProviderKey"],
    createAuto: fail("createAuto") as unknown as AccountRepository["createAuto"],
    rekeyProviderAccount: fail(
      "rekeyProviderAccount",
    ) as unknown as AccountRepository["rekeyProviderAccount"],
    listProviderIds: fail("listProviderIds") as unknown as AccountRepository["listProviderIds"],
  };
}

describe("accounts.service", () => {
  let accounts: Account[];
  let countMap: Record<string, number>;
  let repo: AccountRepository;
  let service: ReturnType<typeof createAccountService>;

  beforeEach(() => {
    accounts = [];
    countMap = {};
    repo = stubRepo({ accounts, holdingCountByAccount: countMap });
    service = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
  });

  test("create delegates to repo and returns the new row (AC-1)", async () => {
    const account = await service.create(USER_A, {
      label: "Livret A",
      type: "livret",
      currency: "EUR",
      cashBalance: 5000,
      notes: null,
    });
    expect(account.id).toMatch(/^acc_/);
    expect(account.userId).toBe(USER_A);
    expect(account.label).toBe("Livret A");
  });

  test("update throws ACCOUNT_NOT_FOUND on cross-user attempt (AC-4)", async () => {
    accounts.push({
      id: "acc_xxxxxxxxxxxxxxxxxxxxx",
      userId: USER_B,
      label: "B-1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const err = await expectRejection(
      service.update(USER_A, { id: "acc_xxxxxxxxxxxxxxxxxxxxx", label: "stolen" }),
    );
    expect(err.code).toBe("ACCOUNT_NOT_FOUND");
  });

  test("delete throws ACCOUNT_REFERENCED_FK when holdings count > 0 (AC-2)", async () => {
    accounts.push({
      id: "acc_yyyyyyyyyyyyyyyyyyyyy",
      userId: USER_A,
      label: "A-1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    countMap["acc_yyyyyyyyyyyyyyyyyyyyy"] = 2;
    const err = await expectRejection(service.delete(USER_A, { id: "acc_yyyyyyyyyyyyyyyyyyyyy" }));
    expect(err.code).toBe("ACCOUNT_REFERENCED_FK");
    expect(err.message).toMatch(/referenced by 2 holdings/);
    // Row remains.
    expect(accounts).toHaveLength(1);
  });

  test("delete happy path returns { ok: true } when no holdings reference (AC-3)", async () => {
    accounts.push({
      id: "acc_zzzzzzzzzzzzzzzzzzzzz",
      userId: USER_A,
      label: "A-1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const out = await service.delete(USER_A, { id: "acc_zzzzzzzzzzzzzzzzzzzzz" });
    expect(out).toEqual({ ok: true });
    expect(accounts).toHaveLength(0);
  });

  test("delete throws ACCOUNT_NOT_FOUND on cross-user attempt (AC-4)", async () => {
    accounts.push({
      id: "acc_xxxxxxxxxxxxxxxxxxxxx",
      userId: USER_B,
      label: "B-1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    // Holdings count for user-a's namespace stays 0; delete returns false
    // because the row belongs to user-b → service translates to NOT_FOUND.
    const err = await expectRejection(service.delete(USER_A, { id: "acc_xxxxxxxxxxxxxxxxxxxxx" }));
    expect(err.code).toBe("ACCOUNT_NOT_FOUND");
  });

  test("delete singular message for count=1", async () => {
    accounts.push({
      id: "acc_singular0000000000",
      userId: USER_A,
      label: "A-1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    countMap["acc_singular0000000000"] = 1;
    const err = await expectRejection(service.delete(USER_A, { id: "acc_singular0000000000" }));
    expect(err.code).toBe("ACCOUNT_REFERENCED_FK");
    expect(err.message).toMatch(/referenced by 1 holding$/);
  });

  test("list returns only the user's accounts (AC-4)", async () => {
    accounts.push(
      {
        id: "acc_a",
        userId: USER_A,
        label: "A1",
        type: "livret",
        currency: "EUR",
        cashBalance: 0,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: "acc_b",
        userId: USER_B,
        label: "B1",
        type: "livret",
        currency: "EUR",
        cashBalance: 0,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );
    const list = await service.list(USER_A);
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("acc_a");
  });

  // T9 / story 5-1 — cross-aggregate ownership probe for the transactions
  // module. The service delegates to repo.accountExistsForUser, but the
  // boolean shape is part of the public service contract — assert directly
  // so a future refactor that inverts the where clause is caught here, not
  // only via the transactions module's mocked probe seam.
  test("accountExists returns true for owned same-user accounts", async () => {
    accounts.push({
      id: "acc_owned",
      userId: USER_A,
      label: "Owned",
      type: "livret",
      currency: "EUR",
      cashBalance: 100,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(await service.accountExists(USER_A, "acc_owned")).toBe(true);
  });

  test("accountExists returns false for cross-user accounts", async () => {
    accounts.push({
      id: "acc_b",
      userId: USER_B,
      label: "B1",
      type: "livret",
      currency: "EUR",
      cashBalance: 0,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(await service.accountExists(USER_A, "acc_b")).toBe(false);
  });

  test("accountExists returns false for missing accountId", async () => {
    expect(await service.accountExists(USER_A, "acc_missing")).toBe(false);
  });
});

// AC-1 (verbatim from story 2-2-account-balance-history:17):
//   the response Account.cashBalance equals 1500, both writes happen
//   inside a single Prisma $transaction.
// AC-3 (verbatim from story 2-2-account-balance-history:19):
//   the service throws AccountError("ACCOUNT_NOT_FOUND", "account not
//   found") → HTTP 404.
describe("recordBalanceChange", () => {
  test("delegates to repo on 'updated' outcome and returns the Account DTO", async () => {
    const fakeAccount: Account = {
      id: "acc_seed00000000000000000",
      userId: USER_A,
      label: "Livret A",
      type: "livret",
      currency: "EUR",
      cashBalance: 1500,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      recordBalanceChange: async () => ({ outcome: "updated", account: fakeAccount }),
    };
    const service = createAccountService({
      repository: repo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    const result = await service.recordBalanceChange(USER_A, {
      id: "acc_seed00000000000000000",
      valuedOn: new Date("2026-05-01T00:00:00Z"),
      cashBalance: 1500,
    });
    expect(result).toEqual(fakeAccount);
  });

  test("throws AccountError(ACCOUNT_NOT_FOUND) on 'not-found' outcome (AC-3)", async () => {
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      recordBalanceChange: async () => ({ outcome: "not-found" }),
    };
    const service = createAccountService({
      repository: repo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    let caught: unknown = null;
    try {
      await service.recordBalanceChange(USER_A, {
        id: "acc_seed00000000000000001",
        valuedOn: new Date("2026-05-01T00:00:00Z"),
        cashBalance: 1500,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AccountError);
    if (!(caught instanceof AccountError)) throw new Error("type narrowing");
    expect(caught.code).toBe("ACCOUNT_NOT_FOUND");
    expect(caught.message).toBe("account not found");
  });
});

// ─── T22 — findOrCreateAutoFromProvider (story 5-6 + post-review race fix) ────
describe("findOrCreateAutoFromProvider (T22 + post-review race fix)", () => {
  const PROVIDER = "bridge" as const;
  const KEY = "sg-courant-1";
  const BASE_ACCOUNT: Account = {
    id: "acc_existing0000000000",
    userId: USER_A,
    label: "Bridge — SG — Courant",
    type: "banque" as const,
    currency: "EUR",
    cashBalance: 1234,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  test("returns the existing row without writing when nothing drifted (idempotency)", async () => {
    let createAutoCalls = 0;
    let updateCalls = 0;
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async () => BASE_ACCOUNT,
      createAuto: async () => {
        createAutoCalls++;
        throw new Error("createAuto must not be called when findByProviderKey matches");
      },
      update: async () => {
        updateCalls++;
        throw new Error("update must not be called when balance + label are unchanged");
      },
    };
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    // Same balance + same label as the existing row → no drift → no write.
    const r = await svc.findOrCreateAutoFromProvider(USER_A, PROVIDER, KEY, {
      label: "Bridge — SG — Courant",
      type: "banque",
      currency: "EUR",
      cashBalance: 1234,
    });
    expect(r.id).toBe(BASE_ACCOUNT.id);
    expect(createAutoCalls).toBe(0);
    expect(updateCalls).toBe(0);
  });

  // Balance-refresh fix (2026-06-12, audit #1): an existing account whose
  // provider balance moved must be UPDATED (cashBalance no longer frozen at the
  // day-1 value), via `update` — not the audit-logging recordBalanceChange.
  test("updates cashBalance + label of the existing row when the provider snapshot drifted (audit #1)", async () => {
    const patches: Array<{ id: string; patch: { cashBalance?: number; label?: string } }> = [];
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async () => BASE_ACCOUNT, // cashBalance 1234, label "Bridge — SG — Courant"
      recordBalanceChange: async () => {
        throw new Error(
          "recordBalanceChange (audit ledger) must NOT be used for provider snapshots",
        );
      },
      update: async (_userId, id, patch) => {
        patches.push({ id, patch });
        return { ...BASE_ACCOUNT, cashBalance: patch.cashBalance ?? BASE_ACCOUNT.cashBalance };
      },
    };
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const r = await svc.findOrCreateAutoFromProvider(USER_A, PROVIDER, KEY, {
      label: "Bridge — SG — Compte courant", // renamed
      type: "banque",
      currency: "EUR",
      cashBalance: 9999, // moved from 1234
    });
    expect(patches).toHaveLength(1);
    expect(patches[0]?.id).toBe(BASE_ACCOUNT.id);
    expect(patches[0]?.patch.cashBalance).toBe(9999);
    expect(patches[0]?.patch.label).toBe("Bridge — SG — Compte courant");
    expect(r.cashBalance).toBe(9999);
  });

  // Only the balance drifted — the patch must carry cashBalance and NOT label.
  test("patches only the drifted field (balance moved, label unchanged) (audit #1)", async () => {
    const recorded: Array<{ cashBalance?: number; label?: string }> = [];
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async () => BASE_ACCOUNT,
      update: async (_userId, _id, patch) => {
        recorded.push(patch);
        return { ...BASE_ACCOUNT, cashBalance: patch.cashBalance ?? BASE_ACCOUNT.cashBalance };
      },
    };
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    await svc.findOrCreateAutoFromProvider(USER_A, PROVIDER, KEY, {
      label: BASE_ACCOUNT.label, // unchanged
      type: "banque",
      currency: "EUR",
      cashBalance: 4242,
    });
    expect(recorded).toEqual([{ cashBalance: 4242 }]);
  });

  test("creates a new row when findByProviderKey returns null (first call)", async () => {
    const created: Account = { ...BASE_ACCOUNT, id: "acc_new00000000000000000" };
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async () => null,
      createAuto: async () => created,
    };
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const r = await svc.findOrCreateAutoFromProvider(USER_A, PROVIDER, KEY, {
      label: BASE_ACCOUNT.label,
      type: "banque",
      currency: "EUR",
      cashBalance: 1234,
    });
    expect(r.id).toBe(created.id);
  });

  test("recovers from P2002 race via catch + re-read (winner row returned)", async () => {
    // Simulates two concurrent completeConnection calls:
    //   1. findByProviderKey → null on both
    //   2. First createAuto wins, persists acc_winner
    //   3. Second createAuto hits the partial UNIQUE → P2002
    //   4. Service catches, re-reads via findByProviderKey, returns winner
    const winner: Account = { ...BASE_ACCOUNT, id: "acc_winner0000000000000" };
    let firstReadDone = false;
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async () => {
        if (!firstReadDone) {
          firstReadDone = true;
          return null; // race-loser sees no row yet
        }
        return winner; // re-read after P2002 catches the winner
      },
      createAuto: async () => {
        const err = new Error("UNIQUE constraint failed") as Error & { code: string };
        err.code = "P2002";
        throw err;
      },
    };
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const r = await svc.findOrCreateAutoFromProvider(USER_A, PROVIDER, KEY, {
      label: BASE_ACCOUNT.label,
      type: "banque",
      currency: "EUR",
      cashBalance: 1234,
    });
    expect(r.id).toBe(winner.id);
  });
});

// Story 13-2 (ADR-0019 Step 1, NFR-14) — AC-2 / AC-3 / AC-4.
// AC-2 (verbatim from story 13-2:24): Given a Bridge sync returning an
//   account with an IBAN, When findOrCreateAutoFromProvider persists the
//   account, Then provider_account_key stores iban_hmac:<hex> scoped to userId
//   and reconnecting the same bank deduplicates without creating duplicate
//   accounts.
// AC-3 (verbatim from story 13-2:26): Given two different users sharing a
//   joint-account IBAN, When both link the account, Then their
//   provider_account_key HMAC digests differ.
// AC-4 (verbatim from story 13-2:27): Given an account written before this
//   story with provider_account_key = "iban:<raw>", When the next Bridge
//   refresh or reconnect resolves it, Then the same row is returned and
//   rewritten in place to iban_hmac:<hex> (compare-and-swap on the old key) —
//   no duplicate account is created.
describe("provider key blind index (story 13-2)", () => {
  type ProviderRow = Account & { provider: string; providerAccountKey: string };
  const USER_B_13_2 = "22222222-2222-4222-8222-222222222222";
  const RAW_IBAN = "FR7630006000011234567890189";
  const IBAN_KEY = `iban:${RAW_IBAN}`;
  const INPUT = { label: "Bridge — SG — Courant", type: "banque" as const, currency: "EUR" };

  function memoryProviderRepo(seed: ProviderRow[] = []) {
    const rows: ProviderRow[] = seed.map((r) => ({ ...r }));
    let seq = 0;
    const repo: AccountRepository = {
      ...stubAccountRepository(),
      findByProviderKey: async (userId, provider, key) =>
        rows.find(
          (r) => r.userId === userId && r.provider === provider && r.providerAccountKey === key,
        ) ?? null,
      createAuto: async (args) => {
        const duplicate = rows.some(
          (r) =>
            r.userId === args.userId &&
            r.provider === args.provider &&
            r.providerAccountKey === args.providerAccountKey,
        );
        if (duplicate) throw Object.assign(new Error("unique violation"), { code: "P2002" });
        seq += 1;
        const row: ProviderRow = {
          id: `acc_new${seq}`,
          userId: args.userId,
          label: args.label,
          type: args.type,
          currency: args.currency as Account["currency"],
          cashBalance: args.cashBalance,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          provider: args.provider,
          providerAccountKey: args.providerAccountKey,
        };
        rows.push(row);
        return row;
      },
      rekeyProviderAccount: async (userId, id, from, to) => {
        const row = rows.find(
          (r) => r.id === id && r.userId === userId && r.providerAccountKey === from,
        );
        if (!row) return false;
        const duplicate = rows.some(
          (r) =>
            r.id !== id &&
            r.userId === userId &&
            r.provider === row.provider &&
            r.providerAccountKey === to,
        );
        if (duplicate) throw Object.assign(new Error("unique violation"), { code: "P2002" });
        row.providerAccountKey = to;
        return true;
      },
      update: async (userId, id, patch) => {
        const row = rows.find((r) => r.id === id && r.userId === userId);
        if (!row) return null;
        if (patch.cashBalance !== undefined) row.cashBalance = patch.cashBalance;
        if (patch.label !== undefined) row.label = patch.label;
        return row;
      },
    };
    return { repo, rows };
  }

  function legacyRow(userId: string): ProviderRow {
    return {
      id: "acc_legacy0000000000",
      userId,
      label: INPUT.label,
      type: "banque",
      currency: "EUR",
      cashBalance: 10,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      provider: "bridge",
      providerAccountKey: IBAN_KEY,
    };
  }

  test("AC-2: stores iban_hmac:<hex>, never the raw IBAN, and a reconnect re-uses the row", async () => {
    const { repo, rows } = memoryProviderRepo();
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const first = await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, {
      ...INPUT,
      cashBalance: 100,
    });
    // Revoke → reconnect (lesson 2026-06-10): Bridge hands back the same IBAN.
    const again = await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, {
      ...INPUT,
      cashBalance: 120,
    });
    expect(again.id).toBe(first.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.providerAccountKey).toBe(TEST_ACCOUNT_KEY_INDEX.toStoredKey(USER_A, IBAN_KEY));
    expect(rows[0]!.providerAccountKey).toMatch(/^iban_hmac:[0-9a-f]{64}$/);
    expect(rows[0]!.providerAccountKey).not.toContain(RAW_IBAN);
  });

  test("AC-2: a differently-formatted IBAN resolves to the same row", async () => {
    const { repo, rows } = memoryProviderRepo();
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, INPUT);
    await svc.findOrCreateAutoFromProvider(
      USER_A,
      "bridge",
      "iban:fr76 3000 6000 0112 3456 7890 189",
      INPUT,
    );
    expect(rows).toHaveLength(1);
  });

  test("AC-3: two users linking the same joint-account IBAN get different digests", async () => {
    const { repo, rows } = memoryProviderRepo();
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, INPUT);
    await svc.findOrCreateAutoFromProvider(USER_B_13_2, "bridge", IBAN_KEY, INPUT);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.providerAccountKey).not.toBe(rows[1]!.providerAccountKey);
  });

  test("AC-4: findOrCreate re-uses a legacy iban: row and rewrites it in place", async () => {
    const { repo, rows } = memoryProviderRepo([legacyRow(USER_A)]);
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const account = await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, {
      ...INPUT,
      cashBalance: 10,
    });
    expect(account.id).toBe("acc_legacy0000000000");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.providerAccountKey).toBe(TEST_ACCOUNT_KEY_INDEX.toStoredKey(USER_A, IBAN_KEY));
  });

  test("AC-4: findByProviderKey (refresh transaction mapping) also migrates a legacy row", async () => {
    const { repo, rows } = memoryProviderRepo([legacyRow(USER_A)]);
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const found = await svc.findByProviderKey(USER_A, "bridge", IBAN_KEY);
    expect(found?.id).toBe("acc_legacy0000000000");
    expect(rows[0]!.providerAccountKey).toMatch(/^iban_hmac:/);
  });

  test("AC-4: a lost rekey race returns the winner instead of creating a duplicate", async () => {
    const { repo, rows } = memoryProviderRepo([legacyRow(USER_A)]);
    const racingRepo: AccountRepository = {
      ...repo,
      rekeyProviderAccount: async (userId, id, from, to) => {
        // Another resolve rewrote the row between our legacy read and our CAS.
        await repo.rekeyProviderAccount(userId, id, from, to);
        return false;
      },
    };
    const svc = createAccountService({
      repository: racingRepo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    const found = await svc.findByProviderKey(USER_A, "bridge", IBAN_KEY);
    expect(found?.id).toBe("acc_legacy0000000000");
    expect(rows).toHaveLength(1);
  });

  test("card keys (pid:) are stored unchanged", async () => {
    const { repo, rows } = memoryProviderRepo();
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    await svc.findOrCreateAutoFromProvider(USER_A, "bridge", "pid:574:Carte **** 1234", INPUT);
    expect(rows[0]!.providerAccountKey).toBe("pid:574:Carte **** 1234");
  });

  test("AC-2: concurrent P2002 on createAuto re-reads by storedKey (iban_hmac), not raw IBAN", async () => {
    const { repo, rows } = memoryProviderRepo();
    const expectedStoredKey = TEST_ACCOUNT_KEY_INDEX.toStoredKey(USER_A, IBAN_KEY);
    const seenFindKeys: string[] = [];
    const racingRepo: AccountRepository = {
      ...repo,
      findByProviderKey: async (userId, provider, key) => {
        seenFindKeys.push(key);
        return repo.findByProviderKey(userId, provider, key);
      },
      createAuto: async (args) => {
        // Simulate a concurrent winner inserting the blind-indexed row just before us.
        await repo.createAuto(args);
        throw Object.assign(new Error("unique violation"), { code: "P2002" });
      },
    };
    const svc = createAccountService({
      repository: racingRepo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    const winner = await svc.findOrCreateAutoFromProvider(USER_A, "bridge", IBAN_KEY, INPUT);
    expect(winner.id).toBe(rows[0]!.id);
    expect(rows).toHaveLength(1);
    // Initial lookup (storedKey), legacy lookup (raw), then post-P2002 re-read (storedKey).
    expect(seenFindKeys[seenFindKeys.length - 1]).toBe(expectedStoredKey);
  });

  test("AC-4: rekeyProviderAccount P2002 resolves winner by storedKey; non-P2002 propagates", async () => {
    const expectedStoredKey = TEST_ACCOUNT_KEY_INDEX.toStoredKey(USER_A, IBAN_KEY);
    const { repo } = memoryProviderRepo([legacyRow(USER_A)]);
    const p2002Repo: AccountRepository = {
      ...repo,
      rekeyProviderAccount: async (userId, id, from, to) => {
        // Concurrent create owns the blind-indexed twin right before our CAS runs.
        await repo.createAuto({
          userId,
          label: INPUT.label,
          type: INPUT.type,
          currency: INPUT.currency,
          cashBalance: 10,
          provider: "bridge",
          providerAccountKey: to,
          providerId: null,
        });
        return repo.rekeyProviderAccount(userId, id, from, to);
      },
    };
    const svc = createAccountService({
      repository: p2002Repo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    const found = await svc.findByProviderKey(USER_A, "bridge", IBAN_KEY);
    expect(found).not.toBeNull();
    expect(found!.id).not.toBe("acc_legacy0000000000");
    expect(await p2002Repo.findByProviderKey(USER_A, "bridge", expectedStoredKey)).toEqual(found);

    const failingRepo: AccountRepository = {
      ...memoryProviderRepo([legacyRow(USER_A)]).repo,
      rekeyProviderAccount: async () => {
        throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
      },
    };
    const failingSvc = createAccountService({
      repository: failingRepo,
      accountKeyIndex: TEST_ACCOUNT_KEY_INDEX,
    });
    await expect(failingSvc.findByProviderKey(USER_A, "bridge", IBAN_KEY)).rejects.toThrow(
      "connection reset",
    );
  });

  test("AC-4: spaced/lowercase incoming IBAN matches and rekeys a compact legacy row", async () => {
    const { repo, rows } = memoryProviderRepo([legacyRow(USER_A)]);
    const svc = createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX });
    const found = await svc.findOrCreateAutoFromProvider(
      USER_A,
      "bridge",
      "iban:fr76 3000 6000 0112 3456 7890 189",
      { ...INPUT, cashBalance: 10 },
    );
    expect(found.id).toBe("acc_legacy0000000000");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.providerAccountKey).toBe(TEST_ACCOUNT_KEY_INDEX.toStoredKey(USER_A, IBAN_KEY));
  });
});
