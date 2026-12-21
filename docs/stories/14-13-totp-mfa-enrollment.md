---
story: 14-13-totp-mfa-enrollment
epic: 14
ticket: "#188"
branch: yabafre/14-13-totp-mfa
status: done
depends_on: []
stepsCompleted:
  - step-01-init
  - step-02-input-discovery
  - step-03-story-selection
  - step-04-collaborative-design
  - step-05-write-story
  - step-06-self-review
deferred_items:
  - "Live browser + hosted Supabase Auth TOTP smoke verification (QR scan + AAL1→AAL2 cookie round-trip) on preview/staging deployment (code-only visual review; no local preview server or live Supabase Auth credentials in worktree)."
---

# Story: 14-13-totp-mfa-enrollment — Add Supabase TOTP 2FA enrollment, login challenge, and post-bank-link prompt on web

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #188
**Branch:** `yabafre/14-13-totp-mfa`

## User Story

**As a** Pekulo user connecting my bank accounts, **I want** to protect my account with an authenticator-app 2FA code (TOTP), **so that** a leaked password alone cannot expose my financial data.

## Acceptance Criteria

<frozen-after-approval>

- **AC-1 (Settings → Sécurité TOTP enrollment & management):** **Given** an authenticated user in Settings → Sécurité, **When** they enroll a TOTP authenticator app (scanning the QR code or copying the manual secret) and submit a valid 6-digit code, **Then** TOTP MFA is active on their Supabase Auth account, the Settings → Sécurité row reflects the active state, and they can disable 2FA via a confirmation dialog.
- **AC-2 (Login TOTP challenge & AAL2 gating):** **Given** a user with TOTP MFA enabled, **When** they sign in with email + password, **Then** they must pass the 6-digit TOTP challenge (upgrading the session to AAL2) before accessing `/dashboard`, and any attempt to reach protected pages or data export while still at AAL1 is blocked (redirected to `/login` for pages, HTTP 401 for export) while `/login` resumes the TOTP challenge cleanly.
- **AC-3 (Post-bank-link 2FA prompt):** **Given** a user with MFA disabled finishing their first bank link, **When** they return to the dashboard, **Then** a non-blocking, dismissible prompt suggests enabling 2FA with a direct link to Settings → Sécurité, stays dismissed once closed, and never renders once MFA is enabled.

</frozen-after-approval>

## Tasks

- [x] **T1 — Add TOTP MFA Zod validators and unit tests in `@pekulo/validators`** [AC: AC-1, AC-2]
  - Update `packages/validators/src/auth/auth.schemas.ts` with `TOTP_CODE_LENGTH`, `totpCodeSchema`, `mfaEnrollInputSchema`, `mfaVerifyInputSchema`, `mfaUnenrollInputSchema` and inferred types.
  - Add `packages/validators/src/auth/auth.schemas.test.ts` verifying 6-digit codes, whitespace normalization, and invalid-code rejections.
  - Run: `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck`
  - Expected: All validator tests pass and typecheck exits 0.
  - Commit: `git add packages/validators/src/auth && git commit -m "feat(#188): add TOTP MFA validators and tests"`

- [x] **T2 — Add server-side AAL2 & QR URI normalization helper in `apps/web/src/lib/auth/mfa-aal.ts`** [AC: AC-1, AC-2, AC-3]
  - Create `apps/web/src/lib/auth/mfa-aal.ts` with `getVerifiedTotpFactors`, `hasVerifiedMfaFactor`, `isMfaChallengeRequired` (using `user.factors` + `supabase.auth.getClaims()` with fail-closed fallback, never touching `session.user`), and `normalizeQrCodeDataUri`.
  - Create `apps/web/src/lib/auth/mfa-aal.test.ts`.
  - Run: `bun --filter=@pekulo/web run test -- src/lib/auth/mfa-aal.test.ts`
  - Expected: All helper tests pass.
  - Commit: `git add apps/web/src/lib/auth/mfa-aal.ts apps/web/src/lib/auth/mfa-aal.test.ts && git commit -m "feat(#188): add MFA AAL2 assurance and QR normalization helpers"`

