---
story_key: 14-7-public-cap-calculator
epic: 14
ticket: "#182"
branch: feat/182-14-7-public-cap-calculator
status: done
depends_on:
  - 14-1-shared-finance-real-projection
  - 14-2-landing-pricing-and-waitlist
  - 14-6-onboarding-and-demo-mode
---

# Story: 14-7-public-cap-calculator — Build unauthenticated client-side public Cap calculator powered by `@pekulo/finance`

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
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

## Review Record

**Date:** 2027-01-02
**Auditors:** Spec, Code, Edge & Hallucination, Aria (Wave 2: verifier-voter)
**Verdict:** done

### Findings

#### Resolved

- [BLOCKER] The 3-scenario chart collapsed to 0 px height on desktop ≥ 1024 px (`$lg={{ flex: 1, minHeight: 0 }}` overrode the fixed 220 px height inside an auto-height card) [packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx:92]
  - Source: Aria
  - Resolution: `4f58a582` — shared chart `$lg` overrides now use `{ flexGrow: 1, flexBasis: "auto", minHeight: 0 }`, preserving the 220 px base height in auto-height cards while still filling definite-height bento cells; live height verified 220 px at 1024 / 1280 / 1440 / 390 px.

- [MAJOR] `/calculateur` (and `/demo`) exemptions were absent from the exact `PUBLIC_MARKETING_AND_LEGAL_PATHS` documented in architecture [docs/architecture.md:161]
  - Source: Code
  - Resolution: `28ad3925` — documented exact set now includes `/demo` and `/calculateur` and describes the 100 % client-side `@pekulo/finance` calculator route.

- [MAJOR] Light theme: `.helperPanel` and `.ctaCard` used `--backgroundElevated` (white) with no border, making surfaces invisible on the light card/page [apps/web/src/app/(public)/calculateur/_components/cap-calculator.module.css:147,290]
  - Source: Code, Aria
  - Resolution: `bfffcdf3` — `:global([data-theme="pekulo-light"]) .helperPanel/.ctaCard` override to `var(--backgroundMuted)` matching `public.module.css`; live light background `rgb(242, 242, 242)`.

- [MAJOR] Active multiplier preset label became invisible on hover because `.multiplierButton:hover` overrode `.multiplierButtonActive` [cap-calculator.module.css:202]
  - Source: Aria
  - Resolution: `bfffcdf3` — hover scoped to `.multiplierButton:not(.multiplierButtonActive):hover`; live active button keeps white-on-black in both themes while inactive presets still darken.

- [MAJOR] Interactive targets below the story's 44 px minimum (sliders 24 px, multiplier pills 36 px, `<summary>` 32 px, segmented radios 36 px) [cap-calculator.module.css:128,189,258 / PekuloSegmentedControl.tsx:40]
  - Source: Spec, Code, Edge & Hallucination, Aria
  - Resolution: `bfffcdf3` + `2a087899` — sliders `height: 44px`, multiplier buttons `min-height: 44px`, summary `min-height: 44px`, segmented segments `minHeight: 44` with gap/padding tuned; live measurement all 44 px.

- [MAJOR] Segmented control truncated "Euros constantes" to "Euros consta…" (`clientWidth 97` vs `scrollWidth 100`) [apps/web/src/app/(public)/calculateur/_components/cap-calculator.tsx:122]
  - Source: Aria
  - Resolution: `2a087899` — removed `numberOfLines={1}` ellipsis clamp and used `flexShrink={0}` with tightened gap/padding; live `textClient = textScroll = 100` at 1440 and 390 px, no horizontal overflow.

- [NIT] The `< 16 ms` test measured only `computeCapCalculatorState`, not the rendered slider → verdict/chart update [apps/web/src/lib/calculator/cap-calculator.test.ts:152]
  - Source: Spec, Code
  - Resolution: `e383a1e4` — added component test "updates the rendered verdict and curve within the 16 ms client-side budget" (5 warmups + 10 `fireEvent.change` steps, average < 16 ms).

- [NIT] "Zero network or storage" assertion had no storage/cookie spy [apps/web/src/app/(public)/calculateur/_components/cap-calculator.test.tsx:34]
  - Source: Spec, Edge & Hallucination
  - Resolution: `e383a1e4` — `Storage.prototype.setItem` spy plus `localStorage.length === 0`, `sessionStorage.length === 0`, `document.cookie === ""` assertions added to both render and interaction tests.

