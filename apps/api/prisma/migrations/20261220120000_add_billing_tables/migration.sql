-- Hand-written migration (ADR-0014 + 2026-05-05 lesson).
-- Story 14-4 (#179, ADR-0021): Multi-grant subscription entitlements and
-- atomic Founder 100-spot reservation table.

CREATE TABLE IF NOT EXISTS "subscription_grants" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "external_subscription_id" TEXT NOT NULL,
    "external_customer_id" TEXT,
    "plan" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "is_founder" BOOLEAN NOT NULL DEFAULT false,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "current_period_end" TIMESTAMPTZ(6),
    "grace_until" TIMESTAMPTZ(6),
    "withdrawal_waived_at" TIMESTAMPTZ(6),
    "provider_event_at" TIMESTAMPTZ(6),
    "last_provider_event_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscription_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "subscription_grants_provider_ext_sub_uq"
  ON "subscription_grants" ("provider", "external_subscription_id");

CREATE INDEX IF NOT EXISTS "subscription_grants_user_status_idx"
  ON "subscription_grants" ("user_id", "status");

CREATE INDEX IF NOT EXISTS "subscription_grants_founder_status_idx"
  ON "subscription_grants" ("is_founder", "status");

DO $$ BEGIN
  ALTER TABLE "subscription_grants"
    ADD CONSTRAINT "subscription_grants_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Server-authoritative RLS (ADR-0013 + ADR-0021):
-- Owners may SELECT their own grants; PostgREST client roles may never
-- INSERT/UPDATE/DELETE entitlements directly. apps/api connects via
-- service-role and bypasses RLS.
ALTER TABLE "subscription_grants" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscription_grants_select_own" ON "subscription_grants";
CREATE POLICY "subscription_grants_select_own" ON "subscription_grants"
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "subscription_grants_deny_client_insert" ON "subscription_grants";
CREATE POLICY "subscription_grants_deny_client_insert" ON "subscription_grants"
  FOR INSERT WITH CHECK (false);

DROP POLICY IF EXISTS "subscription_grants_deny_client_update" ON "subscription_grants";
CREATE POLICY "subscription_grants_deny_client_update" ON "subscription_grants"
  FOR UPDATE USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "subscription_grants_deny_client_delete" ON "subscription_grants";
CREATE POLICY "subscription_grants_deny_client_delete" ON "subscription_grants"
  FOR DELETE USING (false);

CREATE TABLE IF NOT EXISTS "founder_reservations" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "stripe_session_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "withdrawal_waived_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "founder_reservations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "founder_reservations_stripe_session_id_uq"
  ON "founder_reservations" ("stripe_session_id");

CREATE INDEX IF NOT EXISTS "founder_reservations_status_expires_idx"
  ON "founder_reservations" ("status", "expires_at");

CREATE INDEX IF NOT EXISTS "founder_reservations_user_status_idx"
  ON "founder_reservations" ("user_id", "status");

DO $$ BEGIN
  ALTER TABLE "founder_reservations"
    ADD CONSTRAINT "founder_reservations_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "founder_reservations" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "founder_reservations_select_own" ON "founder_reservations";
CREATE POLICY "founder_reservations_select_own" ON "founder_reservations"
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "founder_reservations_deny_client_insert" ON "founder_reservations";
CREATE POLICY "founder_reservations_deny_client_insert" ON "founder_reservations"
  FOR INSERT WITH CHECK (false);

DROP POLICY IF EXISTS "founder_reservations_deny_client_update" ON "founder_reservations";
CREATE POLICY "founder_reservations_deny_client_update" ON "founder_reservations"
  FOR UPDATE USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "founder_reservations_deny_client_delete" ON "founder_reservations";
CREATE POLICY "founder_reservations_deny_client_delete" ON "founder_reservations"
  FOR DELETE USING (false);