- [x] **T3 — Enforce AAL2 gating in `proxy.ts`, `DashboardLayout`, and `/login` TOTP challenge flow** [AC: AC-2]
  - Update `apps/web/src/proxy.ts` to compute `mfaPending` via `isMfaChallengeRequired(supabase, user)`, reject `/v1/export` with 401 when `mfaPending`, redirect protected routes and `/signup` to `/login` when `mfaPending`, and keep `/login` accessible while `mfaPending`.
  - Update `apps/web/src/app/(cap)/dashboard/layout.tsx` to enforce `isMfaChallengeRequired` defense-in-depth and pass `hasMfaEnabled` to `CapShell`.
  - Update `apps/web/src/app/(auth)/_actions/auth-actions.ts` (`signIn` returns `{ ok: true, mfaRequired: true, factorId }` when a verified TOTP factor exists; add `verifyMfaLogin(factorId, code)` calling `mfa.challenge` + `mfa.verify` with sanitised errors).
  - Update `apps/web/src/app/(auth)/login/page.tsx` to resolve `initialMfaFactorId` server-side so reloads/redirects resume directly on the TOTP challenge.
  - Update `apps/web/src/components/auth-form.tsx` to render the 6-digit TOTP challenge step with cancel/sign-out fallback.
  - Add FR + EN i18n keys under `auth.mfa` in `apps/web/messages/{fr,en}.json`.
  - Add/update tests: `apps/web/src/proxy.mfa.test.ts`, `apps/web/src/app/(auth)/_actions/auth-actions.test.ts`, `apps/web/src/components/auth-form.mfa.test.tsx`.
  - Run: `bun --filter=@pekulo/web run test -- src/proxy.legal.test.ts src/proxy.mfa.test.ts src/app/\(auth\)/_actions/auth-actions.test.ts src/components/auth-form.funnel.test.tsx src/components/auth-form.mfa.test.tsx`
  - Expected: All proxy, auth action, and login form tests pass.
  - Commit: `git add apps/web/src/proxy.ts apps/web/src/proxy.mfa.test.ts apps/web/src/app/\(cap\)/dashboard/layout.tsx apps/web/src/app/\(auth\) apps/web/src/components/auth-form.tsx apps/web/src/components/auth-form.mfa.test.tsx apps/web/messages && git commit -m "feat(#188): enforce AAL2 gating and login TOTP challenge"`

- [x] **T4 — Build Settings → Sécurité TOTP enrollment & unenrollment UI and server actions** [AC: AC-1]
  - Create `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.ts` (`enrollTotpMfa` with stale unverified cleanup, `verifyTotpEnrollment`, `unenrollTotpMfa`) and `mfa-actions.test.ts`.
  - Create `apps/web/src/app/(cap)/dashboard/_security/_hooks/use-totp-mfa.ts`.
  - Create `security-section.tsx`, `totp-mfa-row.tsx`, `totp-enroll-dialog.tsx`, `totp-disable-confirm.tsx`, and `totp-mfa-row.test.tsx`.
  - Mount `<SecuritySection />` in `apps/web/src/app/(cap)/dashboard/parametres/page.tsx` after `<AccountSection />`.
  - Add FR + EN i18n keys under `settings.security` in `apps/web/messages/{fr,en}.json`.
  - Run: `bun --filter=@pekulo/web run test -- src/app/\(cap\)/dashboard/_security`
  - Expected: All Settings → Sécurité unit & component tests pass.
  - Commit: `git add apps/web/src/app/\(cap\)/dashboard/_security apps/web/src/app/\(cap\)/dashboard/parametres/page.tsx apps/web/messages && git commit -m "feat(#188): add Settings Security TOTP enrollment and unenrollment"`

