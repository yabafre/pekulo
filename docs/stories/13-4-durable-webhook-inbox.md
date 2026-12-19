---
stepsCompleted: [1, 2, 3, 4, 5, 6]
---

# Story: 13-4-durable-webhook-inbox — Persist verified Bridge webhooks in a durable Postgres inbox with replay dedup and ordered draining

**Epic:** Epic 13 — Pre-sale security, GDPR & financial accuracy hardening
**Status:** done
**Source:** ticket
**Ticket:** #174
**Ticket URL:** https://github.com/yabafre/pekulo/issues/174
**Origin:** cadenz-story
**Branch:** feature/174-13-4-durable-webhook-inbox
**Complexity:** M

## User Story

**As a** Pekulo user with connected bank accounts, **I want** incoming Bridge sync and SCA notifications to survive server deploys and never be silently dropped or replayed, **so that** my balances and SCA alerts stay reliable.

## Acceptance Criteria

- **AC-1 (HMAC fast-path + zero DB writes on invalid requests — NFR-33)** — **Given** a `POST /internal/bridge/webhook` carrying an invalid/missing HMAC signature, an expired/missing `t=` header, a body > 256 KB, or malformed JSON, **When** `apps/api` receives it, **Then** it returns HTTP `401` in `< 100 ms` (or `413` for > 256 KB / `400` for malformed JSON) with **zero rows** written to `webhook_inbox` and zero payload bytes logged.
- **AC-2 (Commit before `204` + body-identity replay dedup independent of `t=` — FR-61, ADR-0022)** — **Given** a valid signed Bridge `item.refreshed` webhook, **When** `apps/api` returns HTTP `204`, **Then** a minimal non-PII envelope is already committed to `webhook_inbox` via idempotent `INSERT ... ON CONFLICT (provider, dedup_key) DO NOTHING` (returning HTTP `503` if Postgres fails — never `204` on unpersisted work), and replaying the same payload with a modified `t=` header computes the exact same body-derived `dedup_key` and is deduplicated with no duplicate sync.
  - Refinement: non-actionable Bridge event types (anything other than `"item.refreshed"`, or missing `content.item_id`) return HTTP `204` with zero DB writes, pinning `event_type` strictly to the server-legitimate subset (lesson 2026-05-30).
- **AC-3 (Per-item ordered serialization preserving distinct transitions — FR-63, ADR-0022)** — **Given** a `status_code=1010` (`sca_required`) webhook arriving while a `status_code=0` refresh is in flight for the same bank item, **When** the inbox drains (or events are dispatched directly for that item), **Then** both transitions are processed strictly in arrival order (`0` then `1010`) and `sca_required` is never silently dropped, while distinct bank items drain concurrently up to the bounded worker concurrency cap (`4` workers).
- **AC-4 (Lease crash recovery, exponential backoff, GlitchTip dead-letter, and 14-day pruning — ADR-0022)** — **Given** a container restart mid-processing or repeated transient refresh failures, **When** the processing lease (`locked_until`, always strictly greater than `SHUTDOWN_TIMEOUT_MS`) expires or the retry backoff elapses, **Then** the drainer reclaims the row without double-claiming, retries with exponential backoff (`5 s`, `10 s`, `20 s`, `40 s`), transitions to `dead_letter` after 5 failed attempts (or immediately on reclaim if crash loops exceed 5 attempts) with a fail-open non-PII GlitchTip alert, and automatically prunes completed/dead-lettered rows older than 14 days.
  - Refinement: attempt-fenced state transitions prevent a stalled worker whose lease expired from overwriting a reclaimed row; terminal connection states (`BANK_SCA_REQUIRED`, `BANK_CONNECTION_REVOKED`, `BANK_CONNECTION_NOT_FOUND`) finish cleanly without burning retries.
- **AC-5 (Schema/RLS governance & full verification)** — **Given** the new `webhook_inbox` system table, **When** the repository validation and test gates run, **Then** RLS is enabled with **0 policies** (deny-all to PostgREST), the model is registered across the prefix registry (`whk`), static RLS audit, export/deletion model guards, and unscoped-model lint configuration, and `bun --filter='@pekulo/api' run test`, `bun --filter='@pekulo/api' run typecheck`, `bun --filter='@pekulo/api' run db:rls-migration-audit`, `bun run prisma:check`, and `bun run lint` each exit `0`.

## Tasks

Every task is TDD: write the test block first, run it RED, write the implementation, run it GREEN, commit. All commands run from the repository root. Commit prefix: `feat(#174): …` / `test(#174): …` / `docs(#174): …`.

- [x] **T1 — Prisma schema `webhook_inbox.prisma` + SQL migration (RLS 0-policy deny-all) + client generation** [AC: AC-2, AC-4, AC-5]

  **1a. Create** `apps/api/prisma/schema/webhook_inbox.prisma`:

  ```prisma
  // webhook_inbox.prisma — Story 13-4 (ADR-0022, NFR-33).
  // Durable Postgres inbox shared by Bridge (story 13-4), Stripe (story 14-4),
  // and RevenueCat (story 15-4) webhooks.
  //
  // SYSTEM INFRASTRUCTURE, NOT user data: rows store a minimal non-PII event
  // envelope keyed by (provider, dedup_key) with no user_id and no FK to
  // auth.users. RLS is ENABLED (migration 20261205140000_create_webhook_inbox)
  // with ZERO policies = deny-all to the anon/authenticated PostgREST roles
  // (Supabase advisor 0013, lesson 2026-06-02); apps/api's service-role
  // connection bypasses RLS. Registered in .oxlintrc.json `unscopedModels`,
  // rls-migration-audit.ts `NON_USER_TABLES`, and settings export/deletion
  // guard tests `NON_USER_MODELS`.
  //
  // Synthetic prefixed ID (`whk_<base62>`), registered in id-prefixes.config.ts
  // (lesson 2026-06-05).

  model WebhookInbox {
    id             String    @id
    provider       String
    dedupKey       String    @map("dedup_key")
    eventType      String    @map("event_type")
    resourceKey    String    @map("resource_key")
    payloadMinimal Json      @map("payload_minimal")
    status         String    @default("pending")
    attempts       Int       @default(0)
    nextRetryAt    DateTime  @default(now()) @map("next_retry_at") @db.Timestamptz
    lockedUntil    DateTime? @map("locked_until") @db.Timestamptz
    lastError      String?   @map("last_error")
    processedAt    DateTime? @map("processed_at") @db.Timestamptz
    createdAt      DateTime  @default(now()) @map("created_at") @db.Timestamptz
    updatedAt      DateTime  @default(now()) @map("updated_at") @db.Timestamptz

    @@unique([provider, dedupKey], map: "webhook_inbox_provider_dedup_key_uq")
    @@index([status, nextRetryAt, createdAt], map: "webhook_inbox_status_retry_idx")
    @@index([provider, resourceKey, status], map: "webhook_inbox_provider_resource_status_idx")
    @@index([status, processedAt], map: "webhook_inbox_status_processed_idx")
    @@map("webhook_inbox")
  }
  ```

  **1b. Create** `apps/api/prisma/migrations/20261205140000_create_webhook_inbox/migration.sql`:

  ```sql
  -- Story 13-4 (ADR-0022, NFR-33): durable Postgres webhook inbox shared by
  -- Bridge (13-4), Stripe (14-4), and RevenueCat (15-4).
  --
  -- Non-user system table: no user_id, no FK to auth.users, non-PII minimal
  -- payload envelope only. RLS is ENABLED with ZERO policies (deny-all to
  -- PostgREST anon/authenticated; apps/api uses the service-role connection,
  -- mirroring merchant_logo_cache / provider_logo_cache — lesson 2026-06-02).

  CREATE TABLE "webhook_inbox" (
      "id" TEXT NOT NULL,
      "provider" TEXT NOT NULL,
      "dedup_key" TEXT NOT NULL,
      "event_type" TEXT NOT NULL,
      "resource_key" TEXT NOT NULL,
      "payload_minimal" JSONB NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'pending',
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "next_retry_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "locked_until" TIMESTAMPTZ,
      "last_error" TEXT,
      "processed_at" TIMESTAMPTZ,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

      CONSTRAINT "webhook_inbox_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "webhook_inbox_provider_check" CHECK ("provider" IN ('bridge', 'stripe', 'revenuecat')),
      CONSTRAINT "webhook_inbox_status_check" CHECK ("status" IN ('pending', 'processing', 'done', 'dead_letter'))
  );

  CREATE UNIQUE INDEX "webhook_inbox_provider_dedup_key_uq"
      ON "webhook_inbox"("provider", "dedup_key");

  CREATE INDEX "webhook_inbox_status_retry_idx"
      ON "webhook_inbox"("status", "next_retry_at", "created_at");

  CREATE INDEX "webhook_inbox_provider_resource_status_idx"
      ON "webhook_inbox"("provider", "resource_key", "status");

  CREATE INDEX "webhook_inbox_status_processed_idx"
      ON "webhook_inbox"("status", "processed_at");

  ALTER TABLE "webhook_inbox" ENABLE ROW LEVEL SECURITY;
  ```

  **1c. Regenerate Prisma client and validate schema format:**

  Run: `bun --filter='@pekulo/api' run prisma:generate && bun run prisma:check`
  Expected GREEN: Prisma client generates cleanly and `prisma format --check && prisma validate` exits `0`.

  Commit: `git add apps/api/prisma/schema/webhook_inbox.prisma apps/api/prisma/migrations/20261205140000_create_webhook_inbox/migration.sql && git commit -m "feat(#174): add webhook_inbox Prisma model and RLS-enabled migration"`

- [x] **T2 — Register `WebhookInbox` across `ID_PREFIXES`, RLS migration audit, export/deletion guards, and `.oxlintrc.json`** [AC: AC-5]

  **2a. Run the existing guards FIRST to confirm RED on the new model (lesson 2026-06-05):**

  Run: `cd apps/api && bun test src/database/id-prefixes.config.test.ts src/modules/settings/settings.export-map.guard.test.ts src/modules/settings/settings.deletion-map.guard.test.ts scripts/rls-migration-audit.test.ts`
  Expected RED: `id-prefixes.config.test.ts` fails naming `WebhookInbox`, `settings.export-map.guard.test.ts` fails naming `WebhookInbox`, `settings.deletion-map.guard.test.ts` fails naming `WebhookInbox`, and `rls-migration-audit.test.ts` fails naming `webhook_inbox`.

  **2b. Modify** `apps/api/src/database/id-prefixes.config.ts` — directly after `AdvisorySession: "advs",` add:

  ```ts
    // WebhookInbox (story 13-4, ADR-0022) — durable Postgres webhook inbox
    // shared by Bridge (13-4), Stripe (14-4), and RevenueCat (15-4).
    WebhookInbox: "whk",
  ```

  **2c. Modify** `apps/api/src/database/id-prefixes.config.test.ts`:
  - Update the count test from `25` to `26`:

    ```ts
      it("exposes exactly 26 model entries (25 existing + 13-4 WebhookInbox:whk)", () => {
        expect(Object.keys(ID_PREFIXES)).toHaveLength(26);
      });
    ```
  - Add `"WebhookInbox",` to the `expected` array inside `it("contains the expected ADR-0012 keys", ...)`.
  - Append inside `describe("id-prefixes.config", ...)`:

    ```ts
      // Story 13-4 (ADR-0022): webhook_inbox table with synthetic id prefixed by whk.
      it("WebhookInbox prefix resolves to whk (story 13-4)", () => {
        expect(getPrefix("WebhookInbox")).toBe("whk");
      });
    ```

  **2d. Modify** `apps/api/scripts/rls-migration-audit.ts` — update `NON_USER_TABLES` (with rationale comment):

  ```ts
  // Story 13-4 (ADR-0022): webhook_inbox is a system-level durable queue holding
  // minimal non-PII webhook envelopes keyed by (provider, dedup_key) — no
  // user_id, no FK to auth.users. RLS is ENABLED (migration 20261205140000) with
  // 0 policies = deny-all to PostgREST; service-role bypasses RLS.
  const NON_USER_TABLES = new Set<string>([
    "merchant_logo_cache",
    "provider_logo_cache",
    "webhook_inbox",
  ]);
  ```

  **2e. Modify** `apps/api/scripts/rls-migration-audit.test.ts` — append inside `describe("auditCascadeReachability (story 11-2, AC-5)", ...)`:

  ```ts
    it("skips webhook_inbox as a declared non-user system table (story 13-4)", () => {
      const sql = `CREATE TABLE "webhook_inbox" ("id" TEXT NOT NULL);`;
      expect(auditCascadeReachability(sql)).toEqual([]);
      expect(auditMigrationSql(sql)).toEqual([]);
    });
  ```

  **2f. Modify** `apps/api/src/modules/settings/settings.export-map.guard.test.ts` — update `NON_USER_MODELS`:

  ```ts
    // Models that hold no user data and are therefore rightly absent from the
    // export. Global reference caches + system webhook inbox queue, no user_id,
    // no FK to auth.users (architecture.md § Reference caches, ADR-0022).
    const NON_USER_MODELS = new Set<string>([
      "MerchantLogoCache",
      "ProviderLogoCache",
      "WebhookInbox",
    ]);
  ```

  **2g. Modify** `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts` — update `NON_USER_MODELS`:

  ```ts
  // Kept in sync with settings.export-map.guard.test.ts by the set-equality test
  // below: a model declared non-user there and exported here (or the reverse)
  // cannot happen, because the two node lists must hold the same models.
  const NON_USER_MODELS = new Set<string>([
    "MerchantLogoCache",
    "ProviderLogoCache",
    "WebhookInbox",
  ]);
  ```

  **2h. Modify** `.oxlintrc.json` — add `"webhookInbox"` to `unscopedModels`:

  ```json
            "unscopedModels": ["merchantLogoCache", "providerLogoCache", "webhookInbox"]
  ```

  Run: `cd apps/api && bun test src/database/id-prefixes.config.test.ts src/modules/settings/settings.export-map.guard.test.ts src/modules/settings/settings.deletion-map.guard.test.ts scripts/rls-migration-audit.test.ts && bun run db:rls-migration-audit`
  Expected GREEN: `0 fail`, `[rls-migration-audit] OK`, exit `0`.

  Commit: `git add apps/api/src/database/id-prefixes.config.ts apps/api/src/database/id-prefixes.config.test.ts apps/api/scripts/rls-migration-audit.ts apps/api/scripts/rls-migration-audit.test.ts apps/api/src/modules/settings/settings.export-map.guard.test.ts apps/api/src/modules/settings/settings.deletion-map.guard.test.ts .oxlintrc.json && git commit -m "feat(#174): register WebhookInbox across prefix, RLS, export, deletion, and lint guards"`

