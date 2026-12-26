---
story: 14-5-paywall-and-downgrade-safety
epic: 14
ticket: "#180"
branch: yabafre/14-5-paywall-downgrade
status: done
depends_on:
  - 14-4-stripe-billing-entitlements
deferred:
  - id: DEF-14-5-1
    summary: "Live browser visual pass on post-verdict paywall and downgraded states deferred to staging/preview deployment (verified via ui-lint 0 issues, vitest-axe 0 WCAG violations, and Next.js 16 production build)."
---

# Story: 14-5-paywall-and-downgrade-safety — Enforce server-side Free vs Plus entitlements, post-verdict web paywall, and non-destructive downgrade

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #180
**Branch:** `yabafre/14-5-paywall-downgrade`

<frozen-after-approval>
<intent-contract>

## User Story

**As a** free Pekulo user, **I want** to set my Cap, track 2 milestones, and import CSVs freely before seeing an upgrade prompt — and if I cancel Plus later, I want my existing data preserved while automated bank sync pauses cleanly, **so that** I never feel locked out of my own data.

## Acceptance Criteria

- **AC-1 (Server-authoritative `UPGRADE_REQUIRED` gates):** When a Free user attempts to create a 3rd milestone, add a real-estate property, initiate/complete/refresh/reconnect a Bridge bank connection, or sign off a monthly record, `apps/api` shall reject the oRPC request with a typed `UPGRADE_REQUIRED` error (HTTP 403).
- **AC-2 (Non-destructive downgrade & Bridge sync pause):** When a former Plus user's subscription expires (and any `past_due` grace window has elapsed), the 6 h `refreshAll` cron and Bridge `item.refreshed` webhook shall skip automated sync without revoking the user's bank consent, and all existing milestones, real-estate properties, monthly records, and bank connections shall remain readable, editable, deletable/revocable, and exportable.
- **AC-3 (Post-verdict web paywall & contextual upgrade prompts):** When a Free user interacts with `apps/web`, no upgrade prompt shall appear before their first real-euros Cap verdict is displayed; after the verdict (and on Plus-gated creation surfaces), contextual non-blocking upgrade prompts shall route to `/dashboard/parametres#abonnement` without mentioning Epic 12 private advisory.
- **AC-4 (Mobile interim Apple 3.1.3(b) posture):** While Epic 14 ships web billing and paywalls, `apps/mobile` shall contain zero pricing text, paywall prompts, or external checkout links.

## Boundaries

- **In scope:** `@pekulo/validators`, `@pekulo/types`, `@pekulo/contracts`, `apps/api/src/{common/errors,platform/http,bootstrap/runtime-dependencies,modules/{billing,milestones,realestate,monthly,bank-aggregator}}`, `apps/web/src/app/(cap)/dashboard/{_billing,_components,_actions,_hooks,_bank,_hypothesis,_onboarding,immobilier,mensuel,bank/callback}`, `apps/web/messages/{fr,en}.json`, and an automated static Apple 3.1.3(b) compliance guard test.
- **Out of scope:** Modifying `apps/mobile` production source files (kept completely untouched per ADR-0021), monthly digest email delivery (Story `14-8`), RevenueCat mobile IAP (Epic 15), editing `docs/state.yaml` or `docs/deferred-work.md`.
- **AMF hard boundary (ADR-0016 §2):** Zero mention of Epic 12 private AI advisory in any paywall prompt, feature list, or copy.
- **Downgrade invariance (ADR-0021):** Free limits apply **only on creation** (and automated/manual Bridge sync + new monthly sign-off); existing milestones (> 2), existing real-estate properties (including valuation/mortgage/rental edits and deletes), existing bank connections (list/rename/revoke), and GDPR exports/deletions remain fully accessible.

</intent-contract>
</frozen-after-approval>

## Code Map

- **Shared packages:**
  - `packages/validators/src/billing/billing.schemas.ts` — Added `FREE_MILESTONES_CAP = 2`, `PLUS_FEATURES`, `PlusFeature`.
  - `packages/types/src/billing/billing.types.ts` — Re-exported `FREE_MILESTONES_CAP`, `PLUS_FEATURES`, `PlusFeature`; added narrow `PlusEntitlementReader` port (`hasPlus(userId): Promise<boolean>`).
  - `packages/contracts/src/{milestones,realestate,bank-aggregator,monthly}/*.contract.ts` — Declared typed `UPGRADE_REQUIRED` (HTTP 403) on Plus-gated procedures (`milestones.add`, `realestate.createProperty`, `bankaggregator.{initiateConnection,completeConnection,refreshConnection,reconnectConnection}`, `monthly.signOffMonthly`) and `MILESTONE_LIMIT_EXCEEDED` (HTTP 409) on `milestones.add`.