- [x] **T5 — Wire post-bank-link 2FA prompt and update security docs** [AC: AC-3]
  - Update `apps/web/src/app/(cap)/dashboard/bank/callback/page.tsx` to detect first bank connection (`connections.length === 1`) and redirect to `/dashboard?tab=patrimoine&bankLinked=1`, plus add `page.test.tsx`.
  - Create `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.tsx` (with guarded `localStorage` state, `clearPendingMfaPrompt` helper called on MFA activation, zero hydration mismatch, dismissible) and `mfa-post-bank-prompt.test.tsx`.
  - Wire `<MfaPostBankPrompt hasMfaEnabled={hasMfaEnabled} />` into `apps/web/src/app/(cap)/dashboard/_components/cap-shell.tsx` on `/dashboard`.
  - Add FR + EN i18n keys under `mfaPrompt` in `apps/web/messages/{fr,en}.json`.
  - Document TOTP MFA / AAL2 gating under `## Auth flows` in `docs/security.md`.
  - Run: `bun --filter=@pekulo/web run test -- src/app/\(cap\)/dashboard/bank/callback src/app/\(cap\)/dashboard/_security`
  - Expected: Callback and post-bank prompt tests pass.
  - Commit: `git add apps/web/src/app/\(cap\)/dashboard/bank/callback apps/web/src/app/\(cap\)/dashboard/_security apps/web/src/app/\(cap\)/dashboard/_components/cap-shell.tsx apps/web/messages docs/security.md && git commit -m "feat(#188): add post-bank-link 2FA prompt and security docs"`

- [x] **T6 — Simplify, lint, typecheck, test, build, and run Cadenz verification/review pass** [AC: AC-1, AC-2, AC-3]
  - Run `cadenz-code-simplifier` pass on changed files.
  - Run `node .cadenz/scripts/cadenz-rt.mjs ui-lint <changed-ui-files>`.
  - Run full `@pekulo/validators` and `@pekulo/web` tests, typecheck, oxlint, format:check, and `@pekulo/web` build.
  - Run `node .cadenz/scripts/cadenz-rt.mjs verify-diff` and `node .cadenz/scripts/cadenz-rt.mjs approvals`.
  - Run verification/review passes (`cadenz-verify-app`, `cadenz-blind-hunter`, `cadenz-edge-case-hunter`, `cadenz-ui-auditor`, `cadenz-verifier-voter`), resolve any blocking findings, update Dev Agent Record + Review Record, and append final event to `docs/events/14-13-totp-mfa-enrollment.jsonl`.

## Dev Notes

- **Architecture:** Auth runs strictly server-side under `httpOnly` session cookies (story 11-7). Every Supabase Auth MFA operation uses `createClient()` from `@/lib/supabase/server`. Settings UI follows ADR-0010 (`_components` → `_hooks` → `_actions`). Auth login screens follow the documented `(auth)/_actions/` direct-call pattern (lesson 2026-06-15).
- **Step-0 quotes (key modified files):**
  - `apps/web/src/proxy.ts:144-156`: checks `!user && pathname === "/v1/export"` (401), `!user && !isPublicAuthPath && !isApi` (redirect `/login`), and `user && (pathname === "/login" || pathname === "/signup")` (redirect `/dashboard`).
  - `apps/web/src/app/(auth)/_actions/auth-actions.ts:30-35`: `signIn(email, password)` calls `supabase.auth.signInWithPassword({ email, password })` and returns `{ ok: true }` or `{ ok: false, message }`.
  - `apps/web/src/app/(cap)/dashboard/bank/callback/page.tsx:93-100`: `completeBankConnection({ itemId, userUuid })` then `if (result.ok) redirect(CONNECTIONS_HREF)`.
  - `apps/web/src/app/(cap)/dashboard/parametres/page.tsx:48-57`: renders `AccountSection`, `AppearanceSection`, `LlmOptInToggle`, `LlmActivityLogLink`, `DataSection`, `CompassEditForm`, `CompassHistoryPanel`, `SessionSection`, `HypothesisSettings`.
- **Testing:** Vitest (`@pekulo/validators`, `@pekulo/web` with happy-dom + `@testing-library/react` + `vitest-axe`).
- **Dependencies:** `@supabase/supabase-js@2.104.1` / `@supabase/auth-js@2.104.1` (native `auth.mfa.*` APIs), `@pekulo/ui`, `lucide-react`, `next-intl`. Zero new external packages.

### Intent Contract & Boundaries

<frozen-after-approval>

