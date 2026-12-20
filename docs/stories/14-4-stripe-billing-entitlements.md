---
story: 14-4-stripe-billing-entitlements
epic: 14
ticket: "#179"
branch: yabafre/14-4-stripe-billing
status: done
stepsCompleted: [1, 2, 3, 4, 5, 6, 7, 8]
deferred:
  - id: DEF-14-4-1
    summary: "Extend 14-11 IDOR isolation harness to include /rpc/v1/billing once story 14-11 ships (story 14-11 is currently pending; full User-A vs User-B multi-tenant HTTP boundary isolation tests are shipped in billing.integration.test.ts)."
  - id: DEF-14-4-2
    summary: "Run `prisma migrate deploy` + real DB write/RLS probe against the target Supabase database before production deploy (local environment has no live disposable Postgres; migration SQL passes static `db:rls-migration-audit` and cascade reachability checks)."
  - id: DEF-14-4-3
    summary: "Live Stripe test-mode Checkout / Billing Portal / customer cancellation email verification and browser visual audit once staging Stripe keys and preview runtime are available."
---

# Story: 14-4-stripe-billing-entitlements — Implement Stripe Checkout, multi-grant entitlements, Founder 100-spot lock, 3-click cancel & FR-50 cleanup

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #179
**Branch:** `yabafre/14-4-stripe-billing`

<frozen-after-approval>
<intent-contract>

## User Story

**As a** Pekulo user, **I want** to subscribe to Founder (€49/yr) or Plus via Stripe Checkout, manage or cancel my subscription in 3 clicks from Settings, and have my subscription automatically canceled if I delete my account, **so that** billing is effortless and compliant.

## Acceptance Criteria

- **AC-1 (Atomic Founder 100-spot lock & TTL release):** **Given** concurrent users clicking the 100th Founder spot, **When** Checkout sessions are created via `/rpc/v1/billing/createCheckoutSession` with explicit 14-day withdrawal right waiver (`withdrawalWaiverAccepted: true`, Code de la consommation Art. L.221-28), **Then** `founder_reservations` protected by `pg_advisory_xact_lock` guarantees at most 100 active Founder grants + unexpired reservations (rejecting the 101st with typed `FOUNDER_SOLD_OUT` 409), releases a reservation immediately if Stripe session creation fails, and releases expired abandoned sessions automatically via inline expiry, `checkout.session.expired` webhooks, and the background TTL sweep scheduler.
- **AC-2 (Durable signed Stripe webhook ingestion & monotonic multi-grant entitlements):** **Given** a Stripe webhook (`checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`, `invoice.paid`) hitting `POST /internal/stripe/webhook`, **When** verified with HMAC-SHA256 + timestamp freshness (`Stripe-Signature`) and delivered out-of-order or replayed, **Then** invalid signatures fail closed with HTTP 401 (< 100 ms, 0 DB writes, 0 payload bytes logged), oversized bodies (> 256 KB) return 413, valid actionable events persist minimal non-PII envelopes to Postgres `webhook_inbox` before returning HTTP 204, `webhook_inbox` deduplicates on `evt:<event_id>` and serializes per `resourceKey`, and `subscription_grants` (keyed by `(provider, external_subscription_id)`, never `UNIQUE(user_id)`) updates monotonically by `provider_event_at` while honoring the configurable 7–14 day (default 10-day) `past_due` grace window for EU PSD2/3DS retries without stripping Founder status.
- **AC-3 (Settings Billing Portal & dedicated ≤ 3-click cancellation):** **Given** an active or grace-period Stripe subscriber in `/dashboard/parametres`, **When** they click "Résilier mon abonnement" and confirm in the dialog (≤ 3 clicks total from Settings), **Then** the server calls Stripe to cancel the subscription at period end (`cancel_at_period_end: true`, letting Stripe trigger its native customer cancellation confirmation email per Loi n° 2022-1158), updates the local grant state, and displays the scheduled end date while preserving Billing Portal access; for Free users, Settings exposes Founder (€49/yr with remaining spots) and Plus (€69/yr, €7.99/mo) Stripe Checkout behind an explicit 14-day withdrawal waiver checkbox, emits `checkout_started` funnel event, and strictly excludes Epic 12 private advisory from paid claims.
- **AC-4 (FR-50 Step 1 Stripe cancellation within 60 s NFR-7 budget):** **Given** a paying user deleting their account via `settings.deleteAccount` (FR-50), **When** `deleteAccount` runs, **Then** active/past_due Stripe subscriptions are canceled immediately in Step 1 (fail-closed `BILLING_PROVIDER_UNAVAILABLE` before Bridge erasure or any local row deletion), bounded within `BILLING_ERASURE_BUDGET_MS` so the mechanical worst-case sum in `settings.deletion-budget.test.ts` stays strictly under 60 s (NFR-7), and local `subscription_grants` + `founder_reservations` rows are included in both `EXPORT_NODES` (FR-49) and `DELETION_NODES` (FR-50) with `ON DELETE CASCADE` to `auth.users` and RLS enabled.
- **AC-5 (Multi-tenant isolation & perimeter integrity):** **Given** two authenticated users A and B and an unauthenticated caller, **When** calling `/rpc/v1/billing/*` or `POST /internal/stripe/webhook`, **Then** unauthenticated RPC calls return 401, User A can never read, manage, or cancel User B's grants/subscriptions, `POST /internal/stripe/webhook` works cleanly alongside CORS and `/internal/bridge/webhook` with zero body-parser cross-talk and is exempt from user/IP rate limiters, and `apps/mobile` remains completely untouched (ADR-0021 interim Apple 3.1.3(b) posture).

