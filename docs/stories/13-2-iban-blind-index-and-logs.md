---
stepsCompleted: [1, 2, 3, 4, 5, 6]
---

# Story: 13-2-iban-blind-index-and-logs — Hash userId in API request logs and replace plaintext IBAN keys with user-scoped HMAC blind indexes

**Epic:** Epic 13 — Pre-sale security, GDPR & financial accuracy hardening
**Status:** done
**Source:** ticket
**Ticket:** #172
**Ticket URL:** https://github.com/yabafre/pekulo/issues/172
**Origin:** cadenz-story
**Branch:** feature/172-13-2-iban-blind-index-and-logs
**Complexity:** M

## User Story

**As a** Pekulo user who links bank accounts, **I want** my raw user ID absent from stdout logs and my IBAN never stored in plaintext in Postgres, **so that** log leaks or logical database dumps cannot expose my banking identity.

## Acceptance Criteria

- **AC-1 (hashed userId in request logs — NFR-25)** — **Given** any authenticated oRPC request, **When** `logRpcRequest` emits a stdout JSON line, **Then** `userId` is a deterministic 16-hex SHA-256 hash and never the raw UUID.
  - Refinement: the hash is applied by the log emitter itself, so success and error lines are both covered and no future call site can forget it. The literal `"anonymous"` (auth failed / no user yet) is emitted unchanged. The bank-sync "unknown account key" warning no longer prints the raw account key (which embeds the IBAN) nor the raw user id: it becomes a JSON line `{"event":"bank_aggregator.unknown_account_key","userIdHash":"<16 hex>","keyKind":"iban"|"pid"|"other","skipped":<n>}`.
- **AC-2 (IBAN blind index + reconnect dedup — FR-60, FR-61, NFR-14)** — **Given** a Bridge sync returning an account with an IBAN, **When** `findOrCreateAutoFromProvider` persists the account, **Then** `provider_account_key` stores `iban_hmac:<hex>` scoped to `userId` and reconnecting the same bank deduplicates without creating duplicate accounts.
  - Refinement: `<hex>` = 64 lowercase hex = `HMAC-SHA256(key = hex-decoded IBAN_HMAC_KEY (32 bytes), message = "${userId}:${normalizedIban}")`, with `normalizedIban = raw.trim().toUpperCase().replace(/\s+/g, "")`. The raw IBAN is never written to `accounts`; it only lives in memory inside the Bridge provider's `accountKey`. `iban:FR76 3000 …` and `iban:fr7630006…` resolve to the same row. A revoke → reconnect of the same bank re-uses the existing accounts (lesson 2026-06-10). A concurrent double-create still resolves to a single row (lesson 2026-05-27). Card keys `pid:{provider_id}:{name}` are stored unchanged (out of scope — lesson 2026-05-28).
- **AC-3 (no cross-user correlation)** — **Given** two different users sharing a joint-account IBAN, **When** both link the account, **Then** their `provider_account_key` HMAC digests differ.
- **AC-4 (legacy migration without duplicates)** — **Given** an account written before this story with `provider_account_key = "iban:<raw>"`, **When** the next Bridge refresh or reconnect resolves it, **Then** the same row is returned and rewritten in place to `iban_hmac:<hex>` (compare-and-swap on the old key) — no duplicate account is created.
  - Refinement: dormant rows are migrated by the operator command `bun --filter='@pekulo/api' run db:iban-blind-index --apply` (dry run by default). It prints counts only (`legacy=`, `rewrote=`, `conflicts=`) — never an id, user id or IBAN. A legacy row whose blind-indexed twin already exists for the same user is **not** touched and counted in `conflicts` (exit 1) for a human to merge. The dual-read stays until story 14-16 and is removed once the dry run reports `legacy=0`.
- **AC-5 (fail-closed key at boot)** — **Given** `IBAN_HMAC_KEY` is missing, empty, not exactly 64 hex characters, or has fewer than 8 distinct hex digits, **When** `apps/api` boots, **Then** it throws `ConfigError` naming `IBAN_HMAC_KEY` in every environment; there is no fallback key.
- **AC-6 (bank-logo tier intact)** — **Given** legacy card accounts keyed `pid:{provider_id}:{name}` with `provider_id IS NULL`, **When** the database migrations are applied, **Then** `provider_id` holds the `{provider_id}` segment (except `unknown`), so the bank-logo tier and its warm-up keep resolving bank logos.
- **AC-7 (verification)** — **Given** the implementation, **When** `bun --filter='@pekulo/api' run test`, `bun --filter='@pekulo/api' run typecheck` and `bun run lint` run from the repo root, **Then** each exits 0.

## Tasks

Every task is TDD: write the test block first, run it RED, write the implementation, run it GREEN, commit. All commands run from the repository root. Commit prefix: `feat(#172): …` / `test(#172): …` / `docs(#172): …`.