- **API (`apps/api`):**
  - `apps/api/src/common/errors/pekulo-error.ts` & `apps/api/src/platform/http/error-mapper.ts` — Registered `UPGRADE_REQUIRED` → HTTP 403.
  - `apps/api/src/modules/billing/billing.service.ts` — Added fast `< 2 ms` `hasPlus(userId)` honoring both `active` and in-grace `past_due` grants without counting Founder spots.
  - `apps/api/src/modules/milestones/{milestones.repository.ts,milestones.service.ts,milestones.routes.ts,milestones.module.ts}` — Injected `entitlement?: PlusEntitlementReader`; serialized `addEnforcingCap` per-user via `pg_advisory_xact_lock(1405, hashtext(userId))` to close `READ COMMITTED` TOCTOU races; enforced `FREE_MILESTONES_CAP` (2) with `UPGRADE_REQUIRED` on Free creation while keeping `update`/`delete`/`list`/`computeStatuses` ungated.
  - `apps/api/src/modules/realestate/{realestate.service.ts,realestate.routes.ts,realestate.module.ts}` — Injected `entitlement?: PlusEntitlementReader`; gated `createProperty` with `UPGRADE_REQUIRED`; kept all read/edit/valuation/mortgage/rental/delete procedures ungated.
  - `apps/api/src/modules/monthly/{monthly.service.ts,monthly.routes.ts,monthly.module.ts}` — Injected `entitlement?: PlusEntitlementReader`; gated `signOff` with `UPGRADE_REQUIRED`; kept `getMonthly`/`listMonthly`/`reopen` ungated.
  - `apps/api/src/modules/bank-aggregator/{bank-aggregator.service.ts,bank-aggregator.routes.ts,bank-aggregator.module.ts}` — Injected `entitlement?: PlusEntitlementReader`; gated `initiateConnection`, `completeConnection`, `refreshConnection`, `getReconnectUrl` with `UPGRADE_REQUIRED`; paused (skipped cleanly with zero Bridge calls, no consent revocation, and no `webhook_inbox` retry/DLQ) automated Bridge `refreshAll` cron and `item.refreshed` (`status_code=0`) webhook sync when `!hasPlus`; kept `listConnections`/`renameConnection`/`revokeConnection`/`eraseUserAtProvider` ungated.
  - `apps/api/src/bootstrap/runtime-dependencies.ts` — Constructed `billingModule` ahead of gated modules and wired `entitlement: billingModule.service` into `milestonesModule`, `realestateModule`, `monthlyModule`, and `bankAggregatorModule`.
- **Web (`apps/web`):**
  - `apps/web/src/app/(cap)/dashboard/_billing/_components/{upgrade-prompt.tsx,upgrade-prompt.module.css,upgrade-prompt.test.tsx,paywall-surfaces.test.tsx}` — Dark-first minimalist contextual `<UpgradePrompt />` routing to `/dashboard/parametres#abonnement` with Founder spots counter, WCAG 2.2 AA 44px CTA & `:focus-visible`, and zero advisory claims.
  - `apps/web/src/app/(cap)/dashboard/_billing/_components/billing-section.tsx` — Added `#abonnement` anchor with `scrollMarginTop: 80`.
  - `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.tsx` — Post-verdict `<UpgradePrompt />` strictly on Step 4 (after `<PekuloHypothesisVerdict>`), never Steps 1–3.
  - `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx` — Subtle post-verdict upgrade prompt strictly after verdict renders for Free users.
  - `apps/web/src/app/(cap)/dashboard/{_actions/milestones-actions.ts,_hooks/use-add-milestone-form.ts,_components/add-milestone-form.tsx,_onboarding/_hooks/use-onboarding-mutations.ts}` — Discriminated-union `AddMilestoneResult` preserving `UPGRADE_REQUIRED`; shows `<UpgradePrompt context="unlimited_milestones" />` once Free user reaches 2 milestones.
  - `apps/web/src/app/(cap)/dashboard/immobilier/{_actions/realestate-actions.ts,_components/realestate-section.tsx,_components/property-create-form.tsx}` — Caught `UPGRADE_REQUIRED` on `createProperty`; preserved existing properties as fully readable/editable/deletable alongside `<UpgradePrompt context="real_estate" />`.
  - `apps/web/src/app/(cap)/dashboard/_bank/{_actions/bank-aggregator-actions.ts,_components/bank-connections-section.tsx,_components/bank-connection-row.tsx,_components/bank-reconnect-button.tsx}` & `apps/web/src/app/(cap)/dashboard/bank/callback/{page.tsx,callback.module.css}` — Caught `UPGRADE_REQUIRED`; displayed paused-sync badge (for both `active` and `sca_required` non-revoked connections) & single downgrade banner while keeping rename/revoke functional; upgraded callback CTA to 44px + `font_body` + `:focus-visible`.
  - `apps/web/src/app/(cap)/dashboard/mensuel/{_actions/monthly-actions.ts,_components/cloture-section.tsx,_components/cloture-modal.tsx}` — Caught `UPGRADE_REQUIRED` on `signOffMonthly`; preserved signed-off history & reopen while showing `<UpgradePrompt context="monthly_signoff" />` on new sign-off.
  - `apps/web/messages/{fr,en}.json` — Synced FR (tutoiement) & EN `paywall.*` and `bank.*` copy.
  - `apps/web/src/lib/billing/mobile-apple-313b.guard.test.ts` — Static compliance guard proving zero pricing/paywall/external-checkout strings exist in `apps/mobile`.

