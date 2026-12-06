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
