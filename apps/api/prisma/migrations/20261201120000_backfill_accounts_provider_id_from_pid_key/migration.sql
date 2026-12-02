-- Hand-written migration (ADR-0014 + 2026-05-05 lesson — no `prisma migrate dev`
-- against the Supabase pooler). Apply via
-- `bun --filter='@pekulo/api' run prisma:migrate:deploy`. Idempotent.
-- Story 13-2 (ADR-0019 Step 1): copy the Bridge institution id out of legacy
-- card keys `pid:{provider_id}:{name}` into accounts.provider_id, so the
-- bank-logo tier and the logo warm-up (listProviderIds) read ONE column
-- instead of parsing the dedup key. Data-only: no schema, no RLS change.
UPDATE "accounts"
SET "provider_id" = split_part("provider_account_key", ':', 2)
WHERE "provider_id" IS NULL
  AND "provider_account_key" LIKE 'pid:%'
  AND split_part("provider_account_key", ':', 2) NOT IN ('', 'unknown');