- **REQ / FR / NFR traces:** Extends FR-46 (login security with AAL2); gates NFR-11 (auth/MFA) and GDPR Art. 32 (`docs/rgpd-readiness.md:54`, GTM `13-10`).
- **Always:**
  - Execute every Supabase Auth MFA call (`mfa.enroll`, `mfa.challenge`, `mfa.verify`, `mfa.unenroll`, `mfa.listFactors`) server-side through `@/lib/supabase/server` because session cookies are `httpOnly: true` (story 11-7).
  - Never read `session.user` on the server (lesson 2026-06-01); derive verified factors from `supabase.auth.getUser()` and AAL level from `supabase.auth.getClaims()` (`claims.aal`).
  - Sanitise all Supabase Auth / MFA errors before returning them to the client (never leak raw GoTrue messages).
  - Normalize whitespace and validate 6-digit TOTP codes via `@pekulo/validators` on both client and server trust boundaries.
  - Render the TOTP QR code inside a white padded quiet-zone container using a validated `data:image/svg+xml` `<img />` (never `dangerouslySetInnerHTML`).
  - Clean up stale unverified TOTP factors before enrolling a new one so cancelling and retrying never fails with `mfa_factor_name_conflict`.
  - Follow Pekulo's Trade Republic dark-first minimalism (`@pekulo/ui` primitives, `font_body` on opted-out DOM, WCAG 2.2 AA focus rings and labels, FR + EN i18n with French tutoiement).
- **Never:**
  - Add new Prisma tables or database migrations (TOTP factors live natively in Supabase Auth).
  - Weaken `proxy.ts` public-path exact matching or CSP headers (`img-src` already permits `data:`).
  - Introduce unguarded `localStorage` calls (always guard with `try/catch` and avoid SSR hydration mismatches).
  - Edit `docs/state.yaml`, `docs/deferred-work.md`, or other stories' files.

</frozen-after-approval>

### I/O & Edge-Case Matrix

| Case | Input / State | Expected Behaviour |
| --- | --- | --- |
| Valid 6-digit TOTP with spaces | `"123 456"` | Normalized to `"123456"`, passes `totpCodeSchema` |
| Invalid TOTP code | `"12345"`, `"abcdef"`, `""` | Rejected client- and server-side with sanitised message |
| User with no verified factors | `user.factors = []` or `undefined` | `isMfaChallengeRequired` returns `false` without calling `getClaims()` |
| User with verified TOTP at AAL1 | `user.factors = [{ status: "verified", factor_type: "totp" }]`, `claims.aal = "aal1"` | `proxy.ts` redirects `/dashboard*` → `/login`, answers 401 on `/v1/export`, allows `/login` |
| User with verified TOTP at AAL1, `getClaims()` fails | `getClaims()` returns error or null | Fail-closed: treated as MFA required |
| User with verified TOTP at AAL2 | `claims.aal = "aal2"` | Full access to `/dashboard*`, `/v1/export`; `/login` bounces to `/dashboard` |
| Re-opening enroll dialog after cancel | Stale `unverified` TOTP factor exists | Stale unverified factor unenrolled before `mfa.enroll` |
| Already enrolled TOTP user calls enroll | Verified TOTP factor already exists | Returns `{ ok: false, code: "ALREADY_ENROLLED" }` |
| QR SVG contains raw `#` chars | `data:image/svg+xml;utf-8,<svg ... fill="#000">` | `normalizeQrCodeDataUri` URI-encodes raw SVG so all browsers render it; non-SVG schemes rejected |
| First bank link completed with MFA off | `BridgeCallbackPage` completes when `connections.length === 1` | Redirects to `/dashboard?tab=patrimoine&bankLinked=1`; prompt renders & is dismissible |
| Second bank link completed | `connections.length >= 2` | Redirects to `/dashboard?tab=patrimoine` without `bankLinked=1` |
| `localStorage` blocked (`SecurityError`) | Private/locked browser | Prompt still opens on `bankLinked=1` and still dismisses in memory without throwing |

### Code Map