## Tasks

- [x] **T1 — Add `FREE_MILESTONES_CAP`, `PLUS_FEATURES`, `PlusEntitlementReader`, and `UPGRADE_REQUIRED` contract declarations across `@pekulo/validators`, `@pekulo/types`, and `@pekulo/contracts`** [AC: AC-1]
- [x] **T2 — Add `UPGRADE_REQUIRED` error code/mapper (HTTP 403) and fast `BillingService.hasPlus(userId)` with unit tests** [AC: AC-1, AC-2]
- [x] **T3 — Enforce `hasPlus` creation/sync gates and non-destructive downgrade safety in `milestones`, `realestate`, `monthly`, and `bank-aggregator` (including `refreshAll` cron & Bridge webhook pause), wired in `runtime-dependencies.ts`, with unit & HTTP integration tests** [AC: AC-1, AC-2]
- [x] **T4 — Build web `<UpgradePrompt />`, post-verdict onboarding/dashboard prompts, contextual paywall & downgrade-safe UX on milestones/realestate/bank/monthly, FR/EN i18n, and Apple 3.1.3(b) mobile compliance guard test** [AC: AC-3, AC-4]
- [x] **T5 — Run code simplifier pass, full monorepo verification (`test`, `typecheck`, `lint`, `format:check`, `build`, `verify-diff`, `ui-lint`), and Cadenz review lenses** [AC: AC-1, AC-2, AC-3, AC-4]

## Plan Change Log

- _2026-12-25 — Initial Plan Contract drafted for autonomous execution (`cadenz-build-auto --loop`)._
- _2026-12-25 — Independent adversarial review & simplifier pass resolved 7 findings: (1) added `pg_advisory_xact_lock(1405, hashtext(userId))` in `milestones.repository.ts#addEnforcingCap` to close `READ COMMITTED` concurrent Free-cap TOCTOU; (2) broadened `BankConnectionsSection` `syncPaused` to `connection.status !== "revoked"` (covering `sca_required` downgraded users) and prevented stacked duplicate `<UpgradePrompt>` cards; (3) upgraded `bank/callback/page.tsx` CTA to WCAG 2.2 AA 44px + `font_body` + `:focus-visible` via `callback.module.css`; (4) removed unused `upgradeRequired` helper in `billing.errors.ts`; (5) declared & remapped `MILESTONE_LIMIT_EXCEEDED` (409) on `milestones.contract.ts` + `milestones.routes.ts`; (6) added `scrollMarginTop: 80` on `#abonnement` and explicit `canceled`/`expired` `hasPlus` assertions; (7) reverted stray `next-env.d.ts` build mutation._

## File List