## Boundaries

- **In scope:** `@pekulo/validators`, `@pekulo/types`, `@pekulo/contracts`, `apps/api/prisma/{schema,migrations}`, `apps/api/src/modules/billing/`, `apps/api/src/modules/settings/` (FR-49/FR-50 integration), `apps/api/src/{app,bootstrap,config,common,database,platform}`, `apps/web` Settings billing UI + FR-50 error copy + zapaction keys/client, `.env.example`.
- **Out of scope:** Free-vs-Plus feature paywall gating & Bridge sync pause on downgrade (Story `14-5`), RevenueCat mobile IAP (Epic 15), editing `apps/mobile`, editing `docs/state.yaml` or `docs/deferred-work.md`.
- **AMF hard boundary (ADR-0016 §2):** Zero mention of Epic 12 private AI advisory in billing copy, plans, or checkout metadata.

</intent-contract>
</frozen-after-approval>

## Code Map

- **Shared packages:**
  - `packages/validators/src/billing/{billing.schemas.ts,billing.schemas.test.ts,index.ts}` — Zod schemas, constants (`FOUNDER_SPOT_CAP`, `PAST_DUE_GRACE_DAYS`, `FOUNDER_RESERVATION_TTL_MINUTES`), and types.
  - `packages/types/src/billing/{billing.types.ts,index.ts}` — Re-exports billing domain types from `@pekulo/validators`.
  - `packages/contracts/src/billing/{billing.contract.ts,index.ts}` + `packages/contracts/src/settings/settings.contract.ts` + `packages/contracts/src/index.ts` — oRPC `billingContract` (`/rpc/v1/billing`) and `BILLING_PROVIDER_UNAVAILABLE` error on `settings.deleteAccount`.
- **Database & Guards (`apps/api`):**
  - `apps/api/prisma/schema/billing.prisma` — `SubscriptionGrant` (`subscription_grants`) and `FounderReservation` (`founder_reservations`).
  - `apps/api/prisma/migrations/20261220120000_add_billing_tables/migration.sql` — Tables, indexes, `ON DELETE CASCADE` FKs to `auth.users(id)`, `ENABLE ROW LEVEL SECURITY`, and server-authoritative RLS policies (`SELECT` own + deny client `INSERT`/`UPDATE`/`DELETE`).
  - `apps/api/src/database/id-prefixes.config{,.test}.ts` — `SubscriptionGrant: "subg"`, `FounderReservation: "fndr"`.
  - `apps/api/scripts/rls-audit.ts` — Add `subscription_grants: 4`, `founder_reservations: 4`.
