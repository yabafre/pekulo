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

function finiteOrDefault(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export function resolveLeaseMs(
  shutdownTimeoutMs: number,
  minLeaseMs = DEFAULT_MIN_LEASE_MS,
): number {
  const safeMin = Number.isFinite(minLeaseMs) && minLeaseMs > 0 ? minLeaseMs : DEFAULT_MIN_LEASE_MS;
  const safeShutdown =
    Number.isFinite(shutdownTimeoutMs) && shutdownTimeoutMs > 0 ? shutdownTimeoutMs : 0;
  return Math.max(safeMin, safeShutdown * 2);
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
  const concurrency = Math.max(
    1,
    Math.floor(finiteOrDefault(deps.concurrency, DEFAULT_CONCURRENCY)),
  );
  const maxAttempts = Math.max(
    1,
    Math.floor(finiteOrDefault(deps.maxAttempts, DEFAULT_MAX_ATTEMPTS)),
  );
  const baseBackoffMs = Math.max(1, finiteOrDefault(deps.baseBackoffMs, DEFAULT_BASE_BACKOFF_MS));
  const maxBackoffMs = Math.max(
    baseBackoffMs,
    finiteOrDefault(deps.maxBackoffMs, DEFAULT_MAX_BACKOFF_MS),
  );
  const pollIntervalMs = Math.max(
    1,
    finiteOrDefault(deps.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS),
  );
  const leaseMs = resolveLeaseMs(deps.shutdownTimeoutMs, deps.minLeaseMs);
  const retentionDays = Math.min(
    30,
    Math.max(14, finiteOrDefault(deps.retentionDays, DEFAULT_RETENTION_DAYS)),
  );
  const pruneIntervalMs = Math.max(
    1,
    finiteOrDefault(deps.pruneIntervalMs, DEFAULT_PRUNE_INTERVAL_MS),
  );
  const clock = deps.clock ?? (() => new Date());

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let claiming = false;
  let kickPending = false;
  let pruning = false;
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
        console.warn(`[webhook-inbox] worker failed for ${row.id}: ${extractErrorMessage(err)}`);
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
    const pruned = await deps.repository.pruneBefore(cutoff);
    lastPrunedAtMs = now.getTime();
    return pruned;
  }

  async function maybePrune(): Promise<void> {
    if (pruning) return;
    const nowMs = clock().getTime();
    if (lastPrunedAtMs !== null && nowMs - lastPrunedAtMs < pruneIntervalMs) return;
    pruning = true;
    try {
      await pruneExpired();
    } catch (err) {
      console.warn(`[webhook-inbox] prune failed: ${extractErrorMessage(err)}`);
    } finally {
      pruning = false;
    }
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
      for (;;) {
        if (stopped) break;
        // oxlint-disable-next-line no-await-in-loop -- intentional sequential batch claim until inbox is empty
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