- [x] **T3 — Reusable `platform/webhooks` types and Postgres repository (`enqueue`, atomic `claimBatch`, fenced transitions, pruning)** [AC: AC-2, AC-3, AC-4]

  **3a. Create** `apps/api/src/platform/webhooks/webhook-inbox.types.ts`:

  ```ts
  // apps/api/src/platform/webhooks/webhook-inbox.types.ts
  // Story 13-4 (ADR-0022). Shared domain types and narrow ports for the durable
  // Postgres webhook inbox (consumed by Bridge in 13-4, Stripe in 14-4, and
  // RevenueCat in 15-4).

  export const WEBHOOK_PROVIDERS = ["bridge", "stripe", "revenuecat"] as const;
  export type WebhookProvider = (typeof WEBHOOK_PROVIDERS)[number];

  export const WEBHOOK_STATUSES = ["pending", "processing", "done", "dead_letter"] as const;
  export type WebhookInboxStatus = (typeof WEBHOOK_STATUSES)[number];

  export interface EnqueueWebhookInput {
    provider: WebhookProvider;
    dedupKey: string;
    eventType: string;
    resourceKey: string;
    payloadMinimal: Record<string, unknown>;
  }

  export interface EnqueueWebhookResult {
    inserted: boolean;
    id: string | null;
  }

  export interface WebhookInboxRow {
    id: string;
    provider: WebhookProvider;
    dedupKey: string;
    eventType: string;
    resourceKey: string;
    payloadMinimal: Record<string, unknown>;
    status: WebhookInboxStatus;
    attempts: number;
    nextRetryAt: Date;
    lockedUntil: Date | null;
    lastError: string | null;
    processedAt: Date | null;
    createdAt: Date;
  }

  export interface WebhookInboxEnqueuer {
    enqueue(input: EnqueueWebhookInput): Promise<EnqueueWebhookResult>;
  }

  export interface WebhookInboxRepository extends WebhookInboxEnqueuer {
    claimBatch(args: { limit: number; leaseMs: number; now?: Date }): Promise<WebhookInboxRow[]>;
    markDone(args: { id: string; attempts: number; now?: Date }): Promise<boolean>;
    scheduleRetry(args: {
      id: string;
      attempts: number;
      nextRetryAt: Date;
      errorMessage: string;
      now?: Date;
    }): Promise<boolean>;
    markDeadLetter(args: {
      id: string;
      attempts: number;
      errorMessage: string;
      now?: Date;
    }): Promise<boolean>;
    pruneBefore(cutoff: Date): Promise<number>;
  }

  export type WebhookInboxHandler = (row: WebhookInboxRow) => Promise<void>;
  ```

  **3b. Write the RED test** `apps/api/src/platform/webhooks/webhook-inbox.repository.test.ts`:

  ```ts
  // Story 13-4 (ADR-0022) — AC-2 / AC-3 / AC-4: Postgres webhook_inbox repository.
  import { describe, expect, test } from "bun:test";
  import type { PrismaService } from "../../database";
  import { createWebhookInboxRepository } from "./webhook-inbox.repository";

  function makeFakePrisma(overrides?: {
    executeRawResult?: number;
    queryRawResult?: unknown[];
    updateManyCount?: number;
    deleteManyCount?: number;
  }) {
    const executeCalls: Array<{ sql: string; params: unknown[] }> = [];
    const queryCalls: Array<{ sql: string; params: unknown[] }> = [];
    const updateCalls: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
    const deleteCalls: Array<{ where: Record<string, unknown> }> = [];

    const client = {
      $executeRaw: async (strings: TemplateStringsArray, ...params: unknown[]) => {
        executeCalls.push({ sql: strings.join("?"), params });
        return overrides?.executeRawResult ?? 1;
      },
      $queryRaw: async (strings: TemplateStringsArray, ...params: unknown[]) => {
        queryCalls.push({ sql: strings.join("?"), params });
        return overrides?.queryRawResult ?? [];
      },
      webhookInbox: {
        updateMany: async (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          updateCalls.push(args);
          return { count: overrides?.updateManyCount ?? 1 };
        },
        deleteMany: async (args: { where: Record<string, unknown> }) => {
          deleteCalls.push(args);
          return { count: overrides?.deleteManyCount ?? 0 };
        },
      },
    };

    return {
      prismaService: { client } as unknown as PrismaService,
      executeCalls,
      queryCalls,
      updateCalls,
      deleteCalls,
    };
  }

  describe("createWebhookInboxRepository (story 13-4)", () => {
    const FIXED_NOW = new Date("2026-12-05T12:00:00.000Z");

    test("enqueue inserts with whk_ prefixed id and ON CONFLICT (provider, dedup_key) DO NOTHING", async () => {
      const { prismaService, executeCalls } = makeFakePrisma({ executeRawResult: 1 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });

      const result = await repo.enqueue({
        provider: "bridge",
        dedupKey: "ts:item.refreshed:42:0:1700000000000",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
      });

      expect(result.inserted).toBe(true);
      expect(result.id).toMatch(/^whk_[0-9A-Za-z]{21}$/);
      expect(executeCalls).toHaveLength(1);
      expect(executeCalls[0]!.sql).toContain('INSERT INTO "webhook_inbox"');
      expect(executeCalls[0]!.sql).toContain('ON CONFLICT ("provider", "dedup_key") DO NOTHING');
      expect(executeCalls[0]!.params).toContain("bridge");
      expect(executeCalls[0]!.params).toContain("ts:item.refreshed:42:0:1700000000000");
      expect(executeCalls[0]!.params).toContain(
        JSON.stringify({ type: "item.refreshed", itemId: "42", statusCode: 0 }),
      );
    });

    test("enqueue returns { inserted: false, id: null } on duplicate dedup_key conflict", async () => {
      const { prismaService } = makeFakePrisma({ executeRawResult: 0 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });

      const result = await repo.enqueue({
        provider: "bridge",
        dedupKey: "dup-key",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
      });

      expect(result).toEqual({ inserted: false, id: null });
    });

    test("claimBatch uses active_resources serialization, DISTINCT ON, and FOR UPDATE SKIP LOCKED", async () => {
      const claimedRow = {
        id: "whk_aaaaaaaaaaaaaaaaaaaaa",
        provider: "bridge",
        dedupKey: "k1",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
        status: "processing",
        attempts: 1,
        nextRetryAt: FIXED_NOW,
        lockedUntil: new Date(FIXED_NOW.getTime() + 90_000),
        lastError: null,
        processedAt: null,
        createdAt: FIXED_NOW,
      };
      const { prismaService, queryCalls } = makeFakePrisma({ queryRawResult: [claimedRow] });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });

      const rows = await repo.claimBatch({ limit: 4, leaseMs: 90_000 });

      expect(rows).toHaveLength(1);
      expect(rows[0]!.id).toBe("whk_aaaaaaaaaaaaaaaaaaaaa");
      expect(queryCalls).toHaveLength(1);
      const sql = queryCalls[0]!.sql;
      expect(sql).toContain("active_resources");
      expect(sql).toContain('DISTINCT ON ("provider", "resource_key")');
      expect(sql).toContain("FOR UPDATE SKIP LOCKED");
      expect(queryCalls[0]!.params).toContain(4);
      expect(queryCalls[0]!.params).toContainEqual(new Date(FIXED_NOW.getTime() + 90_000));
    });

    test("claimBatch returns empty array without querying when limit <= 0", async () => {
      const { prismaService, queryCalls } = makeFakePrisma();
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });
      expect(await repo.claimBatch({ limit: 0, leaseMs: 90_000 })).toEqual([]);
      expect(queryCalls).toHaveLength(0);
    });

    test("markDone fences on { id, status: 'processing', attempts } and sets processedAt", async () => {
      const { prismaService, updateCalls } = makeFakePrisma({ updateManyCount: 1 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });

      const ok = await repo.markDone({ id: "whk_1", attempts: 2 });

      expect(ok).toBe(true);
      expect(updateCalls[0]!.where).toEqual({ id: "whk_1", status: "processing", attempts: 2 });
      expect(updateCalls[0]!.data).toMatchObject({
        status: "done",
        lockedUntil: null,
        lastError: null,
        processedAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      });
    });

    test("scheduleRetry fences on attempts and moves row back to pending with nextRetryAt", async () => {
      const { prismaService, updateCalls } = makeFakePrisma({ updateManyCount: 1 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });
      const retryAt = new Date(FIXED_NOW.getTime() + 5_000);

      const ok = await repo.scheduleRetry({
        id: "whk_1",
        attempts: 1,
        nextRetryAt: retryAt,
        errorMessage: "bridge 503",
      });

      expect(ok).toBe(true);
      expect(updateCalls[0]!.where).toEqual({ id: "whk_1", status: "processing", attempts: 1 });
      expect(updateCalls[0]!.data).toMatchObject({
        status: "pending",
        lockedUntil: null,
        nextRetryAt: retryAt,
        lastError: "bridge 503",
        updatedAt: FIXED_NOW,
      });
    });

    test("markDeadLetter fences on attempts, truncates long error, and returns false on lost fence", async () => {
      const { prismaService, updateCalls } = makeFakePrisma({ updateManyCount: 0 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });

      const ok = await repo.markDeadLetter({
        id: "whk_1",
        attempts: 5,
        errorMessage: "x".repeat(1000),
      });

      expect(ok).toBe(false);
      expect(updateCalls[0]!.where).toEqual({ id: "whk_1", status: "processing", attempts: 5 });
      expect((updateCalls[0]!.data.lastError as string).length).toBeLessThanOrEqual(500);
      expect(updateCalls[0]!.data.status).toBe("dead_letter");
      expect(updateCalls[0]!.data.processedAt).toBe(FIXED_NOW);
    });

    test("pruneBefore deletes only done and dead_letter rows older than cutoff", async () => {
      const { prismaService, deleteCalls } = makeFakePrisma({ deleteManyCount: 3 });
      const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });
      const cutoff = new Date("2026-11-21T12:00:00.000Z");

      const pruned = await repo.pruneBefore(cutoff);

      expect(pruned).toBe(3);
      expect(deleteCalls[0]!.where).toEqual({
        status: { in: ["done", "dead_letter"] },
        processedAt: { lt: cutoff },
      });
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/webhooks/webhook-inbox.repository.test.ts`
  Expected RED: `Cannot find module './webhook-inbox.repository'`.

  **3c. Create** `apps/api/src/platform/webhooks/webhook-inbox.repository.ts`:

  ```ts
  // apps/api/src/platform/webhooks/webhook-inbox.repository.ts
  // Story 13-4 (ADR-0022). Durable Postgres repository for `webhook_inbox`.
  //
  // Concurrency & ordering invariants:
  //   - `enqueue`: single `INSERT ... ON CONFLICT (provider, dedup_key) DO NOTHING`
  //     returning inserted=false on duplicates (zero race window).
  //   - `claimBatch`: single CTE query using `active_resources` (prevents a second
  //     in-flight row for the same `(provider, resource_key)` while an unexpired
  //     lease holds it), `DISTINCT ON (provider, resource_key)` ordered by
  //     `created_at ASC, id ASC` (FIFO per resource), and `FOR UPDATE SKIP LOCKED`
  //     (lock-free across concurrent claimers). Reclaims crashed `'processing'`
  //     rows whose `locked_until <= now`.
  //   - `markDone` / `scheduleRetry` / `markDeadLetter`: compare-and-swap fenced
  //     on `{ id, status: "processing", attempts }` so a stalled worker whose
  //     lease expired cannot overwrite a newer attempt's state.

  import { generateBase62Id, type PrismaService } from "../../database";
  import type {
    WebhookInboxRepository,
    WebhookInboxRow,
    WebhookInboxStatus,
    WebhookProvider,
  } from "./webhook-inbox.types";

  const MAX_ERROR_LENGTH = 500;

  interface RawWebhookInboxRow {
    id: string;
    provider: string;
    dedupKey: string;
    eventType: string;
    resourceKey: string;
    payloadMinimal: unknown;
    status: string;
    attempts: number;
    nextRetryAt: Date | string;
    lockedUntil: Date | string | null;
    lastError: string | null;
    processedAt: Date | string | null;
    createdAt: Date | string;
  }

  function truncateError(message: string): string {
    const trimmed = message.trim();
    if (trimmed.length <= MAX_ERROR_LENGTH) return trimmed;
    return `${trimmed.slice(0, MAX_ERROR_LENGTH - 3)}...`;
  }

  function toDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value);
  }

  function toPayloadRecord(value: unknown): Record<string, unknown> {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
    return {};
  }

  function mapRow(raw: RawWebhookInboxRow): WebhookInboxRow {
    return {
      id: raw.id,
      provider: raw.provider as WebhookProvider,
      dedupKey: raw.dedupKey,
      eventType: raw.eventType,
      resourceKey: raw.resourceKey,
      payloadMinimal: toPayloadRecord(raw.payloadMinimal),
      status: raw.status as WebhookInboxStatus,
      attempts: Number(raw.attempts),
      nextRetryAt: toDate(raw.nextRetryAt),
      lockedUntil: raw.lockedUntil ? toDate(raw.lockedUntil) : null,
      lastError: raw.lastError ?? null,
      processedAt: raw.processedAt ? toDate(raw.processedAt) : null,
      createdAt: toDate(raw.createdAt),
    };
  }

  export function createWebhookInboxRepository(deps: {
    prismaService: PrismaService;
    clock?: () => Date;
  }): WebhookInboxRepository {
    const clock = deps.clock ?? (() => new Date());

    return {
      async enqueue(input) {
        const id = `whk_${generateBase62Id(21)}`;
        const now = clock();
        const payloadJson = JSON.stringify(input.payloadMinimal);
        const insertedCount = await deps.prismaService.client.$executeRaw`
          INSERT INTO "webhook_inbox" (
            "id",
            "provider",
            "dedup_key",
            "event_type",
            "resource_key",
            "payload_minimal",
            "status",
            "attempts",
            "next_retry_at",
            "created_at",
            "updated_at"
          )
          VALUES (
            ${id},
            ${input.provider},
            ${input.dedupKey},
            ${input.eventType},
            ${input.resourceKey},
            ${payloadJson}::jsonb,
            'pending',
            0,
            ${now},
            ${now},
            ${now}
          )
          ON CONFLICT ("provider", "dedup_key") DO NOTHING
        `;
        return insertedCount > 0 ? { inserted: true, id } : { inserted: false, id: null };
      },

      async claimBatch({ limit, leaseMs, now: explicitNow }) {
        const safeLimit = Math.floor(limit);
        if (safeLimit <= 0) return [];
        const now = explicitNow ?? clock();
        const lockedUntil = new Date(now.getTime() + leaseMs);

        const rows = await deps.prismaService.client.$queryRaw<RawWebhookInboxRow[]>`
          WITH active_resources AS (
            SELECT DISTINCT "provider", "resource_key"
            FROM "webhook_inbox"
            WHERE "status" = 'processing'
              AND "locked_until" IS NOT NULL
              AND "locked_until" > ${now}
          ),
          eligible AS (
            SELECT DISTINCT ON ("provider", "resource_key") "id"
            FROM "webhook_inbox" w
            WHERE (
              (w."status" = 'pending' AND w."next_retry_at" <= ${now})
              OR (w."status" = 'processing' AND (w."locked_until" IS NULL OR w."locked_until" <= ${now}))
            )
            AND NOT EXISTS (
              SELECT 1
              FROM active_resources ar
              WHERE ar."provider" = w."provider" AND ar."resource_key" = w."resource_key"
            )
            ORDER BY "provider", "resource_key", "created_at" ASC, "id" ASC
          ),
          picked AS (
            SELECT "id"
            FROM "webhook_inbox"
            WHERE "id" IN (SELECT "id" FROM eligible)
            ORDER BY "created_at" ASC, "id" ASC
            LIMIT ${safeLimit}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE "webhook_inbox" w
          SET
            "status" = 'processing',
            "attempts" = w."attempts" + 1,
            "locked_until" = ${lockedUntil},
            "updated_at" = ${now}
          FROM picked
          WHERE w."id" = picked."id"
          RETURNING
            w."id",
            w."provider",
            w."dedup_key" AS "dedupKey",
            w."event_type" AS "eventType",
            w."resource_key" AS "resourceKey",
            w."payload_minimal" AS "payloadMinimal",
            w."status",
            w."attempts",
            w."next_retry_at" AS "nextRetryAt",
            w."locked_until" AS "lockedUntil",
            w."last_error" AS "lastError",
            w."processed_at" AS "processedAt",
            w."created_at" AS "createdAt"
        `;

        return rows.map(mapRow);
      },

      async markDone({ id, attempts, now: explicitNow }) {
        const now = explicitNow ?? clock();
        const result = await deps.prismaService.client.webhookInbox.updateMany({
          where: { id, status: "processing", attempts },
          data: {
            status: "done",
            lockedUntil: null,
            lastError: null,
            processedAt: now,
            updatedAt: now,
          },
        });
        return result.count > 0;
      },

      async scheduleRetry({ id, attempts, nextRetryAt, errorMessage, now: explicitNow }) {
        const now = explicitNow ?? clock();
        const result = await deps.prismaService.client.webhookInbox.updateMany({
          where: { id, status: "processing", attempts },
          data: {
            status: "pending",
            lockedUntil: null,
            nextRetryAt,
            lastError: truncateError(errorMessage),
            updatedAt: now,
          },
        });
        return result.count > 0;
      },

      async markDeadLetter({ id, attempts, errorMessage, now: explicitNow }) {
        const now = explicitNow ?? clock();
        const result = await deps.prismaService.client.webhookInbox.updateMany({
          where: { id, status: "processing", attempts },
          data: {
            status: "dead_letter",
            lockedUntil: null,
            lastError: truncateError(errorMessage),
            processedAt: now,
            updatedAt: now,
          },
        });
        return result.count > 0;
      },

      async pruneBefore(cutoff) {
        const result = await deps.prismaService.client.webhookInbox.deleteMany({
          where: {
            status: { in: ["done", "dead_letter"] },
            processedAt: { lt: cutoff },
          },
        });
        return result.count;
      },
    };
  }
  ```

  Run: `cd apps/api && bun test src/platform/webhooks/webhook-inbox.repository.test.ts`
  Expected GREEN: `8 pass`, `0 fail`, exit `0`.

  Commit: `git add apps/api/src/platform/webhooks/webhook-inbox.types.ts apps/api/src/platform/webhooks/webhook-inbox.repository.ts apps/api/src/platform/webhooks/webhook-inbox.repository.test.ts && git commit -m "feat(#174): add durable Postgres webhook_inbox repository with SKIP LOCKED claiming"`

- [x] **T4 — Fail-open GlitchTip dead-letter alert helper in `platform/observability/sentry.ts`** [AC: AC-4]

  **4a. Append RED tests to** `apps/api/src/platform/observability/sentry.test.ts`:
  - Add `createCaptureWebhookDeadLetter` and `type CaptureWebhookDeadLetterInput` to the import from `./sentry`.
  - Append at the bottom of the file:

  ```ts
  describe("createCaptureWebhookDeadLetter (story 13-4 / AC-4)", () => {
    function deadLetterInput(
      overrides: Partial<CaptureWebhookDeadLetterInput> = {},
    ): CaptureWebhookDeadLetterInput {
      return {
        error: new PekuloError("BANK_PROVIDER_UNAVAILABLE", "bridge 503 after 5 attempts"),
        inboxId: "whk_aaaaaaaaaaaaaaaaaaaaa",
        provider: "bridge",
        eventType: "item.refreshed",
        resourceKey: "42",
        attempts: 5,
        ...overrides,
      };
    }

    test("captures dead-lettered webhooks (including typed PekuloErrors) with non-PII tags", () => {
      const calls: Array<{ error: unknown; context: ApiErrorContext }> = [];
      const capture = createCaptureWebhookDeadLetter(
        (error, context) => {
          calls.push({ error, context });
          return "evt-dl";
        },
        () => true,
      );

      capture(deadLetterInput());

      expect(calls).toHaveLength(1);
      expect(calls[0]!.context.tags).toEqual({
        component: "webhook_inbox",
        provider: "bridge",
        event_type: "item.refreshed",
        outcome: "dead_letter",
      });
      expect(calls[0]!.context.contexts.webhook_inbox).toEqual({
        inboxId: "whk_aaaaaaaaaaaaaaaaaaaaa",
        provider: "bridge",
        eventType: "item.refreshed",
        resourceKey: "42",
        attempts: 5,
      });
      expect(calls[0]!.context.fingerprint).toEqual([
        "webhook_inbox_dead_letter",
        "bridge",
        "item.refreshed",
      ]);
    });

    test("is a no-op when GlitchTip is not initialized and fails open if transport throws", () => {
      let called = false;
      const disabled = createCaptureWebhookDeadLetter(
        () => {
          called = true;
        },
        () => false,
      );
      disabled(deadLetterInput());
      expect(called).toBe(false);

      const throwing = createCaptureWebhookDeadLetter(
        () => {
          throw new Error("transport down");
        },
        () => true,
      );
      expect(() => throwing(deadLetterInput())).not.toThrow();
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/observability/sentry.test.ts`
  Expected RED: `createCaptureWebhookDeadLetter` is not exported from `./sentry`.

  **4b. Modify** `apps/api/src/platform/observability/sentry.ts` — append after `captureApiError`:

  ```ts
  export interface CaptureWebhookDeadLetterInput {
    error: unknown;
    inboxId: string;
    provider: string;
    eventType: string;
    resourceKey: string;
    attempts: number;
  }

  /**
   * Story 13-4 (ADR-0022, AC-4) — GlitchTip capture for dead-lettered webhook
   * inbox rows. Unlike HTTP captureApiError, typed PekuloErrors (e.g.
   * BANK_PROVIDER_UNAVAILABLE) ARE captured here because retries are exhausted
   * and an operator must inspect the dead-lettered delivery. Zero payload/PII is
   * attached — only structural inbox metadata. Fail-open when GLITCHTIP_DSN is
   * unset or Sentry transport throws.
   */
  export function createCaptureWebhookDeadLetter(
    captureException: CaptureExceptionFn,
    isEnabled: () => boolean,
  ): (input: CaptureWebhookDeadLetterInput) => void {
    return (input) => {
      if (!isEnabled()) return;
      const err =
        input.error instanceof Error
          ? input.error
          : new Error(typeof input.error === "string" ? input.error : "webhook dead-lettered");
      try {
        captureException(err, {
          tags: {
            component: "webhook_inbox",
            provider: input.provider,
            event_type: input.eventType,
            outcome: "dead_letter",
          },
          contexts: {
            webhook_inbox: {
              inboxId: input.inboxId,
              provider: input.provider,
              eventType: input.eventType,
              resourceKey: input.resourceKey,
              attempts: input.attempts,
            },
          },
          fingerprint: ["webhook_inbox_dead_letter", input.provider, input.eventType],
        });
      } catch (captureErr) {
        console.error("[observability] Failed to capture webhook dead-letter:", captureErr);
      }
    };
  }

  export const captureWebhookDeadLetter = createCaptureWebhookDeadLetter(
    (error, context) =>
      Sentry.captureException(error, context as Parameters<typeof Sentry.captureException>[1]),
    () => Sentry.getClient() !== undefined,
  );
  ```

  **4c. Modify** `apps/api/src/platform/observability/index.ts` — re-export `captureWebhookDeadLetter` and `type CaptureWebhookDeadLetterInput`:

  ```ts
  export { captureApiError, captureWebhookDeadLetter, initErrorCapture } from "./sentry";
  export type { CaptureApiErrorInput, CaptureWebhookDeadLetterInput } from "./sentry";
  ```

  Run: `cd apps/api && bun test src/platform/observability/sentry.test.ts`
  Expected GREEN: `0 fail`, exit `0`.

  Commit: `git add apps/api/src/platform/observability/sentry.ts apps/api/src/platform/observability/sentry.test.ts apps/api/src/platform/observability/index.ts && git commit -m "feat(#174): add fail-open GlitchTip capture for dead-lettered webhooks"`

- [x] **T5 — Bounded webhook inbox drainer (concurrency 4, lease recovery, exponential backoff, poison-pill dead-letter, 14-day pruning)** [AC: AC-3, AC-4]

  **5a. Write the RED test** `apps/api/src/platform/webhooks/webhook-inbox.drainer.test.ts`:

  ```ts
  // Story 13-4 (ADR-0022) — AC-3 / AC-4: WebhookInboxDrainer unit tests.
  // All time-dependent paths (lease expiry, backoff, 14-day pruning) use an
  // injected clock (lesson 2026-06-02 — never sleep).
  import { describe, expect, test } from "bun:test";
  import {
    computeBackoffMs,
    createWebhookInboxDrainer,
    resolveLeaseMs,
  } from "./webhook-inbox.drainer";
  import type {
    EnqueueWebhookInput,
    WebhookInboxRepository,
    WebhookInboxRow,
  } from "./webhook-inbox.types";

  /**
   * Faithful in-memory simulation of Postgres `webhook_inbox` CTE semantics:
   * unique (provider, dedupKey), active_resources serialization, FIFO per
   * (provider, resourceKey), expired-lease reclaim, and fenced transitions.
   */
  function createMemoryInboxRepo(clock: () => Date) {
    const rows: WebhookInboxRow[] = [];
    let seq = 0;

    const repo: WebhookInboxRepository = {
      async enqueue(input: EnqueueWebhookInput) {
        if (rows.some((r) => r.provider === input.provider && r.dedupKey === input.dedupKey)) {
          return { inserted: false, id: null };
        }
        seq += 1;
        const now = clock();
        const id = `whk_${String(seq).padStart(21, "0")}`;
        rows.push({
          id,
          provider: input.provider,
          dedupKey: input.dedupKey,
          eventType: input.eventType,
          resourceKey: input.resourceKey,
          payloadMinimal: { ...input.payloadMinimal },
          status: "pending",
          attempts: 0,
          nextRetryAt: now,
          lockedUntil: null,
          lastError: null,
          processedAt: null,
          createdAt: now,
        });
        return { inserted: true, id };
      },

      async claimBatch({ limit, leaseMs, now: explicitNow }) {
        const now = explicitNow ?? clock();
        const activeResources = new Set(
          rows
            .filter(
              (r) =>
                r.status === "processing" &&
                r.lockedUntil !== null &&
                r.lockedUntil.getTime() > now.getTime(),
            )
            .map((r) => `${r.provider}:${r.resourceKey}`),
        );

        const byResource = new Map<string, WebhookInboxRow>();
        const ordered = [...rows].sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
        );
        for (const r of ordered) {
          const resKey = `${r.provider}:${r.resourceKey}`;
          if (activeResources.has(resKey) || byResource.has(resKey)) continue;
          const isDuePending =
            r.status === "pending" && r.nextRetryAt.getTime() <= now.getTime();
          const isExpiredProcessing =
            r.status === "processing" &&
            (r.lockedUntil === null || r.lockedUntil.getTime() <= now.getTime());
          if (isDuePending || isExpiredProcessing) {
            byResource.set(resKey, r);
          }
        }

        const picked = [...byResource.values()]
          .sort(
            (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
          )
          .slice(0, Math.max(0, limit));

        const lockedUntil = new Date(now.getTime() + leaseMs);
        return picked.map((r) => {
          r.status = "processing";
          r.attempts += 1;
          r.lockedUntil = lockedUntil;
          return { ...r, payloadMinimal: { ...r.payloadMinimal } };
        });
      },

      async markDone({ id, attempts, now: explicitNow }) {
        const row = rows.find((r) => r.id === id && r.status === "processing" && r.attempts === attempts);
        if (!row) return false;
        row.status = "done";
        row.lockedUntil = null;
        row.lastError = null;
        row.processedAt = explicitNow ?? clock();
        return true;
      },

      async scheduleRetry({ id, attempts, nextRetryAt, errorMessage }) {
        const row = rows.find((r) => r.id === id && r.status === "processing" && r.attempts === attempts);
        if (!row) return false;
        row.status = "pending";
        row.lockedUntil = null;
        row.nextRetryAt = nextRetryAt;
        row.lastError = errorMessage;
        return true;
      },

      async markDeadLetter({ id, attempts, errorMessage, now: explicitNow }) {
        const row = rows.find((r) => r.id === id && r.status === "processing" && r.attempts === attempts);
        if (!row) return false;
        row.status = "dead_letter";
        row.lockedUntil = null;
        row.lastError = errorMessage;
        row.processedAt = explicitNow ?? clock();
        return true;
      },

      async pruneBefore(cutoff) {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i]!;
          if (
            (r.status === "done" || r.status === "dead_letter") &&
            r.processedAt !== null &&
            r.processedAt.getTime() < cutoff.getTime()
          ) {
            rows.splice(i, 1);
          }
        }
        return before - rows.length;
      },
    };

    return { repo, rows };
  }

  describe("computeBackoffMs & resolveLeaseMs", () => {
    test("computes bounded exponential backoff 5s -> 10s -> 20s -> 40s capped at max", () => {
      expect(computeBackoffMs(1)).toBe(5_000);
      expect(computeBackoffMs(2)).toBe(10_000);
      expect(computeBackoffMs(3)).toBe(20_000);
      expect(computeBackoffMs(4)).toBe(40_000);
      expect(computeBackoffMs(20)).toBe(300_000);
    });

    test("resolveLeaseMs is always strictly greater than shutdownTimeoutMs", () => {
      expect(resolveLeaseMs(10_000)).toBe(90_000);
      expect(resolveLeaseMs(60_000)).toBe(120_000);
      expect(resolveLeaseMs(60_000)).toBeGreaterThan(60_000);
    });
  });

  describe("createWebhookInboxDrainer (story 13-4)", () => {
    test("AC-3: processes status_code=0 then status_code=1010 for same item strictly in order while running distinct items concurrently", async () => {
      let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
      const clock = () => new Date(nowMs);
      const { repo, rows } = createMemoryInboxRepo(clock);

      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-42-0",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
      });
      nowMs += 10;
      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-99-0",
        eventType: "item.refreshed",
        resourceKey: "99",
        payloadMinimal: { type: "item.refreshed", itemId: "99", statusCode: 0 },
      });
      nowMs += 10;
      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-42-1010",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 1010 },
      });

      const events: string[] = [];
      let releaseItem42!: () => void;
      const item42Gate = new Promise<void>((resolve) => {
        releaseItem42 = resolve;
      });

      const drainer = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        concurrency: 4,
        clock,
        handlers: {
          bridge: async (row) => {
            const code = row.payloadMinimal.statusCode;
            events.push(`start:${row.resourceKey}:${code}`);
            if (row.resourceKey === "42" && code === 0) {
              await item42Gate;
            }
            events.push(`end:${row.resourceKey}:${code}`);
          },
        },
      });

      const drainPromise = drainer.drainAll();
      // Yield microtasks so item 42 (status 0) and item 99 (status 0) start concurrently.
      await Promise.resolve();
      await Promise.resolve();

      // Item 99 already finished while item 42 (status 0) is paused, and item 42 (1010) has NOT started yet.
      expect(events).toContain("start:42:0");
      expect(events).toContain("end:99:0");
      expect(events).not.toContain("start:42:1010");

      releaseItem42();
      await drainPromise;

      expect(events.indexOf("end:42:0")).toBeLessThan(events.indexOf("start:42:1010"));
      expect(events).toContain("end:42:1010");
      expect(rows.every((r) => r.status === "done")).toBe(true);
    });

    test("AC-4: retries transient failures with exponential backoff then dead-letters + notifies GlitchTip after maxAttempts", async () => {
      let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
      const clock = () => new Date(nowMs);
      const { repo, rows } = createMemoryInboxRepo(clock);

      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-fail",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
      });

      const deadLetters: Array<{ inboxId: string; attempts: number }> = [];
      let handlerCalls = 0;

      const drainer = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        maxAttempts: 3,
        clock,
        onDeadLetter: ({ inboxId, attempts }) => {
          deadLetters.push({ inboxId, attempts });
        },
        handlers: {
          bridge: async () => {
            handlerCalls += 1;
            throw new Error(`bridge 503 #${handlerCalls}`);
          },
        },
      });

      // Attempt 1 fails -> scheduled at +5s.
      await drainer.drainOnce();
      expect(handlerCalls).toBe(1);
      expect(rows[0]!.status).toBe("pending");
      expect(rows[0]!.nextRetryAt.getTime()).toBe(nowMs + 5_000);

      // Before backoff elapses: nothing claimed.
      nowMs += 4_999;
      await drainer.drainOnce();
      expect(handlerCalls).toBe(1);

      // Attempt 2 fails -> scheduled at +10s.
      nowMs += 1;
      await drainer.drainOnce();
      expect(handlerCalls).toBe(2);
      expect(rows[0]!.status).toBe("pending");
      expect(rows[0]!.nextRetryAt.getTime()).toBe(nowMs + 10_000);

      // Attempt 3 fails -> dead_letter + GlitchTip callback.
      nowMs += 10_000;
      await drainer.drainOnce();
      expect(handlerCalls).toBe(3);
      expect(rows[0]!.status).toBe("dead_letter");
      expect(rows[0]!.lastError).toBe("bridge 503 #3");
      expect(deadLetters).toEqual([{ inboxId: rows[0]!.id, attempts: 3 }]);
    });

    test("AC-4: reclaims expired processing lease after simulated container crash and completes", async () => {
      let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
      const clock = () => new Date(nowMs);
      const { repo, rows } = createMemoryInboxRepo(clock);

      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-crash",
        eventType: "item.refreshed",
        resourceKey: "77",
        payloadMinimal: { type: "item.refreshed", itemId: "77", statusCode: 1010 },
      });

      // Simulate container 1 claiming the row and dying before markDone.
      const leaseMs = resolveLeaseMs(10_000);
      const claimed = await repo.claimBatch({ limit: 1, leaseMs });
      expect(claimed).toHaveLength(1);
      expect(rows[0]!.status).toBe("processing");
      expect(rows[0]!.attempts).toBe(1);

      let handled = 0;
      const drainerAfterRestart = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        clock,
        handlers: {
          bridge: async () => {
            handled += 1;
          },
        },
      });

      // Lease still active -> not reclaimed yet.
      nowMs += leaseMs - 1;
      await drainerAfterRestart.drainOnce();
      expect(handled).toBe(0);

      // Lease expires -> reclaimed and completed.
      nowMs += 1;
      await drainerAfterRestart.drainOnce();
      expect(handled).toBe(1);
      expect(rows[0]!.status).toBe("done");
      expect(rows[0]!.attempts).toBe(2);
    });

    test("AC-4: poison-pill row crashing past maxAttempts dead-letters on reclaim without re-running handler", async () => {
      let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
      const clock = () => new Date(nowMs);
      const { repo, rows } = createMemoryInboxRepo(clock);

      await repo.enqueue({
        provider: "bridge",
        dedupKey: "k-poison",
        eventType: "item.refreshed",
        resourceKey: "88",
        payloadMinimal: { type: "item.refreshed", itemId: "88", statusCode: 0 },
      });
      // Simulate 5 crashes (attempts=5, expired lease).
      rows[0]!.status = "processing";
      rows[0]!.attempts = 5;
      rows[0]!.lockedUntil = new Date(nowMs - 1_000);

      let handlerRan = false;
      const deadLetters: number[] = [];
      const drainer = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        maxAttempts: 5,
        clock,
        onDeadLetter: ({ attempts }) => deadLetters.push(attempts),
        handlers: {
          bridge: async () => {
            handlerRan = true;
          },
        },
      });

      await drainer.drainOnce();
      expect(handlerRan).toBe(false);
      expect(rows[0]!.status).toBe("dead_letter");
      expect(deadLetters).toEqual([6]);
    });

    test("AC-4: prunes done and dead_letter rows older than 14 days while keeping recent and pending rows", async () => {
      let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
      const clock = () => new Date(nowMs);
      const { repo, rows } = createMemoryInboxRepo(clock);

      await repo.enqueue({
        provider: "bridge",
        dedupKey: "old-done",
        eventType: "item.refreshed",
        resourceKey: "1",
        payloadMinimal: { type: "item.refreshed", itemId: "1", statusCode: 0 },
      });
      await repo.enqueue({
        provider: "bridge",
        dedupKey: "recent-done",
        eventType: "item.refreshed",
        resourceKey: "2",
        payloadMinimal: { type: "item.refreshed", itemId: "2", statusCode: 0 },
      });

      const drainer = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        retentionDays: 14,
        clock,
        handlers: { bridge: async () => {} },
      });

      await drainer.drainAll();
      // Backdate first row to 15 days ago; keep second row 1 day old.
      rows[0]!.processedAt = new Date(nowMs - 15 * 86_400_000);
      rows[1]!.processedAt = new Date(nowMs - 1 * 86_400_000);

      const pruned = await drainer.pruneExpired();
      expect(pruned).toBe(1);
      expect(rows.map((r) => r.dedupKey)).toEqual(["recent-done"]);
    });

    test("enforces bounded worker concurrency cap", async () => {
      const clock = () => new Date("2026-12-05T12:00:00.000Z");
      const { repo } = createMemoryInboxRepo(clock);

      for (let i = 1; i <= 6; i++) {
        await repo.enqueue({
          provider: "bridge",
          dedupKey: `item-${i}`,
          eventType: "item.refreshed",
          resourceKey: String(i),
          payloadMinimal: { type: "item.refreshed", itemId: String(i), statusCode: 0 },
        });
      }

      let active = 0;
      let peakActive = 0;
      const drainer = createWebhookInboxDrainer({
        repository: repo,
        shutdownTimeoutMs: 10_000,
        concurrency: 3,
        clock,
        handlers: {
          bridge: async () => {
            active += 1;
            peakActive = Math.max(peakActive, active);
            await Promise.resolve();
            await Promise.resolve();
            active -= 1;
          },
        },
      });

      await drainer.drainAll();
      expect(peakActive).toBeLessThanOrEqual(3);
      expect(peakActive).toBe(3);
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/webhooks/webhook-inbox.drainer.test.ts`
  Expected RED: `Cannot find module './webhook-inbox.drainer'`.

  **5b. Create** `apps/api/src/platform/webhooks/webhook-inbox.drainer.ts`:

  ```ts
  // apps/api/src/platform/webhooks/webhook-inbox.drainer.ts
  // Story 13-4 (ADR-0022). Bounded background drainer for `webhook_inbox`.
  //
  // Three wakeups:
  //   1. Immediate `kick()` after an HTTP router commits a new inbox row.
  //   2. Startup recovery inside `start()` (drains pending + expired leases).
  //   3. Periodic poll (`pollIntervalMs`, default 5 s) + 6-hourly retention
  //      pruning of `done`/`dead_letter` rows older than `retentionDays` (14 d).

  import type {
    WebhookInboxHandler,
    WebhookInboxRepository,
    WebhookInboxRow,
    WebhookProvider,
  } from "./webhook-inbox.types";

  const DEFAULT_CONCURRENCY = 4;
  const DEFAULT_MAX_ATTEMPTS = 5;
  const DEFAULT_BASE_BACKOFF_MS = 5_000;
  const DEFAULT_MAX_BACKOFF_MS = 300_000;
  const DEFAULT_POLL_INTERVAL_MS = 5_000;
  const DEFAULT_MIN_LEASE_MS = 90_000;
  const DEFAULT_RETENTION_DAYS = 14;
  const DEFAULT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1_000;

  export interface WebhookDeadLetterEvent {
    error: unknown;
    inboxId: string;
    provider: WebhookProvider;
    eventType: string;
    resourceKey: string;
    attempts: number;
  }

  export interface WebhookInboxDrainer {
    start(): void;
    stop(): void;
    kick(): void;
    drainOnce(): Promise<number>;
    drainAll(): Promise<number>;
    pruneExpired(): Promise<number>;
  }

  export function computeBackoffMs(
    attempt: number,
    baseBackoffMs = DEFAULT_BASE_BACKOFF_MS,
    maxBackoffMs = DEFAULT_MAX_BACKOFF_MS,
  ): number {
    const exponent = Math.max(0, attempt - 1);
    return Math.min(maxBackoffMs, baseBackoffMs * 2 ** exponent);
  }

  export function resolveLeaseMs(
    shutdownTimeoutMs: number,
    minLeaseMs = DEFAULT_MIN_LEASE_MS,
  ): number {
    return Math.max(minLeaseMs, shutdownTimeoutMs * 2);
  }

  function extractErrorMessage(err: unknown): string {
    if (err instanceof Error && err.message.trim().length > 0) return err.message;
    if (typeof err === "string" && err.trim().length > 0) return err;
    return "webhook processing failed";
  }

  export function createWebhookInboxDrainer(deps: {
    repository: WebhookInboxRepository;
    handlers: Partial<Record<WebhookProvider, WebhookInboxHandler>>;
    shutdownTimeoutMs: number;
    concurrency?: number;
    maxAttempts?: number;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    pollIntervalMs?: number;
    minLeaseMs?: number;
    retentionDays?: number;
    pruneIntervalMs?: number;
    clock?: () => Date;
    onDeadLetter?: (event: WebhookDeadLetterEvent) => void;
  }): WebhookInboxDrainer {
    const concurrency = Math.max(1, Math.floor(deps.concurrency ?? DEFAULT_CONCURRENCY));
    const maxAttempts = Math.max(1, Math.floor(deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
    const baseBackoffMs = deps.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    const maxBackoffMs = deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const leaseMs = resolveLeaseMs(deps.shutdownTimeoutMs, deps.minLeaseMs);
    const retentionDays = Math.min(30, Math.max(14, deps.retentionDays ?? DEFAULT_RETENTION_DAYS));
    const pruneIntervalMs = deps.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS;
    const clock = deps.clock ?? (() => new Date());

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    let claiming = false;
    let kickPending = false;
    let lastPrunedAtMs: number | null = null;
    const inFlight = new Set<Promise<void>>();

    function notifyDeadLetter(row: WebhookInboxRow, error: unknown): void {
      try {
        deps.onDeadLetter?.({
          error,
          inboxId: row.id,
          provider: row.provider,
          eventType: row.eventType,
          resourceKey: row.resourceKey,
          attempts: row.attempts,
        });
      } catch (err) {
        console.error("[webhook-inbox] onDeadLetter callback threw:", err);
      }
    }

    async function processRow(row: WebhookInboxRow): Promise<void> {
      // Poison-pill guard: if the process crashed maxAttempts times while
      // holding this row's lease, dead-letter immediately on reclaim instead of
      // re-executing a crashing handler.
      if (row.attempts > maxAttempts) {
        const error = new Error(
          `webhook_inbox lease expired after ${maxAttempts} attempts (provider=${row.provider}, event=${row.eventType})`,
        );
        const marked = await deps.repository.markDeadLetter({
          id: row.id,
          attempts: row.attempts,
          errorMessage: error.message,
          now: clock(),
        });
        if (marked) notifyDeadLetter(row, error);
        return;
      }

      const handler = deps.handlers[row.provider];
      if (!handler) {
        const error = new Error(`no webhook_inbox handler registered for provider "${row.provider}"`);
        const marked = await deps.repository.markDeadLetter({
          id: row.id,
          attempts: row.attempts,
          errorMessage: error.message,
          now: clock(),
        });
        if (marked) notifyDeadLetter(row, error);
        return;
      }

      try {
        await handler(row);
        await deps.repository.markDone({
          id: row.id,
          attempts: row.attempts,
          now: clock(),
        });
      } catch (err) {
        const failedAt = clock();
        const errorMessage = extractErrorMessage(err);
        if (row.attempts >= maxAttempts) {
          const marked = await deps.repository.markDeadLetter({
            id: row.id,
            attempts: row.attempts,
            errorMessage,
            now: failedAt,
          });
          if (marked) notifyDeadLetter(row, err);
        } else {
          const delayMs = computeBackoffMs(row.attempts, baseBackoffMs, maxBackoffMs);
          await deps.repository.scheduleRetry({
            id: row.id,
            attempts: row.attempts,
            nextRetryAt: new Date(failedAt.getTime() + delayMs),
            errorMessage,
            now: failedAt,
          });
        }
      }
    }

    function launchRow(row: WebhookInboxRow, retriggerOnFinish: boolean): Promise<void> {
      const task = processRow(row)
        .catch((err) => {
          console.warn(
            `[webhook-inbox] worker failed for ${row.id}: ${extractErrorMessage(err)}`,
          );
        })
        .finally(() => {
          inFlight.delete(task);
          if (retriggerOnFinish && !stopped) {
            kick();
          }
        });
      inFlight.add(task);
      return task;
    }

    async function claimAndLaunch(retriggerOnFinish: boolean): Promise<number> {
      if (stopped || claiming) return 0;
      const available = concurrency - inFlight.size;
      if (available <= 0) return 0;

      claiming = true;
      let claimed: WebhookInboxRow[];
      try {
        claimed = await deps.repository.claimBatch({
          limit: available,
          leaseMs,
          now: clock(),
        });
      } finally {
        claiming = false;
      }

      for (const row of claimed) {
        launchRow(row, retriggerOnFinish);
      }
      return claimed.length;
    }

    function kick(): void {
      if (stopped) return;
      if (claiming) {
        kickPending = true;
        return;
      }
      void claimAndLaunch(true)
        .catch((err) => {
          console.warn(`[webhook-inbox] claim failed: ${extractErrorMessage(err)}`);
        })
        .finally(() => {
          if (kickPending && !stopped) {
            kickPending = false;
            kick();
          }
        });
    }

    async function pruneExpired(): Promise<number> {
      const now = clock();
      const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
      lastPrunedAtMs = now.getTime();
      return deps.repository.pruneBefore(cutoff);
    }

    async function maybePrune(): Promise<void> {
      const nowMs = clock().getTime();
      if (lastPrunedAtMs !== null && nowMs - lastPrunedAtMs < pruneIntervalMs) return;
      await pruneExpired().catch((err) => {
        console.warn(`[webhook-inbox] prune failed: ${extractErrorMessage(err)}`);
      });
    }

    return {
      start() {
        stopped = false;
        if (pollTimer) return;
        // Immediate startup recovery for rows left pending or with expired
        // leases after a container deploy/crash.
        kick();
        pollTimer = setInterval(() => {
          kick();
          void maybePrune();
        }, pollIntervalMs);
      },

      stop() {
        stopped = true;
        kickPending = false;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      },

      kick,

      async drainOnce() {
        const count = await claimAndLaunch(false);
        if (inFlight.size > 0) {
          await Promise.all([...inFlight]);
        }
        return count;
      },

      async drainAll() {
        let total = 0;
        while (!stopped) {
          const claimed = await claimAndLaunch(false);
          total += claimed;
          if (inFlight.size === 0) break;
          // Wait for at least one worker to free a slot (or complete a resource
          // so the next serialized event for that resource becomes eligible).
          // oxlint-disable-next-line no-await-in-loop -- intentional event-loop drain until inbox is empty
          await Promise.race([...inFlight]);
        }
        if (inFlight.size > 0) {
          await Promise.all([...inFlight]);
        }
        return total;
      },

      pruneExpired,
    };
  }
  ```

  **5c. Create** `apps/api/src/platform/webhooks/index.ts`:

  ```ts
  // apps/api/src/platform/webhooks/index.ts
  // Barrel for the reusable durable Postgres webhook inbox (story 13-4, ADR-0022).

  export {
    WEBHOOK_PROVIDERS,
    WEBHOOK_STATUSES,
    type EnqueueWebhookInput,
    type EnqueueWebhookResult,
    type WebhookInboxEnqueuer,
    type WebhookInboxHandler,
    type WebhookInboxRepository,
    type WebhookInboxRow,
    type WebhookInboxStatus,
    type WebhookProvider,
  } from "./webhook-inbox.types";
  export { createWebhookInboxRepository } from "./webhook-inbox.repository";
  export {
    computeBackoffMs,
    createWebhookInboxDrainer,
    resolveLeaseMs,
    type WebhookDeadLetterEvent,
    type WebhookInboxDrainer,
  } from "./webhook-inbox.drainer";
  ```

  Run: `cd apps/api && bun test src/platform/webhooks`
  Expected GREEN: `0 fail`, exit `0`.

  Commit: `git add apps/api/src/platform/webhooks/webhook-inbox.drainer.ts apps/api/src/platform/webhooks/webhook-inbox.drainer.test.ts apps/api/src/platform/webhooks/index.ts && git commit -m "feat(#174): add bounded webhook_inbox drainer with lease recovery, backoff, and pruning"`

- [x] **T6 — Pure Bridge webhook envelope parser + body-identity `dedup_key` derivation (closing unsigned `t=` replay vector)** [AC: AC-2]

  **6a. Write the RED test** `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts`:

  ```ts
  // Story 13-4 (ADR-0022) — AC-2: minimal non-PII Bridge webhook envelope +
  // verified-body dedup_key derivation (never derived from unsigned t= header).
  import { createHash } from "node:crypto";
  import { describe, expect, test } from "bun:test";
  import { parseBridgeWebhookEnvelope } from "./bridge-webhook-envelope";

  const enc = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));

  describe("parseBridgeWebhookEnvelope (story 13-4 / AC-2)", () => {
    test("uses top-level event_id (or id) as tier-1 dedup_key and strips extra PII fields", () => {
      const event = {
        event_id: "evt_bridge_123",
        type: "item.refreshed",
        timestamp: 1700000000000,
        content: {
          item_id: 42,
          status_code: 0,
          user_email: "should-not-persist@example.com",
          iban: "FR7630006000011234567890189",
        },
      };
      const envelope = parseBridgeWebhookEnvelope(event, enc(event));
      expect(envelope).toEqual({
        provider: "bridge",
        dedupKey: "evt:evt_bridge_123",
        eventType: "item.refreshed",
        resourceKey: "42",
        payloadMinimal: {
          type: "item.refreshed",
          itemId: "42",
          statusCode: 0,
        },
      });
    });

    test("uses verified body timestamp as tier-2 dedup_key and distinguishes status_code=0 vs 1010", () => {
      const evt0 = {
        type: "item.refreshed",
        timestamp: 1700000000000,
        content: { item_id: 42, status_code: 0 },
      };
      const evt1010 = {
        type: "item.refreshed",
        timestamp: 1700000000000,
        content: { item_id: 42, status_code: 1010 },
      };
      const env0 = parseBridgeWebhookEnvelope(evt0, enc(evt0));
      const env1010 = parseBridgeWebhookEnvelope(evt1010, enc(evt1010));

      expect(env0?.dedupKey).toBe("ts:item.refreshed:42:0:1700000000000");
      expect(env1010?.dedupKey).toBe("ts:item.refreshed:42:1010:1700000000000");
      expect(env0?.dedupKey).not.toBe(env1010?.dedupKey);
    });

    test("falls back to sha256(rawBody) when body carries neither event_id nor timestamp", () => {
      const rawBody = new TextEncoder().encode(
        '{"type":"item.refreshed","content":{"item_id":42,"status_code":0}}',
      );
      const event = JSON.parse(new TextDecoder().decode(rawBody));
      const expectedHash = createHash("sha256").update(rawBody).digest("hex");

      const envelope = parseBridgeWebhookEnvelope(event, rawBody);
      expect(envelope?.dedupKey).toBe(`sha256:${expectedHash}`);
    });

    test("pins event_type to item.refreshed and returns null for non-actionable or malformed payloads", () => {
      expect(
        parseBridgeWebhookEnvelope(
          { type: "item.created", content: { item_id: 42 } },
          enc({ type: "item.created" }),
        ),
      ).toBeNull();
      expect(
        parseBridgeWebhookEnvelope(
          { type: "item.refreshed", content: {} },
          enc({ type: "item.refreshed", content: {} }),
        ),
      ).toBeNull();
      expect(parseBridgeWebhookEnvelope(null, enc(null))).toBeNull();
      expect(parseBridgeWebhookEnvelope("raw", enc("raw"))).toBeNull();
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts`
  Expected RED: `Cannot find module './bridge-webhook-envelope'`.

  **6b. Create** `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts`:

  ```ts
  // apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts
  // Story 13-4 (ADR-0022). Extracts a strictly non-PII minimal envelope and a
  // replay-resistant `dedupKey` from a verified Bridge webhook body.
  //
  // Lesson 2026-05-30 (pin client-controlled enums to the server-legitimate
  // subset): only `item.refreshed` events carrying a non-empty `content.item_id`
  // are enqueued; all other Bridge event types return `null` (204 no-op, zero
  // DB writes).
  //
  // Replay defense (ADR-0022): Bridge's HMAC signs ONLY `rawBody`, not the `t=`
  // signature header. Therefore `dedupKey` is NEVER derived from `t=`. Priority:
  //   1. `event_id` or `id` inside the verified JSON body (`evt:<id>`)
  //   2. `timestamp` inside the verified JSON body
  //      (`ts:item.refreshed:<itemId>:<statusCode>:<timestamp>`)
  //   3. SHA-256 of the raw verified body bytes (`sha256:<hex>`)

  import { createHash } from "node:crypto";
  import type { EnqueueWebhookInput } from "../../../platform/webhooks";

  const BRIDGE_ACTIONABLE_EVENT_TYPE = "item.refreshed" as const;

  export interface BridgeWebhookMinimalPayload {
    type: typeof BRIDGE_ACTIONABLE_EVENT_TYPE;
    itemId: string;
    statusCode: number | null;
  }

  function readNonEmptyId(value: unknown): string | null {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
    return null;
  }

  export function parseBridgeWebhookEnvelope(
    event: unknown,
    rawBody: Uint8Array,
  ): EnqueueWebhookInput | null {
    if (!event || typeof event !== "object" || Array.isArray(event)) return null;
    const record = event as Record<string, unknown>;
    if (record.type !== BRIDGE_ACTIONABLE_EVENT_TYPE) return null;

    const content = record.content;
    if (!content || typeof content !== "object" || Array.isArray(content)) return null;
    const contentRecord = content as Record<string, unknown>;

    const itemId = readNonEmptyId(contentRecord.item_id);
    if (!itemId) return null;

    const rawStatusCode = contentRecord.status_code;
    const statusCode =
      typeof rawStatusCode === "number" && Number.isFinite(rawStatusCode) ? rawStatusCode : null;

    const bodyEventId = readNonEmptyId(record.event_id) ?? readNonEmptyId(record.id);
    const bodyTimestamp = readNonEmptyId(record.timestamp);

    let dedupKey: string;
    if (bodyEventId !== null) {
      dedupKey = `evt:${bodyEventId}`;
    } else if (bodyTimestamp !== null) {
      dedupKey = `ts:${BRIDGE_ACTIONABLE_EVENT_TYPE}:${itemId}:${statusCode ?? "none"}:${bodyTimestamp}`;
    } else {
      const digest = createHash("sha256").update(rawBody).digest("hex");
      dedupKey = `sha256:${digest}`;
    }

    const payloadMinimal: BridgeWebhookMinimalPayload = {
      type: BRIDGE_ACTIONABLE_EVENT_TYPE,
      itemId,
      statusCode,
    };

    return {
      provider: "bridge",
      dedupKey,
      eventType: BRIDGE_ACTIONABLE_EVENT_TYPE,
      resourceKey: itemId,
      payloadMinimal: payloadMinimal as unknown as Record<string, unknown>,
    };
  }
  ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts`
  Expected GREEN: `4 pass`, `0 fail`, exit `0`.

  Commit: `git add apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts && git commit -m "feat(#174): derive Bridge webhook minimal envelope and body-identity dedup_key"`

- [x] **T7 — Fix per-item webhook serialization (`1010` never dropped behind `0`) and transient error propagation in `bank-aggregator.service.ts`** [AC: AC-3, AC-4]

  **7a. Append RED tests to** `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts` (directly after the existing `handleWebhookEvent rejects malformed event silently (no throw)` test):

  ```ts
  // Story 13-4 (ADR-0022 / AC-3): distinct status_code transition (1010) arriving
  // while status_code=0 is in flight MUST execute in order and NEVER be dropped.
  test("handleWebhookEvent serializes status_code=1010 after an in-flight status_code=0 without dropping sca_required (story 13-4 / AC-3)", async () => {
    const { repo, provider, transactionsService, accountsService } = makeStubs();
    repo.findOwnersByProviderItemId = async () => [{ userId: "u", connectionId: "bnk_x" }];
    repo.findByIdForUser = async () => ({
      connection: {
        id: "bnk_x",
        userId: "u",
        provider: "bridge",
        providerItemId: "42",
        status: "active",
        displayName: null,
        lastRefreshedAt: null,
        lastSyncedAt: null,
        createdAt: new Date().toISOString(),
      },
    });

    const timeline: string[] = [];
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    provider.listTransactions = async () => {
      timeline.push("refresh:start");
      await refreshGate;
      timeline.push("refresh:end");
      return {
        transactions: [],
        latestUpdatedAt: null,
        oldestUpdatedAt: null,
        truncated: false,
      };
    };
    repo.setStatus = async (_userId, _connectionId, status) => {
      timeline.push(`status:${status}`);
    };

    const svc = createBankAggregatorService({
      repository: repo,
      provider,
      transactionsService,
      accountsService,
      listAllActiveConnections: async () => [],
    });

    const first = svc.handleWebhookEvent({
      type: "item.refreshed",
      content: { item_id: 42, status_code: 0 },
    });
    const second = svc.handleWebhookEvent({
      type: "item.refreshed",
      content: { item_id: 42, status_code: 1010 },
    });

    await Promise.resolve();
    expect(timeline).toEqual(["refresh:start"]);

    releaseRefresh();
    await Promise.all([first, second]);
    expect(timeline).toEqual(["refresh:start", "refresh:end", "status:sca_required"]);
  });

  // Story 13-4 (ADR-0022 / AC-4): transient provider failure propagates so the
  // durable inbox drainer retries with backoff; terminal states (sca_required /
  // revoked) do not throw or burn retries.
  test("handleWebhookEvent propagates transient refresh errors for inbox retry but skips terminal sca_required/revoked errors (story 13-4 / AC-4)", async () => {
    const { repo, provider, transactionsService, accountsService } = makeStubs();
    repo.findOwnersByProviderItemId = async () => [{ userId: "u", connectionId: "bnk_x" }];
    repo.findByIdForUser = async () => ({
      connection: {
        id: "bnk_x",
        userId: "u",
        provider: "bridge",
        providerItemId: "42",
        status: "active",
        displayName: null,
        lastRefreshedAt: null,
        lastSyncedAt: null,
        createdAt: new Date().toISOString(),
      },
    });
    provider.listAccounts = async () => {
      throw new Error("bridge 503 timeout");
    };

    const svc = createBankAggregatorService({
      repository: repo,
      provider,
      transactionsService,
      accountsService,
      listAllActiveConnections: async () => [],
    });

    await expect(
      svc.handleWebhookEvent({ type: "item.refreshed", content: { item_id: 42, status_code: 0 } }),
    ).rejects.toThrow("bridge 503 timeout");

    // Now simulate an already-revoked connection: terminal, must resolve cleanly.
    repo.findByIdForUser = async () => ({
      connection: {
        id: "bnk_x",
        userId: "u",
        provider: "bridge",
        providerItemId: "42",
        status: "revoked",
        displayName: null,
        lastRefreshedAt: null,
        lastSyncedAt: null,
        createdAt: new Date().toISOString(),
      },
    });
    await expect(
      svc.handleWebhookEvent({ type: "item.refreshed", content: { item_id: 42, status_code: 0 } }),
    ).resolves.toBeUndefined();
  });
  ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/bank-aggregator.service.test.ts`
  Expected RED: the two new story 13-4 tests fail (`status:sca_required` is dropped and `bridge 503 timeout` is swallowed).

  **7b. Modify** `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`:
  - Add `import { isPekuloError } from "../../common/errors";` under the `hashUserId` import.
  - Directly above `createBankAggregatorService`, add:

    ```ts
    // Story 13-4 (ADR-0022): domain states where retrying a status_code=0 refresh
    // cannot succeed — skip cleanly rather than burning inbox retries or paging
    // GlitchTip as a dead-letter.
    const TERMINAL_WEBHOOK_REFRESH_ERROR_CODES = new Set([
      "BANK_SCA_REQUIRED",
      "BANK_CONNECTION_REVOKED",
      "BANK_CONNECTION_NOT_FOUND",
    ]);

    interface ItemWebhookQueueState {
      tail: Promise<void>;
      pendingByStatus: Map<string, Promise<void>>;
    }
    ```
  - Replace `const inFlightByItem = new Map<string, Promise<void>>();` with:

    ```ts
      // Story 13-4 (ADR-0022): per-item ordered webhook queue. Identical
      // concurrent transitions (same providerItemId + statusCode) still coalesce,
      // while distinct transitions (e.g. status_code=1010 arriving during an
      // in-flight status_code=0 refresh) chain sequentially behind `tail` so
      // `sca_required` is never dropped.
      const webhookQueueByItem = new Map<string, ItemWebhookQueueState>();
    ```
  - In `handleWebhookWork`, replace the `if (statusCode === 0) { ... }` block with:

    ```ts
        if (statusCode === 0) {
          // Bridge scheduler refreshed the item — pull new transactions for
          // every owning user (in practice, exactly one). Terminal connection
          // states (sca_required/revoked/not_found) skip cleanly; transient
          // provider/DB errors propagate so webhook_inbox retries with backoff.
          const owners = await deps.repository.findOwnersByProviderItemId("bridge", providerItemId);
          let firstTransientError: unknown = null;
          for (const o of owners) {
            try {
              // oxlint-disable-next-line no-await-in-loop -- serial by design: per-owner refresh with error isolation
              await refreshConnectionImpl(o.userId, { connectionId: o.connectionId });
            } catch (err) {
              if (isPekuloError(err) && TERMINAL_WEBHOOK_REFRESH_ERROR_CODES.has(err.code)) {
                console.warn(
                  `[bank-aggregator] webhook refresh skip ${o.connectionId}: ${err.code}`,
                );
                continue;
              }
              console.warn(
                `[bank-aggregator] webhook refresh transient failure ${o.connectionId}: ${
                  err instanceof Error ? err.message : "unknown"
                }`,
              );
              if (firstTransientError === null) firstTransientError = err;
            }
          }
          if (firstTransientError !== null) throw firstTransientError;
          return;
        }
    ```
  - Replace the entire `async handleWebhookEvent(event) { ... },` method with:

    ```ts
        async handleWebhookEvent(event) {
          if (!event || typeof event !== "object") return;
          const evt = event as {
            type?: string;
            content?: { item_id?: number | string; status_code?: number | null };
          };
          if (evt.type !== "item.refreshed") return;
          const providerItemId =
            evt.content?.item_id !== undefined ? String(evt.content.item_id) : null;
          const rawStatusCode = evt.content?.status_code;
          const statusCode = typeof rawStatusCode === "number" ? rawStatusCode : undefined;
          if (!providerItemId) return;

          const statusKey = statusCode !== undefined ? String(statusCode) : "missing";
          let state = webhookQueueByItem.get(providerItemId);
          if (!state) {
            state = { tail: Promise.resolve(), pendingByStatus: new Map() };
            webhookQueueByItem.set(providerItemId, state);
          }

          const sameTransition = state.pendingByStatus.get(statusKey);
          if (sameTransition) {
            await sameTransition;
            return;
          }

          const currentState = state;
          const work = currentState.tail.then(() => handleWebhookWork(providerItemId, statusCode));
          currentState.pendingByStatus.set(statusKey, work);
          // Swallow rejection on the shared tail so a failed refresh never blocks
          // a subsequent transition (e.g. status_code=1010) queued behind it.
          currentState.tail = work.catch(() => {});

          try {
            await work;
          } finally {
            if (currentState.pendingByStatus.get(statusKey) === work) {
              currentState.pendingByStatus.delete(statusKey);
            }
            if (
              currentState.pendingByStatus.size === 0 &&
              webhookQueueByItem.get(providerItemId) === currentState
            ) {
              webhookQueueByItem.delete(providerItemId);
            }
          }
        },
    ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/bank-aggregator.service.test.ts`
  Expected GREEN: `0 fail`, exit `0`.

  Commit: `git add apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts && git commit -m "fix(#174): serialize distinct webhook status transitions per item and propagate transient failures"`

- [x] **T8 — Persist verified Bridge webhooks to `webhook_inbox` before returning `204` in `bridge-webhook-router.ts` and update router/security/perimeter tests** [AC: AC-1, AC-2]

  **8a. Replace** `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.test.ts` with comprehensive RED tests covering AC-1, AC-2, modified-`t=` replay dedup, DB outage `503`, non-actionable `204` with zero writes, and `413` fast-path:

  ```ts
  // Story 5-6 (AC-3, AC-9) + Story 13-4 (AC-1, AC-2, ADR-0022, NFR-33):
  //   - invalid signature → 401 < 100 ms, ZERO rows written to webhook_inbox
  //   - body > 256 KB → 413 fast-path, ZERO rows written
  //   - valid item.refreshed → committed to webhook_inbox BEFORE 204 + kicks drainer
  //   - replay with modified t= header → deduplicated, ZERO duplicate kicks
  //   - non-actionable event type → 204, ZERO rows written
  //   - inbox persistence failure → 503 (never ACKs 204 on unpersisted event)

  import { describe, expect, test } from "bun:test";
  import { createHmac } from "node:crypto";
  import type { Env } from "../../../config/env";
  import type { EnqueueWebhookInput, WebhookInboxEnqueuer } from "../../../platform/webhooks";
  import { createBridgeWebhookRouter } from "./bridge-webhook-router";

  const SECRET = "fake-aaaaaaaaaaaaaaaaaaaaaaaa";

  function makeEnv(): Env {
    return {
      BRIDGE_WEBHOOK_SIGNING_SECRET: SECRET,
      BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS: undefined,
    } as unknown as Env;
  }

  function makeMemoryEnqueuer() {
    const seen = new Set<string>();
    const persisted: EnqueueWebhookInput[] = [];
    const inbox: WebhookInboxEnqueuer = {
      async enqueue(input) {
        const key = `${input.provider}:${input.dedupKey}`;
        if (seen.has(key)) return { inserted: false, id: null };
        seen.add(key);
        persisted.push(input);
        return { inserted: true, id: `whk_${String(persisted.length).padStart(21, "0")}` };
      },
    };
    return { inbox, persisted };
  }

  function signBody(bodyStr: string, tsSec: number): string {
    const hex = createHmac("sha256", SECRET).update(bodyStr).digest("hex");
    return `t=${tsSec},v1=${hex}`;
  }

  describe("createBridgeWebhookRouter (story 13-4)", () => {
    test("AC-1: invalid signature → 401 within 100 ms with zero webhook_inbox writes", async () => {
      const { inbox, persisted } = makeMemoryEnqueuer();
      let kicked = 0;
      const router = createBridgeWebhookRouter({
        env: makeEnv(),
        inbox,
        onEnqueued: () => {
          kicked += 1;
        },
      });
      const startedAt = performance.now();
      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=deadbeef" },
          body: JSON.stringify({ type: "item.refreshed", content: { item_id: 1, status_code: 0 } }),
        }),
      );
      const elapsed = performance.now() - startedAt;
      expect(res.status).toBe(401);
      expect(elapsed).toBeLessThan(100);
      expect(persisted).toHaveLength(0);
      expect(kicked).toBe(0);
    });

    test("AC-2: valid signature commits minimal envelope BEFORE returning 204 and kicks drainer", async () => {
      const { inbox, persisted } = makeMemoryEnqueuer();
      let kicked = 0;
      const router = createBridgeWebhookRouter({
        env: makeEnv(),
        inbox,
        onEnqueued: () => {
          kicked += 1;
        },
      });
      const bodyStr = JSON.stringify({
        type: "item.refreshed",
        timestamp: 1700000000000,
        content: { item_id: 1, status_code: 0, iban: "FR7600000000000000000000000" },
      });
      const nowSec = Math.floor(Date.now() / 1000);

      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": signBody(bodyStr, nowSec),
          },
          body: bodyStr,
        }),
      );

      expect(res.status).toBe(204);
      expect(persisted).toHaveLength(1);
      expect(persisted[0]).toEqual({
        provider: "bridge",
        dedupKey: "ts:item.refreshed:1:0:1700000000000",
        eventType: "item.refreshed",
        resourceKey: "1",
        payloadMinimal: { type: "item.refreshed", itemId: "1", statusCode: 0 },
      });
      expect(kicked).toBe(1);
    });

    test("AC-2: replayed request with modified t= header is deduplicated with no duplicate kick", async () => {
      const { inbox, persisted } = makeMemoryEnqueuer();
      let kicked = 0;
      const router = createBridgeWebhookRouter({
        env: makeEnv(),
        inbox,
        onEnqueued: () => {
          kicked += 1;
        },
      });
      const bodyStr = JSON.stringify({
        type: "item.refreshed",
        content: { item_id: 42, status_code: 0 },
      });
      const nowSec = Math.floor(Date.now() / 1000);

      const first = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": signBody(bodyStr, nowSec - 10),
          },
          body: bodyStr,
        }),
      );
      const replay = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // Modified unsigned t= header over the identical signed body:
            "bridgeapi-signature": signBody(bodyStr, nowSec),
          },
          body: bodyStr,
        }),
      );

      expect(first.status).toBe(204);
      expect(replay.status).toBe(204);
      expect(persisted).toHaveLength(1);
      expect(kicked).toBe(1);
    });

    test("non-actionable event type returns 204 with zero inbox writes", async () => {
      const { inbox, persisted } = makeMemoryEnqueuer();
      const router = createBridgeWebhookRouter({ env: makeEnv(), inbox });
      const bodyStr = JSON.stringify({ type: "item.created", content: { item_id: 42 } });
      const nowSec = Math.floor(Date.now() / 1000);

      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": signBody(bodyStr, nowSec),
          },
          body: bodyStr,
        }),
      );

      expect(res.status).toBe(204);
      expect(persisted).toHaveLength(0);
    });

    test("returns 503 when webhook_inbox insert fails (never ACKs 204 on unpersisted event)", async () => {
      const failingInbox: WebhookInboxEnqueuer = {
        enqueue: async () => {
          throw new Error("postgres unavailable");
        },
      };
      const router = createBridgeWebhookRouter({ env: makeEnv(), inbox: failingInbox });
      const bodyStr = JSON.stringify({
        type: "item.refreshed",
        content: { item_id: 42, status_code: 0 },
      });
      const nowSec = Math.floor(Date.now() / 1000);

      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": signBody(bodyStr, nowSec),
          },
          body: bodyStr,
        }),
      );

      expect(res.status).toBe(503);
    });

    test("body > 256 KB → 413 fast-path with zero inbox writes (AC-9)", async () => {
      const { inbox, persisted } = makeMemoryEnqueuer();
      const router = createBridgeWebhookRouter({ env: makeEnv(), inbox });
      const huge = "x".repeat(300_000);
      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=deadbeef" },
          body: huge,
        }),
      );
      expect(res.status).toBe(413);
      expect(persisted).toHaveLength(0);
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/services/bridge-webhook-router.test.ts`
  Expected RED: router still expects `service` instead of `inbox`.

  **8b. Replace** `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts` with:

  ```ts
  // apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts
  // Elysia router for /internal/bridge/webhook. Raw body capture via onParse so
  // HMAC verification operates on unparsed bytes (Bridge docs are explicit:
  // "It is mandatory to use the raw request body").
  //
  // AC-1 / NFR-33: 401 within 100 ms on invalid signature, zero DB writes,
  // zero payload bytes in logs. Body > 256 KB → 413 fast-path before HMAC.
  // AC-2 / ADR-0022: persist minimal non-PII envelope to Postgres `webhook_inbox`
  // via ON CONFLICT DO NOTHING BEFORE returning 204, then kick the drainer.
  // Return 503 if DB persistence fails so Bridge retries instead of losing events.

  import { Elysia } from "elysia";
  import type { Env } from "../../../config/env";
  import type { WebhookInboxEnqueuer } from "../../../platform/webhooks";
  import { parseBridgeWebhookEnvelope } from "./bridge-webhook-envelope";
  import { verifyBridgeSignature } from "./webhook-verifier";

  const MAX_WEBHOOK_BYTES = 256_000;

  export function createBridgeWebhookRouter(args: {
    env: Env;
    inbox: WebhookInboxEnqueuer;
    onEnqueued?: () => void;
  }) {
    const { env, inbox, onEnqueued } = args;
    const secrets: string[] = [];
    if (env.BRIDGE_WEBHOOK_SIGNING_SECRET) secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET);
    if (env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS) {
      secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS);
    }

    return new Elysia({ name: "bridge-webhook" })
      .onParse(async ({ request, contentType }) => {
        // Capture raw body for HMAC. Return the buffer so handlers receive `body`
        // as a Uint8Array. We do NOT parse JSON here — verification first.
        if (contentType?.startsWith("application/json")) {
          const buf = new Uint8Array(await request.arrayBuffer());
          return buf;
        }
      })
      .post("/internal/bridge/webhook", async ({ body, headers, set }) => {
        const startedAt = performance.now();
        const rawBody = body instanceof Uint8Array ? body : new Uint8Array();

        if (rawBody.byteLength > MAX_WEBHOOK_BYTES) {
          set.status = 413;
          return new Response(null, { status: 413 });
        }

        const result = verifyBridgeSignature({
          rawBody,
          header: headers["bridgeapi-signature"] ?? null,
          secrets,
        });

        if (!result.valid) {
          set.status = 401;
          const elapsed = performance.now() - startedAt;
          console.warn(`[bridge-webhook] reject ${result.reason} in ${elapsed.toFixed(2)} ms`);
          return new Response(null, { status: 401 });
        }

        // Parse JSON AFTER verify. A valid HMAC over malformed JSON is a Bridge
        // bug — return 400 so they retry rather than silently failing the dispatch.
        let event: unknown;
        try {
          event = JSON.parse(new TextDecoder().decode(rawBody));
        } catch {
          set.status = 400;
          return new Response(null, { status: 400 });
        }

        // Pin event_type to server-legitimate subset (lesson 2026-05-30).
        // Non-actionable events return 204 without bloating webhook_inbox.
        const envelope = parseBridgeWebhookEnvelope(event, rawBody);
        if (!envelope) {
          return new Response(null, { status: 204 });
        }

        try {
          const enqueued = await inbox.enqueue(envelope);
          if (enqueued.inserted) {
            onEnqueued?.();
          }
        } catch (err) {
          console.error(
            `[bridge-webhook] inbox persist failed: ${
              err instanceof Error ? err.message : "unknown"
            }`,
          );
          set.status = 503;
          return new Response(null, { status: 503 });
        }

        return new Response(null, { status: 204 });
      });
  }
  ```

  **8c. Update the two test callers of `createBridgeWebhookRouter`:**
  - In `apps/api/src/modules/bank-aggregator/bank-aggregator.security.test.ts`, replace:

    ```ts
        const router = createBridgeWebhookRouter({ env, service: svc });
    ```
    with:

    ```ts
        const router = createBridgeWebhookRouter({
          env,
          inbox: { enqueue: async () => ({ inserted: true, id: "whk_test" }) },
        });
    ```
  - In `apps/api/src/app.perimeter.test.ts`, delete line `import type { BankAggregatorService } from "./modules/bank-aggregator/bank-aggregator.service";` and replace:

    ```ts
      let webhookDispatches = 0;
      const bankService = {
        handleWebhookEvent: async () => {
          webhookDispatches += 1;
        },
      } as unknown as BankAggregatorService;
      const webhookRouter = createBridgeWebhookRouter({
        env: { BRIDGE_WEBHOOK_SIGNING_SECRET: WEBHOOK_SECRET } as unknown as Env,
        service: bankService,
      });
    ```
    with:

    ```ts
      let webhookDispatches = 0;
      const webhookRouter = createBridgeWebhookRouter({
        env: { BRIDGE_WEBHOOK_SIGNING_SECRET: WEBHOOK_SECRET } as unknown as Env,
        inbox: {
          enqueue: async () => {
            webhookDispatches += 1;
            return { inserted: true, id: `whk_${webhookDispatches}` };
          },
        },
      });
    ```

  Run: `cd apps/api && bun test src/modules/bank-aggregator/services/bridge-webhook-router.test.ts src/modules/bank-aggregator/bank-aggregator.security.test.ts src/app.perimeter.test.ts`
  Expected GREEN: `0 fail`, exit `0`.

  Commit: `git add apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.test.ts apps/api/src/modules/bank-aggregator/bank-aggregator.security.test.ts apps/api/src/app.perimeter.test.ts && git commit -m "feat(#174): persist verified Bridge webhooks to webhook_inbox before returning 204"`

- [x] **T9 — Wire `webhookInboxRepository` + `webhookInboxDrainer` into `bank-aggregator.module.ts`, `bootstrap/schedulers.ts`, and `bootstrap/runtime-dependencies.ts`** [AC: AC-2, AC-3, AC-4]

  **9a. Update RED test** `apps/api/src/bootstrap/schedulers.test.ts` — replace the file with:

  ```ts
  import { describe, expect, mock, test } from "bun:test";
  import { startSchedulers, stopSchedulers } from "./schedulers";

  const makeScheduler = () => ({ start: mock(() => {}), stop: mock(() => {}) });
  const makeDeps = () => {
    const bank = makeScheduler();
    const backfill = makeScheduler();
    const webhookDrainer = makeScheduler();
    return {
      bank,
      backfill,
      webhookDrainer,
      deps: {
        bankAggregatorModule: { scheduledTask: bank },
        suggestionBackfillTask: backfill,
        webhookInboxDrainer: webhookDrainer,
      },
    };
  };

  // Regression guard for the cadenz-review 6-4 BLOCKER + story 13-4 (ADR-0022):
  // every background scheduler MUST be started and stopped through schedulers.ts.
  describe("bootstrap schedulers — wiring guard", () => {
    test("startSchedulers boots bank-refresh, suggestion-backfill, AND webhook-inbox drainer", () => {
      const { bank, backfill, webhookDrainer, deps } = makeDeps();
      startSchedulers(deps);
      expect(bank.start).toHaveBeenCalledTimes(1);
      expect(backfill.start).toHaveBeenCalledTimes(1);
      expect(webhookDrainer.start).toHaveBeenCalledTimes(1);
    });

    test("stopSchedulers stops all three schedulers", () => {
      const { bank, backfill, webhookDrainer, deps } = makeDeps();
      stopSchedulers(deps);
      expect(bank.stop).toHaveBeenCalledTimes(1);
      expect(backfill.stop).toHaveBeenCalledTimes(1);
      expect(webhookDrainer.stop).toHaveBeenCalledTimes(1);
    });
  });
  ```

  Run: `cd apps/api && bun test src/bootstrap/schedulers.test.ts`
  Expected RED: `webhookDrainer.start` / `webhookDrainer.stop` not called.

  **9b. Modify** `apps/api/src/bootstrap/schedulers.ts`:

  ```ts
  // apps/api/src/bootstrap/schedulers.ts
  // Boot/teardown for the app's background schedulers. Extracted from app.ts so
  // the wiring is a unit-testable pure function — cadenz-review (story 6-4) caught
  // the suggestion-backfill sweep being CONSTRUCTED but never `.start()`ed: it
  // was buried inline in startServer (too heavyweight to unit-test), so the
  // documented "completeness net" silently never ran. All background tasks live
  // here now and are guarded by schedulers.test.ts.

  interface Scheduler {
    start(): void;
    stop(): void;
  }

  export interface SchedulerDeps {
    // Story 5-6 — bank-refresh cron.
    bankAggregatorModule: { scheduledTask: Scheduler };
    // Story 6-4 — hourly LLM-categorisation backfill sweep.
    suggestionBackfillTask: Scheduler;
    // Story 13-4 (ADR-0022) — durable webhook_inbox drainer (Bridge + future Stripe/RC).
    webhookInboxDrainer: Scheduler;
  }

  export function startSchedulers(deps: SchedulerDeps): void {
    deps.bankAggregatorModule.scheduledTask.start();
    deps.suggestionBackfillTask.start();
    deps.webhookInboxDrainer.start();
  }

  export function stopSchedulers(deps: SchedulerDeps): void {
    deps.bankAggregatorModule.scheduledTask.stop();
    deps.suggestionBackfillTask.stop();
    deps.webhookInboxDrainer.stop();
  }
  ```

  **9c. Modify** `apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts`:
  - Add imports:

    ```ts
    import {
      createWebhookInboxRepository,
      type WebhookInboxEnqueuer,
    } from "../../platform/webhooks";
    ```
  - Extend `deps` of `createBankAggregatorModule` with:

    ```ts
      // Story 13-4 (ADR-0022) — shared webhook_inbox enqueuer + drainer kick.
      // Defaults to a repository over deps.prismaService so smoke tests stay
      // backwards-compatible while runtime-dependencies shares one instance.
      webhookInbox?: WebhookInboxEnqueuer;
      onWebhookEnqueued?: () => void;
    ```
  - Replace `const webhookRouter = createBridgeWebhookRouter({ env: deps.env, service });` with:

    ```ts
      const webhookInbox =
        deps.webhookInbox ??
        createWebhookInboxRepository({ prismaService: deps.prismaService, clock: deps.clock });
      const webhookRouter = createBridgeWebhookRouter({
        env: deps.env,
        inbox: webhookInbox,
        onEnqueued: deps.onWebhookEnqueued,
      });
    ```

  **9d. Modify** `apps/api/src/bootstrap/runtime-dependencies.ts`:
  - Add imports:

    ```ts
    import { captureWebhookDeadLetter } from "../platform/observability";
    import {
      createWebhookInboxDrainer,
      createWebhookInboxRepository,
      type WebhookInboxDrainer,
      type WebhookInboxRepository,
    } from "../platform/webhooks";
    ```
  - Add to `RuntimeDeps`:

    ```ts
      webhookInboxRepository: WebhookInboxRepository;
      webhookInboxDrainer: WebhookInboxDrainer;
    ```
  - Before `const bankAggregatorModule = createBankAggregatorModule({ ... });`, construct the shared repository and kick holder:

    ```ts
      // Story 13-4 (ADR-0022) — shared durable webhook inbox repository. Created
      // before bankAggregatorModule so Bridge (and future Stripe/RevenueCat)
      // routers persist verified events before returning 204 and kick the drainer.
      const webhookInboxRepository = createWebhookInboxRepository({ prismaService });
      let kickWebhookDrainer: () => void = () => {};
    ```
  - Pass `webhookInbox: webhookInboxRepository` and `onWebhookEnqueued: () => kickWebhookDrainer()` into `createBankAggregatorModule({ ... })`.
  - Directly after `bankAggregatorModule` is created, construct `webhookInboxDrainer` and bind `kickWebhookDrainer`:

    ```ts
      const webhookInboxDrainer = createWebhookInboxDrainer({
        repository: webhookInboxRepository,
        shutdownTimeoutMs: input.env.SHUTDOWN_TIMEOUT_MS,
        onDeadLetter: captureWebhookDeadLetter,
        handlers: {
          bridge: async (row) => {
            const payload = row.payloadMinimal as {
              type?: string;
              itemId?: string;
              statusCode?: number | null;
            };
            await bankAggregatorModule.service.handleWebhookEvent({
              type: payload.type ?? row.eventType,
              content: {
                item_id: payload.itemId ?? row.resourceKey,
                status_code: payload.statusCode ?? undefined,
              },
            });
          },
        },
      });
      kickWebhookDrainer = () => webhookInboxDrainer.kick();
    ```
  - Include `webhookInboxRepository` and `webhookInboxDrainer` in the object returned by `createRuntimeDependencies`.

  Run: `cd apps/api && bun test src/bootstrap/schedulers.test.ts src/modules/bank-aggregator/bank-aggregator.module.test.ts && bun run typecheck`
  Expected GREEN: `0 fail`; `tsc --noEmit` exits `0` with no output.

  Commit: `git add apps/api/src/bootstrap/schedulers.ts apps/api/src/bootstrap/schedulers.test.ts apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts apps/api/src/bootstrap/runtime-dependencies.ts && git commit -m "feat(#174): wire durable webhook_inbox drainer into bank-aggregator and bootstrap schedulers"`

- [x] **T10 — End-to-end webhook durability integration test, `docs/security.md` update, migration deploy, and full verification** [AC: AC-1, AC-2, AC-3, AC-4, AC-5]

  **10a. Create** `apps/api/src/modules/bank-aggregator/services/bridge-webhook-inbox.integration.test.ts`:

  ```ts
  // Story 13-4 (ADR-0022, NFR-33) — End-to-end integration of:
  //   bridge-webhook-router -> webhook_inbox -> WebhookInboxDrainer -> bank-aggregator.service
  // Verifies AC-1 (invalid HMAC -> 401 < 100ms, 0 rows), AC-2 (commit before 204
  // + replay with mutated t= deduped), AC-3 (status_code=1010 arriving during
  // status_code=0 executes in order without dropping sca_required), and AC-4
  // (expired lease reclaimed after crash / dead-letter GlitchTip alert).

  import { describe, expect, test } from "bun:test";
  import { createHmac } from "node:crypto";
  import type { Env } from "../../../config/env";
  import {
    createWebhookInboxDrainer,
    resolveLeaseMs,
    type EnqueueWebhookInput,
    type WebhookInboxRepository,
    type WebhookInboxRow,
  } from "../../../platform/webhooks";
  import type { AccountService } from "../../accounts/accounts.service";
  import type { TransactionsService } from "../../transactions/transactions.service";
  import type { BankAggregatorRepository } from "../bank-aggregator.repository";
  import { createBankAggregatorService } from "../bank-aggregator.service";
  import type { BankProvider } from "../bank-provider";
  import { createBridgeWebhookRouter } from "./bridge-webhook-router";

  const SECRET = "fake-cccccccccccccccccccccccc";

  function makeEnv(): Env {
    return {
      BRIDGE_WEBHOOK_SIGNING_SECRET: SECRET,
      BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS: undefined,
    } as unknown as Env;
  }

  function sign(bodyStr: string, tsSec: number): string {
    const hex = createHmac("sha256", SECRET).update(bodyStr).digest("hex");
    return `t=${tsSec},v1=${hex}`;
  }

  function makeInMemoryInbox(clock: () => Date) {
    const rows: WebhookInboxRow[] = [];
    let seq = 0;

    const repo: WebhookInboxRepository = {
      async enqueue(input: EnqueueWebhookInput) {
        if (rows.some((r) => r.provider === input.provider && r.dedupKey === input.dedupKey)) {
          return { inserted: false, id: null };
        }
        seq += 1;
        const now = clock();
        const id = `whk_${String(seq).padStart(21, "0")}`;
        rows.push({
          id,
          provider: input.provider,
          dedupKey: input.dedupKey,
          eventType: input.eventType,
          resourceKey: input.resourceKey,
          payloadMinimal: { ...input.payloadMinimal },
          status: "pending",
          attempts: 0,
          nextRetryAt: now,
          lockedUntil: null,
          lastError: null,
          processedAt: null,
          createdAt: now,
        });
        return { inserted: true, id };
      },
      async claimBatch({ limit, leaseMs, now: explicitNow }) {
        const now = explicitNow ?? clock();
        const active = new Set(
          rows
            .filter(
              (r) =>
                r.status === "processing" &&
                r.lockedUntil !== null &&
                r.lockedUntil.getTime() > now.getTime(),
            )
            .map((r) => `${r.provider}:${r.resourceKey}`),
        );
        const byResource = new Map<string, WebhookInboxRow>();
        const ordered = [...rows].sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
        );
        for (const r of ordered) {
          const k = `${r.provider}:${r.resourceKey}`;
          if (active.has(k) || byResource.has(k)) continue;
          const duePending = r.status === "pending" && r.nextRetryAt.getTime() <= now.getTime();
          const expiredLease =
            r.status === "processing" &&
            (r.lockedUntil === null || r.lockedUntil.getTime() <= now.getTime());
          if (duePending || expiredLease) byResource.set(k, r);
        }
        const picked = [...byResource.values()].slice(0, Math.max(0, limit));
        const lockedUntil = new Date(now.getTime() + leaseMs);
        return picked.map((r) => {
          r.status = "processing";
          r.attempts += 1;
          r.lockedUntil = lockedUntil;
          return { ...r, payloadMinimal: { ...r.payloadMinimal } };
        });
      },
      async markDone({ id, attempts, now: explicitNow }) {
        const row = rows.find(
          (r) => r.id === id && r.status === "processing" && r.attempts === attempts,
        );
        if (!row) return false;
        row.status = "done";
        row.lockedUntil = null;
        row.processedAt = explicitNow ?? clock();
        return true;
      },
      async scheduleRetry({ id, attempts, nextRetryAt, errorMessage }) {
        const row = rows.find(
          (r) => r.id === id && r.status === "processing" && r.attempts === attempts,
        );
        if (!row) return false;
        row.status = "pending";
        row.lockedUntil = null;
        row.nextRetryAt = nextRetryAt;
        row.lastError = errorMessage;
        return true;
      },
      async markDeadLetter({ id, attempts, errorMessage, now: explicitNow }) {
        const row = rows.find(
          (r) => r.id === id && r.status === "processing" && r.attempts === attempts,
        );
        if (!row) return false;
        row.status = "dead_letter";
        row.lockedUntil = null;
        row.lastError = errorMessage;
        row.processedAt = explicitNow ?? clock();
        return true;
      },
      async pruneBefore() {
        return 0;
      },
    };
    return { repo, rows };
  }

  describe("Bridge webhook durable inbox flow (story 13-4)", () => {
    test("AC-1..AC-3: rejects invalid HMAC, deduplicates mutated-t= replay, and processes 0 -> 1010 in order", async () => {
      let nowMs = Date.now();
      const clock = () => new Date(nowMs);
      const { repo: inboxRepo, rows } = makeInMemoryInbox(clock);

      const timeline: string[] = [];
      const bankRepo = {
        findOwnersByProviderItemId: async () => [{ userId: "u1", connectionId: "bnk_1" }],
        findByIdForUser: async () => ({
          connection: {
            id: "bnk_1",
            userId: "u1",
            provider: "bridge",
            providerItemId: "42",
            status: "active",
            displayName: null,
            lastRefreshedAt: null,
            lastSyncedAt: null,
            createdAt: new Date(nowMs).toISOString(),
          },
        }),
        findProviderUserUuid: async () => "bridge-u1",
        setLastSyncedAt: async () => {},
        setLastRefreshedAt: async () => {},
        setStatus: async (_u: string, _c: string, status: string) => {
          timeline.push(`status:${status}`);
        },
      } as unknown as BankAggregatorRepository;

      let releaseRefresh!: () => void;
      const refreshGate = new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });
      const provider = {
        listAccounts: async () => [],
        listTransactions: async () => {
          timeline.push("refresh:start");
          await refreshGate;
          timeline.push("refresh:end");
          return {
            transactions: [],
            latestUpdatedAt: null,
            oldestUpdatedAt: null,
            truncated: false,
          };
        },
      } as unknown as BankProvider;

      const bankService = createBankAggregatorService({
        repository: bankRepo,
        provider,
        transactionsService: {
          importFromProvider: async () => ({ persisted: 0, skipped: 0 }),
        } as unknown as TransactionsService,
        accountsService: {
          findByProviderKey: async () => null,
          findOrCreateAutoFromProvider: async () => null,
        } as unknown as AccountService,
        listAllActiveConnections: async () => [],
        clock,
      });

      const router = createBridgeWebhookRouter({ env: makeEnv(), inbox: inboxRepo });

      // AC-1: invalid HMAC -> 401, 0 rows
      const invalidRes = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=bad" },
          body: JSON.stringify({ type: "item.refreshed", content: { item_id: 42, status_code: 0 } }),
        }),
      );
      expect(invalidRes.status).toBe(401);
      expect(rows).toHaveLength(0);

      // AC-2: valid status_code=0 committed before 204; replay with mutated t= deduplicated
      const body0 = JSON.stringify({
        type: "item.refreshed",
        timestamp: 1700000001000,
        content: { item_id: 42, status_code: 0 },
      });
      const nowSec = Math.floor(nowMs / 1000);
      const res0 = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": sign(body0, nowSec - 5),
          },
          body: body0,
        }),
      );
      const res0Replay = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": sign(body0, nowSec),
          },
          body: body0,
        }),
      );
      expect(res0.status).toBe(204);
      expect(res0Replay.status).toBe(204);
      expect(rows).toHaveLength(1);

      const drainer = createWebhookInboxDrainer({
        repository: inboxRepo,
        shutdownTimeoutMs: 10_000,
        clock,
        handlers: {
          bridge: async (row) => {
            await bankService.handleWebhookEvent({
              type: row.eventType,
              content: {
                item_id: row.resourceKey,
                status_code: row.payloadMinimal.statusCode as number | undefined,
              },
            });
          },
        },
      });

      // Start draining status_code=0 (pauses at refreshGate).
      const draining = drainer.drainAll();
      await Promise.resolve();
      await Promise.resolve();
      expect(timeline).toEqual(["refresh:start"]);

      // AC-3: status_code=1010 arrives while status_code=0 is in flight.
      nowMs += 50;
      const body1010 = JSON.stringify({
        type: "item.refreshed",
        timestamp: 1700000002000,
        content: { item_id: 42, status_code: 1010 },
      });
      const res1010 = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": sign(body1010, Math.floor(nowMs / 1000)),
          },
          body: body1010,
        }),
      );
      expect(res1010.status).toBe(204);
      expect(rows).toHaveLength(2);

      // Release status_code=0 -> drainer immediately runs status_code=1010 next.
      releaseRefresh();
      await draining;

      expect(timeline).toEqual(["refresh:start", "refresh:end", "status:sca_required"]);
      expect(rows.every((r) => r.status === "done")).toBe(true);
    });

    test("AC-4: crashed processing lease is reclaimed after expiry and dead-letters to GlitchTip on persistent outage", async () => {
      let nowMs = Date.now();
      const clock = () => new Date(nowMs);
      const { repo: inboxRepo, rows } = makeInMemoryInbox(clock);

      const bankRepo = {
        findOwnersByProviderItemId: async () => [{ userId: "u1", connectionId: "bnk_1" }],
        findByIdForUser: async () => ({
          connection: {
            id: "bnk_1",
            userId: "u1",
            provider: "bridge",
            providerItemId: "42",
            status: "active",
            displayName: null,
            lastRefreshedAt: null,
            lastSyncedAt: null,
            createdAt: new Date(nowMs).toISOString(),
          },
        }),
        findProviderUserUuid: async () => "bridge-u1",
      } as unknown as BankAggregatorRepository;

      const bankService = createBankAggregatorService({
        repository: bankRepo,
        provider: {
          listAccounts: async () => {
            throw new Error("bridge outage");
          },
        } as unknown as BankProvider,
        transactionsService: {} as unknown as TransactionsService,
        accountsService: {} as unknown as AccountService,
        listAllActiveConnections: async () => [],
        clock,
      });

      const router = createBridgeWebhookRouter({ env: makeEnv(), inbox: inboxRepo });
      const bodyStr = JSON.stringify({
        type: "item.refreshed",
        timestamp: 1700000009000,
        content: { item_id: 42, status_code: 0 },
      });
      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "bridgeapi-signature": sign(bodyStr, Math.floor(nowMs / 1000)),
          },
          body: bodyStr,
        }),
      );
      expect(res.status).toBe(204);

      // Simulate container 1 claiming and crashing mid-flight.
      const leaseMs = resolveLeaseMs(10_000);
      await inboxRepo.claimBatch({ limit: 1, leaseMs });
      expect(rows[0]!.status).toBe("processing");
      expect(rows[0]!.attempts).toBe(1);

      // Container 2 boots after lease expires; maxAttempts=2 -> fails once -> dead_letter + GlitchTip.
      nowMs += leaseMs;
      const alerts: string[] = [];
      const drainer = createWebhookInboxDrainer({
        repository: inboxRepo,
        shutdownTimeoutMs: 10_000,
        maxAttempts: 2,
        clock,
        onDeadLetter: (evt) => alerts.push(`${evt.provider}:${evt.eventType}:${evt.attempts}`),
        handlers: {
          bridge: async (row) => {
            await bankService.handleWebhookEvent({
              type: row.eventType,
              content: {
                item_id: row.resourceKey,
                status_code: row.payloadMinimal.statusCode as number | undefined,
              },
            });
          },
        },
      });

      await drainer.drainOnce();
      expect(rows[0]!.status).toBe("dead_letter");
      expect(alerts).toEqual(["bridge:item.refreshed:2"]);
    });
  });
  ```

  **10b. Update** `docs/security.md` — directly after the `- **Single-container assumption:** ...` bullet inside `## API perimeter — CORS & rate limiting`, append a new subsection:

  ```markdown
  ## Durable webhook inbox (story 13-4, ADR-0022, NFR-33)

  - **HMAC-first fast-path:** `POST /internal/bridge/webhook` enforces the 256 KB body cap and raw-byte HMAC-SHA-256 verification before any JSON parsing or Postgres write — invalid signatures return HTTP `401` in `< 100 ms` with zero rows written to `webhook_inbox` and zero payload bytes logged.
  - **Commit before `204` + body-identity replay dedup:** Verified actionable events (`event_type` pinned to `"item.refreshed"`) are stripped to a minimal non-PII envelope (`{ type, itemId, statusCode }`) and persisted via `INSERT ... ON CONFLICT (provider, dedup_key) DO NOTHING` before returning HTTP `204` (or `503` if Postgres fails). Because Bridge signs only `rawBody` and not the `t=` header, `dedup_key` is derived strictly from the verified body (`event_id`/`id` → body `timestamp` → `sha256(rawBody)`), closing the unsigned `t=` replay vector.
  - **Ordered draining, crash recovery, and dead-letter alerting:** `apps/api/src/platform/webhooks/webhook-inbox.drainer.ts` (wired into `bootstrap/schedulers.ts`) drains via `FOR UPDATE SKIP LOCKED` with a bounded 4-worker cap, strict per-`(provider, resource_key)` FIFO serialization (so `status_code=1010` / `sca_required` arriving during an in-flight `status_code=0` refresh is never dropped), a crash-recovery lease `locked_until` (`Math.max(90 s, 2 × SHUTDOWN_TIMEOUT_MS)`), compare-and-swap attempt fencing, exponential backoff (`5 s → 10 s → 20 s → 40 s`), fail-open GlitchTip dead-letter alerts after 5 attempts (plus poison-pill crash-loop protection), and automatic 14-day pruning of `done`/`dead_letter` rows.
  - **RLS posture:** `webhook_inbox` holds no `user_id` and no PII; RLS is **enabled with 0 policies** (deny-all to PostgREST `anon`/`authenticated`; `apps/api` connects via the service role), mirroring `merchant_logo_cache` and `provider_logo_cache`.
  ```

  **10c. Apply the migration locally if `DATABASE_URL` points to a reachable Postgres (lesson 2026-06-05), and run the full verification suite:**

  Run:
  ```bash
  bun --filter='@pekulo/api' run prisma:migrate:deploy || echo "NOTE: local DB unreachable — verify migration in CI/Dokploy"
  bun --filter='@pekulo/api' run test
  bun --filter='@pekulo/api' run typecheck
  bun --filter='@pekulo/api' run db:rls-migration-audit
  bun run prisma:check
  bun run lint
  ```
  Expected GREEN: every test suite, `typecheck`, `db:rls-migration-audit`, `prisma:check`, and `lint` exits `0`.

  Commit: `git add apps/api/src/modules/bank-aggregator/services/bridge-webhook-inbox.integration.test.ts docs/security.md && git commit -m "test(#174): add durable webhook inbox integration tests and document posture"`