- [x] **T1 — Shared strong-hex-key rule + fail-closed `IBAN_HMAC_KEY` at boot** [AC: AC-5]

  **1a. Create** `apps/api/src/config/strong-hex-key.ts`:

  ```ts
  // Story 13-2 (extracted from story 13-1's advisory-encryption-key.ts).
  // Shape + strength rule shared by every 32-byte hex secret validated at boot
  // (ADVISORY_ENCRYPTION_KEY, IBAN_HMAC_KEY), so the boot validator and the
  // factories that consume the keys refuse exactly the same values.
  // Generate a key with `openssl rand -hex 32`.
  export const HEX_KEY_32_PATTERN = /^[0-9a-fA-F]{64}$/;

  // A random 32-byte key shows ~16 distinct hex digits; fewer than 8 means a
  // hand-typed or patterned value ("0000…", "abab…"), never a random one.
  export const HEX_KEY_MIN_DISTINCT_DIGITS = 8;

  export function isStrongHexKey32(value: string): boolean {
    if (!HEX_KEY_32_PATTERN.test(value)) return false;
    return new Set(value.toLowerCase()).size >= HEX_KEY_MIN_DISTINCT_DIGITS;
  }
  ```

  **1b. Replace the whole content of** `apps/api/src/config/advisory-encryption-key.ts` with (keeps the 13-1 export names, so `env.ts` and `advisory-encryption.ts` imports stay untouched):

  ```ts
  // Story 13-1 (ADR-0019 Step 1, NFR-14). Shape + strength rule for
  // ADVISORY_ENCRYPTION_KEY. Story 13-2 moved the rule to ./strong-hex-key so
  // IBAN_HMAC_KEY shares it; these aliases keep the 13-1 import names stable.
  export {
    HEX_KEY_32_PATTERN as ADVISORY_KEY_HEX_PATTERN,
    isStrongHexKey32 as isStrongAdvisoryKeyHex,
  } from "./strong-hex-key";
  ```

  **1c. Create** `apps/api/src/test/fakes/iban-hmac-key.ts` (derived at runtime — no 64-hex literal in the repo, so gitleaks' generic-key rule has nothing to flag):

  ```ts
  // Story 13-2 — deterministic, NON-secret IBAN blind-index keys for tests only.
  // Derived from a public seed instead of committed as a hex literal so the
  // gitleaks generic-api-key rule never sees a high-entropy string.
  import { createHash } from "node:crypto";

  export const IBAN_HMAC_KEY_FIXTURE = createHash("sha256")
    .update("pekulo-test-iban-hmac-key")
    .digest("hex");

  // A second, different key — proves the digest depends on the key.
  export const OTHER_IBAN_HMAC_KEY_FIXTURE = createHash("sha256")
    .update("pekulo-test-iban-hmac-key-other")
    .digest("hex");
  ```

  **1d. Write the RED tests in** `apps/api/src/config/env.test.ts`:
  - Add this import under the existing `ADVISORY_ENCRYPTION_KEY_FIXTURE` import:

    ```ts
    import { IBAN_HMAC_KEY_FIXTURE } from "../test/fakes/iban-hmac-key";
    ```
  - In the `BASE` object, add the line `IBAN_HMAC_KEY: IBAN_HMAC_KEY_FIXTURE,` directly under `ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE,`.
  - Append this block at the end of the file:

    ```ts
    // AC-5 (story 13-2): IBAN_HMAC_KEY is required and strong in every
    // environment — no fallback blind-index key exists.
    describe("loadEnv — IBAN_HMAC_KEY (story 13-2)", () => {
      function ibanKeyErrors(source: Record<string, unknown>): string[] | undefined {
        try {
          loadEnv(source as NodeJS.ProcessEnv);
        } catch (err) {
          if (err instanceof ConfigError) return err.fieldErrors.IBAN_HMAC_KEY;
          throw err;
        }
        throw new Error("expected loadEnv to throw ConfigError");
      }

      test("accepts a strong 64-hex key", () => {
        expect(loadEnv(BASE).IBAN_HMAC_KEY).toBe(IBAN_HMAC_KEY_FIXTURE);
      });

      test("rejects a missing key in production", () => {
        const { IBAN_HMAC_KEY: _, ...rest } = BASE;
        expect(ibanKeyErrors({ ...rest, NODE_ENV: "production" })).toBeDefined();
      });

      test("rejects a missing key in development", () => {
        const { IBAN_HMAC_KEY: _, ...rest } = BASE;
        expect(ibanKeyErrors({ ...rest, NODE_ENV: "development" })).toBeDefined();
      });

      test("rejects an empty key (KEY= in .env)", () => {
        expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: "" })).toBeDefined();
      });

      test("rejects a 63-character hex key", () => {
        expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: IBAN_HMAC_KEY_FIXTURE.slice(1) })).toBeDefined();
      });

      test("rejects a patterned low-entropy key", () => {
        expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: "ab".repeat(32) })).toBeDefined();
      });
    });
    ```

  Run: `cd apps/api && bun test src/config/env.test.ts`
  Expected RED: the 6 new `IBAN_HMAC_KEY` tests fail (`IBAN_HMAC_KEY` is not in the schema yet).

  **1e. Implement in** `apps/api/src/config/env.ts`:
  - Add this import directly under the existing `import { ADVISORY_KEY_HEX_PATTERN, isStrongAdvisoryKeyHex } from "./advisory-encryption-key";` line:

    ```ts
    import { HEX_KEY_32_PATTERN, isStrongHexKey32 } from "./strong-hex-key";
    ```
  - Inside `envSchema`, directly **after** the `ADVISORY_LEGACY_DECRYPTION_KEY: optionalString(z.string().min(1)),` line (the last entry before `});`), add:

    ```ts
      // Story 13-2 (ADR-0019 Step 1, NFR-14). HMAC-SHA-256 key for the IBAN
      // blind index stored in accounts.provider_account_key (`iban_hmac:<hex>`).
      // REQUIRED in every environment — there is no fallback. NEVER rotate it
      // outside a planned re-index: a new key orphans every stored index, so the
      // next Bridge refresh would create duplicate accounts. Exactly 64 hex
      // characters (`openssl rand -hex 32`). Dokploy env only — never apps/web.
      IBAN_HMAC_KEY: z
        .string({ error: "IBAN_HMAC_KEY is required (`openssl rand -hex 32`)" })
        .trim()
        .regex(
          HEX_KEY_32_PATTERN,
          "IBAN_HMAC_KEY must be exactly 64 hex characters (`openssl rand -hex 32`)",
        )
        .refine(isStrongHexKey32, {
          message: "IBAN_HMAC_KEY is too weak: use 32 random bytes (`openssl rand -hex 32`)",
        }),
    ```

  **1f. Keep the other boot test green** — `apps/api/src/platform/observability/otel-sdk.test.ts` builds two full env objects. Add the import `import { IBAN_HMAC_KEY_FIXTURE } from "../../test/fakes/iban-hmac-key";` under its `ADVISORY_ENCRYPTION_KEY_FIXTURE` import, and add `IBAN_HMAC_KEY: IBAN_HMAC_KEY_FIXTURE,` directly under **each** of the two `ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE,` lines.

  Run: `cd apps/api && bun test src/config/env.test.ts src/platform/observability/otel-sdk.test.ts src/modules/advisory/advisory-encryption.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/config/strong-hex-key.ts apps/api/src/config/advisory-encryption-key.ts apps/api/src/config/env.ts apps/api/src/config/env.test.ts apps/api/src/test/fakes/iban-hmac-key.ts apps/api/src/platform/observability/otel-sdk.test.ts && git commit -m "feat(#172): require a strong IBAN_HMAC_KEY at boot"`

- [x] **T2 — Pure IBAN blind-index function** [AC: AC-2, AC-3]

  **2a. Write the RED test** `apps/api/src/modules/accounts/account-key-blind-index.test.ts`:

  ```ts
  // Story 13-2 (ADR-0019 Step 1, NFR-14) — AC-2 / AC-3.
  import { createHmac } from "node:crypto";
  import { describe, expect, test } from "bun:test";
  import {
    IBAN_HMAC_KEY_FIXTURE,
    OTHER_IBAN_HMAC_KEY_FIXTURE,
  } from "../../test/fakes/iban-hmac-key";
  import { createAccountKeyBlindIndex, normalizeIban } from "./account-key-blind-index";

  const USER_A = "11111111-1111-4111-8111-111111111111";
  const USER_B = "22222222-2222-4222-8222-222222222222";
  const IBAN = "FR7630006000011234567890189";

  describe("normalizeIban", () => {
    test("trims, upper-cases and strips every whitespace", () => {
      expect(normalizeIban("  fr76 3000 6000\t0112 3456 7890 189 ")).toBe(IBAN);
    });
  });

  describe("createAccountKeyBlindIndex", () => {
    const index = createAccountKeyBlindIndex(IBAN_HMAC_KEY_FIXTURE);

    test("maps an IBAN key to iban_hmac:<64 lowercase hex> without the raw IBAN", () => {
      const stored = index.toStoredKey(USER_A, `iban:${IBAN}`);
      expect(stored).toMatch(/^iban_hmac:[0-9a-f]{64}$/);
      expect(stored).not.toContain(IBAN);
    });

    test("pins the formula HMAC-SHA256(hex-decoded key, `${userId}:${normalizedIban}`)", () => {
      const expected = createHmac("sha256", Buffer.from(IBAN_HMAC_KEY_FIXTURE, "hex"))
        .update(`${USER_A}:${IBAN}`)
        .digest("hex");
      expect(index.toStoredKey(USER_A, `iban:${IBAN}`)).toBe(`iban_hmac:${expected}`);
    });

    test("is deterministic and normalization-insensitive", () => {
      expect(index.toStoredKey(USER_A, "iban:fr76 3000 6000 0112 3456 7890 189")).toBe(
        index.toStoredKey(USER_A, `iban:${IBAN}`),
      );
    });

    test("AC-3: two users sharing a joint-account IBAN get different digests", () => {
      expect(index.toStoredKey(USER_A, `iban:${IBAN}`)).not.toBe(
        index.toStoredKey(USER_B, `iban:${IBAN}`),
      );
    });

    test("depends on the key", () => {
      const other = createAccountKeyBlindIndex(OTHER_IBAN_HMAC_KEY_FIXTURE);
      expect(other.toStoredKey(USER_A, `iban:${IBAN}`)).not.toBe(
        index.toStoredKey(USER_A, `iban:${IBAN}`),
      );
    });

    test("passes card keys (pid:) and already-indexed keys through unchanged", () => {
      expect(index.toStoredKey(USER_A, "pid:574:Carte **** 1234")).toBe("pid:574:Carte **** 1234");
      const stored = index.toStoredKey(USER_A, `iban:${IBAN}`);
      expect(index.toStoredKey(USER_A, stored)).toBe(stored);
    });

    test("refuses a weak key", () => {
      expect(() => createAccountKeyBlindIndex("ab".repeat(32))).toThrow();
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/accounts/account-key-blind-index.test.ts`
  Expected RED: `Cannot find module './account-key-blind-index'`.

  **2b. Create** `apps/api/src/modules/accounts/account-key-blind-index.ts`:

  ```ts
  // Story 13-2 (ADR-0019 Step 1, NFR-14). User-scoped HMAC-SHA-256 blind index
  // for IBAN-keyed provider accounts. The Bridge provider builds the in-memory
  // key `iban:<raw IBAN>`; this module turns it into the value persisted in
  // accounts.provider_account_key, so the raw IBAN never reaches Postgres and a
  // joint-account IBAN cannot be correlated across users (the userId is part of
  // the HMAC message). Equality lookups still work: same user + same IBAN →
  // same digest. Story 14-16 later swaps the global key for an HKDF subkey of
  // the user's DEK (crypto-shredded with it).
  import { createHmac } from "node:crypto";
  import { isStrongHexKey32 } from "../../config/strong-hex-key";

  export const IBAN_KEY_PREFIX = "iban:";
  export const IBAN_HMAC_KEY_PREFIX = "iban_hmac:";

  export function normalizeIban(raw: string): string {
    return raw.trim().toUpperCase().replace(/\s+/g, "");
  }

  export interface AccountKeyBlindIndex {
    /**
     * Provider key (in memory, e.g. `iban:FR76…`) → the value stored in
     * accounts.provider_account_key. Only `iban:` keys are transformed; card
     * keys (`pid:…`) and already-indexed keys pass through unchanged.
     */
    toStoredKey(userId: string, providerAccountKey: string): string;
  }

  export function createAccountKeyBlindIndex(keyHex: string): AccountKeyBlindIndex {
    if (!isStrongHexKey32(keyHex)) {
      throw new Error("IBAN_HMAC_KEY must be 64 strong hex characters (`openssl rand -hex 32`)");
    }
    const key = Buffer.from(keyHex, "hex");
    return {
      toStoredKey(userId, providerAccountKey) {
        if (!providerAccountKey.startsWith(IBAN_KEY_PREFIX)) return providerAccountKey;
        const iban = normalizeIban(providerAccountKey.slice(IBAN_KEY_PREFIX.length));
        const digest = createHmac("sha256", key).update(`${userId}:${iban}`).digest("hex");
        return `${IBAN_HMAC_KEY_PREFIX}${digest}`;
      },
    };
  }
  ```

  Run: `cd apps/api && bun test src/modules/accounts/account-key-blind-index.test.ts`
  Expected GREEN: `8 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/accounts/account-key-blind-index.ts apps/api/src/modules/accounts/account-key-blind-index.test.ts && git commit -m "feat(#172): add user-scoped IBAN HMAC blind index"`

- [x] **T3 — Repository compare-and-swap rekey** [AC: AC-4]

  **3a. Write the RED test** — append to `apps/api/src/modules/accounts/accounts.repository.test.ts`:

  ```ts
  // Story 13-2 (AC-4) — legacy `iban:` key → `iban_hmac:` rewrite, compare-and-swap.
  describe("rekeyProviderAccount (story 13-2)", () => {
    const REKEY_USER = "11111111-1111-4111-8111-111111111111";

    function repoWithUpdateMany(count: number) {
      const calls: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
      const client = {
        account: {
          updateMany: async (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) => {
            calls.push(args);
            return { count };
          },
        },
      };
      const repo = createAccountRepository({
        client: client as unknown as Parameters<typeof createAccountRepository>[0]["client"],
      });
      return { repo, calls };
    }

    test("rewrites the key scoped by id + userId + the old key", async () => {
      const { repo, calls } = repoWithUpdateMany(1);
      const ok = await repo.rekeyProviderAccount(REKEY_USER, "acc_1", "iban:FR76X", "iban_hmac:abc");
      expect(ok).toBe(true);
      expect(calls[0]!.where).toEqual({
        id: "acc_1",
        userId: REKEY_USER,
        providerAccountKey: "iban:FR76X",
      });
      expect(calls[0]!.data.providerAccountKey).toBe("iban_hmac:abc");
    });

    test("returns false when no row matched (concurrent rekey or cross-user id)", async () => {
      const { repo } = repoWithUpdateMany(0);
      expect(await repo.rekeyProviderAccount(REKEY_USER, "acc_1", "iban:FR76X", "iban_hmac:abc")).toBe(
        false,
      );
    });
  });
  ```

  If `describe` / `test` / `expect` are not already imported from `bun:test` at the top of the file, add them to the existing `bun:test` import.

  Run: `cd apps/api && bun test src/modules/accounts/accounts.repository.test.ts`
  Expected RED: `repo.rekeyProviderAccount is not a function`.

  **3b. Implement in** `apps/api/src/modules/accounts/accounts.repository.ts`:
  - In the `AccountRepository` interface, directly after the `createAuto(args: { … }): Promise<Account>;` member, add:

    ```ts
      /**
       * Story 13-2 (ADR-0019 Step 1) — compare-and-swap rewrite of a legacy
       * `iban:<raw>` provider key to its `iban_hmac:<hex>` blind index. Scoped
       * by { id, userId, providerAccountKey: from } so a concurrent rekey or a
       * cross-user id is a no-op. Returns true when THIS call rewrote the row.
       */
      rekeyProviderAccount(userId: string, id: string, from: string, to: string): Promise<boolean>;
    ```
  - In the object returned by `createAccountRepository`, directly after the `async createAuto({ … }) { … },` method, add:

    ```ts
      async rekeyProviderAccount(userId, id, from, to) {
        const result = await deps.client.account.updateMany({
          where: {
            id,
            userId,
            ...({ providerAccountKey: from } as unknown as Record<string, string>),
          },
          data: {
            ...({ providerAccountKey: to } as unknown as Record<string, string>),
            updatedAt: new Date(),
          },
        });
        return result.count > 0;
      },
    ```

  Run: `cd apps/api && bun test src/modules/accounts/accounts.repository.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/accounts/accounts.repository.ts apps/api/src/modules/accounts/accounts.repository.test.ts && git commit -m "feat(#172): add compare-and-swap provider key rekey to accounts repository"`

- [x] **T4 — Blind-indexed resolution with legacy dual-read in `AccountService`** [AC: AC-2, AC-3, AC-4]

  **4a. Adapt the existing test fixtures in** `apps/api/src/modules/accounts/accounts.service.test.ts` (they must compile once `accountKeyIndex` becomes a required dep):
  - Add these imports at the top:

    ```ts
    import { IBAN_HMAC_KEY_FIXTURE } from "../../test/fakes/iban-hmac-key";
    import { createAccountKeyBlindIndex } from "./account-key-blind-index";
    ```
  - Directly under the `const USER_A = …` line add:

    ```ts
    const TEST_ACCOUNT_KEY_INDEX = createAccountKeyBlindIndex(IBAN_HMAC_KEY_FIXTURE);
    ```
  - Replace every `createAccountService({ repository: repo })` with `createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX })`:

    ```bash
    sed -i '' 's/createAccountService({ repository: repo })/createAccountService({ repository: repo, accountKeyIndex: TEST_ACCOUNT_KEY_INDEX })/g' apps/api/src/modules/accounts/accounts.service.test.ts
    ```
  - In `stubAccountRepository()` (the object built with `fail(...)`), add after the `createAuto: fail("createAuto") …,` line:

    ```ts
        rekeyProviderAccount: fail(
          "rekeyProviderAccount",
        ) as unknown as AccountRepository["rekeyProviderAccount"],
    ```
  - In `stubRepo(...)` (the object with `async findByProviderKey() { throw … }`), add after its `async createAuto() { … },` method:

    ```ts
        async rekeyProviderAccount() {
          throw new Error("stubRepo.rekeyProviderAccount not implemented — use stubAccountRepository()");
        },
    ```

  The existing T22 tests use the non-IBAN key `"sg-courant-1"`, which passes through the index unchanged, so their expectations stay valid.

  **4b. Write the RED tests** — append to the end of `apps/api/src/modules/accounts/accounts.service.test.ts`:

  ```ts
  // Story 13-2 (ADR-0019 Step 1, NFR-14) — AC-2 / AC-3 / AC-4.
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
            currency: args.currency,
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
  });
  ```

  Run: `cd apps/api && bun test src/modules/accounts/accounts.service.test.ts`
  Expected RED: the new `story 13-2` tests fail (the raw `iban:` key is stored as-is, the legacy row is not rewritten).

  **4c. Implement in** `apps/api/src/modules/accounts/accounts.service.ts`:
  - Add this import under `import type { AccountRepository } from "./accounts.repository";`:

    ```ts
    import type { AccountKeyBlindIndex } from "./account-key-blind-index";
    ```
  - Replace the `AccountServiceDeps` interface

    ```ts
    export interface AccountServiceDeps {
      repository: AccountRepository;
    }
    ```
    with

    ```ts
    export interface AccountServiceDeps {
      repository: AccountRepository;
      // Story 13-2 (ADR-0019 Step 1) — IBAN provider keys are persisted as a
      // user-scoped HMAC blind index, never in clear. Required: no fallback.
      accountKeyIndex: AccountKeyBlindIndex;
    }
    ```
    The signature `export function createAccountService(deps: AccountServiceDeps): AccountService {` stays as is.
  - At the top of the factory body (between that signature line and `return {`), add:

    ```ts
      // Story 13-2 (ADR-0019 Step 1, NFR-14). Resolve a provider account by its
      // PERSISTED key. IBAN keys are stored as `iban_hmac:<hex>`; rows written
      // before 13-2 still hold `iban:<raw>` until their first resolve rewrites
      // them in place (dual-read — removed in story 14-16 once
      // `db:iban-blind-index` reports legacy=0). The legacy lookup uses the
      // provider key verbatim: the Bridge client built legacy keys with the
      // exact same `iban:${iban.trim()}` expression.
      async function resolveByProviderKey(
        userId: string,
        provider: string,
        providerAccountKey: string,
      ): Promise<{ account: Account | null; storedKey: string }> {
        const storedKey = deps.accountKeyIndex.toStoredKey(userId, providerAccountKey);
        const current = await deps.repository.findByProviderKey(userId, provider, storedKey);
        if (current || storedKey === providerAccountKey) return { account: current, storedKey };

        const legacy = await deps.repository.findByProviderKey(userId, provider, providerAccountKey);
        if (!legacy) return { account: null, storedKey };

        let rewrote = false;
        try {
          rewrote = await deps.repository.rekeyProviderAccount(
            userId,
            legacy.id,
            providerAccountKey,
            storedKey,
          );
        } catch (err) {
          // A concurrent create already owns the blind-indexed key → read it.
          if ((err as { code?: string } | null)?.code !== "P2002") throw err;
        }
        if (rewrote) return { account: legacy, storedKey };
        // Lost the compare-and-swap to a concurrent resolve: the winner row now
        // carries the blind-indexed key.
        const winner = await deps.repository.findByProviderKey(userId, provider, storedKey);
        return { account: winner, storedKey };
      }
    ```
    `Account` is already imported from `@pekulo/validators` in this file.
  - Replace the whole `async findOrCreateAutoFromProvider(userId, provider, providerAccountKey, input) { … },` method with:

    ```ts
        async findOrCreateAutoFromProvider(userId, provider, providerAccountKey, input) {
          // Story 13-2 — `providerAccountKey` is the in-memory provider key (may
          // embed a raw IBAN); only `storedKey` ever reaches the database.
          const { account: existing, storedKey } = await resolveByProviderKey(
            userId,
            provider,
            providerAccountKey,
          );
          if (existing) {
            // Balance-refresh fix (2026-06-12): the account already exists, but the
            // provider just handed us a FRESH `cashBalance` (and possibly a renamed
            // label / a newly-discovered provider_id). The previous impl returned
            // the stale local row untouched, so `accounts.cashBalance` froze at the
            // day-1 value forever — the refresh path (cron / webhook / reconnect)
            // imported transactions but NEVER updated the running balance. Patch the
            // snapshot fields that drift, leaving user-owned fields (notes) alone.
            // The provider balance is a SNAPSHOT, not a user-driven valuation, so we
            // write it via `update` (no accountBalanceLog audit row — that ledger is
            // reserved for user-recorded `recordBalanceChange` events).
            const patch: {
              cashBalance?: number;
              label?: string;
            } = {};
            if (input.cashBalance !== undefined && input.cashBalance !== existing.cashBalance) {
              patch.cashBalance = input.cashBalance;
            }
            if (input.label !== existing.label) {
              patch.label = input.label;
            }
            if (patch.cashBalance === undefined && patch.label === undefined) {
              return existing;
            }
            const updated = await deps.repository.update(userId, existing.id, patch);
            // `update` returns null only on a cross-user / vanished row, which the
            // find above just proved present; fall back to the existing snapshot
            // rather than throwing on an impossible race.
            return updated ?? existing;
          }
          // Story 5-6 FIX (post-review cadenz-review): the find-then-create
          // sequence is non-atomic — two concurrent completeConnection calls for
          // the same `(userId, provider, providerAccountKey)` both observe null
          // and both call createAuto. The second hits the partial UNIQUE index
          // `accounts_user_provider_key_uq` → P2002. We catch + re-read (by the
          // STORED key — story 13-2), mirroring the race-safe
          // `resolveProviderUserUuid` pattern in the bank-aggregator service. If
          // even the re-read returns null, surface the original error.
          try {
            return await deps.repository.createAuto({
              userId,
              label: input.label,
              type: input.type,
              currency: input.currency,
              cashBalance: input.cashBalance ?? 0,
              provider,
              providerAccountKey: storedKey,
              providerId: input.providerId ?? null,
            });
          } catch (err) {
            const code = (err as { code?: string } | null)?.code;
            if (code === "P2002") {
              const winner = await deps.repository.findByProviderKey(userId, provider, storedKey);
              if (winner) return winner;
            }
            throw err;
          }
        },
    ```
  - Replace the `async findByProviderKey(userId, provider, providerAccountKey) { return deps.repository.findByProviderKey(userId, provider, providerAccountKey); },` method with:

    ```ts
        async findByProviderKey(userId, provider, providerAccountKey) {
          return (await resolveByProviderKey(userId, provider, providerAccountKey)).account;
        },
    ```

  Run: `cd apps/api && bun test src/modules/accounts/accounts.service.test.ts src/modules/accounts/account-key-blind-index.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/accounts/accounts.service.ts apps/api/src/modules/accounts/accounts.service.test.ts && git commit -m "feat(#172): persist IBAN provider keys as user-scoped blind indexes with legacy dual-read"`

- [x] **T5 — Wire the key into the accounts module and runtime** [AC: AC-2, AC-5]

  **5a. Modify** `apps/api/src/modules/accounts/accounts.module.ts` — replace the `createAccountsModule` function with:

  ```ts
  export function createAccountsModule(deps: {
    prismaService: PrismaService;
    // Story 13-2 — env.IBAN_HMAC_KEY (validated fail-closed by config/env.ts).
    ibanHmacKeyHex: string;
  }): AccountsModule {
    const repository = createAccountRepository({ client: deps.prismaService.client });
    const service = createAccountService({
      repository,
      accountKeyIndex: createAccountKeyBlindIndex(deps.ibanHmacKeyHex),
    });
    const router = createAccountsRouter({ service });
    return { service, router };
  }
  ```
  and add the import `import { createAccountKeyBlindIndex } from "./account-key-blind-index";` under `import { createAccountRepository } from "./accounts.repository";`.

  **5b. Modify** `apps/api/src/bootstrap/runtime-dependencies.ts` — replace the line

  ```ts
    const accountsModule = createAccountsModule({ prismaService });
  ```
  with

  ```ts
    const accountsModule = createAccountsModule({
      prismaService,
      ibanHmacKeyHex: input.env.IBAN_HMAC_KEY,
    });
  ```

  **5c. Modify** `apps/api/src/modules/accounts/accounts.module.test.ts` — add `import { IBAN_HMAC_KEY_FIXTURE } from "../../test/fakes/iban-hmac-key";` with the other imports, then:

  ```bash
  sed -i '' 's/createAccountsModule({ prismaService })/createAccountsModule({ prismaService, ibanHmacKeyHex: IBAN_HMAC_KEY_FIXTURE })/g' apps/api/src/modules/accounts/accounts.module.test.ts
  ```

  **5d. Check no other caller was missed:**

  ```bash
  grep -rn "createAccountsModule(\|createAccountService(" apps/api/src apps/api/scripts | grep -v "accountKeyIndex\|ibanHmacKeyHex"
  ```
  Expected: only the two `export function` declaration lines are printed.

  Run: `cd apps/api && bun test src/modules/accounts && bun run typecheck`
  Expected GREEN: `0 fail`; `tsc --noEmit` exits 0 with no output.
  Commit: `git add apps/api/src/modules/accounts/accounts.module.ts apps/api/src/modules/accounts/accounts.module.test.ts apps/api/src/bootstrap/runtime-dependencies.ts && git commit -m "feat(#172): wire IBAN_HMAC_KEY into the accounts module"`

- [x] **T6 — Hash the user id inside `logRpcRequest`** [AC: AC-1]

  **6a. Write the RED test** `apps/api/src/platform/http/request-log.test.ts`:

  ```ts
  // Story 13-2 AC-1 (NFR-25): the oRPC request log never carries a raw user UUID.
  import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
  import { hashUserId } from "../../common/security-primitives/hash-user-id";
  import { ANONYMOUS_USER, logRpcRequest } from "./request-log";

  const RAW_USER = "3f6c1a52-9b1e-4c4e-8f43-1d2b7a9e0c11";

  describe("logRpcRequest (NFR-25, story 13-2)", () => {
    let lines: string[];
    let spy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      lines = [];
      spy = spyOn(console, "log").mockImplementation((line: unknown) => {
        lines.push(String(line));
      });
    });

    afterEach(() => {
      spy.mockRestore();
    });

    test("emits the 16-hex hash of the user id, never the raw UUID", () => {
      logRpcRequest({ requestId: "r1", route: "accounts.list", userId: RAW_USER, durationMs: 3, status: 200 });
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as { userId: string };
      expect(payload.userId).toBe(hashUserId(RAW_USER));
      expect(payload.userId).toMatch(/^[0-9a-f]{16}$/);
      expect(lines[0]).not.toContain(RAW_USER);
    });

    test("hashes error lines too", () => {
      logRpcRequest({
        requestId: "r2",
        route: "accounts.list",
        userId: RAW_USER,
        durationMs: 5,
        status: 500,
        errorCode: "INTERNAL",
      });
      expect(lines[0]).not.toContain(RAW_USER);
      expect((JSON.parse(lines[0]!) as { userId: string }).userId).toBe(hashUserId(RAW_USER));
    });

    test("is deterministic across lines for the same user", () => {
      logRpcRequest({ requestId: "a", route: "x.y", userId: RAW_USER, durationMs: 1, status: 200 });
      logRpcRequest({ requestId: "b", route: "x.y", userId: RAW_USER, durationMs: 1, status: 200 });
      const [first, second] = lines.map((l) => (JSON.parse(l) as { userId: string }).userId);
      expect(first).toBe(second);
    });

    test("keeps the anonymous marker unhashed", () => {
      logRpcRequest({ requestId: "r3", route: "x.y", userId: ANONYMOUS_USER, durationMs: 1, status: 401 });
      expect((JSON.parse(lines[0]!) as { userId: string }).userId).toBe("anonymous");
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/http/request-log.test.ts`
  Expected RED: `ANONYMOUS_USER` is not exported / the raw UUID is emitted.

  **6b. Replace the whole content of** `apps/api/src/platform/http/request-log.ts` with:

  ```ts
  // apps/api/src/platform/http/request-log.ts
  // Structured request-log emitter for the oRPC mount path. One stdout line
  // per request, JSON-encoded for log-aggregator ingestion. 0-7 (OTel three
  // runtimes) will swap console.log for an OTel span without changing this
  // function's signature.
  //
  // Story 13-2 (NFR-25): the user id is hashed HERE — the single emitter — so
  // no call site can leak a raw UUID to stdout (architecture.md § Observability
  // discipline). Callers pass the raw id; the line carries hashUserId(raw).
  import { hashUserId } from "../../common/security-primitives/hash-user-id";

  /** Marker for a request with no resolved user (auth failed / not reached). */
  export const ANONYMOUS_USER = "anonymous";

  export interface RpcLogEntry {
    requestId: string;
    route: string;
    /** RAW user id, or ANONYMOUS_USER. Hashed by logRpcRequest before emission. */
    userId: string;
    durationMs: number;
    status: number;
    // Top-level `errorCode` (flat) — appended only when status >= 400. Flat
    // shape is intentional: log aggregators index single-level fields without
    // dotted-path queries.
    errorCode?: string;
    // Underlying cause class name (low cardinality) for ops debugging — e.g.
    // "JWTExpired", "JWSSignatureVerificationFailed". Only set on failures
    // when the thrown error has a `.cause`. Never set on success paths.
    reasonClass?: string;
  }

  export function logRpcRequest(entry: RpcLogEntry): void {
    const payload: Record<string, unknown> = {
      event: "rpc.request",
      requestId: entry.requestId,
      route: entry.route,
      userId: entry.userId === ANONYMOUS_USER ? ANONYMOUS_USER : hashUserId(entry.userId),
      durationMs: entry.durationMs,
      status: entry.status,
    };
    if (entry.status >= 400 && entry.errorCode) {
      payload.errorCode = entry.errorCode;
    }
    if (entry.status >= 400 && entry.reasonClass) {
      payload.reasonClass = entry.reasonClass;
    }
    console.log(JSON.stringify(payload));
  }
  ```

  **6c. Modify** `apps/api/src/platform/http/orpc-mount.ts`:
  - Replace `import { logRpcRequest } from "./request-log";` with `import { ANONYMOUS_USER, logRpcRequest } from "./request-log";`.
  - Replace

    ```ts
      // For UNAUTHORIZED the user is unknown (auth failed), so log
      // "anonymous". Otherwise prefer the resolved userId; fall back to
      // "anonymous" if the error fired before requireUserContext returned.
      const errorCode = mapped.body.code;
      const userId =
        errorCode === "UNAUTHORIZED" ? "anonymous" : (userContext?.userId ?? "anonymous");
    ```
    with

    ```ts
      // For UNAUTHORIZED the user is unknown (auth failed), so log
      // ANONYMOUS_USER. Otherwise pass the resolved raw userId — logRpcRequest
      // hashes it (NFR-25, story 13-2); fall back to ANONYMOUS_USER if the
      // error fired before requireUserContext returned.
      const errorCode = mapped.body.code;
      const userId =
        errorCode === "UNAUTHORIZED" ? ANONYMOUS_USER : (userContext?.userId ?? ANONYMOUS_USER);
    ```

  Run: `cd apps/api && bun test src/platform/http`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/platform/http/request-log.ts apps/api/src/platform/http/request-log.test.ts apps/api/src/platform/http/orpc-mount.ts && git commit -m "fix(#172): hash userId in oRPC request logs (NFR-25)"`

- [x] **T7 — Scrub the bank-aggregator "unknown account key" warning** [AC: AC-1]

  **7a. Write the RED test** — append to `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts`, and change the top import `import { test, expect } from "bun:test";` to `import { test, expect, spyOn } from "bun:test";` plus add `import { hashUserId } from "../../common/security-primitives/hash-user-id";`:

  ```ts
  // ───── Story 13-2 AC-1 — the skipped-account warning leaks no IBAN / raw user ─
  test("refreshConnection warns about an unknown account key without the raw IBAN or user id (story 13-2)", async () => {
    const RAW_USER = "3f6c1a52-9b1e-4c4e-8f43-1d2b7a9e0c11";
    const { repo, provider, transactionsService, accountsService } = makeStubs();
    repo.findByIdForUser = async () => ({
      connection: {
        id: "bnk_x",
        userId: RAW_USER,
        provider: "bridge",
        providerItemId: "i",
        status: "active",
        displayName: null,
        lastRefreshedAt: "2026-05-01T00:00:00.000Z",
        lastSyncedAt: "2026-05-01T00:00:00.000Z",
        createdAt: new Date().toISOString(),
      },
    });
    provider.listAccounts = async () => [];
    provider.listTransactions = async () => ({
      transactions: [
        {
          providerTransactionId: "tx-orphan",
          providerAccountId: "999",
          accountKey: "iban:FR7630006000011234567890189",
          occurredOn: new Date("2026-05-26"),
          amount: -20,
          label: "Orphan",
          rawCategory: null,
          updatedAt: new Date("2026-05-26T10:00Z"),
        },
      ],
      latestUpdatedAt: new Date("2026-05-26T10:00Z"),
      oldestUpdatedAt: new Date("2026-05-26T10:00Z"),
      truncated: false,
    });
    accountsService.findByProviderKey = (async () => null) as AccountService["findByProviderKey"];
    transactionsService.importFromProvider = async (_u, _p, rows) => ({
      persisted: rows.length,
      skipped: 0,
    });
    repo.setLastRefreshedAt = async () => {};
    const warnings: string[] = [];
    const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
      warnings.push(String(line));
    });
    try {
      const svc = createBankAggregatorService({
        repository: repo,
        provider,
        transactionsService,
        accountsService,
        listAllActiveConnections: async () => [],
      });
      await svc.refreshConnection(RAW_USER, { connectionId: "bnk_x" });
    } finally {
      spy.mockRestore();
    }
    const line = warnings.find((w) => w.includes("bank_aggregator.unknown_account_key"));
    expect(line).toBeDefined();
    expect(line).not.toContain("FR7630006000011234567890189");
    expect(line).not.toContain(RAW_USER);
    expect(JSON.parse(line!)).toEqual({
      event: "bank_aggregator.unknown_account_key",
      userIdHash: hashUserId(RAW_USER),
      keyKind: "iban",
      skipped: 1,
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/bank-aggregator.service.test.ts`
  Expected RED: the new test fails (no `bank_aggregator.unknown_account_key` line; the current warning contains the raw key and user). `makeStubs()` already stubs `findProviderUserUuid` → `"bridge-uuid-1"` and `setLastRefreshedAt`, so the refresh reaches the account mapping.

  **7b. Implement in** `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`:
  - Add the import `import { hashUserId } from "../../common/security-primitives/hash-user-id";` under the `import type { BankAggregatorRepository } from "./bank-aggregator.repository";` line.
  - In `resolveAccountIds`, replace

    ```ts
        console.warn(
          `[bank-aggregator] transaction accountKey=${key} not in local accounts for user=${userId} — skipping ${transactions.filter((t) => t.accountKey === key).length} transaction(s)`,
        );
    ```
    with

    ```ts
        // Story 13-2 (NFR-14, NFR-25): the provider key embeds the raw IBAN and
        // the user id is a raw UUID — neither may reach stdout. Log the key
        // KIND and the hashed user id only.
        console.warn(
          JSON.stringify({
            event: "bank_aggregator.unknown_account_key",
            userIdHash: hashUserId(userId),
            keyKind: key.startsWith("iban:") ? "iban" : key.startsWith("pid:") ? "pid" : "other",
            skipped: transactions.filter((t) => t.accountKey === key).length,
          }),
        );
    ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts && git commit -m "fix(#172): stop logging raw IBAN keys and user ids in bank-aggregator warnings"`

- [x] **T8 — Backfill `accounts.provider_id` from legacy `pid:` keys** [AC: AC-6]

  **Create** `apps/api/prisma/migrations/20261201120000_backfill_accounts_provider_id_from_pid_key/migration.sql`:

  ```sql
  -- Hand-written migration (ADR-0014 + 2026-05-05 lesson — no `prisma migrate dev`
  -- against the Supabase pooler). Apply via
  -- `bun --filter='@pekulo/api' run prisma:migrate:deploy`. Idempotent.
  -- Story 13-2 (ADR-0019 Step 1): copy the Bridge institution id out of legacy
  -- card keys `pid:{provider_id}:{name}` into accounts.provider_id, so the
  -- bank-logo tier and the logo warm-up (listProviderIds) read ONE column
  -- instead of parsing the dedup key. Data-only: no schema, no RLS change.
  UPDATE "accounts"
  SET "provider_id" = split_part("provider_account_key", ':', 2)
  WHERE "provider_id" IS NULL
    AND "provider_account_key" LIKE 'pid:%'
    AND split_part("provider_account_key", ':', 2) NOT IN ('', 'unknown');
  ```

  Run (local Supabase/Postgres up, `DATABASE_URL` set in `.env.local`): `bun --filter='@pekulo/api' run prisma:migrate:deploy`
  Expected: output lists `20261201120000_backfill_accounts_provider_id_from_pid_key` and ends with `All migrations have been successfully applied.`; re-running prints `No pending migrations to apply.`
  Commit: `git add apps/api/prisma/migrations/20261201120000_backfill_accounts_provider_id_from_pid_key/migration.sql && git commit -m "feat(#172): backfill accounts.provider_id from legacy pid keys"`

- [x] **T9 — Operator backfill command `db:iban-blind-index`** [AC: AC-4]

  **9a. Write the RED test** `apps/api/scripts/iban-blind-index-lib.test.ts`:

  ```ts
  // Unit tests for iban-blind-index-lib.ts (story 13-2 AC-4).
  import { describe, expect, it } from "bun:test";
  import { createAccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";
  import { IBAN_HMAC_KEY_FIXTURE } from "../src/test/fakes/iban-hmac-key";
  import { runIbanBlindIndex, type BlindIndexDbClient } from "./iban-blind-index-lib";

  type Row = { id: string; user_id: string; provider: string; provider_account_key: string };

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
          const [userId, provider, key] = params as [string, string, string];
          return {
            rows: rows
              .filter(
                (r) =>
                  r.user_id === userId && r.provider === provider && r.provider_account_key === key,
              )
              .map(() => ({})) as never[],
          };
        }
        if (sql.startsWith("UPDATE")) {
          const [next, id, prev] = params as [string, string, string];
          const target = rows.find((r) => r.id === id && r.provider_account_key === prev);
          if (!target) return { rows: [], rowCount: 0 };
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

    it("never prints an id, a user id or an IBAN", async () => {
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
      expect(output).not.toContain("acc_1");
      expect(output).not.toContain(USER_A);
      expect(output).not.toContain("FR7630006000011234567890189");
    });
  });
  ```

  Run: `cd apps/api && bun test scripts/iban-blind-index-lib.test.ts`
  Expected RED: `Cannot find module './iban-blind-index-lib'`.

  **9b. Create** `apps/api/scripts/iban-blind-index-lib.ts`:

  ```ts
  // iban-blind-index-lib.ts — testable core for the one-shot story 13-2
  // migration of accounts.provider_account_key `iban:<raw>` → `iban_hmac:<hex>`
  // (ADR-0019 Step 1, NFR-14). Row ids, user ids and IBANs are never logged —
  // counts only.
  import type { AccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";

  export interface BlindIndexQueryResult<T = Record<string, unknown>> {
    rows: T[];
    rowCount?: number | null;
  }

  export interface BlindIndexDbClient {
    query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<BlindIndexQueryResult<T>>;
  }

  export interface RunIbanBlindIndexOptions {
    client: BlindIndexDbClient;
    index: AccountKeyBlindIndex;
    apply: boolean;
    log?: (line: string) => void;
    error?: (line: string) => void;
  }

  export interface IbanBlindIndexSummary {
    exitCode: number;
    legacy: number;
    conflicts: number;
    rewrote: number;
  }

  export async function runIbanBlindIndex(
    options: RunIbanBlindIndexOptions,
  ): Promise<IbanBlindIndexSummary> {
    const log = options.log ?? console.log;
    const error = options.error ?? console.error;

    // Cross-user by design (ops migration); raw SQL selects only what the
    // rewrite needs.
    const { rows } = await options.client.query<{
      id: string;
      user_id: string;
      provider: string;
      provider_account_key: string;
    }>(
      `SELECT id, user_id, provider, provider_account_key FROM accounts WHERE provider_account_key LIKE 'iban:%' ORDER BY created_at`,
    );

    log(`[iban-blind-index] legacy=${rows.length} apply=${options.apply}`);
    if (!options.apply || rows.length === 0) {
      return { exitCode: 0, legacy: rows.length, conflicts: 0, rewrote: 0 };
    }

    let rewrote = 0;
    let conflicts = 0;
    for (const row of rows) {
      const next = options.index.toStoredKey(row.user_id, row.provider_account_key);
      // A blind-indexed twin already exists for this user (a duplicate created
      // before the dual-read shipped). Never delete account history here —
      // leave both rows and report them for a manual merge.
      // oxlint-disable-next-line no-await-in-loop -- serial by design: bounded ops migration, one row at a time
      const twin = await options.client.query(
        `SELECT 1 FROM accounts WHERE user_id = $1 AND provider = $2 AND provider_account_key = $3`,
        [row.user_id, row.provider, next],
      );
      if (twin.rows.length > 0) {
        conflicts += 1;
        continue;
      }
      // Compare-and-swap on the old key: a concurrent live resolve that already
      // rewrote the row makes this a no-op.
      // oxlint-disable-next-line no-await-in-loop -- serial by design: bounded ops migration, one row at a time
      const res = await options.client.query(
        `UPDATE accounts SET provider_account_key = $1, updated_at = now() WHERE id = $2 AND provider_account_key = $3`,
        [next, row.id, row.provider_account_key],
      );
      rewrote += res.rowCount ?? 0;
    }

    log(`[iban-blind-index] rewrote=${rewrote} conflicts=${conflicts}`);
    if (conflicts > 0) {
      error(
        `[iban-blind-index] ${conflicts} legacy account(s) already have a blind-indexed twin — merge them manually`,
      );
    }
    return { exitCode: conflicts === 0 ? 0 : 1, legacy: rows.length, conflicts, rewrote };
  }
  ```

  **9c. Create** `apps/api/scripts/iban-blind-index.ts`:

  ```ts
  // iban-blind-index.ts — one-shot migration for story 13-2 (ADR-0019 Step 1).
  //
  // Rewrites every pre-13-2 accounts.provider_account_key `iban:<raw IBAN>` to
  // the user-scoped blind index `iban_hmac:<hex>` computed with IBAN_HMAC_KEY.
  // Live Bridge refreshes already migrate the rows they touch (dual-read in
  // accounts.service.ts); this command covers dormant accounts.
  // Row ids, user ids and IBANs are never printed — counts only.
  //
  // Usage (from the repo root):
  //   bun --filter='@pekulo/api' run db:iban-blind-index            # DRY RUN (default)
  //   bun --filter='@pekulo/api' run db:iban-blind-index --apply    # rewrite rows
  // When the dry run reports `legacy=0`, the dual-read can be removed (story 14-16).
  import { Client } from "pg";
  import { config as dotenvConfig } from "dotenv";
  import { dirname, resolve } from "node:path";
  import { fileURLToPath } from "node:url";
  import { ConfigError, loadEnv } from "../src/config/env";
  import { createAccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";
  import { runIbanBlindIndex } from "./iban-blind-index-lib";

  const HERE = dirname(fileURLToPath(import.meta.url));
  const REPO_ROOT = resolve(HERE, "..", "..", "..");
  for (const filename of [".env.local", ".env"]) {
    const result = dotenvConfig({ path: resolve(REPO_ROOT, filename) });
    if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[iban-blind-index] dotenv failed to load ${filename}: ${result.error.message}`);
    }
  }

  const APPLY = process.argv.includes("--apply");

  async function main(): Promise<number> {
    const env = loadEnv();
    const index = createAccountKeyBlindIndex(env.IBAN_HMAC_KEY);
    const client = new Client({ connectionString: env.DATABASE_URL });
    try {
      await client.connect();
      const summary = await runIbanBlindIndex({ client, index, apply: APPLY });
      return summary.exitCode;
    } finally {
      await client.end().catch(() => {});
    }
  }

  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      if (err instanceof ConfigError) {
        const fields = Object.keys(err.fieldErrors).join(",");
        console.error(`[iban-blind-index] failed: ConfigError (${fields || "invalid env"})`);
      } else {
        console.error(
          `[iban-blind-index] failed: ${err instanceof Error ? err.constructor.name : typeof err}`,
        );
      }
      process.exit(1);
    },
  );
  ```

  **9d. Modify** `apps/api/package.json` — in `"scripts"`, directly after the line `"db:advisory-reencrypt": "bun run scripts/advisory-reencrypt.ts"`, add a comma to that line and the new entry:

  ```json
      "db:iban-blind-index": "bun run scripts/iban-blind-index.ts"
  ```
  (if `db:advisory-reencrypt` is not the last entry, keep the JSON commas valid).

  Run: `cd apps/api && bun test scripts/iban-blind-index-lib.test.ts && bun run typecheck`
  Expected GREEN: `4 pass`, `0 fail`; `tsc --noEmit` exits 0.
  Optional local smoke (DB up): `bun --filter='@pekulo/api' run db:iban-blind-index` → prints `[iban-blind-index] legacy=<n> apply=false`, exit 0.
  Commit: `git add apps/api/scripts/iban-blind-index-lib.ts apps/api/scripts/iban-blind-index-lib.test.ts apps/api/scripts/iban-blind-index.ts apps/api/package.json && git commit -m "feat(#172): add db:iban-blind-index operator migration"`

- [x] **T10 — Env template + CI key** [AC: AC-5, AC-7]

  **10a. Modify** `.env.example` — directly after the line `ADVISORY_LEGACY_DECRYPTION_KEY=` (end of the "Advisory encryption" block), insert:

  ```dotenv

  # ---------- IBAN blind index (story 13-2 — ADR-0019 Step 1) ----------
  # REQUIRED. HMAC-SHA-256 key for the IBAN blind index stored in
  # accounts.provider_account_key (`iban_hmac:<hex>`). Exactly 64 hex chars:
  # generate with `openssl rand -hex 32`. apps/api boots only with a valid key.
  # NEVER rotate it casually: a new key orphans every stored index and the next
  # Bridge refresh would duplicate accounts. Dokploy env only — never apps/web.
  IBAN_HMAC_KEY=
  ```

  **10b. Modify** `.github/workflows/pr.yml` — replace the step

  ```yaml
      - name: Generate throwaway advisory encryption key
        # @pekulo/api refuses to boot without a strong 32-byte hex key. Minted
        # per run so no key-shaped literal lives in the repo.
        run: echo "ADVISORY_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> "$GITHUB_ENV"
  ```
  with

  ```yaml
      - name: Generate throwaway advisory + IBAN blind-index keys
        # @pekulo/api refuses to boot without strong 32-byte hex keys
        # (ADVISORY_ENCRYPTION_KEY — 13-1, IBAN_HMAC_KEY — 13-2). Minted per run
        # so no key-shaped literal lives in the repo.
        run: |
          echo "ADVISORY_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> "$GITHUB_ENV"
          echo "IBAN_HMAC_KEY=$(openssl rand -hex 32)" >> "$GITHUB_ENV"
  ```
  Then run `grep -rn "ADVISORY_ENCRYPTION_KEY" .github` — every other workflow step that mints `ADVISORY_ENCRYPTION_KEY` must also mint `IBAN_HMAC_KEY` the same way.

  **10c. Local dev** — add a value to your own `.env.local` (not committed): `echo "IBAN_HMAC_KEY=$(openssl rand -hex 32)" >> .env.local`.

  Run: `bun run lint`
  Expected: exit 0 (oxlint + oxfmt clean). The workflow YAML itself is validated by the PR's CI `action-validator` step.
  Commit: `git add .env.example .github/workflows/pr.yml && git commit -m "ci(#172): mint a throwaway IBAN_HMAC_KEY and document it in .env.example"`

- [x] **T11 — Doc-debt in the same change (lesson 2026-05-31)** [AC: AC-2, AC-4, AC-5]

  **11a.** `docs/security.md` — directly after the bullet starting `- **Advisory provider posture (story 13-1):**`, add:

  ```markdown
  - **IBAN blind index (story 13-2, ADR-0019 Step 1, NFR-14):** IBANs are never stored in clear. `accounts.provider_account_key` holds `iban_hmac:<hex>` = `HMAC-SHA256(IBAN_HMAC_KEY, "${userId}:${normalizedIban}")` (normalization `trim().toUpperCase().replace(/\s+/g, "")`), so equality dedup still works while a joint-account IBAN cannot be correlated across users. `IBAN_HMAC_KEY` (64 hex, validated fail-closed at boot, no fallback) lives in Dokploy env only and must never be rotated outside a planned re-index. Pre-13-2 `iban:` rows are rewritten in place on their next Bridge refresh (dual-read in `accounts.service.ts`) and dormant rows by `bun --filter='@pekulo/api' run db:iban-blind-index --apply` (counts only, never ids or IBANs). Card keys `pid:{provider_id}:{name}` carry no IBAN and stay as-is. Step 2 (story 14-16) moves the HMAC key to a per-user HKDF subkey of the DEK and removes the dual-read once the dry run reports `legacy=0`.
  - **Request logs (story 13-2, NFR-25):** `logRpcRequest` hashes the user id itself (`hashUserId`, 16-hex SHA-256 prefix) — the oRPC request log and the bank-aggregator warnings never carry a raw UUID or an account key.
  ```
  and replace the bullet

  ```markdown
  - **Recommended future hardening:** field-level encryption of the **IBAN** via the existing Supabase Vault pattern (key separated from the row protects against a logical DB dump). Implementation is a **follow-up story**, not 11-3.
  ```
  with

  ```markdown
  - **IBAN at rest:** done as a keyed blind index in story 13-2 (see "IBAN blind index" above) — the key lives outside Postgres, so a logical dump exposes no IBAN. Per-user crypto-shredding follows in story 14-16.
  ```

  **11b.** `docs/adr/0019-per-user-envelope-encryption-and-crypto-shredding.md` — at the end of the first Step 1 bullet (the one starting `Replace plaintext \`iban:<IBAN>\` values`), append this sentence:

  ```markdown
   _Implemented in story 13-2: the HMAC is applied at the `AccountService` boundary (`modules/accounts/account-key-blind-index.ts`, explicit `userId`, no Prisma interceptor), legacy `iban:` rows migrate via an in-place compare-and-swap on next resolve plus the `db:iban-blind-index` operator command, and `accounts.provider_id` is backfilled from `pid:` keys by migration `20261201120000`._
  ```

  **11c.** `docs/epics-context/epic-13-context.md` — in "Architecture references → Patterns to respect", at the end of the bullet starting `**Application-level data protection, Step 1**`, append: ` 13-2 landed the blind index at the accounts-service boundary (not in the Bridge client, which has no userId) with a legacy dual-read; 14-16 must re-index with the per-user HKDF subkey and drop the dual-read.`

  Run: `bun run lint`
  Expected: exit 0.
  Commit: `git add docs/security.md docs/adr/0019-per-user-envelope-encryption-and-crypto-shredding.md docs/epics-context/epic-13-context.md && git commit -m "docs(#172): document the IBAN blind index and hashed request logs"`

- [x] **T12 — Verification gate + operator hand-off** [AC: AC-7]

  Run, from the repo root, in this order:

  ```bash
  bun --filter='@pekulo/api' run typecheck
  ```
  ```bash
  bun --filter='@pekulo/api' run test
  ```
  ```bash
  bun run lint
  ```
  ```bash
  grep -rn "userId: userContext.userId\|user=\${userId}\|accountKey=\${key}" apps/api/src --include='*.ts' | grep -v "\.test\."
  ```
  Expected: typecheck exits 0 with no output; the api test run ends with `0 fail`; lint exits 0; the grep prints only the `orpc-mount.ts` success-path line (`userId: userContext.userId,` — hashed downstream by `logRpcRequest`) and nothing else.

  Operator hand-off (record in Completion Notes, do NOT do it from the agent):
  1. **Before merging**: add `IBAN_HMAC_KEY` (`openssl rand -hex 32`) to the `apps/api` Dokploy env — without it the API refuses to boot.
  2. After deploy: `bun --filter='@pekulo/api' run prisma:migrate:deploy`, then `bun --filter='@pekulo/api' run db:iban-blind-index` (dry run) and `--apply`; expect `conflicts=0`.

## Dev Notes

- **Architecture:**
  - ADR-0019 Step 1 + control 6: crypto applied **explicitly at the repository/service boundary** with an explicit `userId` — never a Prisma `$extends` interceptor. The HMAC lives in `AccountService` because `bridge-client.ts#bridgeAccountKey` has no `userId`; the provider keeps emitting `iban:<raw>` **in memory only**.
  - `docs/architecture.md` § Observability discipline + NFR-25: raw `user_id` forbidden in any log; `hashUserId` (16-hex SHA-256 prefix) is the only allowed shape.
  - ADR-0013 authorization: every new query carries `where: { userId }` (`rekeyProviderAccount` included) so the `no-prisma-query-without-user-id` lint stays satisfied.
  - ADR-0014: hand-written, idempotent SQL migration; apply with `prisma:migrate:deploy`.
  - Step 1 formats must be migratable, not final: 14-16 will re-index with a per-user HKDF subkey. Keep the `iban_hmac:` prefix and the `AccountKeyBlindIndex` interface so 14-16 swaps only the implementation.
- **Decisions locked at the design gate (2026-12-01):** (1) global `IBAN_HMAC_KEY` as the HMAC key until 14-16; (2) dual-read kept until 14-16, removed when `db:iban-blind-index` reports `legacy=0`; (3) `pid:` card keys untouched; (4) revoke→reconnect regression covered by the AC-2 reconnect test; (5) Dokploy `IBAN_HMAC_KEY` is a manual pre-merge step.
- **Lessons applied:** 2026-05-27 (P2002 catch + re-read kept, now by the stored key); 2026-06-10 (reconnect after revoke re-uses rows — guard in `completeConnection` keys on `providerId`, untouched); 2026-05-28 (`pid:` key fragility, out of scope); 2026-05-31 (doc-debt in T11); 2026-06-01 (typecheck before every commit); 2026-05-19 (fully-qualified `@pekulo/api` commands); `bun --filter=<pkg> test` runs Bun's runner repo-wide — always `bun --filter='@pekulo/api' run test` or `cd apps/api && bun test <path>`.
- **Testing:** `apps/api` uses `bun test`. Unit tests only (in-memory repos / fake pg client); no new integration test — the CAS rekey is covered by the repository unit test and the service race test.
- **Dependencies:** none new (`node:crypto`, `pg`, `dotenv` already in `apps/api`).
- **Commit prefix:** `feat(#172): …` (`fix(#172)` for the log scrubs, `docs(#172)` / `ci(#172)` where noted).

### Existing code at write time (Step 0 — verbatim)

`apps/api/src/platform/http/request-log.ts:23-39`:
```ts
export function logRpcRequest(entry: RpcLogEntry): void {
  const payload: Record<string, unknown> = {
    event: "rpc.request",
    requestId: entry.requestId,
    route: entry.route,
    userId: entry.userId,
    durationMs: entry.durationMs,
    status: entry.status,
  };
  if (entry.status >= 400 && entry.errorCode) {
    payload.errorCode = entry.errorCode;
  }
  if (entry.status >= 400 && entry.reasonClass) {
    payload.reasonClass = entry.reasonClass;
  }
  console.log(JSON.stringify(payload));
}
```

`apps/api/src/platform/http/orpc-mount.ts` (success + error log call sites):
```ts
      logRpcRequest({
        requestId,
        route,
        userId: userContext.userId,
        durationMs,
        status: response.status,
      });
    // (catch block, error path:)
      const errorCode = mapped.body.code;
      const userId =
        errorCode === "UNAUTHORIZED" ? "anonymous" : (userContext?.userId ?? "anonymous");
```

`apps/api/src/common/security-primitives/hash-user-id.ts` (reused, unchanged):
```ts
export const USER_ID_HASH_LENGTH = 16;

export function hashUserId(userId: string): string {
  return createHash("sha256").update(userId).digest("hex").slice(0, USER_ID_HASH_LENGTH);
}
```

`apps/api/src/modules/bank-aggregator/services/bridge-client.ts` (unchanged — source of the in-memory key):
```ts
  function bridgeAccountKey(a: {
    iban?: string | null;
    provider_id?: number | null;
    name: string;
  }): string {
    const iban = a.iban?.trim();
    if (iban) return `iban:${iban}`;
    return `pid:${a.provider_id ?? "unknown"}:${a.name}`;
  }
```

`apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts` (`resolveAccountIds`):
```ts
      const account = await deps.accountsService.findByProviderKey(userId, "bridge", key);
      if (account) {
        map.set(key, account.id);
      } else {
        console.warn(
          `[bank-aggregator] transaction accountKey=${key} not in local accounts for user=${userId} — skipping ${transactions.filter((t) => t.accountKey === key).length} transaction(s)`,
        );
      }
```
The three `deps.accountsService.findOrCreateAutoFromProvider(userId, "bridge", a.accountKey, {…})` call sites (`completeConnection`, `refreshConnectionImpl`) are **unchanged** — they keep passing the in-memory provider key; `AccountService` blind-indexes it.

`apps/api/src/modules/accounts/accounts.service.ts` (`findOrCreateAutoFromProvider` head + `findByProviderKey`):
```ts
    async findOrCreateAutoFromProvider(userId, provider, providerAccountKey, input) {
      const existing = await deps.repository.findByProviderKey(
        userId,
        provider,
        providerAccountKey,
      );
      // (existing-row patch branch, then the createAuto call:)
          providerAccountKey,
          providerId: input.providerId ?? null,
        });
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === "P2002") {
          const winner = await deps.repository.findByProviderKey(
            userId,
            provider,
            providerAccountKey,
          );
          if (winner) return winner;
        }
        throw err;
      }
    },

    async findByProviderKey(userId, provider, providerAccountKey) {
      return deps.repository.findByProviderKey(userId, provider, providerAccountKey);
    },
```
(T4 gives the full replacement method.)

`apps/api/src/modules/accounts/accounts.repository.ts` (`findByProviderKey` — the cast style mirrored by `rekeyProviderAccount`):
```ts
    async findByProviderKey(userId, provider, providerAccountKey) {
      const row = await deps.client.account.findFirst({
        where: {
          userId,
          ...({ provider, providerAccountKey } as unknown as Record<string, string>),
        },
      });
      return row ? rowToAccount(row as unknown as AccountRow) : null;
    },
```

`apps/api/src/modules/accounts/accounts.module.ts`:
```ts
export function createAccountsModule(deps: { prismaService: PrismaService }): AccountsModule {
  const repository = createAccountRepository({ client: deps.prismaService.client });
  const service = createAccountService({ repository });
  const router = createAccountsRouter({ service });
  return { service, router };
}
```

`apps/api/src/config/advisory-encryption-key.ts` (13-1, becomes a re-export in T1):
```ts
export const ADVISORY_KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS = 8;
export function isStrongAdvisoryKeyHex(value: string): boolean {
  if (!ADVISORY_KEY_HEX_PATTERN.test(value)) return false;
  return new Set(value.toLowerCase()).size >= ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS;
}
```

`apps/api/src/modules/logos/logos.service.ts` (unchanged — still parses `pid:` keys as a fallback; `iban_hmac:` returns null exactly like `iban:` did):
```ts
export function providerIdFromAccountKey(accountKey: string | null | undefined): string | null {
  if (!accountKey || !accountKey.startsWith("pid:")) return null;
  const parts = accountKey.split(":");
  const id = parts[1];
  return id && id !== "unknown" ? id : null;
}
```

`apps/api/prisma/schema/accounts.prisma` (unchanged — the unique index keeps working on the stored key):
```prisma
  providerAccountKey String?     @map("provider_account_key")
  providerId         String?     @map("provider_id")
  @@unique([userId, provider, providerAccountKey], map: "accounts_user_provider_key_uq")
```

### File decisions (3-bullet template)

- `apps/api/src/config/strong-hex-key.ts` — **new**. Responsibility: the single "strong 32-byte hex secret" rule. In: nothing. Out: `HEX_KEY_32_PATTERN`, `HEX_KEY_MIN_DISTINCT_DIGITS`, `isStrongHexKey32`.
- `apps/api/src/config/advisory-encryption-key.ts` — **modified**. Responsibility: keep 13-1 import names stable. In: `./strong-hex-key`. Out: `ADVISORY_KEY_HEX_PATTERN`, `isStrongAdvisoryKeyHex` (aliases).
- `apps/api/src/config/env.ts` — **modified**. Responsibility: fail-closed boot validation. In: `./strong-hex-key`. Out: `Env.IBAN_HMAC_KEY: string`.
- `apps/api/src/test/fakes/iban-hmac-key.ts` — **new**. Responsibility: non-secret deterministic test keys. Out: `IBAN_HMAC_KEY_FIXTURE`, `OTHER_IBAN_HMAC_KEY_FIXTURE`.
- `apps/api/src/modules/accounts/account-key-blind-index.ts` — **new**. Responsibility: provider key → stored key (IBAN HMAC). In: `node:crypto`, `strong-hex-key`. Out: `createAccountKeyBlindIndex`, `AccountKeyBlindIndex`, `normalizeIban`, `IBAN_KEY_PREFIX`, `IBAN_HMAC_KEY_PREFIX`.
- `apps/api/src/modules/accounts/accounts.repository.ts` — **modified**. Responsibility: Prisma access for accounts. Adds `rekeyProviderAccount(userId, id, from, to): Promise<boolean>`.
- `apps/api/src/modules/accounts/accounts.service.ts` — **modified**. Responsibility: accounts business rules. Takes `accountKeyIndex`; `findOrCreateAutoFromProvider` / `findByProviderKey` resolve by the stored key with legacy dual-read.
- `apps/api/src/modules/accounts/accounts.module.ts` — **modified**. Responsibility: composition. Takes `ibanHmacKeyHex`, builds the index.
- `apps/api/src/bootstrap/runtime-dependencies.ts` — **modified**. Passes `env.IBAN_HMAC_KEY` to `createAccountsModule`.
- `apps/api/src/platform/http/request-log.ts` — **modified**. Responsibility: the oRPC stdout log line. Hashes `userId`; exports `ANONYMOUS_USER`.
- `apps/api/src/platform/http/orpc-mount.ts` — **modified**. Uses `ANONYMOUS_USER` (behaviour unchanged).
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts` — **modified**. `resolveAccountIds` warning becomes a scrubbed JSON line.
- `apps/api/prisma/migrations/20261201120000_backfill_accounts_provider_id_from_pid_key/migration.sql` — **new**. Data-only backfill of `provider_id`.
- `apps/api/scripts/iban-blind-index-lib.ts` — **new**. Responsibility: testable migration core. In: `BlindIndexDbClient`, `AccountKeyBlindIndex`. Out: `runIbanBlindIndex`, summary.
- `apps/api/scripts/iban-blind-index.ts` — **new**. Responsibility: CLI entry (env, pg client, exit code).
- `apps/api/package.json` — **modified**. Adds `db:iban-blind-index`.
- `.env.example`, `.github/workflows/pr.yml` — **modified**. Document / mint `IBAN_HMAC_KEY`.
- `docs/security.md`, `docs/adr/0019-…md`, `docs/epics-context/epic-13-context.md` — **modified**. Doc-debt.
- Tests: `env.test.ts`, `otel-sdk.test.ts`, `account-key-blind-index.test.ts` (new), `accounts.repository.test.ts`, `accounts.service.test.ts`, `accounts.module.test.ts`, `request-log.test.ts` (new), `bank-aggregator.service.test.ts`, `scripts/iban-blind-index-lib.test.ts` (new).

## File List

- `apps/api/src/config/strong-hex-key.ts` (new)
- `apps/api/src/config/advisory-encryption-key.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/config/env.test.ts`
- `apps/api/src/test/fakes/iban-hmac-key.ts` (new)
- `apps/api/src/platform/observability/otel-sdk.test.ts`
- `apps/api/src/modules/accounts/account-key-blind-index.ts` (new)
- `apps/api/src/modules/accounts/account-key-blind-index.test.ts` (new)
- `apps/api/src/modules/accounts/accounts.repository.ts`
- `apps/api/src/modules/accounts/accounts.repository.test.ts`
- `apps/api/src/modules/accounts/accounts.service.ts`
- `apps/api/src/modules/accounts/accounts.service.test.ts`
- `apps/api/src/modules/accounts/accounts.module.ts`
- `apps/api/src/modules/accounts/accounts.module.test.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/platform/http/request-log.ts`
- `apps/api/src/platform/http/request-log.test.ts` (new)
- `apps/api/src/platform/http/orpc-mount.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-client.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-client.test.ts`
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`
- `apps/api/prisma/migrations/20261201120000_backfill_accounts_provider_id_from_pid_key/migration.sql` (new)
- `apps/api/scripts/iban-blind-index-lib.ts` (new)
- `apps/api/scripts/iban-blind-index-lib.test.ts` (new)
- `apps/api/scripts/iban-blind-index.ts` (new)
- `apps/api/package.json`
- `.env.example`
- `.github/workflows/pr.yml`
- `docs/security.md`
- `docs/adr/0019-per-user-envelope-encryption-and-crypto-shredding.md`
- `docs/epics-context/epic-13-context.md`

## Dev Agent Record

- **Model:** claude-opus-5-5
- **Started:** 2026-12-02T01:45:00Z
- **Completed:** 2026-12-02T02:10:00Z

### Summary

IBAN provider keys are now persisted as user-scoped `iban_hmac:<hex>` blind indexes at the `AccountService` boundary, with an in-place compare-and-swap rekey of legacy `iban:` rows on resolve and a `db:iban-blind-index` operator command for dormant rows. `IBAN_HMAC_KEY` is required and strength-checked at boot, `logRpcRequest` hashes the user id itself, and the bank-aggregator "unknown account key" warning is a scrubbed JSON line. Surprise: `hypothesis.integration.test.ts` asserted the raw user id in the request log and had to follow AC-1.

### Files changed

- `.env.example`
- `.github/workflows/pr.yml`
- `apps/api/package.json`
- `apps/api/prisma/migrations/20261201120000_backfill_accounts_provider_id_from_pid_key/migration.sql`
- `apps/api/scripts/iban-blind-index-lib.test.ts`
- `apps/api/scripts/iban-blind-index-lib.ts`
- `apps/api/scripts/iban-blind-index.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/config/advisory-encryption-key.ts`
- `apps/api/src/config/env.test.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/config/strong-hex-key.ts`
- `apps/api/src/modules/accounts/account-key-blind-index.test.ts`
- `apps/api/src/modules/accounts/account-key-blind-index.ts`
- `apps/api/src/modules/accounts/accounts.module.test.ts`
- `apps/api/src/modules/accounts/accounts.module.ts`
- `apps/api/src/modules/accounts/accounts.repository.test.ts`
- `apps/api/src/modules/accounts/accounts.repository.ts`
- `apps/api/src/modules/accounts/accounts.service.test.ts`
- `apps/api/src/modules/accounts/accounts.service.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`
- `apps/api/src/platform/http/orpc-mount.ts`
- `apps/api/src/platform/http/request-log.test.ts`
- `apps/api/src/platform/http/request-log.ts`
- `apps/api/src/platform/observability/otel-sdk.test.ts`
- `apps/api/src/test/fakes/iban-hmac-key.ts`
- `docs/adr/0019-per-user-envelope-encryption-and-crypto-shredding.md`
- `docs/epics-context/epic-13-context.md`
- `docs/security.md`
- `docs/state.yaml`
- `docs/stories/13-2-iban-blind-index-and-logs.md`

### Deviations

- `advisory-encryption-key.ts` re-exports are written as two single-line `export { … } from` statements instead of one multi-line block: gitleaks' `generic-api-key` rule flagged the multi-line form as a secret (false positive). Fixing the shape was preferred over a `.gitleaks.toml` allowlist entry.
- The `rekeyProviderAccount` stubs planned in T4a landed in the T3 commit so T3 typechecks on its own.
- T4 and T5 share one commit (`b4e00caa`): `accountKeyIndex` is a required dependency, so a T4-only commit would not typecheck.
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts` (not in the story File List) now expects `hashUserId(USER_ID)` in the `rpc.request` line instead of the raw UUID — it encoded exactly the leak AC-1 removes.
- In the service-test in-memory repo, `currency: args.currency` is cast to `Account["currency"]` (the story snippet did not typecheck).
- Step 04 sub-agents skipped: the Dev Notes carried verbatim snapshots of every touched file (re-verified by grep) and no new dependency was introduced.
- T8 / AC-6: no local Postgres; with the user's approval the migration was applied to the Supabase database from `.env` (only pending migration). Before: `to_backfill=0 pid_rows=2 legacy_iban=4`; after: `pid_rows=2 pid_with_provider_id=2 pid_missing_provider_id=0`; re-run printed `No pending migrations to apply.` The UPDATE matched 0 rows on this database (both card rows already carried `provider_id`).
- `db:iban-blind-index` was NOT run: it must use the same `IBAN_HMAC_KEY` as the deployed API, which only exists in Dokploy. 4 legacy `iban:` rows remain for the operator hand-off.

### Test output

```
bun --filter='@pekulo/api' run typecheck   → Exited with code 0
bun --filter='@pekulo/api' run test        → 1198 pass, 0 fail, 3311 expect() calls, 139 files, Exited with code 0
bun run lint                               → Found 3 warnings and 0 errors (pre-existing warnings, exit 0)
grep guard (T12)                           → only apps/api/src/platform/http/orpc-mount.ts:74 `userId: userContext.userId,` (hashed by logRpcRequest)
prisma:migrate:deploy                      → 20261201120000_backfill_accounts_provider_id_from_pid_key applied; re-run: No pending migrations to apply.
```

**Operator hand-off (T12 — not done by the agent):**

1. **Before merging:** add `IBAN_HMAC_KEY` (`openssl rand -hex 32`) to the `apps/api` Dokploy env — without it the API refuses to boot. Never rotate it outside a planned re-index.
2. **After deploy:** `bun --filter='@pekulo/api' run db:iban-blind-index` (dry run, expect `legacy=4`) then `--apply` with the SAME key as Dokploy; expect `conflicts=0`. Live Bridge refreshes also migrate rows they touch.
3. **Local dev:** add `IBAN_HMAC_KEY` to your local `.env` — the API no longer boots without it.

## Review Record

**Date:** 2026-12-02
**Auditors:** Spec, Code, Edge & Hallucination (backend + infra surface; Aria not applicable)
**Verdict:** done

### Findings

#### Resolved
- [MAJOR] `runIbanBlindIndex` twin check omitted `AND id <> $4` and used `provider = $2` on a nullable column, causing a concurrent live in-place rekey of the same row to register as a false conflict [`apps/api/scripts/iban-blind-index-lib.ts:64-71`]
  - Source: Edge & Hallucination
  - Resolution: `a790ddf1` — switched to `provider IS NOT DISTINCT FROM $2 ... AND id <> $4`, typed `provider: string | null`, and added concurrent in-place rekey + nullable-provider tests.
- [MAJOR] `runIbanBlindIndex` did not catch PostgreSQL `23505` on `UPDATE` (aborting mid-batch on a TOCTOU race) and skipped conflict detection during dry-run [`apps/api/scripts/iban-blind-index-lib.ts:52-54,75-79`]
  - Source: Code, Edge & Hallucination
  - Resolution: `a790ddf1` — caught `23505` as a counted conflict while rethrowing other errors, enabled DB-twin + intra-batch normalized duplicate detection in dry-run, and enforced uniqueness in `makeFakeDb`.
- [MAJOR] Unnecessary spread-cast in `rekeyProviderAccount` (and `findByProviderKey`) triggered the `SpreadElement` fail-open in `pekulo/no-prisma-query-without-user-id` (`ast.js:124`), disarming the sole automated tenant-isolation guard (ADR-0013) [`apps/api/src/modules/accounts/accounts.repository.ts:406-416`]
  - Source: Code
  - Resolution: `a790ddf1` — replaced spread-casts with direct typed Prisma properties in both `rekeyProviderAccount` and `findByProviderKey`.
- [MAJOR] No unit tests exercised `P2002` recovery with an `iban:` key on `createAuto` or `rekeyProviderAccount` (lesson 2026-05-27) [`apps/api/src/modules/accounts/accounts.service.test.ts:548-579,733-750`]
  - Source: Spec, Code
  - Resolution: `a790ddf1` — added `P2002` tests for `createAuto` (asserting `storedKey` re-read) and `rekeyProviderAccount` (`P2002` winner resolution + non-`P2002` propagation), plus uniqueness enforcement in `memoryProviderRepo`.
- [MINOR] Legacy dual-read matched `providerAccountKey` verbatim only, risking duplicate creation when incoming IBAN formatting differs from a compact legacy row [`apps/api/src/modules/accounts/accounts.service.ts:95-105`]
  - Source: Edge & Hallucination
  - Resolution: `a790ddf1` — added normalized `iban:${normalizeIban(...)}` fallback probe on verbatim miss and passed `matchedLegacyKey` to CAS rekey, with regression test.
- [MINOR] `toStoredKey` silently hashed empty/whitespace `userId` or empty IBAN (`"iban:"` / `"iban:   "`) instead of failing closed [`apps/api/src/modules/accounts/account-key-blind-index.ts:34-39`]
  - Source: Edge & Hallucination
  - Resolution: `a790ddf1` — added fail-closed checks for empty `userId` and empty normalized IBAN with unit tests.
- [NIT] Unused internal exports violated R8 visibility-by-default [`apps/api/src/config/strong-hex-key.ts:10`, `apps/api/src/modules/accounts/account-key-blind-index.ts:12-13`, `apps/api/scripts/iban-blind-index-lib.ts:7-27`]
  - Source: Code
  - Resolution: `a790ddf1` — removed `export` from `HEX_KEY_MIN_DISTINCT_DIGITS`, `IBAN_KEY_PREFIX`, `IBAN_HMAC_KEY_PREFIX`, and unimported script interfaces.
- [NIT] `iban-blind-index-lib.test.ts` asserted PII absence only without positively asserting `legacy=`, `rewrote=`, `conflicts=` tokens (AC-4) [`apps/api/scripts/iban-blind-index-lib.test.ts:102-118`]
  - Source: Spec
  - Resolution: `a790ddf1` — added positive assertions for `legacy=1`, `rewrote=1`, `conflicts=0`.
- [NIT] `## File List` omitted `hypothesis.integration.test.ts` (flagged by `git-audit.sh`) [`docs/stories/13-2-iban-blind-index-and-logs.md:1652`]
  - Source: `git-audit.sh`
  - Resolution: `a790ddf1` — synced `## File List` with `hypothesis.integration.test.ts`, `bridge-client.ts`, and `bridge-client.test.ts`.
- [NIT] Pre-existing raw `externalUserId` leak in `bridge-client.ts` 503 error messages (`?external_user_id=<uuid>` query string and 409 0-match text) [`apps/api/src/modules/bank-aggregator/services/bridge-client.ts:187,193`]
  - Source: Code
  - Resolution: `a790ddf1` — stripped query strings in `req()` error paths and switched the 409 0-match message to `userIdHash=${hashUserId(externalUserId)}` with regression tests.

#### Dismissed
None.

#### Unresolved
None.

### Verification
- Commands: `bun --filter='@pekulo/api' run typecheck && bun --filter='@pekulo/api' run test && bun run lint && bun run format:check`
- Output (final pass, commit `a790ddf1`): `tsc --noEmit` exit 0 (`3.24 s`); `1207 pass, 0 fail, 3340 expect() calls` across 139 files (`3.14 s`); `oxlint` 0 errors (3 pre-existing warnings in `apps/web`); `oxfmt --check` clean. All 3 auditors re-verified `a790ddf1` → `APPROVED`.
- Visual verification: N/A (backend + infra story, no frontend files).

### Ticket sync
- Ticket comment posted: https://github.com/yabafre/pekulo/issues/172#issuecomment-7354688064
- PR updated & marked ready: https://github.com/yabafre/pekulo/pull/200
