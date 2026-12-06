// AC-2 (verbatim from story 13-4-durable-webhook-inbox:23):
//   Given a valid signed Bridge item.refreshed webhook, When apps/api returns
//   HTTP 204, Then a minimal non-PII envelope is already committed to
//   webhook_inbox via idempotent INSERT ... ON CONFLICT (provider, dedup_key)
//   DO NOTHING.
// AC-3 (verbatim from story 13-4-durable-webhook-inbox:25):
//   both transitions are processed strictly in arrival order (0 then 1010) and
//   sca_required is never silently dropped, while distinct bank items drain
//   concurrently up to the bounded worker concurrency cap (4 workers).
// AC-4 (verbatim from story 13-4-durable-webhook-inbox:26-27):
//   attempt-fenced state transitions prevent a stalled worker whose lease
//   expired from overwriting a reclaimed row; automatically prunes
//   completed/dead-lettered rows older than 14 days.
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
    expect(sql).toContain("head_per_resource");
    expect(sql).toContain('DISTINCT ON ("provider", "resource_key")');
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(queryCalls[0]!.params).toContain(4);
    expect(queryCalls[0]!.params).toContainEqual(new Date(FIXED_NOW.getTime() + 90_000));
  });

  test("claimBatch returns empty array without querying when limit is <= 0 or non-finite, and rejects invalid leaseMs", async () => {
    const { prismaService, queryCalls } = makeFakePrisma();
    const repo = createWebhookInboxRepository({ prismaService, clock: () => FIXED_NOW });
    expect(await repo.claimBatch({ limit: 0, leaseMs: 90_000 })).toEqual([]);
    expect(await repo.claimBatch({ limit: Number.NaN, leaseMs: 90_000 })).toEqual([]);
    expect(await repo.claimBatch({ limit: Number.POSITIVE_INFINITY, leaseMs: 90_000 })).toEqual([]);
    await expect(repo.claimBatch({ limit: 1, leaseMs: 0 })).rejects.toThrow(RangeError);
    await expect(repo.claimBatch({ limit: 1, leaseMs: Number.NaN })).rejects.toThrow(RangeError);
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
