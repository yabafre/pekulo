// AC-3 (verbatim from story 13-4-durable-webhook-inbox:25):
//   Given a status_code=1010 (sca_required) webhook arriving while a
//   status_code=0 refresh is in flight for the same bank item, When the inbox
//   drains, Then both transitions are processed strictly in arrival order
//   (0 then 1010) and sca_required is never silently dropped, while distinct
//   bank items drain concurrently up to the bounded worker concurrency cap
//   (4 workers).
// AC-4 (verbatim from story 13-4-durable-webhook-inbox:26):
//   Given a container restart mid-processing or repeated transient refresh
//   failures, When the processing lease (locked_until, always strictly greater
//   than SHUTDOWN_TIMEOUT_MS) expires or the retry backoff elapses, Then the
//   drainer reclaims the row without double-claiming, retries with exponential
//   backoff (5 s, 10 s, 20 s, 40 s), transitions to dead_letter after 5 failed
//   attempts (or immediately on reclaim if crash loops exceed 5 attempts) with
//   a fail-open non-PII GlitchTip alert, and automatically prunes
//   completed/dead-lettered rows older than 14 days.
// All time-dependent paths use an injected clock (lesson 2026-06-02).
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

      const headByResource = new Map<string, WebhookInboxRow>();
      const ordered = [...rows].sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
      );
      for (const r of ordered) {
        if (r.status !== "pending" && r.status !== "processing") continue;
        const resKey = `${r.provider}:${r.resourceKey}`;
        if (!headByResource.has(resKey)) {
          headByResource.set(resKey, r);
        }
      }

      const eligible: WebhookInboxRow[] = [];
      for (const [resKey, r] of headByResource) {
        if (activeResources.has(resKey)) continue;
        const isDuePending = r.status === "pending" && r.nextRetryAt.getTime() <= now.getTime();
        const isExpiredProcessing =
          r.status === "processing" &&
          (r.lockedUntil === null || r.lockedUntil.getTime() <= now.getTime());
        if (isDuePending || isExpiredProcessing) {
          eligible.push(r);
        }
      }

      const picked = eligible
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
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
      const row = rows.find(
        (r) => r.id === id && r.status === "processing" && r.attempts === attempts,
      );
      if (!row) return false;
      row.status = "done";
      row.lockedUntil = null;
      row.lastError = null;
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

  test("resolveLeaseMs is always strictly greater than shutdownTimeoutMs and guards non-finite bounds", () => {
    expect(resolveLeaseMs(10_000)).toBe(90_000);
    expect(resolveLeaseMs(60_000)).toBe(120_000);
    expect(resolveLeaseMs(60_000)).toBeGreaterThan(60_000);
    expect(resolveLeaseMs(Number.NaN, Number.NaN)).toBe(90_000);
    expect(resolveLeaseMs(-5, -10)).toBe(90_000);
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
    Object.assign(rows[0]!, {
      status: "processing",
      attempts: 5,
      lockedUntil: new Date(nowMs - 1_000),
    });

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

  test("AC-3: head-of-line backoff blocks a newer event for the same resource from overtaking", async () => {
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
      dedupKey: "k-42-1010",
      eventType: "item.refreshed",
      resourceKey: "42",
      payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 1010 },
    });

    const processed: string[] = [];
    let failFirstOnce = true;
    const drainer = createWebhookInboxDrainer({
      repository: repo,
      shutdownTimeoutMs: 10_000,
      clock,
      handlers: {
        bridge: async (row) => {
          const code = row.payloadMinimal.statusCode;
          if (code === 0 && failFirstOnce) {
            failFirstOnce = false;
            throw new Error("transient 503");
          }
          processed.push(`${row.resourceKey}:${code}`);
        },
      },
    });

    // Event #1 fails and backs off (+5s). Event #2 must NOT overtake it at +1s.
    await drainer.drainOnce();
    expect(rows[0]!.status).toBe("pending");
    nowMs += 1_000;
    const claimedDuringBackoff = await drainer.drainOnce();
    expect(claimedDuringBackoff).toBe(0);
    expect(processed).toEqual([]);

    // Once backoff elapses, event #1 succeeds and event #2 runs strictly after.
    nowMs += 4_000;
    await drainer.drainAll();
    expect(processed).toEqual(["42:0", "42:1010"]);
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
    await repo.enqueue({
      provider: "bridge",
      dedupKey: "old-dead-letter",
      eventType: "item.refreshed",
      resourceKey: "3",
      payloadMinimal: { type: "item.refreshed", itemId: "3", statusCode: 0 },
    });

    const drainer = createWebhookInboxDrainer({
      repository: repo,
      shutdownTimeoutMs: 10_000,
      maxAttempts: 1,
      retentionDays: 14,
      clock,
      handlers: {
        bridge: async (row) => {
          if (row.dedupKey === "old-dead-letter") {
            throw new Error("permanent failure");
          }
        },
      },
    });

    await drainer.drainAll();
    // Add an old pending row that must never be pruned.
    await repo.enqueue({
      provider: "bridge",
      dedupKey: "old-pending",
      eventType: "item.refreshed",
      resourceKey: "4",
      payloadMinimal: { type: "item.refreshed", itemId: "4", statusCode: 0 },
    });
    rows[0]!.processedAt = new Date(nowMs - 15 * 86_400_000);
    rows[1]!.processedAt = new Date(nowMs - 1 * 86_400_000);
    rows[2]!.processedAt = new Date(nowMs - 15 * 86_400_000);
    rows[3]!.createdAt = new Date(nowMs - 20 * 86_400_000);

    const pruned = await drainer.pruneExpired();
    expect(pruned).toBe(2);
    expect(rows.map((r) => r.dedupKey)).toEqual(["recent-done", "old-pending"]);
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

  test("runtime kick() chains serialized same-resource events via retriggerOnFinish and coalesces overlapping kicks", async () => {
    let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
    const clock = () => new Date(nowMs);
    const { repo, rows } = createMemoryInboxRepo(clock);

    let claimCalls = 0;
    let releaseFirstClaim!: () => void;
    const firstClaimGate = new Promise<void>((resolve) => {
      releaseFirstClaim = resolve;
    });
    let allDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      allDone = resolve;
    });

    const wrappedRepo: WebhookInboxRepository = {
      ...repo,
      async claimBatch(args) {
        claimCalls += 1;
        if (claimCalls === 1) {
          await firstClaimGate;
        }
        return repo.claimBatch(args);
      },
      async markDone(args) {
        const ok = await repo.markDone(args);
        if (rows.length === 2 && rows.every((r) => r.status === "done")) {
          allDone();
        }
        return ok;
      },
    };

    await repo.enqueue({
      provider: "bridge",
      dedupKey: "k-rt-0",
      eventType: "item.refreshed",
      resourceKey: "42",
      payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 0 },
    });

    const processed: number[] = [];

    const drainer = createWebhookInboxDrainer({
      repository: wrappedRepo,
      shutdownTimeoutMs: 10_000,
      concurrency: Number.NaN,
      maxAttempts: Number.NaN,
      clock,
      handlers: {
        bridge: async (row) => {
          processed.push(row.payloadMinimal.statusCode as number);
        },
      },
    });

    // First kick holds `claiming = true`; second kick while claiming sets `kickPending = true`.
    drainer.kick();
    nowMs += 10;
    await repo.enqueue({
      provider: "bridge",
      dedupKey: "k-rt-1010",
      eventType: "item.refreshed",
      resourceKey: "42",
      payloadMinimal: { type: "item.refreshed", itemId: "42", statusCode: 1010 },
    });
    drainer.kick();

    releaseFirstClaim();
    await donePromise;

    expect(processed).toEqual([0, 1010]);
    expect(rows.every((r) => r.status === "done")).toBe(true);
    expect(claimCalls).toBeGreaterThanOrEqual(2);
  });

  test("start() drains on startup, throttles maybePrune() by interval, retries prune after transient error, and stop() halts polling", async () => {
    let nowMs = Date.parse("2026-12-05T12:00:00.000Z");
    const clock = () => new Date(nowMs);
    const { repo, rows } = createMemoryInboxRepo(clock);

    let pruneAttempts = 0;
    let pruneSucceeded = false;
    let markPruneDone!: () => void;
    const pruneSuccessGate = new Promise<void>((resolve) => {
      markPruneDone = resolve;
    });

    const wrappedRepo: WebhookInboxRepository = {
      ...repo,
      async pruneBefore(cutoff) {
        pruneAttempts += 1;
        if (pruneAttempts === 1) {
          throw new Error("transient prune db error");
        }
        const count = await repo.pruneBefore(cutoff);
        if (!pruneSucceeded) {
          pruneSucceeded = true;
          markPruneDone();
        }
        return count;
      },
    };

    await repo.enqueue({
      provider: "bridge",
      dedupKey: "k-startup",
      eventType: "item.refreshed",
      resourceKey: "7",
      payloadMinimal: { type: "item.refreshed", itemId: "7", statusCode: 0 },
    });

    let handled = 0;
    const drainer = createWebhookInboxDrainer({
      repository: wrappedRepo,
      shutdownTimeoutMs: 10_000,
      pollIntervalMs: 15,
      pruneIntervalMs: 60_000,
      clock,
      handlers: {
        bridge: async () => {
          handled += 1;
        },
      },
    });

    drainer.start();
    // Idempotent second start() must not register a duplicate timer.
    drainer.start();

    // Wait for first prune to fail and second tick to succeed (not blocked by 60_000ms interval!).
    await pruneSuccessGate;
    expect(handled).toBe(1);
    expect(rows[0]!.status).toBe("done");
    expect(pruneAttempts).toBe(2);

    // Additional poll ticks within pruneIntervalMs must NOT prune again.
    await new Promise((r) => setTimeout(r, 40));
    expect(pruneAttempts).toBe(2);

    // Stop halts polling and prevents further prune calls even after advancing clock.
    drainer.stop();
    nowMs += 120_000;
    await new Promise((r) => setTimeout(r, 40));
    expect(pruneAttempts).toBe(2);
  });
});
