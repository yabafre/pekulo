---
story_key: 14-6-onboarding-and-demo-mode
epic: 14
ticket: "#181"
branch: yabafre/14-6-onboarding-demo
status: done
depends_on:
  - 14-1-shared-finance-real-projection
  - 14-2-landing-pricing-and-waitlist
deferred_items:
  - "Live browser visual pass & Lighthouse >= 90 check on /demo and /dashboard onboarding deferred to preview deployment (code-only review + vitest-axe + ui-lint passed locally)."
---

# Story: 14-6-onboarding-and-demo-mode — Guided 3-step onboarding to first verdict and unauthenticated demo mode with fictional wealth

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #181
**Branch:** `yabafre/14-6-onboarding-demo`

## User Story

**As a** new visitor or freshly registered user, **I want** to test Pekulo immediately on a realistic fictional portfolio or reach my own Cap verdict in under 3 minutes, **so that** I experience the core value before connecting a bank or paying.

## Acceptance Criteria

- **AC-1 (Guided 3-step onboarding to live real-euros verdict):** **Given** a newly signed-up user with no compass or accounts entering `/dashboard`, **When** they complete Step 1 (Cap target with adjustable 25× annual-expenses helper and optional non-sensitive URL prefill from `/calculateur` or `/demo`), Step 2 (first milestone), and Step 3 (first manual account or CSV import), **Then** each step persists through the existing compass, hypothesis, milestone, and account/CSV hooks and displays their live real-euros Cap verdict (with 3-scenario band, real/nominal toggle, and AMF non-advice disclaimer) before entering the full dashboard.
- **AC-2 (Unauthenticated `/demo` mode with fictional wealth):** **Given** an unauthenticated visitor clicking "Essayer la démo" on `/`, **When** `/demo` loads, **Then** the edge proxy serves `/demo` with HTTP 200 and full security/CSP/HSTS headers without calling Supabase (while `/demo/` redirects 308 and non-exact sibling paths stay auth-protected), and the page interactively renders a fictional French FIRE Cap dashboard, milestones, real-euros 3-scenario projection, verdict, monthly digest preview, and AMF non-advice disclaimer computed 100 % client-side via `@pekulo/finance` with zero API mutations.
- **AC-3 (Non-sensitive prefill carry-through across signup):** **Given** a visitor navigating from `/demo` or `/calculateur` to `/signup` with hypothesis query parameters (`objectif`, `horizon`, `monthly`, `rate`, `fees`, `inflation`, `spread`, `mode`, `expenses`, `multiple`), **When** they sign up or confirm their email callback, **Then** only strictly validated numeric/enum parameters (zero PII, open-redirect-safe `/dashboard?...` path) carry forward to prefill Step 1 of onboarding.

## Tasks

- [x] **T1 — Build pure onboarding URL prefill parser, 25× expenses helper, and safe next-path builder (`apps/web/src/lib/onboarding/prefill.ts`)** [AC: AC-1, AC-3]
  - Files: `apps/web/src/lib/onboarding/prefill.ts`, `apps/web/src/lib/onboarding/prefill.test.ts`
  - Test command: `bun --filter=@pekulo/web run test -- src/lib/onboarding/prefill.test.ts`
  - Expected: All unit tests pass (valid bounds, invalid/out-of-range dropped safely, zero PII keys forwarded, open-redirect rejection, 25×/adjustable multiplier math).
  - Commit: `feat(#181): add onboarding URL prefill parser and 25x expenses helper`

- [x] **T2 — Carry sanitized onboarding prefill through `/signup`, `signUp` action, and `proxy.ts`, and expose exact public `/demo` route** [AC: AC-2, AC-3]
  - Files: `apps/web/src/proxy.ts`, `apps/web/src/proxy.legal.test.ts`, `apps/web/src/app/(auth)/_actions/auth-actions.ts`, `apps/web/src/app/(auth)/_actions/auth-actions.test.ts`, `apps/web/src/components/auth-form.tsx`, `apps/web/src/components/auth-form.onboarding.test.tsx`
  - Test command: `bun --filter=@pekulo/web run test -- src/proxy.legal.test.ts src/app/\(auth\)/_actions/auth-actions.test.ts src/components/auth-form.funnel.test.tsx src/components/auth-form.onboarding.test.tsx`
  - Expected: `/demo` returns 200 with CSP/HSTS and zero Supabase call, `/demo/` returns 308, `/demo-internal` & `/demo/extra` redirect 307 to `/login`; `signUp` preserves 2-arg compatibility and sanitizes optional `nextPath` to `/dashboard?...` only.
  - Commit: `feat(#181): expose exact public /demo route and carry prefill across signup`

