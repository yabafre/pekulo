---
story_key: 14-7-public-cap-calculator
epic: 14
ticket: "#182"
branch: feat/182-14-7-public-cap-calculator
status: review
depends_on:
  - 14-1-shared-finance-real-projection
  - 14-2-landing-pricing-and-waitlist
  - 14-6-onboarding-and-demo-mode
---

# Story: 14-7-public-cap-calculator — Build unauthenticated client-side public Cap calculator powered by `@pekulo/finance`

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** review
**Ticket:** #182
**Branch:** `feat/182-14-7-public-cap-calculator`

> **Backfill notice (2026-12-31):** This story file was reconstructed after the
> implementation commit `3e6049fd` landed on `main` without ever creating
> `docs/stories/14-7-public-cap-calculator.md`. Acceptance criteria are copied
> verbatim from `docs/epics.md` § Story 14-7 and tasks/evidence are derived
> from the actual commit diff. See the Dev Agent Record § Deviations for the
> process gap and the follow-up issue filed on `yabafre/cadenz`.

## User Story

**As a** visitor searching for a French FIRE simulator, **I want** to calculate my target capital, real-euro trajectory, and monthly gap directly without creating an account, **so that** I can test my assumptions and carry them into Pekulo if I sign up.

## Acceptance Criteria

- **AC-1 (Client-side `/calculateur` with exact `@pekulo/finance` parity):** **Given** an unauthenticated visitor adjusting sliders on `/calculateur`, **When** inputs change, **Then** the 3-scenario curve and monthly gap update client-side in < 16 ms with zero backend API requests and exact numeric parity with `apps/api`.
- **AC-2 (Non-PII prefill carry-through to onboarding):** **Given** a visitor clicking "Suivre mon cap automatiquement", **When** they complete signup and enter onboarding (`14-6`), **Then** their hypothesis parameters prefill Step 1 without storing PII prior to signup.

## Tasks

- [x] **T1 — Build pure client-side Cap calculator state and signup-href library (`apps/web/src/lib/calculator/cap-calculator.ts`)** [AC: AC-1, AC-2]
  - Files: `apps/web/src/lib/calculator/cap-calculator.ts`, `apps/web/src/lib/calculator/cap-calculator.test.ts`
  - Test command: `cd apps/web && bunx vitest run src/lib/calculator/cap-calculator.test.ts`
  - Expected: 5 passed — exact numeric parity with `@pekulo/finance` (`computeProjection`, `computeRequiredCurve`, `computeMonthlyGap`), clamping of every numeric input including `NaN`/`Infinity`, allowlisted non-PII `/signup?...` href via `serializeOnboardingPrefill`, and synchronous compute average < 16 ms.
  - Evidence: `computeCapCalculatorState` delegates to `@pekulo/finance` (`apps/web/src/lib/calculator/cap-calculator.ts:85-167`); `buildCapCalculatorSignupHref` (`cap-calculator.ts:173-190`).

- [x] **T2 — Ship public `/calculateur` route and interactive client calculator UI** [AC: AC-1, AC-2]
  - Files: `apps/web/src/app/(public)/calculateur/page.tsx`, `apps/web/src/app/(public)/calculateur/_components/cap-calculator.tsx`, `apps/web/src/app/(public)/calculateur/_components/cap-calculator.module.css`, `apps/web/src/app/(public)/calculateur/_components/cap-calculator.test.tsx`
  - Test command: `cd apps/web && bunx vitest run 'src/app/(public)/calculateur/_components/cap-calculator.test.tsx'`
  - Expected: 4 passed — sliders for wealth, savings, target, horizon, return, fees, inflation; 3-scenario `PekuloProjectionChart`; real-anchored verdict and monthly gap; ×25 default / preset expenses helper; "Comment c'est calculé" explainer; AMF non-advice disclaimer; "Suivre mon cap automatiquement" CTA → `/signup?...` with allowlisted params only; zero `fetch` calls; `vitest-axe` 0 violations.
  - Evidence: `apps/web/src/app/(public)/calculateur/page.tsx:1-17`; `cap-calculator.tsx:51-445`.

- [x] **T3 — Expose `/calculateur` as an exact public route with zero network side effects and add entry points** [AC: AC-1, AC-2]
  - Files: `apps/web/src/proxy.ts`, `apps/web/src/proxy.legal.test.ts`, `apps/web/src/lib/offline/use-offline-persistence.ts`, `apps/web/src/lib/offline/use-offline-persistence.test.ts`, `apps/web/src/app/(public)/_components/public-shell.tsx`, `apps/web/src/app/page.tsx`, `apps/web/src/app/page.test.tsx`
  - Test command: `cd apps/web && bunx vitest run src/proxy.legal.test.ts src/lib/offline/use-offline-persistence.test.ts src/app/page.test.tsx`
  - Expected: 51 passed — anonymous `GET /calculateur` returns 200 with CSP/HSTS headers and zero Supabase round-trip; `/calculateur/` returns 308 to `/calculateur`; `/calculateur-internal` and `/calculateur/extra` stay auth-protected (307 → `/login`); `useOfflinePersistence` skips identity lookup/purge on `/calculateur`; header nav and landing hero link to `/calculateur`.
  - Evidence: `apps/web/src/proxy.ts` `PUBLIC_MARKETING_AND_LEGAL_PATHS` adds `"/calculateur"`; `apps/web/src/lib/offline/use-offline-persistence.ts:75-96` `ZERO_NETWORK_PUBLIC_PATHS`; `public-shell.tsx:18-24`; `apps/web/src/app/page.tsx` CTA.