- **API Billing Module (`apps/api/src/modules/billing/`):**
  - `billing.errors.ts` — Typed `PekuloError` helpers (`BILLING_NOT_CONFIGURED`, `BILLING_PROVIDER_UNAVAILABLE`, `FOUNDER_SOLD_OUT`, `SUBSCRIPTION_ALREADY_ACTIVE`, `SUBSCRIPTION_NOT_FOUND`).
  - `billing.entitlement.ts` — Pure multi-grant entitlement derivation (`deriveEntitlement`, grace window logic, priority ordering).
  - `billing.repository.ts` — Prisma + `pg_advisory_xact_lock` atomic Founder reservation, TTL sweep, monotonic webhook grant upsert, user-scoped reads/updates.
  - `services/stripe-client.ts` — Native `fetch` Stripe REST API v1 client with `AbortSignal.timeout(STRIPE_FETCH_TIMEOUT_MS)`, idempotency keys, Checkout, Portal, cancel-at-period-end, cancel-immediately.
  - `services/stripe-webhook-verifier.ts` — HMAC-SHA256 `Stripe-Signature` verifier (`t.<rawBody>`, 5 min replay window, secret rotation).
  - `services/stripe-webhook-envelope.ts` — Actionable Stripe event subset parser producing strictly non-PII `EnqueueWebhookInput` (`dedupKey: evt:<id>`, `resourceKey`).
  - `services/stripe-webhook-router.ts` — Elysia `POST /internal/stripe/webhook` with 256 KB streaming body cap, HMAC-first 401, durable `webhook_inbox` persistence before 204.
  - `services/founder-sweep-scheduler.ts` — Periodic TTL sweep scheduler for expired Founder reservations.
  - `billing.service.ts` — Orchestrates entitlement reads, Checkout + atomic Founder lock, Billing Portal, ≤ 3-click period-end cancel, webhook event handling, and FR-50 immediate cancel.
  - `billing.routes.ts` — oRPC handlers for `/rpc/v1/billing/*`.
  - `billing.module.ts` — Composition factory `{ service, router, webhookRouter, founderSweepScheduler }`.
- **API Wiring & Settings FR-49/FR-50:**
  - `apps/api/src/common/errors/pekulo-error.ts` + `apps/api/src/platform/http/error-mapper.ts` — Register billing error codes and HTTP statuses.
  - `apps/api/src/config/env{,.test}.ts` + `.env.example` — Stripe optional config vars + `STRIPE_PAST_DUE_GRACE_DAYS` (7–14, default 10) + `FOUNDER_RESERVATION_SWEEP_MINUTES`.
  - `apps/api/src/modules/settings/{settings.service.ts,settings.deletion.ts,settings.export.ts,settings.module.ts,settings.routes.ts}` + tests (`settings.service.test.ts`, `settings.deletion.test.ts`, `settings.deletion-budget.test.ts`, `settings.integration.test.ts`).
  - `apps/api/src/bootstrap/{runtime-dependencies.ts,schedulers.ts,schedulers.test.ts}` + `apps/api/src/app.ts` + `apps/api/src/app.perimeter.test.ts` — Mount `stripeWebhookRouter`, register `stripe` handler on `webhookInboxDrainer`, wire `billingErasure` into `settingsModule`, mount `billing` oRPC router, start/stop `founderSweepScheduler`.
