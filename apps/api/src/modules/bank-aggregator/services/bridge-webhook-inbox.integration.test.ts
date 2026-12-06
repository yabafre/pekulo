// Story 13-4 (ADR-0022, NFR-33) — End-to-end integration of:
//   bridge-webhook-router -> webhook_inbox -> WebhookInboxDrainer -> bank-aggregator.service
// AC-1 (verbatim from story 13-4-durable-webhook-inbox:22):
//   invalid HMAC -> 401 in < 100 ms with zero rows written to webhook_inbox.
// AC-2 (verbatim from story 13-4-durable-webhook-inbox:23):
//   valid signed item.refreshed commits minimal non-PII envelope BEFORE 204;
//   replay with modified t= header computes the exact same body-derived
//   dedup_key and is deduplicated.
// AC-3 (verbatim from story 13-4-durable-webhook-inbox:25):
//   status_code=1010 arriving while status_code=0 is in flight for the same
//   bank item executes strictly in arrival order (0 then 1010) and never
//   drops sca_required.
// AC-4 (verbatim from story 13-4-durable-webhook-inbox:26):
//   expired processing lease is reclaimed after container crash; persistent
//   failure transitions to dead_letter with a fail-open GlitchTip alert.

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
      const headByResource = new Map<string, WebhookInboxRow>();
      const ordered = [...rows].sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
      );
      for (const r of ordered) {
        if (r.status !== "pending" && r.status !== "processing") continue;
        const k = `${r.provider}:${r.resourceKey}`;
        if (!headByResource.has(k)) headByResource.set(k, r);
      }
      const eligible: WebhookInboxRow[] = [];
      for (const [k, r] of headByResource) {
        if (active.has(k)) continue;
        const duePending = r.status === "pending" && r.nextRetryAt.getTime() <= now.getTime();
        const expiredLease =
          r.status === "processing" &&
          (r.lockedUntil === null || r.lockedUntil.getTime() <= now.getTime());
        if (duePending || expiredLease) eligible.push(r);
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

    let markRefreshStarted!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      markRefreshStarted = resolve;
    });
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const provider = {
      listAccounts: async () => [],
      listTransactions: async () => {
        timeline.push("refresh:start");
        markRefreshStarted();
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
    await refreshStarted;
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
