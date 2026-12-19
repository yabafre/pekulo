-- Story 14-3 (#178): anonymous cookieless funnel analytics.
-- Non-user table: RLS ENABLED with 0 policies = deny-all to PostgREST
-- anon/authenticated roles; apps/api connects via service-role and bypasses RLS.

CREATE TABLE "funnel_events" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "funnel_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "funnel_events_event_created_at_idx" ON "funnel_events"("event", "created_at");

ALTER TABLE "funnel_events" ENABLE ROW LEVEL SECURITY;