- [x] **T3 — Build pure fictional French FIRE demo portfolio and `@pekulo/finance` computation engine (`apps/web/src/lib/demo/demo-portfolio.ts`)** [AC: AC-2]
  - Files: `apps/web/src/lib/demo/demo-portfolio.ts`, `apps/web/src/lib/demo/demo-portfolio.test.ts`
  - Test command: `bun --filter=@pekulo/web run test -- src/lib/demo/demo-portfolio.test.ts`
  - Expected: Deterministic fictional portfolio (`180 400 €` across PEA/CTO/Livret/AV, `500 000 €` Cap, 3 milestones, monthly digest) computes exact real-euros 3-scenario projection, gap, and verdict matching `@pekulo/finance` with zero I/O.
  - Commit: `feat(#181): add fictional French FIRE demo portfolio engine`

- [x] **T4 — Build interactive `/demo` page and wire "Essayer la démo" CTA on `/` and `PublicShell`** [AC: AC-2]
  - Files: `apps/web/src/app/(public)/demo/page.tsx`, `apps/web/src/app/(public)/demo/_components/demo-dashboard.tsx`, `apps/web/src/app/(public)/demo/_components/demo.module.css`, `apps/web/src/app/(public)/demo/_components/demo-dashboard.test.tsx`, `apps/web/src/app/page.tsx`, `apps/web/src/app/(public)/_components/public-shell.tsx`, `apps/web/src/app/page.test.tsx`
  - Test command: `bun --filter=@pekulo/web run test -- src/app/page.test.tsx src/app/\(public\)/demo/_components/demo-dashboard.test.tsx`
  - Expected: Landing page exposes "Essayer la démo" → `/demo`; `/demo` renders interactive Cap progress, milestones, 3-scenario chart, real/nominal toggle, verdict, monthly digest preview, reset & signup CTA carrying customized params, AMF disclaimer, zero `fetch` calls.
  - Commit: `feat(#181): add interactive unauthenticated /demo page and landing CTA`

- [x] **T5 — Add FR/EN i18n keys and build guided 3-step onboarding orchestrator hook + UI (`_onboarding/`) wired into `CapView`** [AC: AC-1, AC-3]
  - Files: `apps/web/messages/fr.json`, `apps/web/messages/en.json`, `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.ts`, `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.test.tsx`, `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.tsx`, `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding.module.css`, `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.test.tsx`, `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx`, `apps/web/src/app/(cap)/dashboard/_components/cap-view.onboarding.test.tsx`
  - Test command: `bun --filter=@pekulo/web run test -- src/app/\(cap\)/dashboard/_onboarding/_hooks/use-onboarding-mutations.test.tsx src/app/\(cap\)/dashboard/_onboarding/_components/onboarding-flow.test.tsx src/app/\(cap\)/dashboard/_components/cap-view.onboarding.test.tsx`
  - Expected: Fresh user (`setup === "incomplete"`) enters 3-step onboarding; Step 1 prefills URL params + 25× helper + persists compass & hypothesis (checking `{ ok }` envelope & firing `cap_set`); Step 2 persists milestone without yanking the wizard away; Step 3 supports manual account or CSV import; Step 4 displays live real-euros verdict with 3-scenario chart + AMF disclaimer + CTA to full dashboard.
  - Commit: `feat(#181): add guided 3-step dashboard onboarding to live real-euros verdict`

## Dev Notes