- [x] **T4 — Record story state and completion event** [AC: AC-1, AC-2]
  - Files: `docs/state.yaml`, `docs/events/14-7-public-cap-calculator.jsonl`
  - Expected: `docs/events/14-7-public-cap-calculator.jsonl` records the migration entry and the completion event; `docs/state.yaml` tracks story 14-7 status. Backfilled story status is reconciled to `review` pending this review.

## Dev Notes

- **Architecture:** 100 % client-side route; zero API calls, zero VPS CPU load, zero PII stored (Epic 14 context; ADR-0023). Import `@pekulo/finance` zero-dependency Fisher real-rate projection engine and reuse the existing `buildChartModel` from the dashboard hypothesis feature. Public route must be an exact match in `PUBLIC_MARKETING_AND_LEGAL_PATHS` in `apps/web/src/proxy.ts` — never a broad `startsWith` bypass (lesson 2026-06-02). Reuse `serializeOnboardingPrefill` / `computeTargetFromExpenses` from story 14-6 `apps/web/src/lib/onboarding/prefill.ts` for the CTA carry-through and the 25× helper.
- **Files:** see File List below.
- **Testing:** Vitest + Testing Library + `vitest-axe`. Targeted command for this story: `cd apps/web && bunx vitest run src/lib/calculator/cap-calculator.test.ts 'src/app/(public)/calculateur/_components/cap-calculator.test.tsx' src/proxy.legal.test.ts src/lib/offline/use-offline-persistence.test.ts src/app/page.test.tsx`.
- **Dependencies:** `@pekulo/finance`, `@pekulo/ui` (`PekuloProjectionChart`, `PekuloHypothesisVerdict`, `PekuloSegmentedControl`), `@pekulo/validators` (`HypothesisDisplayMode`, `HypothesisGapDto`), `lucide-react`. Zero new external packages, zero DB migrations, zero API routes.
- **Design system:** Trade Republic chromatic restraint per `docs/ux/design-spec.md`; plain DOM wrapper carries `font_body` (lesson 2026-07-13); 44px minimum interactive targets; `aria-live` announcements for status/verdict updates; WCAG 2.2 AA.

## File List

**Created**

- `apps/web/src/lib/calculator/cap-calculator.ts`
- `apps/web/src/lib/calculator/cap-calculator.test.ts`
- `apps/web/src/app/(public)/calculateur/page.tsx`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.tsx`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.module.css`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.test.tsx`
- `docs/stories/14-7-public-cap-calculator.md` (backfilled 2026-12-31)

**Modified**

- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/lib/offline/use-offline-persistence.ts`
- `apps/web/src/lib/offline/use-offline-persistence.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.legal.test.ts`
- `docs/events/14-7-public-cap-calculator.jsonl`
- `docs/state.yaml`

## Dev Agent Record

### Summary

Implemented Story `14-7-public-cap-calculator` (#182) end to end in commit `3e6049fd`: an unauthenticated 100 % client-side `/calculateur` Cap calculator powered by `@pekulo/finance` with 3-scenario projection, monthly gap verdict, ×25 expenses helper, explainer, AMF disclaimer, and a non-PII `/signup?...` CTA that feeds story 14-6 onboarding prefill. Added exact public route handling, skipped offline identity persistence on `/calculateur`, and linked the page from the landing hero and public nav.

### Files changed

- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.module.css`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.test.tsx`
- `apps/web/src/app/(public)/calculateur/_components/cap-calculator.tsx`
- `apps/web/src/app/(public)/calculateur/page.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/lib/calculator/cap-calculator.test.ts`
- `apps/web/src/lib/calculator/cap-calculator.ts`
- `apps/web/src/lib/offline/use-offline-persistence.test.ts`
- `apps/web/src/lib/offline/use-offline-persistence.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/proxy.ts`
- `docs/events/14-7-public-cap-calculator.jsonl`
- `docs/state.yaml`
- `docs/stories/14-7-public-cap-calculator.md` (backfilled after the implementation commit)

### Deviations

- Process deviation discovered during `/cadenz-review` setup: the implementation commit `3e6049fd` landed directly on `main` and flipped `docs/state.yaml` for 14-7 from `pending` to `done` with **no story file ever created** on any branch, tag, stash, worktree, or git object. No `in-progress` event exists in `docs/events/14-7-public-cap-calculator.jsonl`. This story file was backfilled on 2026-12-31 from `docs/epics.md` § Story 14-7 + the commit diff before review; a follow-up issue was opened on `yabafre/cadenz` for the missing hard guard.
- Branch/commit convention: implementation landed as a single commit `feat(#182): 14-7-public-cap-calculator — ...` on `feat/182-14-7-public-cap-calculator` rather than the `feature/{ticket}-...` convention referenced in the step-01 docs.

### Test output

Fresh verification run captured on 2026-12-31 (`cd apps/web`):

```
bunx vitest run src/lib/calculator/cap-calculator.test.ts \
  'src/app/(public)/calculateur/_components/cap-calculator.test.tsx' \
  src/proxy.legal.test.ts src/lib/offline/use-offline-persistence.test.ts \
  src/app/page.test.tsx

Test Files  5 passed (5)
     Tests  60 passed (60)
  Duration  6.00s
```