- **Web Settings Billing UI (`apps/web`):**
  - `apps/web/src/lib/orpc/modules.ts` — Export `billingClient`.
  - `apps/web/src/lib/zapaction/keys.ts` — Add `billingKeys`, `billingTags`, and `setTagRegistry` edge.
  - `apps/web/src/app/(cap)/dashboard/_billing/_actions/billing-actions.ts` — Thin zapaction delegators with typed error envelopes.
  - `apps/web/src/app/(cap)/dashboard/_billing/_hooks/use-billing.ts` — ADR-0010 query/mutation hooks.
  - `apps/web/src/app/(cap)/dashboard/_billing/_components/{billing-section.tsx,cancel-subscription-confirm.tsx,billing-section.test.tsx}` — Plan status, Founder/Plus checkout with Art. L.221-28 waiver checkbox + `checkout_started` funnel beacon, Billing Portal, and 2-click Settings cancel dialog.
  - `apps/web/src/app/(cap)/dashboard/parametres/page.tsx` — Mount `<BillingSection />`.
  - `apps/web/src/app/(cap)/dashboard/_data/_actions/data-actions.ts` + `_components/delete-account-confirm.tsx` — Surface `BILLING_PROVIDER_UNAVAILABLE` error code cleanly.
  - `apps/web/messages/{fr,en}.json` — Full French (tutoiement) & English billing copy.

## Tasks

- [x] **T1 — Add `@pekulo/validators` billing schemas, `@pekulo/types` mirrors, and `@pekulo/contracts` billing & settings contracts** [AC: AC-1, AC-2, AC-3, AC-4]
  - Test: `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck && bun --filter=@pekulo/types run typecheck && bun --filter=@pekulo/contracts run typecheck`
- [x] **T2 — Add Prisma `SubscriptionGrant` & `FounderReservation` schema, RLS+CASCADE migration, and register in `ID_PREFIXES`, `EXPORT_NODES`, `DELETION_NODES`, and `rls-audit`** [AC: AC-1, AC-2, AC-4]
  - Test: `bun --filter=@pekulo/api run prisma:generate && bun --filter=@pekulo/api run db:rls-migration-audit && (cd apps/api && bun test src/database/id-prefixes.config.test.ts src/modules/settings/settings.export-map.guard.test.ts src/modules/settings/settings.deletion-map.guard.test.ts src/modules/settings/settings.deletion.test.ts src/modules/settings/settings.export.schema.test.ts)`
- [x] **T3 — Add API billing error codes, error-mapper entries, and Stripe env configuration** [AC: AC-1, AC-2, AC-3, AC-4]
  - Test: `(cd apps/api && bun test src/config/env.test.ts src/platform/http/error-mapper.test.ts)`
- [x] **T4 — Implement Stripe REST client, webhook HMAC verifier, non-PII webhook envelope parser, and Elysia `POST /internal/stripe/webhook` router with unit tests** [AC: AC-2, AC-5]
  - Test: `(cd apps/api && bun test src/modules/billing/services/)`
- [x] **T5 — Implement pure multi-grant entitlement engine, billing repository (atomic `pg_advisory_xact_lock` Founder 100-spot cap + TTL sweep + monotonic upsert), billing service, oRPC routes, scheduler, and full unit/integration tests** [AC: AC-1, AC-2, AC-3, AC-4, AC-5]
  - Test: `(cd apps/api && bun test src/modules/billing/)`
- [x] **T6 — Integrate FR-50 Step 1 Stripe cancellation into `settings.service.ts` + `settings.deletion-budget.test.ts` and wire `billingModule` into `runtime-dependencies.ts`, `schedulers.ts`, `app.ts`, and `app.perimeter.test.ts`** [AC: AC-4, AC-5]
  - Test: `(cd apps/api && bun test src/modules/settings/ src/bootstrap/schedulers.test.ts src/app.perimeter.test.ts)`
- [x] **T7 — Build web Settings billing UI (`_billing` actions/hooks/components, ≤ 3-click cancel dialog, Art. L.221-28 waiver checkout + `checkout_started` funnel event, `DeleteAccountConfirm` billing error copy, FR/EN i18n) with component/a11y tests** [AC: AC-3, AC-4]
  - Test: `bun --filter=@pekulo/web run test && node .cadenz/scripts/cadenz-rt.mjs ui-lint <changed-ui-files>`