| File | Symbol / Responsibility | Action |
| --- | --- | --- |
| `packages/validators/src/auth/auth.schemas.ts:1-38` | `TOTP_CODE_LENGTH`, `totpCodeSchema`, `mfaEnrollInputSchema`, `mfaVerifyInputSchema`, `mfaUnenrollInputSchema` | Modify |
| `packages/validators/src/auth/auth.schemas.test.ts` | Unit tests for auth + TOTP schemas | Create |
| `apps/web/src/lib/auth/mfa-aal.ts` | `getVerifiedTotpFactors`, `hasVerifiedMfaFactor`, `isMfaChallengeRequired`, `normalizeQrCodeDataUri` | Create |
| `apps/web/src/lib/auth/mfa-aal.test.ts` | Unit tests for AAL2 check & QR URI normalization | Create |
| `apps/web/src/proxy.ts:117-159` | Enforce AAL2 gate (`mfaPending`) on `/dashboard*`, `/v1/export`, `/login`, `/signup` | Modify |
| `apps/web/src/proxy.mfa.test.ts` | Unit tests for AAL1/AAL2 gating across protected/auth/export paths | Create |
| `apps/web/src/app/(cap)/dashboard/layout.tsx:16-41` | Defense-in-depth AAL2 redirect + pass `hasMfaEnabled` to `CapShell` | Modify |
| `apps/web/src/app/(auth)/_actions/auth-actions.ts:14-76` | Extend `signIn` to detect verified TOTP factors; add `verifyMfaLogin` | Modify |
| `apps/web/src/app/(auth)/_actions/auth-actions.test.ts:1-204` | Cover MFA-required sign-in and `verifyMfaLogin` | Modify |
| `apps/web/src/app/(auth)/login/page.tsx:1-5` | Async RSC checking pending MFA factor to pass `initialMfaFactorId` | Modify |
| `apps/web/src/components/auth-form.tsx:26-161` | Add TOTP verification step on login + cancel/switch-account flow | Modify |
| `apps/web/src/components/auth-form.mfa.test.tsx` | Component tests for login → TOTP challenge & initial pending MFA | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.ts` | `enrollTotpMfa`, `verifyTotpEnrollment`, `unenrollTotpMfa` server actions | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.test.ts` | Unit tests for enroll (incl. stale cleanup), verify, unenroll | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_hooks/use-totp-mfa.ts` | Client hook orchestrating enroll/verify/unenroll + `router.refresh()` | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/security-section.tsx` | RSC Settings → Sécurité section reading verified TOTP factor | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.tsx` | Client `PekuloSettingRow` toggling enroll / disable dialogs | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/totp-enroll-dialog.tsx` | QR code + manual secret copy + 6-digit verification dialog | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/totp-disable-confirm.tsx` | Confirmation dialog to unenroll active TOTP factor | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.test.tsx` | Component + a11y tests for enroll, copy secret, verify, and disable flows | Create |
| `apps/web/src/app/(cap)/dashboard/parametres/page.tsx:10-58` | Mount `<SecuritySection />` after `<AccountSection />` | Modify |
| `apps/web/src/app/(cap)/dashboard/bank/callback/page.tsx:93-101` | Detect first bank link (`connections.length === 1`) and append `&bankLinked=1` | Modify |
| `apps/web/src/app/(cap)/dashboard/bank/callback/page.test.tsx` | Unit tests for first vs subsequent bank link redirect | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.tsx` | Dismissible post-bank-link 2FA prompt banner | Create |
| `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.test.tsx` | Component tests for visibility, dismissal, MFA-active hide, storage errors | Create |
| `apps/web/src/app/(cap)/dashboard/_components/cap-shell.tsx:49-207` | Accept `hasMfaEnabled` and mount `<MfaPostBankPrompt />` on `/dashboard` | Modify |
| `apps/web/messages/fr.json` & `apps/web/messages/en.json` | Add `auth.mfa.*`, `settings.security.*`, and `mfaPrompt.*` translations | Modify |
| `docs/security.md` | Document TOTP 2FA AAL2 enforcement under `## Auth flows` | Modify |

### Plan Change Log

- _2026-12-20 — Initial plan drafted with full Plan Contract (`<frozen-after-approval>`, Code Map, Plan Change Log) conforming to `story.schema.json`. Owner pre-approved Epic 14 Wave 1 at Step 1 orchestration gate._
- _2026-12-20 — Simplification & review pass: extracted `challengeAndVerifyTotp` into `mfa-aal.ts` (KEEP: all sanitised error messages and separate challenge/verify failure mapping); added `security-controls.module.css` for WCAG 2.4.7 `:focus-visible` outlines and `font_body` on native buttons/links; added StrictMode/close race guard in `TotpEnrollDialog`; cleared MFA prompt `localStorage` flags on sign-out (`SignOutButton`) and cleared AAL1 session cookie on `signIn` `listFactors` error._

## File List