<frozen-after-approval>
### Verbatim Intent & Acceptance Traces
- Story: `14-6-onboarding-and-demo-mode` (#181), Epic 14.
- Covered FRs: FR-1 (Cap target + horizon), FR-3 (Milestones), FR-41 (Cap viewport order: wealth, compass %, next milestone), FR-58 (Real-euros 3-scenario projection & verdict).
- Always boundaries:
  - Always reuse `@pekulo/finance` for client-side real-euros projection, monthly gap, required curve, and inflation scaling (exact numeric parity with `apps/api`, ADR-0023).
  - Always match exact public paths in `apps/web/src/proxy.ts` (`PUBLIC_MARKETING_AND_LEGAL_PATHS.add("/demo")`) — never broad `startsWith` (lesson 2026-06-02).
  - Always respect ADR-0010 hooks orchestration boundary (`pekulo/no-server-action-in-component` & `pekulo/no-cross-feature-action-import`).
  - Always attach `font_body` on any plain-DOM container opting out of Tamagui (lesson 2026-07-13).
  - Always display the AMF non-advice / user-hypotheses disclaimer and keep verdicts anchored in constant real euros (DR-3, Story 14-1).
  - Always use tutoiement in French copy and keep `fr.json` and `en.json` key-synced.
- Never boundaries:
  - Never perform any API call, Supabase auth call, cookie write, or mutation on `/demo`.
  - Never accept or forward PII (email, name, account number) in onboarding prefill query parameters.
  - Never allow open redirects through `/signup` → `/callback?next=...` (restrict strictly to `/dashboard` with whitelisted numeric/enum params).
  - Never edit `docs/state.yaml`, `docs/deferred-work.md`, or sibling story files during parallel Wave 1 execution.
  - Never add gradients, glows, drop shadows, or "AI/IA" marketing copy in dark mode (DR-1..DR-3, `docs/ux/design-spec.md`).

### I/O & Edge-Case Matrix
- Invalid or partial URL prefill params (NaN, negative, out-of-range, unknown/PII keys like `email=`): silently drop invalid/unknown keys while keeping valid ones.
- `horizon` bounds: compass allows `[2, 60]`, `recordProjectionSchema` allows `[1, 50]` → onboarding intersects to `[2, 50]` so both writes always succeed and at least one milestone year exists (`[currentYear+1, currentYear+horizon-1]`).
- Step 2 milestone creation flips `setup.data` from `"incomplete"` to `"complete"`: `CapView` latches `onboardingActive` for the session so the wizard smoothly advances to Step 3 and Verdict instead of unmounting mid-flow.
- Partial failure in Step 1 (`updateCompass` succeeds, `recordHypothesisProjection` returns `{ ok: false }`): surface error clearly and keep Step 1 active for safe idempotent retry.
- Returning mid-onboarding (compass already exists, no milestone yet): initialize onboarding at Step 2 with existing compass values preloaded.
- Zero-balance user in Step 3: allow adding a 0 € account or clicking "Continuer avec 0 €" to still see the live verdict.
- Negative or zero real rate in demo/onboarding sliders: `@pekulo/finance` handles negative real rates cleanly (`annualRate > -0.5`, `realRate > -1`).
- `/demo/` trailing slash: 308 redirect to `/demo` without Supabase round-trip; `/demo-internal` and `/demo/extra`: 307 redirect to `/login`.
</frozen-after-approval>

### Architecture & Patterns
- **No backend/DB changes required:** Reuses existing oRPC/ZapAction hooks (`useUpdateCompass`, `useRecordHypothesisProjection`, `useAddMilestoneForm`, `useCreateAccount`, `CsvImportForm`) and zero-dependency `@pekulo/finance`.
- **Step-0 quotes of modified files:**
  - `apps/web/src/proxy.ts:12-22` — `PUBLIC_MARKETING_AND_LEGAL_PATHS = new Set(["/", "/securite", "/privacy", "/terms", "/support", "/account-deletion", "/mentions-legales", "/cgv", "/.well-known/security.txt"]);`
  - `apps/web/src/proxy.ts:153-155` — `if (user && (pathname === "/login" || pathname === "/signup")) { return withSecurity(NextResponse.redirect(new URL("/dashboard", request.url))); }`
  - `apps/web/src/app/(auth)/_actions/auth-actions.ts:37-63` — `export async function signUp(email: string, password: string): Promise<AuthResult>` passing `options: { emailRedirectTo: `${origin}/callback` }`.
  - `apps/web/src/components/auth-form.tsx:26,49` — `export function AuthForm({ mode }: { mode: "login" | "signup" })` calling `const result = await signUp(email, password);`.
  - `apps/web/src/app/page.tsx:46-53` — Hero CTA group with `/signup` and `#waitlist` links.
  - `apps/web/src/app/(public)/_components/public-shell.tsx:20-33` — Main public nav (`Tarifs`, `Sécurité`, `Se connecter`, `Commencer gratuitement`).
  - `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx:22-41` — `CapView` rendering `FxFallbackBanner` + `WidgetGrid`.

### Testing & Dependencies
- Test runner: `vitest run` (`bun --filter=@pekulo/web run test`).
- Typecheck & lint: `bun --filter=@pekulo/web run typecheck`, `bun --filter=@pekulo/web run lint`, `bun run format:check`, `node .cadenz/scripts/cadenz-rt.mjs ui-lint ...`.
- Dependencies: `@pekulo/finance`, `@pekulo/ui`, `@pekulo/validators`, `@pekulo/zod`, `lucide-react`, `next-intl`. Zero new external packages.

## Code Map

- `apps/web/src/lib/onboarding/prefill.ts` — `parseOnboardingPrefill`, `serializeOnboardingPrefill`, `buildNextDashboardUrl`, `sanitizeOnboardingNextPath`, `computeTargetFromExpenses`
- `apps/web/src/lib/demo/demo-portfolio.ts` — `DEMO_PORTFOLIO`, `DEFAULT_DEMO_ASSUMPTIONS`, `computeDemoDashboardState`
- `apps/web/src/proxy.ts:12-22,153-155` — `PUBLIC_MARKETING_AND_LEGAL_PATHS` (`+ "/demo"`), `/signup` authenticated redirect preserving sanitized prefill
- `apps/web/src/app/(auth)/_actions/auth-actions.ts:37-63` — `signUp(email, password, nextPath?)`
- `apps/web/src/components/auth-form.tsx:26-56` — `AuthForm` forwarding optional sanitized `nextPath` on signup
- `apps/web/src/app/page.tsx:46-54` — Hero "Essayer la démo" CTA → `/demo`
- `apps/web/src/app/(public)/_components/public-shell.tsx:20-33` — Header nav "Démo" link → `/demo`
- `apps/web/src/app/(public)/demo/page.tsx` — Public `/demo` RSC metadata & shell entry
- `apps/web/src/app/(public)/demo/_components/demo-dashboard.tsx` — Interactive fictional FIRE Cap dashboard (0 API calls)
- `apps/web/src/app/(public)/demo/_components/demo.module.css` — Dark-first minimalist demo styling (`font_body`, tabular nums, zero shadows/gradients)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.ts` — ADR-0010 hook orchestrator composing compass, hypothesis, milestone, account hooks + `cap_set` funnel event
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.tsx` — 3-step guided onboarding (Cap + 25× helper → Milestone → Manual Account / CSV → Live Real-Euros Verdict)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding.module.css` — Onboarding step layout & accessible controls
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx:22-41` — Conditional onboarding entry with session latch when `setup === "incomplete"`
- `apps/web/messages/fr.json` & `apps/web/messages/en.json` — `onboarding.*` translations

## Plan Change Log

- 2026-12-20: Initial Plan Contract drafted autonomously per Epic 14 Wave 1 Step 1 approval. KEEP: zero DB migrations, zero API route changes, zero new external packages, strict `/demo` zero-mutation isolation, strict `/signup` prefill non-PII allowlist.
- 2026-12-20: Review & simplification pass refined `demo-dashboard.tsx` numeric inputs with raw string drafts (eliminating mid-keystroke clamping), switched `baseYear` from hardcoded `2026` to current UTC year and timeless digest month label, bumped interactive targets to 44px WCAG 2.2 minimum, added `srOnly` display-mode `aria-live` announcements, fixed Step 3 wealth baseline aggregation against live `overview`, extracted `resolveOnboardingNextPathFromSearch` in `prefill.ts`, added `use-onboarding-mutations.test.tsx`, and added `vitest-axe` WCAG audits for `/demo` and `OnboardingFlow`. KEEP: all frozen `<frozen-after-approval>` boundaries intact.

## File List

- `docs/stories/14-6-onboarding-and-demo-mode.md` (create)
- `docs/events/14-6-onboarding-and-demo-mode.jsonl` (append via `cadenz-rt.mjs`)
- `apps/web/src/lib/onboarding/prefill.ts` (create)
- `apps/web/src/lib/onboarding/prefill.test.ts` (create)
- `apps/web/src/lib/demo/demo-portfolio.ts` (create)
- `apps/web/src/lib/demo/demo-portfolio.test.ts` (create)
- `apps/web/src/proxy.ts` (modify)
- `apps/web/src/proxy.legal.test.ts` (modify)
- `apps/web/src/app/(auth)/_actions/auth-actions.ts` (modify)
- `apps/web/src/app/(auth)/_actions/auth-actions.test.ts` (modify)
- `apps/web/src/components/auth-form.tsx` (modify)
- `apps/web/src/components/auth-form.onboarding.test.tsx` (create)
- `apps/web/src/app/page.tsx` (modify)
- `apps/web/src/app/(public)/_components/public-shell.tsx` (modify)
- `apps/web/src/app/page.test.tsx` (modify)
- `apps/web/src/app/(public)/demo/page.tsx` (create)
- `apps/web/src/app/(public)/demo/_components/demo-dashboard.tsx` (create)
- `apps/web/src/app/(public)/demo/_components/demo.module.css` (create)
- `apps/web/src/app/(public)/demo/_components/demo-dashboard.test.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.ts` (create)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.test.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding.module.css` (create)
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.test.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx` (modify)
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.onboarding.test.tsx` (create)
- `apps/web/messages/fr.json` (modify)
- `apps/web/messages/en.json` (modify)

## Dev Agent Record

### Summary

Implemented Story `14-6-onboarding-and-demo-mode` (#181) end to end with strict TDD across all 5 tasks:
- Built pure, zero-PII onboarding URL prefill parser/serializer (`prefill.ts`) and adjustable 25× annual-expenses helper (`computeTargetFromExpenses`), plus strict `/dashboard?...` open-redirect guard (`sanitizeOnboardingNextPath`).
- Exposed exact public `/demo` path in `apps/web/src/proxy.ts` (HTTP 200 with full CSP/HSTS headers, zero Supabase lookup, 308 trailing-slash canonicalization, non-exact siblings protected) and carried sanitized prefill params cleanly through `/signup`, `signUp` email confirmation redirect, and authenticated `/signup` redirect.
- Built 100 % client-side fictional French FIRE demo portfolio (`180 400 €`, Cap `500 000 €`, 3 milestones, monthly digest preview, interactive real-euros 3-scenario projection + verdict via `@pekulo/finance`, AMF disclaimer, zero API calls) and wired "Essayer la démo" on `/` and `PublicShell`.
- Built guided 3-step `/dashboard` onboarding (`Cap + 25× helper → Milestone → Manual Account / CSV Import → Live Real-Euros Verdict`) composed via ADR-0010 `useOnboardingMutations` hook and latched in `CapView` when `setup === "incomplete"`.

### Files changed

- `apps/web/src/lib/onboarding/prefill.ts`
- `apps/web/src/lib/onboarding/prefill.test.ts`
- `apps/web/src/lib/demo/demo-portfolio.ts`
- `apps/web/src/lib/demo/demo-portfolio.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/app/(auth)/_actions/auth-actions.ts`
- `apps/web/src/app/(auth)/_actions/auth-actions.test.ts`
- `apps/web/src/components/auth-form.tsx`
- `apps/web/src/components/auth-form.onboarding.test.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/app/(public)/demo/page.tsx`
- `apps/web/src/app/(public)/demo/_components/demo-dashboard.tsx`
- `apps/web/src/app/(public)/demo/_components/demo.module.css`
- `apps/web/src/app/(public)/demo/_components/demo-dashboard.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.ts`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_hooks/use-onboarding-mutations.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.tsx`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding.module.css`
- `apps/web/src/app/(cap)/dashboard/_onboarding/_components/onboarding-flow.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.onboarding.test.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `docs/stories/14-6-onboarding-and-demo-mode.md`
- `docs/events/14-6-onboarding-and-demo-mode.jsonl`

### Deviations

- `bun --bun next build` hits a pre-existing Bun 1.3.13 runtime wrapper bug during Next.js 16.4.6 page-data collection (`TypeError: Expected CommonJS module to have a function wrapper`); verified production build cleanly via Node (`./node_modules/.bin/next build` → 30/30 static pages, exit 0).
- Consolidated story commits cleanly on branch `yabafre/14-6-onboarding-demo` without touching `docs/state.yaml` or `docs/deferred-work.md` per Wave 1 parallel-worker isolation rules.

### Test output

- `bun --filter=@pekulo/finance run test` → 4 files, 25 passed, 0 failed.
- `bun --filter=@pekulo/validators run test` → 3 files, 8 passed, 0 failed.
- `cd apps/web && bunx vitest run --maxWorkers=3` → 150 files, 557 passed, 0 failed (includes `vitest-axe` zero-violation checks on `/demo` and `OnboardingFlow`).
- `bun --filter=@pekulo/web run typecheck` → exit 0.
- `bun --filter=@pekulo/web run lint` → 0 errors (2 pre-existing warnings in untouched dashboard files).
- `bun run format:check` → all 1642 matched files formatted cleanly.
- `node .cadenz/scripts/cadenz-rt.mjs ui-lint ...` → 9 UI files scanned, 0 issues.
- `cd apps/web && NEXT_PUBLIC_SUPABASE_URL=... ./node_modules/.bin/next build` → compiled & generated 30/30 pages, exit 0.

## Review Record

### Findings

#### Resolved

- [HIGH] HTML5 native `stepMismatch` on `min={1} step={1000}` blocked valid round numbers (`500000`, `792000`) in onboarding Step 1/2 forms (`onboarding-flow.tsx`)
  - Resolution: Changed numeric euro/percentage inputs to `step="any"` and added `noValidate` so custom Zod/bounds validation surfaces localized error messages cleanly.
- [HIGH] Mid-keystroke clamping on `/demo` numeric inputs snapped partial digits (e.g. typing `"6"` toward `"600000"` snapped to `10000`) (`demo-dashboard.tsx`)
  - Resolution: Switched `/demo` numeric controls to raw string draft state with live updates for in-range values and normalization on `onBlur` + `handleReset`; added regression test in `demo-dashboard.test.tsx`.
- [MEDIUM] Hardcoded `baseYear = 2026` and `"Novembre 2026"` digest label on `/demo` would drift in 2027+ (`demo-dashboard.tsx`, `demo-portfolio.ts`)
  - Resolution: Defaulted `baseYear` to `new Date().getUTCFullYear()` (with optional prop override) and updated digest label to timeless `"Dernier mois clôturé (exemple)"`.
- [MEDIUM] Step 3 wealth aggregation used `Math.max(existingAccountsTotalEur, createdAccountsEur)` which could under-count when an existing non-zero balance predated onboarding (`onboarding-flow.tsx`)
  - Resolution: Captured `baselineWealthEur` at mount, accumulated EUR manual account additions, and preferred live `existingAccountsTotalEur` as soon as `overview` refreshes past baseline.
- [LOW] Touch targets below 44px on `.explainerSummary`, `.presetPill`, `.detailsSummary`, missing `aria-live` display-mode announcements, double prefill parse in `auth-form.tsx`, unused `onboarding.step3.back` i18n key
  - Resolution: Raised all interactive controls to `min-height: 44px`, added `srOnly` `aria-live="polite"` display-mode announcements, extracted `resolveOnboardingNextPathFromSearch`, removed unused i18n key, added `use-onboarding-mutations.test.tsx` and `vitest-axe` audits.

#### Dismissed

- Live browser visual inspection & Lighthouse >= 90 audit deferred to preview deployment (no local preview server/DB running in isolated worktree; verified via `ui-lint` 0 issues + `vitest-axe` 0 violations + Next.js production build).

### Verification

- `cadenz-verify-app`: PASS (all ACs AC-1..AC-3 verified by automated tests + Next.js production build; zero regressions across 150 web suites, 4 finance suites, 3 validator suites).
- `cadenz-blind-hunter`: PASS (zero PII in URL prefill, open-redirect CWE-601 blocked on `signUp` and `proxy.ts`, exact `/demo` match only, zero API calls/mutations on `/demo`).
- `cadenz-edge-case-hunter`: PASS (mid-keystroke clamping, `stepMismatch`, Step 2 `setup` flip latch, `{ ok: false }` hypothesis envelope, non-zero baseline wealth all resolved and regression-tested).
- `cadenz-ui-auditor`: PASS (`ui-lint` 0 issues across 9 UI files, `vitest-axe` 0 WCAG violations on `/demo` and `OnboardingFlow`, 44px touch targets, `font_body` applied, zero gradients/glows/AI buzzwords).
- `cadenz-verifier-voter`: PASS (zero blocking findings remaining; all HIGH/MEDIUM/LOW findings resolved and verified green).