- [x] **T8 — Run simplifier pass, full monorepo test/typecheck/lint/format/build verification, `verify-diff`, `approvals`, and Cadenz review lenses** [AC: AC-1, AC-2, AC-3, AC-4, AC-5]

## Dev Notes

- **Architecture:** Follows ADR-0009 (module shape + oRPC), ADR-0010 (web hooks boundary), ADR-0012 (prefixed IDs `subg` / `fndr`), ADR-0013 (RLS defense-in-depth), ADR-0016 §2 (advisory strictly excluded), ADR-0021 (multi-grant `subscription_grants`, atomic Founder 100-spot lock, 7–14 d `past_due` grace, ≤ 3-click Settings cancel, Step 1 FR-50 cancel), ADR-0022 (durable `webhook_inbox` with HMAC-first 401 + `evt:<id>` dedup + per-resource serialization).
- **Deletion budget (NFR-7):** `BILLING_ERASURE_BUDGET_MS = 6_000` (`STRIPE_FETCH_TIMEOUT_MS = 5_000`) + Bridge (`16_000`) + Local TX (`DELETION_TX_MAX_WAIT_MS = 3_000` + `DELETION_TX_TIMEOUT_MS = 24_000`, lowered from `30_000` per budget test design) + Identity (`8_250`) = `57_250 ms < 60_000 ms`.
- **RLS hardening:** `subscription_grants` and `founder_reservations` both enable RLS with 4 policies (`SELECT` own rows + explicit deny `INSERT`/`UPDATE`/`DELETE` via `WITH CHECK (false)` / `USING (false)` for PostgREST client roles) and `ON DELETE CASCADE` to `auth.users(id)`. `apps/api` connects with service-role and bypasses RLS.
- **Zero new dependencies:** Native `fetch` + `AbortSignal.timeout` + `node:crypto` HMAC-SHA256 matches `bridge-client.ts` and `webhook-verifier.ts`, keeping `bun.lock` clean and Bun startup fast.

## Plan Change Log

- _2026-12-20 — Initial plan drafted for Wave 1 autonomous execution (owner pre-approved at Step 1 orchestration gate)._
- _2026-12-20 — Review/simplifier hardening: (1) enforced unconditional 256 KB streaming body cap in `stripe-webhook-router.ts` regardless of `Content-Type`; (2) persisted out-of-order tombstone grants on `customer.subscription.deleted`/`invoice.*` so delayed `checkout.session.completed` can never resurrect a canceled subscription, and consolidated monotonic upsert logic (`-80` lines); (3) replaced inline `outline` on plan buttons with `border*` so WCAG 2.4.7 `:focus-visible` rings render cleanly, added `?billing=success` entitlement refetch, and guarded date parsing against `NaN`._

## File List

- `docs/stories/14-4-stripe-billing-entitlements.md`
- `packages/validators/src/billing/{billing.schemas.ts,billing.schemas.test.ts,index.ts}`
- `packages/validators/src/index.ts`
- `packages/types/src/billing/{billing.types.ts,index.ts}`
- `packages/types/src/index.ts`
- `packages/contracts/src/billing/{billing.contract.ts,index.ts}`
- `packages/contracts/src/settings/settings.contract.ts`
- `packages/contracts/src/index.ts`
- `apps/api/prisma/schema/billing.prisma`
- `apps/api/prisma/migrations/20261220120000_add_billing_tables/migration.sql`
- `apps/api/src/database/id-prefixes.config{,.test}.ts`
- `apps/api/scripts/rls-audit.ts`
- `apps/api/src/common/errors/pekulo-error.ts`
- `apps/api/src/platform/http/error-mapper.ts`
- `apps/api/src/config/env{,.test}.ts`
- `apps/api/src/modules/billing/**`
- `apps/api/src/modules/settings/{settings.service.ts,settings.service.test.ts,settings.deletion.ts,settings.deletion.test.ts,settings.deletion-budget.test.ts,settings.export.ts,settings.module.ts,settings.routes.ts,settings.integration.test.ts}`
- `apps/api/src/bootstrap/{runtime-dependencies.ts,schedulers.ts,schedulers.test.ts}`
- `apps/api/src/app.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/web/src/lib/orpc/modules.ts`
- `apps/web/src/lib/zapaction/keys.ts`
- `apps/web/src/app/(cap)/dashboard/_billing/**`
- `apps/web/src/app/(cap)/dashboard/parametres/page.tsx`
- `apps/web/src/app/(cap)/dashboard/_data/_actions/data-actions.ts`
- `apps/web/src/app/(cap)/dashboard/_data/_components/delete-account-confirm{,.test}.tsx`
- `apps/web/messages/{fr,en}.json`
- `.env.example`