- [NIT] `<details>` "Comment c'est calculé" had no disclosure affordance (marker hidden by `display: flex`) [cap-calculator.module.css:254]
  - Source: Aria
  - Resolution: `bfffcdf3` — added `ChevronDown` (aria-hidden) to the summary, hid native marker, rotated 180° on `[open]`; live rotation verified.

- [Pre-existing] React hydration warning on the chart `<path d>` full-precision float coordinates [PekuloProjectionChart.tsx:73]
  - Source: Aria
  - Resolution: `4f58a582` — quantized path, band path, and marker coordinates with `round2` (2 decimals) so SSR and client emit identical attributes; zero console/hydration errors in live Playwright runs.

#### Dismissed

- [Pre-existing] Missing `aria-current="page"` on public nav links [apps/web/src/app/(public)/_components/public-shell.tsx:21]
  - Source: Aria
  - Rationale: pre-existing shared public-shell behavior outside story 14-7 scope; requires a client pathname-aware nav component and route-wide verification. Recorded in `docs/deferred-work.md` (`0a34cdba`).

- [Verifier-rejected false positives — 8 findings dismissed in Wave 2]
  - `S2` parity test self-referential [apps/web/src/lib/calculator/cap-calculator.test.ts:28] — Spec: validates wrapper pass-through against the same shared `@pekulo/finance` engine used by `apps/api`; not a self-referential gap.
  - `S5` tautological matcher test [apps/web/src/proxy.legal.test.ts:241] — Spec: generic regex is intentionally unchanged; actual exact allowlist lives in `PUBLIC_MARKETING_AND_LEGAL_PATHS` and is covered by adjacent tests.
  - `C5` missing navigation-away test [apps/web/src/lib/offline/use-offline-persistence.test.ts:98] — Code: effect deps `[queryClient, pathname]` re-run on navigation away; correct behavior, test omission only.
  - `E1` `Number.isNaN` vs `Number.isFinite` [apps/web/src/lib/calculator/cap-calculator.ts:76] — Edge: NaN is handled and ±Infinity is clamped by `Math.min/max`; only a type-violating `undefined` escapes, unreachable from typed/UI contract.
  - `E2` unclamped prefill href [apps/web/src/lib/calculator/cap-calculator.ts:173] — Edge: every UI slider/preset value sits strictly inside `serializeOnboardingPrefill` bounds; no UI-path divergence.
  - `E5` event log `done` vs state `review` [docs/events/14-7-public-cap-calculator.jsonl:2] — Edge: bookkeeping-only discrepancy from the backfill; no code/runtime defect.
  - `A8` bespoke 720/900 px breakpoints [cap-calculator.module.css:172] — Aria: `demo.module.css` also uses 900 px and no layout breakage at 390/1280 px; style preference.
  - `A10` `aria-live` verdict / Horizon span [cap-calculator.tsx:391] — Aria: polite region coalescing is intentional; Horizon span is cosmetic.

### Verification

- Test command: `cd apps/web && bunx vitest run src/lib/calculator/cap-calculator.test.ts 'src/app/(public)/calculateur/_components/cap-calculator.test.tsx' src/proxy.legal.test.ts src/lib/offline/use-offline-persistence.test.ts src/app/page.test.tsx`
- Test output (final pass): `Test Files 5 passed (5)` / `Tests 61 passed (61)`
- `packages/ui` full suite: `Test Files 162 passed (162)` / `Tests 356 passed | 1 skipped (357)`
- Typecheck: `bunx tsc --noEmit` exit 0 in `apps/web` and `packages/ui`
- `node .cadenz/scripts/cadenz-rt.mjs ui-lint` on the 4 changed UI files: `issueCount: 0`
- Visual verification: Aria re-inspected HEAD `0a34cdba`; live Playwright Chromium at 1440/1280/1024/390 px confirmed chart 220 px at all widths, segmented labels untruncated (`100/100`), 44 px targets, light-theme surfaces `rgb(242,242,242)`, active hover legible, chevron present and rotating, no console/hydration errors, no horizontal overflow at 390 px. All 4 auditors re-confirmed findings 1–9 RESOLVED.

### Ticket sync

- Ticket comment posted: https://github.com/yabafre/pekulo/issues/182#issuecomment-8306736777
- PR opened/updated: https://github.com/yabafre/pekulo/pull/216
