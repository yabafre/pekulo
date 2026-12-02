// Unit tests for iban-blind-index-lib.ts (story 13-2 AC-4).
// AC-4 refinement (verbatim from story 13-2:28): dormant rows are migrated by
//   the operator command `bun --filter='@pekulo/api' run db:iban-blind-index
//   --apply` (dry run by default). It prints counts only (legacy=, rewrote=,
//   conflicts=) — never an id, user id or IBAN. A legacy row whose
//   blind-indexed twin already exists for the same user is not touched and
//   counted in conflicts (exit 1) for a human to merge.
import { describe, expect, it } from "bun:test";
import { createAccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";
import { IBAN_HMAC_KEY_FIXTURE } from "../src/test/fakes/iban-hmac-key";
import { runIbanBlindIndex, type BlindIndexDbClient } from "./iban-blind-index-lib";

type Row = { id: string; user_id: string; provider: string | null; provider_account_key: string };

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const IBAN_KEY = "iban:FR7630006000011234567890189";
const index = createAccountKeyBlindIndex(IBAN_HMAC_KEY_FIXTURE);

function makeFakeDb(initial: Row[]) {
  const rows = initial.map((r) => ({ ...r }));
  const queries: string[] = [];
  const client: BlindIndexDbClient = {
    async query(sql, params) {
      queries.push(sql);
      if (sql.startsWith("SELECT id")) {
        return {
          rows: rows
            .filter((r) => r.provider_account_key.startsWith("iban:"))
            .map((r) => ({ ...r })) as never[],
        };
      }
      if (sql.startsWith("SELECT 1")) {
        const [userId, provider, key, excludeId] = params as [
          string,
          string | null,
          string,
          string,
        ];
        return {
          rows: rows
            .filter(
              (r) =>
                r.user_id === userId &&
                r.provider === provider &&
                r.provider_account_key === key &&
                r.id !== excludeId,
            )
            .map(() => ({})) as never[],
        };
      }
      if (sql.startsWith("UPDATE")) {
        const [next, id, prev] = params as [string, string, string];
        const target = rows.find((r) => r.id === id && r.provider_account_key === prev);
        if (!target) return { rows: [], rowCount: 0 };
        const duplicate = rows.some(
          (r) =>
            r.id !== id &&
            r.user_id === target.user_id &&
            r.provider !== null &&
            r.provider === target.provider &&
            r.provider_account_key === next,
        );
        if (duplicate) throw Object.assign(new Error("unique violation"), { code: "23505" });
        target.provider_account_key = next;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  };
  return { client, rows, queries };
}

describe("runIbanBlindIndex", () => {
  it("dry run counts legacy rows and writes nothing", async () => {
    const { client, rows, queries } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
      { id: "acc_2", user_id: USER_A, provider: "bridge", provider_account_key: "pid:574:Carte" },
    ]);
    const summary = await runIbanBlindIndex({ client, index, apply: false, log: () => {} });
    expect(summary).toEqual({ exitCode: 0, legacy: 1, conflicts: 0, rewrote: 0 });
    expect(queries.some((q) => q.startsWith("UPDATE"))).toBe(false);
    expect(rows[0]!.provider_account_key).toBe(IBAN_KEY);
  });

  it("--apply rewrites every legacy row to its per-user blind index", async () => {
    const { client, rows } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
      { id: "acc_2", user_id: USER_B, provider: "bridge", provider_account_key: IBAN_KEY },
    ]);
    const summary = await runIbanBlindIndex({ client, index, apply: true, log: () => {} });
    expect(summary).toEqual({ exitCode: 0, legacy: 2, conflicts: 0, rewrote: 2 });
    expect(rows[0]!.provider_account_key).toBe(index.toStoredKey(USER_A, IBAN_KEY));
    expect(rows[1]!.provider_account_key).toBe(index.toStoredKey(USER_B, IBAN_KEY));
    expect(rows[0]!.provider_account_key).not.toBe(rows[1]!.provider_account_key);
  });

  it("leaves a row whose blind-indexed twin already exists and exits 1", async () => {
    const { client, rows } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
      {
        id: "acc_2",
        user_id: USER_A,
        provider: "bridge",
        provider_account_key: index.toStoredKey(USER_A, IBAN_KEY),
      },
    ]);
    const summary = await runIbanBlindIndex({
      client,
      index,
      apply: true,
      log: () => {},
      error: () => {},
    });
    expect(summary).toEqual({ exitCode: 1, legacy: 1, conflicts: 1, rewrote: 0 });
    expect(rows[0]!.provider_account_key).toBe(IBAN_KEY);
  });

  it("prints count tokens only and never an id, a user id or an IBAN", async () => {
    const lines: string[] = [];
    const { client } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
    ]);
    await runIbanBlindIndex({
      client,
      index,
      apply: true,
      log: (l) => lines.push(l),
      error: (l) => lines.push(l),
    });
    const output = lines.join("\n");
    expect(output).toContain("legacy=1");
    expect(output).toContain("rewrote=1");
    expect(output).toContain("conflicts=0");
    expect(output).not.toContain("acc_1");
    expect(output).not.toContain(USER_A);
    expect(output).not.toContain("FR7630006000011234567890189");
  });

  it("dry run surfaces existing DB twins and intra-batch normalized duplicates without writing", async () => {
    const { client, rows, queries } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
      {
        id: "acc_2",
        user_id: USER_A,
        provider: "bridge",
        provider_account_key: "iban:fr76 3000 6000 0112 3456 7890 189",
      },
      { id: "acc_3", user_id: USER_B, provider: null, provider_account_key: IBAN_KEY },
      {
        id: "acc_4",
        user_id: USER_B,
        provider: null,
        provider_account_key: index.toStoredKey(USER_B, IBAN_KEY),
      },
    ]);
    const summary = await runIbanBlindIndex({
      client,
      index,
      apply: false,
      log: () => {},
      error: () => {},
    });
    expect(summary).toEqual({ exitCode: 1, legacy: 3, conflicts: 2, rewrote: 0 });
    expect(queries.some((q) => q.startsWith("UPDATE"))).toBe(false);
    expect(rows[0]!.provider_account_key).toBe(IBAN_KEY);
  });

  it("treats a concurrent in-place live rekey of the same row as a clean no-op, not a conflict", async () => {
    const { client: baseClient, rows } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
    ]);
    const racingClient: BlindIndexDbClient = {
      async query(sql, params) {
        if (sql.startsWith("SELECT 1")) {
          // Simulate a live Bridge refresh rewriting acc_1 in place after the initial SELECT.
          rows[0]!.provider_account_key = index.toStoredKey(USER_A, IBAN_KEY);
        }
        return baseClient.query(sql, params);
      },
    };
    const summary = await runIbanBlindIndex({
      client: racingClient,
      index,
      apply: true,
      log: () => {},
      error: () => {},
    });
    expect(summary).toEqual({ exitCode: 0, legacy: 1, conflicts: 0, rewrote: 0 });
  });

  it("counts a TOCTOU 23505 unique violation on UPDATE as a conflict and continues the batch", async () => {
    const { client: baseClient, rows } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
      { id: "acc_2", user_id: USER_B, provider: "bridge", provider_account_key: IBAN_KEY },
    ]);
    const racingClient: BlindIndexDbClient = {
      async query(sql, params) {
        if (sql.startsWith("UPDATE") && params?.[1] === "acc_1") {
          // Concurrent insert claimed the blind-indexed key right between SELECT 1 and UPDATE.
          rows.push({
            id: "acc_twin",
            user_id: USER_A,
            provider: "bridge",
            provider_account_key: index.toStoredKey(USER_A, IBAN_KEY),
          });
        }
        return baseClient.query(sql, params);
      },
    };
    const summary = await runIbanBlindIndex({
      client: racingClient,
      index,
      apply: true,
      log: () => {},
      error: () => {},
    });
    expect(summary).toEqual({ exitCode: 1, legacy: 2, conflicts: 1, rewrote: 1 });
    expect(rows.find((r) => r.id === "acc_1")!.provider_account_key).toBe(IBAN_KEY);
    expect(rows.find((r) => r.id === "acc_2")!.provider_account_key).toBe(
      index.toStoredKey(USER_B, IBAN_KEY),
    );
  });

  it("rethrows non-23505 errors from UPDATE", async () => {
    const { client: baseClient } = makeFakeDb([
      { id: "acc_1", user_id: USER_A, provider: "bridge", provider_account_key: IBAN_KEY },
    ]);
    const failingClient: BlindIndexDbClient = {
      async query(sql, params) {
        if (sql.startsWith("UPDATE")) {
          throw Object.assign(new Error("connection terminated"), { code: "57P01" });
        }
        return baseClient.query(sql, params);
      },
    };
    await expect(
      runIbanBlindIndex({ client: failingClient, index, apply: true, log: () => {} }),
    ).rejects.toThrow("connection terminated");
  });
});