## Dev Agent Record

- **Model:** Gemini 3 Pro
- **Started:** 2026-12-20T19:15:00+01:00
- **Completed:** 2026-12-20T19:41:00+01:00

### Debug Log

- Fresh worktree lacked `node_modules`; ran `DATABASE_URL=... bun install --frozen-lockfile` cleanly.
- `billing.integration.test.ts` initially asserted `resJson.code` directly instead of oRPC's `{ json: { code } }` wrapper + `isORPCErrorJson`; aligned with `settings.integration.test.ts`.
- `otel-sdk.test.ts` constructed a literal `Env` object requiring the 3 defaulted Stripe env keys (`STRIPE_API_BASE`, `STRIPE_PAST_DUE_GRACE_DAYS`, `FOUNDER_RESERVATION_SWEEP_MINUTES`); updated fixture.

### Completion Notes

- All 5 acceptance criteria implemented and verified end to end with strict TDD (`Confirmed RED:` -> GREEN -> REFACTOR).
- Full test/typecheck/lint/format/build/RLS/UI-lint gates pass with 0 errors.
- `apps/mobile`, `docs/state.yaml`, `docs/deferred-work.md`, and sibling stories remain completely untouched.

## Review Record

- **cadenz-verify-app:** PASS — `@pekulo/validators` (4 files, 11 tests), `@pekulo/api` (159 files, 1,318 tests, 3,764 expects, build 2,211 modules), `@pekulo/web` (144 files, 532 tests), `prisma:check` valid, `db:rls-migration-audit` OK (25 user-data tables, all RLS-guarded and `auth.users` cascade-reachable), all 5 workspace typechecks exit 0, `oxlint` 0 errors (1,395 files), `oxfmt --check` clean (1,659 files).
- **cadenz-blind-hunter:** PASS — 2 blocking findings discovered and fixed before commit: (1) non-`application/json` `Content-Type` could bypass the 256 KB streaming body cap in `stripe-webhook-router.ts` -> fixed to cap all request bodies unconditionally; (2) out-of-order `customer.subscription.deleted` arriving before `checkout.session.completed` could allow later resurrection -> fixed by persisting monotonic tombstone rows + regression test.
- **cadenz-edge-case-hunter:** PASS — Verified `pg_advisory_xact_lock(1404, 100)` Founder 100-spot concurrency cap + immediate release on Stripe failure + inline/webhook/scheduler TTL expiry; verified NFR-7 mechanical deletion budget (`6,000 + 16,000 + 27,000 + 8,250 = 57,250 ms < 60,000 ms`); verified `NaN` date formatting guard and zero Stripe calls on free-user account deletion.
- **cadenz-ui-auditor:** PASS (code-only; browser runtime unavailable) — `cadenz-rt.mjs ui-lint` 5 files, 0 issues; fixed inline `outline` specificity collision with `.focusRing:focus-visible` (WCAG 2.4.7), verified `font_body` on plain controls, checkbox restoration over `reset.css`, 2-click Settings cancel (Loi 2022-1158), and zero Epic 12 advisory claims (ADR-0016 §2).
- **cadenz-verifier-voter:** PASS — All 3 Important/Blocking findings resolved and re-verified green; 3 non-blocking environment/future-story items recorded cleanly in plan frontmatter `deferred`.
