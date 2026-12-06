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
