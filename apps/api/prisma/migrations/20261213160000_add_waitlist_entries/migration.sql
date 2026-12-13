-- Story 14-2 (#177): public pre-sale waitlist capture.
-- Non-user table: RLS ENABLED with 0 policies = deny-all to PostgREST
-- anon/authenticated roles (Supabase linter 0013); apps/api connects via
-- service-role and bypasses RLS.

CREATE TABLE "waitlist_entries" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "consented_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'landing_waitlist',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "waitlist_entries_email_key" ON "waitlist_entries"("email");

ALTER TABLE "waitlist_entries" ENABLE ROW LEVEL SECURITY;