- `packages/validators/src/auth/auth.schemas.ts`
- `packages/validators/src/auth/auth.schemas.test.ts`
- `apps/web/src/lib/auth/mfa-aal.ts`
- `apps/web/src/lib/auth/mfa-aal.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.mfa.test.ts`
- `apps/web/src/app/(cap)/dashboard/layout.tsx`
- `apps/web/src/app/(auth)/_actions/auth-actions.ts`
- `apps/web/src/app/(auth)/_actions/auth-actions.test.ts`
- `apps/web/src/app/(auth)/login/page.tsx`
- `apps/web/src/components/auth-form.tsx`
- `apps/web/src/components/auth-form.mfa.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.test.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_hooks/use-totp-mfa.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_components/security-controls.module.css`
- `apps/web/src/app/(cap)/dashboard/_security/_components/security-section.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-enroll-dialog.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-disable-confirm.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_account/_components/sign-out-button.tsx`
- `apps/web/src/app/(cap)/dashboard/parametres/page.tsx`
- `apps/web/src/app/(cap)/dashboard/bank/callback/page.tsx`
- `apps/web/src/app/(cap)/dashboard/bank/callback/page.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/cap-shell.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `docs/security.md`

## Dev Agent Record

### Summary

Implemented Supabase Auth TOTP 2FA end to end on web (`14-13-totp-mfa-enrollment`, #188) under `httpOnly` session cookies: TOTP validators in `@pekulo/validators`, server-side AAL2 assurance & QR data URI normalization helpers (`mfa-aal.ts`), AAL2 enforcement in `proxy.ts` and `DashboardLayout`, `/login` TOTP verification challenge (with reload/redirect recovery and switch-account sign-out), Settings → Sécurité TOTP enrollment (QR code on white quiet-zone + copyable manual secret + stale unverified factor cleanup) and confirmed unenrollment, and a non-blocking, dismissible post-first-bank-link 2FA prompt on `/dashboard`.

### Files changed

- `packages/validators/src/auth/auth.schemas.ts`
- `packages/validators/src/auth/auth.schemas.test.ts`
- `apps/web/src/lib/auth/mfa-aal.ts`
- `apps/web/src/lib/auth/mfa-aal.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.mfa.test.ts`
- `apps/web/src/app/(cap)/dashboard/layout.tsx`
- `apps/web/src/app/(auth)/_actions/auth-actions.ts`
- `apps/web/src/app/(auth)/_actions/auth-actions.test.ts`
- `apps/web/src/app/(auth)/login/page.tsx`
- `apps/web/src/components/auth-form.tsx`
- `apps/web/src/components/auth-form.mfa.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.test.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_hooks/use-totp-mfa.ts`
- `apps/web/src/app/(cap)/dashboard/_security/_components/security-controls.module.css`
- `apps/web/src/app/(cap)/dashboard/_security/_components/security-section.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-enroll-dialog.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-disable-confirm.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/totp-mfa-row.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.tsx`
- `apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_account/_components/sign-out-button.tsx`
- `apps/web/src/app/(cap)/dashboard/parametres/page.tsx`
- `apps/web/src/app/(cap)/dashboard/bank/callback/page.tsx`
- `apps/web/src/app/(cap)/dashboard/bank/callback/page.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/cap-shell.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `docs/security.md`

### Deviations

- Added `security-controls.module.css` and `sign-out-button.tsx` cleanup during the Cadenz simplification/review pass (restoring WCAG 2.4.7 `:focus-visible` outlines on native buttons/links and clearing post-bank-link prompt flags on sign-out).
- `bun --bun next build` hits a known Bun 1.3.13 CJS wrapper runtime bug during page-data collection on untouched `/v1/export`; production build was verified end to end under Node 22 (`node ./node_modules/.bin/next build` → 29/29 routes built cleanly).

### Test output

- `bun --filter=@pekulo/validators run test` → 4 files, 12 tests passed; `typecheck` exit 0.
- `bun --filter=@pekulo/web run test` → 150 files, 569 tests passed (including `vitest-axe` zero violations on `TotpMfaRow` and `MfaPostBankPrompt`).
- `bun --filter=@pekulo/web run typecheck` → exit 0.
- `bun --filter=@pekulo/web run lint` → exit 0 (0 errors, 2 pre-existing warnings in untouched dashboard files).
- `bun run format:check` → all 1644 matched files formatted cleanly.
- `node .cadenz/scripts/cadenz-rt.mjs ui-lint` → 9 UI files scanned, 0 issues.
- `cd apps/web && node ./node_modules/.bin/next build` → exit 0 (compiled in 6.5s, 29/29 pages generated).