## Dev Notes

- **Architecture:** Implements [ADR-0022](file:///Users/fredyaba/Documents/Saas-projects/pekulo/docs/adr/0022-webhook-inbox-durability-and-api-security-perimeter.md) §Decision 1 (durable Postgres `webhook_inbox` shared with upcoming Stripe 14-4 and RevenueCat 15-4 webhooks). Follows [ADR-0012](file:///Users/fredyaba/Documents/Saas-projects/pekulo/docs/adr/0012-prisma-7-schema-folder-prefixed-ids.md) (`WebhookInbox: "whk"`), [ADR-0013](file:///Users/fredyaba/Documents/Saas-projects/pekulo/docs/adr/0013-prisma-rls-defense-in-depth.md) (RLS enabled with 0 policies on non-user system tables; userId-scoped writes inside `bank-aggregator.service.ts`), [ADR-0014](file:///Users/fredyaba/Documents/Saas-projects/pekulo/docs/adr/0014-prisma-migrations.md) (Prisma Migrate forward-only with manual RLS DDL), and [ADR-0015](file:///Users/fredyaba/Documents/Saas-projects/pekulo/docs/adr/0015-bank-aggregator-bridge-with-provider-abstraction.md) (Bridge webhook HMAC fast-path).
- **Commit prefix:** `feat(#174): …` / `fix(#174): …` / `test(#174): …` / `docs(#174): …`.
- **Testing:** `bun test` inside `apps/api` (`bun --filter='@pekulo/api' run test`). All time-dependent paths (lease expiry, exponential backoff, 14-day retention pruning) use an injected `clock` — never `sleep` (lesson 2026-06-02). Always run `prisma:generate` followed by `bun --filter='@pekulo/api' run typecheck` after schema edits (lesson 2026-06-01).
- **Dependencies:** Zero new npm packages — uses existing Prisma 7.8.0 (`@prisma/adapter-pg`), `node:crypto`, Elysia 1.4.28, and `@sentry/bun`.

### Existing code at write time (Step 0 verbatim quotes)

`apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts:17-84` (current):

```ts
export function createBridgeWebhookRouter(args: { env: Env; service: BankAggregatorService }) {
  const { env, service } = args;
  const secrets: string[] = [];
  if (env.BRIDGE_WEBHOOK_SIGNING_SECRET) secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET);
  if (env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS) {
    secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS);
  }

  return new Elysia({ name: "bridge-webhook" })
    .onParse(async ({ request, contentType }) => {
      // Capture raw body for HMAC. Return the buffer so handlers receive `body`
      // as a Uint8Array. We do NOT parse JSON here — verification first.
      if (contentType?.startsWith("application/json")) {
        const buf = new Uint8Array(await request.arrayBuffer());
        return buf;
      }
    })
    .post("/internal/bridge/webhook", async ({ body, headers, set }) => {
      const startedAt = performance.now();
      const rawBody = body instanceof Uint8Array ? body : new Uint8Array();

      if (rawBody.byteLength > MAX_WEBHOOK_BYTES) {
        set.status = 413;
        return new Response(null, { status: 413 });
      }

      const result = verifyBridgeSignature({
        rawBody,
        header: headers["bridgeapi-signature"] ?? null,
        secrets,
      });

      if (!result.valid) {
        set.status = 401;
        const elapsed = performance.now() - startedAt;
        console.warn(`[bridge-webhook] reject ${result.reason} in ${elapsed.toFixed(2)} ms`);
        return new Response(null, { status: 401 });
      }

      // Parse JSON AFTER verify. A valid HMAC over malformed JSON is a Bridge
      // bug — return 400 so they retry rather than silently failing the dispatch.
      let event: unknown;
      try {
        event = JSON.parse(new TextDecoder().decode(rawBody));
      } catch {
        set.status = 400;
        return new Response(null, { status: 400 });
      }

      void service.handleWebhookEvent(event).catch((err) => {
        console.warn(
          `[bridge-webhook] background dispatch failed: ${
            err instanceof Error ? err.message : "unknown"
          }`,
        );
      });
      return new Response(null, { status: 204 });
    });
}
```

This story replaces the `service` fire-and-forget dispatch with `inbox: WebhookInboxEnqueuer` + `onEnqueued?: () => void`, committing to `webhook_inbox` before returning `204` (or `503` on DB failure).

`apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts:142` & `456-473` & `586-620` (current):

```ts
  const inFlightByItem = new Map<string, Promise<void>>();
```

```ts
    if (statusCode === 0) {
      // Bridge scheduler refreshed the item — pull new transactions for
      // every owning user (in practice, exactly one).
      const owners = await deps.repository.findOwnersByProviderItemId("bridge", providerItemId);
      for (const o of owners) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- serial by design: per-owner refresh with error isolation
          await refreshConnectionImpl(o.userId, { connectionId: o.connectionId });
        } catch (err) {
          console.warn(
            `[bank-aggregator] webhook refresh skip ${o.connectionId}: ${
              err instanceof Error ? err.message : "unknown"
            }`,
          );
        }
      }
      return;
    }
```

```ts
    async handleWebhookEvent(event) {
      if (!event || typeof event !== "object") return;
      const evt = event as {
        type?: string;
        content?: { item_id?: number | string; status_code?: number };
      };
      if (evt.type !== "item.refreshed") return;
      const providerItemId =
        evt.content?.item_id !== undefined ? String(evt.content.item_id) : null;
      const statusCode = evt.content?.status_code;
      if (!providerItemId) return;

      const inFlight = inFlightByItem.get(providerItemId);
      if (inFlight) {
        await inFlight;
        return;
      }

      const work = handleWebhookWork(providerItemId, statusCode);
      inFlightByItem.set(providerItemId, work);
      try {
        await work;
      } finally {
        if (inFlightByItem.get(providerItemId) === work) {
          inFlightByItem.delete(providerItemId);
        }
      }
    },
```

This story replaces `inFlightByItem` with a per-item ordered queue (`webhookQueueByItem`) that preserves distinct `status_code` transitions (never dropping `1010` during an in-flight `0`) while still coalescing identical concurrent transitions, and propagates transient refresh errors while skipping terminal `BANK_SCA_REQUIRED` / `BANK_CONNECTION_REVOKED` / `BANK_CONNECTION_NOT_FOUND` states.

`apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts:22-67` (current):

```ts
export function createBankAggregatorModule(deps: {
  prismaService: PrismaService;
  env: Env;
  transactionsService: TransactionsService;
  accountsService: AccountService;
  clock?: () => Date;
  provider?: BankProvider;
  logos?: Pick<LogosService, "warmMany">;
  rateLimitEnforcedUpstream?: boolean;
}) {
  const repository = createBankAggregatorRepository({ prismaService: deps.prismaService });
  const provider = deps.provider ?? createBridgeProvider({ env: deps.env });
  const service = createBankAggregatorService({
    repository,
    provider,
    transactionsService: deps.transactionsService,
    accountsService: deps.accountsService,
    clock: deps.clock,
    logos: deps.logos,
    listAllActiveConnections: async () => {
      // oxlint-disable-next-line pekulo/no-prisma-query-without-user-id -- scheduler cross-user iteration
      const rows = (await deps.prismaService.client.bankConnection.findMany({
        where: { status: "active" },
        select: { id: true, userId: true },
      })) as Array<{ id: string; userId: string }>;
      return rows.map((r) => ({ userId: r.userId, connectionId: r.id }));
    },
  });
  const router = createBankAggregatorRouter({
    service,
    rateLimitEnforcedUpstream: deps.rateLimitEnforcedUpstream,
  });
  const webhookRouter = createBridgeWebhookRouter({ env: deps.env, service });
  const scheduledTask = createRefreshScheduler({ env: deps.env, service });
  return { service, repository, router, webhookRouter, scheduledTask };
}
```

This story adds optional `webhookInbox?: WebhookInboxEnqueuer` and `onWebhookEnqueued?: () => void` to `deps` and wires them into `createBridgeWebhookRouter`.

`apps/api/src/bootstrap/schedulers.ts:14-31` (current):

```ts
export interface SchedulerDeps {
  // Story 5-6 — bank-refresh cron.
  bankAggregatorModule: { scheduledTask: Scheduler };
  // Story 6-4 — hourly LLM-categorisation backfill sweep. The completeness net
  // that retries `failed`/pre-feature `autre` rows (see
  // suggestion-backfill-scheduler.ts); idempotent start/stop.
  suggestionBackfillTask: Scheduler;
}

export function startSchedulers(deps: SchedulerDeps): void {
  deps.bankAggregatorModule.scheduledTask.start();
  deps.suggestionBackfillTask.start();
}

export function stopSchedulers(deps: SchedulerDeps): void {
  deps.bankAggregatorModule.scheduledTask.stop();
  deps.suggestionBackfillTask.stop();
}
```

This story adds `webhookInboxDrainer: Scheduler` to `SchedulerDeps`, starting it in `startSchedulers` and stopping it in `stopSchedulers`.

`apps/api/src/database/id-prefixes.config.ts:83-87` (current):

```ts
  // AC-3 (verbatim from story 12-3):
  //   has its sensitive payload encrypted at rest with AES-256-GCM, and is registered
  //   in id-prefixes.config.ts, settings.export.ts, settings.deletion.ts, and rls-audit.ts.
  AdvisorySession: "advs",
} as const satisfies Record<string, string | null>;
```

This story adds `WebhookInbox: "whk",` directly below `AdvisorySession`.

`apps/api/scripts/rls-migration-audit.ts:30` (current):

```ts
const NON_USER_TABLES = new Set<string>(["merchant_logo_cache", "provider_logo_cache"]);
```

This story adds `"webhook_inbox"` to `NON_USER_TABLES`.

`apps/api/src/modules/settings/settings.export-map.guard.test.ts:99` & `settings.deletion-map.guard.test.ts:22` (current):

```ts
const NON_USER_MODELS = new Set<string>(["MerchantLogoCache", "ProviderLogoCache"]);
```

This story adds `"WebhookInbox"` to `NON_USER_MODELS` in both files.

`.oxlintrc.json:84-86` (current):

```json
            "prismaIdentifier": ["prisma", "tx", "client"],
            "unscopedModels": ["merchantLogoCache", "providerLogoCache"]
```

This story adds `"webhookInbox"` to `unscopedModels`.

`apps/api/src/platform/observability/sentry.ts:123-127` & `index.ts:5-7` (current):

```ts
export const captureApiError = createCaptureApiError(
  (error, context) =>
    Sentry.captureException(error, context as Parameters<typeof Sentry.captureException>[1]),
  () => Sentry.getClient() !== undefined,
);
```

```ts
export { startOtel, shutdownOtel, elysiaOtelHttpPlugin, endHttpServerSpan } from "./otel-sdk";
export { captureApiError, initErrorCapture } from "./sentry";
export type { CaptureApiErrorInput } from "./sentry";
```

This story adds `createCaptureWebhookDeadLetter` / `captureWebhookDeadLetter` and re-exports them from `platform/observability/index.ts`.

### File structure design (3-bullet template per file)

- **`apps/api/prisma/schema/webhook_inbox.prisma`**
  - Single responsibility: Declare the `WebhookInbox` Prisma model mapped to `webhook_inbox`.
  - Inputs + outputs: Consumes Prisma PostgreSQL datasource from `_base.prisma`; generates typed `webhookInbox` client delegate and DMMF metadata.
- **`apps/api/prisma/migrations/20261205140000_create_webhook_inbox/migration.sql`**
  - Single responsibility: Create the `webhook_inbox` table, `CHECK` constraints, unique/drain/prune indexes, and enable 0-policy deny-all RLS.
  - Inputs + outputs: Applied by `prisma migrate deploy` and audited by `rls-migration-audit.ts`.
- **`apps/api/src/platform/webhooks/webhook-inbox.types.ts`**
  - Single responsibility: Define closed provider/status unions and repository/enqueuer/handler port interfaces for the durable inbox.
  - Inputs + outputs: Zero external imports; exported via `platform/webhooks/index.ts`.
- **`apps/api/src/platform/webhooks/webhook-inbox.repository.ts`** (+ `.test.ts`)
  - Single responsibility: Execute idempotent Postgres `enqueue`, serialized `FOR UPDATE SKIP LOCKED` `claimBatch`, attempt-fenced status updates, and cutoff pruning.
  - Inputs + outputs: Imports `PrismaService` + `generateBase62Id` from `../../database`; exports `createWebhookInboxRepository`.
- **`apps/api/src/platform/webhooks/webhook-inbox.drainer.ts`** (+ `.test.ts`)
  - Single responsibility: Orchestrate bounded-concurrency draining, startup recovery, periodic polling, exponential backoff, poison-pill dead-lettering, GlitchTip notification, and 14-day pruning.
  - Inputs + outputs: Imports `WebhookInboxRepository` and provider handlers; exports `createWebhookInboxDrainer`, `computeBackoffMs`, `resolveLeaseMs`.
- **`apps/api/src/platform/webhooks/index.ts`**
  - Single responsibility: Expose the public surface of `apps/api/src/platform/webhooks`.
  - Inputs + outputs: Re-exports types, repository factory, and drainer factory.
- **`apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts`** (+ `.test.ts`)
  - Single responsibility: Filter verified Bridge payloads to `item.refreshed`, strip non-essential/PII fields, and derive body-identity `dedupKey` without `t=`.
  - Inputs + outputs: Imports `node:crypto` and `EnqueueWebhookInput`; exports `parseBridgeWebhookEnvelope`.
- **`apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts`** (+ `.test.ts`)
  - Single responsibility: Enforce 256 KB cap + raw-body HMAC verification, persist minimal Bridge envelopes to `webhook_inbox` before returning `204`, and kick the drainer.
  - Inputs + outputs: Imports `verifyBridgeSignature`, `parseBridgeWebhookEnvelope`, `WebhookInboxEnqueuer`; exports `createBridgeWebhookRouter`.
- **`apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`** (+ `.service.test.ts`)
  - Single responsibility: Serialize distinct Bridge webhook status transitions per `providerItemId` and propagate transient refresh errors while skipping terminal connection states.
  - Inputs + outputs: Imports `isPekuloError`; preserves `BankAggregatorService` public surface.
- **`apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts`**
  - Single responsibility: Wire `webhookInbox` and `onWebhookEnqueued` into `createBridgeWebhookRouter`.
  - Inputs + outputs: Accepts optional `webhookInbox` + `onWebhookEnqueued`; returns `{ service, repository, router, webhookRouter, scheduledTask }`.
- **`apps/api/src/platform/observability/sentry.ts`** (+ `index.ts`, `sentry.test.ts`)
  - Single responsibility: Provide fail-open GlitchTip capture for dead-lettered webhook inbox rows without HTTP `Request` context or PII.
  - Inputs + outputs: Uses `@sentry/bun`; exports `createCaptureWebhookDeadLetter` and `captureWebhookDeadLetter`.
- **`apps/api/src/bootstrap/schedulers.ts`** (+ `.test.ts`)
  - Single responsibility: Start and stop all background schedulers (`bankAggregatorModule.scheduledTask`, `suggestionBackfillTask`, `webhookInboxDrainer`).
  - Inputs + outputs: Accepts `SchedulerDeps`; exports `startSchedulers` and `stopSchedulers`.
- **`apps/api/src/bootstrap/runtime-dependencies.ts`**
  - Single responsibility: Compose the shared `webhookInboxRepository` and `webhookInboxDrainer`, binding the Bridge handler and GlitchTip dead-letter alert.
  - Inputs + outputs: Exposes `webhookInboxRepository` and `webhookInboxDrainer` on `RuntimeDeps`.
- **`apps/api/src/database/id-prefixes.config.ts`** (+ `.test.ts`), **`apps/api/scripts/rls-migration-audit.ts`** (+ `.test.ts`), **`apps/api/src/modules/settings/settings.{export,deletion}-map.guard.test.ts`**, **`.oxlintrc.json`**
  - Single responsibility: Register `WebhookInbox` / `webhook_inbox` across the static prefix, RLS, export/deletion, and lint governance gates.
  - Inputs + outputs: Consumed by Prisma extension, CI `rls-audit`, unit guard tests, and oxlint.
- **`apps/api/src/modules/bank-aggregator/services/bridge-webhook-inbox.integration.test.ts`**
  - Single responsibility: Verify the end-to-end router → inbox → drainer → bank-aggregator flow for AC-1..AC-4.
  - Inputs + outputs: Exercises `createBridgeWebhookRouter`, `createWebhookInboxDrainer`, and `createBankAggregatorService` together.
- **`apps/api/src/modules/bank-aggregator/bank-aggregator.security.test.ts`** & **`apps/api/src/app.perimeter.test.ts`**
  - Single responsibility: Adapt existing security/perimeter test harnesses to `createBridgeWebhookRouter`'s `inbox` dependency.
  - Inputs + outputs: Pass stub `WebhookInboxEnqueuer` into `createBridgeWebhookRouter`.
- **`docs/security.md`**
  - Single responsibility: Document the durable `webhook_inbox` RLS, replay-dedup, ordering, lease-recovery, and GlitchTip dead-letter posture.
  - Inputs + outputs: Security reference documentation kept in sync with shipped controls.

## File List

### Files to create
- `apps/api/prisma/schema/webhook_inbox.prisma`
- `apps/api/prisma/migrations/20261205140000_create_webhook_inbox/migration.sql`
- `apps/api/src/platform/webhooks/webhook-inbox.types.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.repository.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.repository.test.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.drainer.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.drainer.test.ts`
- `apps/api/src/platform/webhooks/index.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-inbox.integration.test.ts`

### Files to modify
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/scripts/rls-migration-audit.test.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `.oxlintrc.json`
- `apps/api/src/platform/observability/sentry.ts`
- `apps/api/src/platform/observability/sentry.test.ts`
- `apps/api/src/platform/observability/index.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.test.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.security.test.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/bootstrap/schedulers.ts`
- `apps/api/src/bootstrap/schedulers.test.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `docs/security.md`

## Dev Agent Record

### Summary

- **Model:** Gemini 4 Neon (High)
- **Started:** 2026-12-06T10:47:00Z
- **Completed:** 2026-12-06T10:59:00Z

Shipped the durable Postgres `webhook_inbox` subsystem (ADR-0022, NFR-33) shared by Bridge (13-4) and future Stripe (14-4) / RevenueCat (15-4) webhooks: Prisma schema + RLS 0-policy deny-all migration deployed to Postgres, full governance registration (`ID_PREFIXES: "whk"`, `NON_USER_TABLES`, export/deletion `NON_USER_MODELS`, `.oxlintrc.json#unscopedModels`), idempotent `ON CONFLICT DO NOTHING` repository with per-resource `FOR UPDATE SKIP LOCKED` claiming and attempt-fenced transitions, bounded 4-worker drainer with lease recovery, exponential backoff (`5 s → 10 s → 20 s → 40 s`), poison-pill dead-letter protection, fail-open GlitchTip alerting, and 14-day retention pruning. Updated `POST /internal/bridge/webhook` to persist stripped non-PII `item.refreshed` envelopes with body-derived `dedup_key` (closing the unsigned `t=` replay vector) before returning `204` (`503` on DB failure), serialized distinct per-item status transitions in `bank-aggregator.service.ts` so `status_code=1010` (`sca_required`) is never dropped behind an in-flight `status_code=0`, wired the drainer into `bootstrap/schedulers.ts` and `bootstrap/runtime-dependencies.ts`, and documented the posture in `docs/security.md`.

### Files changed

- `.oxlintrc.json`
- `apps/api/prisma/migrations/20261205140000_create_webhook_inbox/migration.sql`
- `apps/api/prisma/schema/webhook_inbox.prisma`
- `apps/api/scripts/rls-migration-audit.test.ts`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/bootstrap/schedulers.test.ts`
- `apps/api/src/bootstrap/schedulers.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.module.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.security.test.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.test.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-inbox.integration.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.test.ts`
- `apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/platform/observability/index.ts`
- `apps/api/src/platform/observability/sentry.test.ts`
- `apps/api/src/platform/observability/sentry.ts`
- `apps/api/src/platform/webhooks/index.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.drainer.test.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.drainer.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.repository.test.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.repository.ts`
- `apps/api/src/platform/webhooks/webhook-inbox.types.ts`
- `docs/security.md`
- `docs/state.yaml`
- `docs/stories/13-4-durable-webhook-inbox.md`

### Deviations

- Wired `bank-aggregator.module.ts` in T8 (alongside `bridge-webhook-router.ts`'s `service` → `inbox` signature change) rather than waiting for T9 so every individual commit passes `tsc --noEmit` (lesson 2026-06-01).
- Kept `BridgeWebhookMinimalPayload` unexported in `bridge-webhook-envelope.ts` per architecture R8 (unexported by default when only referenced inside the defining file).
- Replaced fragile `Promise.resolve()` microtask ticks in the `0 → 1010` serialization tests (`bank-aggregator.service.test.ts` and `bridge-webhook-inbox.integration.test.ts`) with a deterministic `refreshStarted` promise gate, and used `Object.assign` in `webhook-inbox.drainer.test.ts` poison-pill setup so TypeScript control-flow narrowing does not falsely narrow `rows[0]!.status` to `"processing"`.
- Rewrote `drainAll()`'s `while (!stopped)` loop to `for (;;) { if (stopped) break; ... }` with explicit `oxlint-disable-next-line no-await-in-loop` so `oxlint` reports zero new warnings on `apps/api`.
- Step 04 sub-agents were skipped because all target files were directly inspected on disk and zero new npm packages were added.

### Test output

```
bun run prisma:migrate:deploy             → Applied 20261205140000_create_webhook_inbox cleanly (exit 0)
Live Postgres smoke round-trip            → enqueue(true) / dup(false) / claimBatch(attempts=1) / markDone(true) / pruneBefore(1) / rowsecurity=true / policyCount=0
bun --filter='@pekulo/api' run test       → 1286 pass, 0 fail, 3644 expect() calls, 149 files, exit 0 (3.23 s)
bun --filter='@pekulo/api' run typecheck  → tsc --noEmit exit 0 (3.51 s)
bun --filter='@pekulo/api' run db:rls-migration-audit → [rls-migration-audit] OK — 23 user-data tables, exit 0
bun run prisma:check                      → All files formatted + schema valid, exit 0
bun run lint                              → Found 3 warnings and 0 errors (pre-existing apps/web warnings only, exit 0)
bun run format:check                      → All matched files use the correct format (4567 files, exit 0)
```

## Review Record

**Date:** 2026-12-06
**Auditors:** Spec, Code, Edge & Hallucination
**Verdict:** done

### Findings

#### Resolved
- [MAJOR] Per-resource FIFO ordering violation in `claimBatch` when an earlier event is in retry backoff [apps/api/src/platform/webhooks/webhook-inbox.repository.ts:138-166]
  - Source: Code + Edge & Hallucination
  - Resolution: `4284bde6` — added `head_per_resource` CTE selecting oldest non-terminal row per `(provider, resource_key)` before eligibility filtering, mirrored in in-memory fakes, and added regression test.
- [MAJOR] Unbounded `request.arrayBuffer()` allocation before the 256 KB cap on rate-limit-exempt webhook endpoint [apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts:33-48]
  - Source: Code
  - Resolution: `4284bde6` — added streaming `readBoundedBytes` with `Content-Length` fast-reject and immediate `reader.cancel()` on overflow, plus streaming abort test.
- [MINOR] Runtime drainer loop (`start`/`stop`/`kick`/`kickPending`/`retriggerOnFinish`/`maybePrune`) had zero unit test coverage [apps/api/src/platform/webhooks/webhook-inbox.drainer.ts:175-269]
  - Source: Code
  - Resolution: `4284bde6` — added runtime lifecycle tests in `webhook-inbox.drainer.test.ts` covering `start`/`stop`, `kick` coalescing, `retriggerOnFinish` chaining, and `maybePrune` interval throttling.
- [MINOR] `onEnqueued?.()` inside the DB `try/catch` converted a post-commit wakeup error into HTTP `503` [apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts:80-93]
  - Source: Edge & Hallucination + Code
  - Resolution: `4284bde6` — moved `onEnqueued?.()` outside the `enqueue` `try/catch` into its own warning-only handler preserving `204`, with unit test.
- [MINOR] Non-finite / non-positive numeric bounds (`NaN`, `Infinity`, `leaseMs <= 0`) bypassed validation [apps/api/src/platform/webhooks/webhook-inbox.repository.ts:131-135, apps/api/src/platform/webhooks/webhook-inbox.drainer.ts:53-58]
  - Source: Edge & Hallucination
  - Resolution: `4284bde6` — added `Number.isFinite` guards in `claimBatch` (`RangeError` on invalid `leaseMs`), `resolveLeaseMs`, and `createWebhookInboxDrainer`, with unit tests.
- [NIT] `pruneExpired()` updated `lastPrunedAtMs` before `pruneBefore(cutoff)` succeeded [apps/api/src/platform/webhooks/webhook-inbox.drainer.ts:231-244]
  - Source: Edge & Hallucination
  - Resolution: `4284bde6` — added `pruning` concurrency guard and moved `lastPrunedAtMs` update after `await deps.repository.pruneBefore(cutoff)`, with retry test.
- [NIT] Drainer pruning test omitted `dead_letter` and `pending` fixtures despite its title [apps/api/src/platform/webhooks/webhook-inbox.drainer.test.ts:393-429]
  - Source: Spec
  - Resolution: `4284bde6` — added `old-dead-letter` (pruned) and `old-pending` (kept) fixtures.
- [NIT] `handleWebhookEvent` coerced `content.item_id: null` to `"null"` [apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts:612-616]
  - Source: Code
  - Resolution: `4284bde6` — guarded on `typeof rawItemId === "string" || typeof rawItemId === "number"`, with unit test.
- [NIT] `webhookQueueByItem` could coalesce a newer same-status event ahead of an intervening queued status [apps/api/src/modules/bank-aggregator/bank-aggregator.service.ts:625-636]
  - Source: Edge & Hallucination
  - Resolution: `4284bde6` — switched to tail-only coalescing (`tailStatusKey` / `tailWork`) and added `0 -> 1010 -> 0` ordering test.
- [NIT] Empty/whitespace string error in `createCaptureWebhookDeadLetter` produced `new Error("")` [apps/api/src/platform/observability/sentry.ts:152-155]
  - Source: Edge & Hallucination
  - Resolution: `4284bde6` — guarded with `input.error.trim().length > 0`, with unit test.
- [NIT] No dedicated `console.warn` assertion for zero payload bytes logged in `bridge-webhook-router.test.ts` [apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.test.ts:52-75]
  - Source: Spec
  - Resolution: `4284bde6` — spied on `console.warn` in the AC-1 test and asserted body sentinel absence.

#### Dismissed
- None.

### Verification
- Test command: `bun --filter='@pekulo/api' run test && bun --filter='@pekulo/api' run typecheck && bun --filter='@pekulo/api' run db:rls-migration-audit && bun run prisma:check && bun run lint && bun run format:check`
- Test output (final pass at `4284bde6`): `1292 pass, 0 fail, 3675 expect() calls, 149 files, exit 0`; `tsc --noEmit` exit 0; `[rls-migration-audit] OK — 23 user-data tables`; `prisma:check` valid; `oxlint` 0 errors (0 warnings in `apps/api`); `oxfmt --check` exit 0.
- Visual verification: N/A (backend-only story).

### Ticket sync
- Ticket comment posted: https://github.com/yabafre/pekulo/issues/174#issuecomment-7456506703
- PR opened/updated: https://github.com/yabafre/pekulo/pull/202
