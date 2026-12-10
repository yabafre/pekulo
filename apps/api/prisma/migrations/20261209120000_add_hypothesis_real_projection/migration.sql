-- ADR-0023: additive real-euros projection columns. Backfills existing rows.
ALTER TABLE "hypotheses"
  ADD COLUMN IF NOT EXISTS "inflation_rate" DECIMAL NOT NULL DEFAULT 0.02,
  ADD COLUMN IF NOT EXISTS "fee_drag" DECIMAL NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "scenario_spread" DECIMAL NOT NULL DEFAULT 0.02,
  ADD COLUMN IF NOT EXISTS "display_mode" TEXT NOT NULL DEFAULT 'real';
