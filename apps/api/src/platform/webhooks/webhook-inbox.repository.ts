// apps/api/src/platform/webhooks/webhook-inbox.repository.ts
// Story 13-4 (ADR-0022). Durable Postgres repository for `webhook_inbox`.
//
// Concurrency & ordering invariants:
//   - `enqueue`: single `INSERT ... ON CONFLICT (provider, dedup_key) DO NOTHING`
//     returning inserted=false on duplicates (zero race window).
//   - `claimBatch`: single CTE query selecting `head_per_resource` (oldest
//     non-terminal row per `(provider, resource_key)` ordered by
//     `created_at ASC, id ASC`) before filtering eligibility, plus
//     `active_resources` defense-in-depth and `FOR UPDATE SKIP LOCKED`. This
//     guarantees strict per-resource FIFO even when the head row is in retry
//     backoff, and reclaims crashed `'processing'` rows whose `locked_until <= now`.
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
      if (!Number.isFinite(limit)) return [];
      const safeLimit = Math.floor(limit);
      if (safeLimit <= 0) return [];
      if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
        throw new RangeError(
          `webhook_inbox claimBatch leaseMs must be a positive finite number, got ${leaseMs}`,
        );
      }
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
        head_per_resource AS (
          SELECT DISTINCT ON ("provider", "resource_key")
            "id",
            "provider",
            "resource_key",
            "status",
            "next_retry_at",
            "locked_until"
          FROM "webhook_inbox"
          WHERE "status" IN ('pending', 'processing')
          ORDER BY "provider", "resource_key", "created_at" ASC, "id" ASC
        ),
        eligible AS (
          SELECT h."id"
          FROM head_per_resource h
          WHERE (
            (h."status" = 'pending' AND h."next_retry_at" <= ${now})
            OR (h."status" = 'processing' AND (h."locked_until" IS NULL OR h."locked_until" <= ${now}))
          )
          AND NOT EXISTS (
            SELECT 1
            FROM active_resources ar
            WHERE ar."provider" = h."provider" AND ar."resource_key" = h."resource_key"
          )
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