- `docs/stories/14-5-paywall-and-downgrade-safety.md`
- `docs/events/14-5-paywall-and-downgrade-safety.jsonl`
- `packages/validators/src/billing/{billing.schemas.ts,billing.schemas.test.ts}`
- `packages/types/src/billing/billing.types.ts`
- `packages/contracts/src/bank-aggregator/bank-aggregator.contract.ts`
- `packages/contracts/src/milestones/milestones.contract.ts`
- `packages/contracts/src/monthly/monthly.contract.ts`
- `packages/contracts/src/realestate/realestate.contract.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/common/errors/pekulo-error.ts`
- `apps/api/src/platform/http/{error-mapper.ts,error-mapper.test.ts}`
- `apps/api/src/modules/billing/{billing.service.ts,billing.service.test.ts,paywall-downgrade.test.ts}`
- `apps/api/src/modules/milestones/{milestones.module.ts,milestones.module.test.ts,milestones.repository.ts,milestones.repository.test.ts,milestones.routes.ts,milestones.service.ts}`
- `apps/api/src/modules/realestate/{realestate.module.ts,realestate.routes.ts,realestate.service.ts}`
- `apps/api/src/modules/monthly/{monthly.module.ts,monthly.routes.ts,monthly.service.ts}`
- `apps/api/src/modules/bank-aggregator/{bank-aggregator.module.ts,bank-aggregator.routes.ts,bank-aggregator.service.ts}`
- `apps/web/messages/{fr,en}.json`
- `apps/web/src/lib/billing/mobile-apple-313b.guard.test.ts`
- `apps/web/src/app/(cap)/dashboard/_actions/milestones-actions.ts`
- `apps/web/src/app/(cap)/dashboard/_hooks/{use-add-milestone-form.ts,use-add-milestone-form.test.tsx}`
- `apps/web/src/app/(cap)/dashboard/_components/add-milestone-form.tsx`
- `apps/web/src/app/(cap)/dashboard/_billing/_components/{billing-section.tsx,upgrade-prompt.tsx,upgrade-prompt.module.css,upgrade-prompt.test.tsx,paywall-surfaces.test.tsx}`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/{hypothesis-card.tsx,hypothesis-card.test.tsx}`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/{onboarding-flow.tsx,onboarding-flow.test.tsx}`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.ts`
- `apps/web/src/app/(cap)/dashboard/_bank/_actions/bank-aggregator-actions.ts`
- `apps/web/src/app/(cap)/dashboard/_bank/_components/{bank-connections-section.tsx,bank-connection-row.tsx,bank-reconnect-button.tsx}`
- `apps/web/src/app/(cap)/dashboard/bank/callback/{page.tsx,callback.module.css}`
- `apps/web/src/app/(cap)/dashboard/immobilier/_actions/realestate-actions.ts`
- `apps/web/src/app/(cap)/dashboard/immobilier/_components/{realestate-section.tsx,property-create-form.tsx}`
- `apps/web/src/app/(cap)/dashboard/mensuel/_actions/monthly-actions.ts`
- `apps/web/src/app/(cap)/dashboard/mensuel/_components/{cloture-section.tsx,cloture-modal.tsx}`

## Dev Agent Record

- **Started:** 2026-12-25T21:03:00Z
- **Completed:** 2026-12-25T22:36:00Z
- **Notes:** Strictly zero modifications to `apps/mobile`, `docs/state.yaml`, `docs/deferred-work.md`, or sibling story files. Verified across all 5 workspaces with strict TDD (`Confirmed RED:` -> GREEN -> REFACTOR).

## Review Record

- **cadenz-verify-app:** PASS — `@pekulo/validators` (5 files, 15 tests), `@pekulo/api` (160 files, 1,325 tests; build 2,211 modules), `@pekulo/web` (161 files, 613 tests; Next.js 16.4.6 production build 30/30 pages), all 5 workspace typechecks exit 0, `oxlint` 0 errors (1,429 files), `oxfmt --check` clean (4,707 files), `cadenz-rt.mjs verify-diff` 0 findings.
- **cadenz-blind-hunter:** PASS — 1 BLOCKING finding discovered and fixed: `milestones.repository.ts#addEnforcingCap` lacked a transaction-scoped lock under Postgres `READ COMMITTED`, allowing concurrent milestone creation to race past `FREE_MILESTONES_CAP = 2` -> fixed with `pg_advisory_xact_lock(1405, hashtext(userId))` + repository unit assertion. Verified all 4 Plus-gated modules are wired with `billingModule.service` in `runtime-dependencies.ts`, `apps/mobile` untouched + guarded by `mobile-apple-313b.guard.test.ts`, and zero PII in structured pause logs.
- **cadenz-edge-case-hunter:** PASS — 1 IMPORTANT finding discovered and fixed: `BankConnectionsSection` set `syncPaused` only on `status === "active"` (leaving `sca_required` downgraded users with a broken Reconnect CTA) and stacked two `<UpgradePrompt>` cards when clicking Connect -> fixed to `status !== "revoked"`, single contextual banner, and regression-tested in `paywall-surfaces.test.tsx`. Also declared/remapped `MILESTONE_LIMIT_EXCEEDED` (409) on `milestones.contract.ts` + `milestones.routes.ts`.
- **cadenz-ui-auditor:** PASS (code-only; live browser visual pass deferred in frontmatter `DEF-14-5-1`) — `cadenz-rt.mjs ui-lint` 13 files, 0 issues; `vitest-axe` 0 WCAG violations on `UpgradePrompt` & `OnboardingFlow`; fixed `bank/callback/page.tsx` CTA to WCAG 2.2 AA 44px + `font_body` + `:focus-visible`; verified post-verdict timing (zero prompts before verdict in Onboarding Steps 1–3 or unconfigured `HypothesisCard`) and zero Epic 12 advisory claims (ADR-0016 §2).
- **cadenz-verifier-voter:** PASS — All Blocking, Important, and Minor findings resolved and re-verified green across the full monorepo suite.