## Review Record

### Findings

#### Resolved

- **[Important] StrictMode / close-before-resolve race in `TotpEnrollDialog` could leave orphaned unverified factors or mutate closed-dialog state** (`apps/web/src/app/(cap)/dashboard/_security/_components/totp-enroll-dialog.tsx`)
  - Lenses: `cadenz-edge-case-hunter`, `cadenz-blind-hunter` · Verdict: `Important` → `patch`
  - Resolution: Added `requestSeqRef` + `isOpenRef` guard with effect cleanup so superseded or post-close enrollment resolves cancel the orphaned factor and skip state updates.
- **[Important] Missing WCAG 2.4.7 `:focus-visible` outlines and `font_body` on native `<button>` / `<Link>` controls** (`totp-enroll-dialog.tsx`, `totp-disable-confirm.tsx`, `mfa-post-bank-prompt.tsx`, `auth-form.tsx`)
  - Lens: `cadenz-ui-auditor` · Verdict: `Important` → `patch`
  - Resolution: Replaced switch-account button in `auth-form.tsx` with Tamagui `<View render="button" focusVisibleStyle={...}>` + `<Text>`, and added `security-controls.module.css` (`.focusable:focus-visible`) + `font_body` on all native Security buttons/links.
- **[Important] Dangling AAL1 session cookie when `mfa.listFactors()` errors in `signIn`** (`apps/web/src/app/(auth)/_actions/auth-actions.ts`)
  - Lenses: `cadenz-blind-hunter`, `cadenz-edge-case-hunter` · Verdict: `Important` → `patch`
  - Resolution: Added best-effort `await supabase.auth.signOut().catch(() => undefined)` before returning the generic error; covered by `auth-actions.test.ts`.
- **[Important] Post-bank-link prompt `localStorage` flags survived sign-out on shared browsers and `TotpMfaRow` ignored RSC prop refreshes** (`mfa-post-bank-prompt.tsx`, `sign-out-button.tsx`, `totp-mfa-row.tsx`)
  - Lens: `cadenz-edge-case-hunter` · Verdict: `Important` → `patch`
  - Resolution: Added `clearMfaPromptState()` called from `SignOutButton` and `useEffect` prop sync on `TotpMfaRow`.
- **[Nit] Duplicated `mfa.challenge` → `mfa.verify` flow across `auth-actions.ts` and `mfa-actions.ts`**
  - Lens: `cadenz-code-simplifier` · Verdict: `Nit` → `patch`
  - Resolution: Extracted shared `challengeAndVerifyTotp` helper into `apps/web/src/lib/auth/mfa-aal.ts` with dedicated unit tests.

#### Dismissed

- **Server-side AAL2 check inside `unenrollTotpMfa`** (`mfa-actions.ts`): Rejected (`Rejected`) — `unenrollTotpMfa` also cleans up unverified factors when a user cancels initial enrollment at AAL1; Supabase GoTrue natively enforces AAL2 for unenrolling verified factors and `proxy.ts` blocks `/dashboard/parametres` at AAL1.

### Verification

- `cadenz-verify-app`: **PASS** — `@pekulo/validators` (4 files, 12 tests), `@pekulo/web` (150 files, 569 tests), `typecheck`, `oxlint`, `format:check`, `next build` (29/29 routes), `verify-diff --base main` (`ok: true`, `findings: []`, `policyTampered: false`).
- `cadenz-blind-hunter`: **PASS** — 0 unresolved defects after patching AAL1 sign-out and enroll race.
- `cadenz-edge-case-hunter`: **PASS** — 0 unresolved boundary/race/contract regressions.
- `cadenz-ui-auditor`: **PASS** — `ui-lint` 9 files scanned, 0 issues; `vitest-axe` 0 violations; `Visual Review: code-only — browser runtime unavailable`.
- `cadenz-verifier-voter`: **PASS** — Review Triage Log: 4 `Important` patched & verified, 1 `Nit` patched, 1 `Rejected` with code evidence, 0 open blockers.
