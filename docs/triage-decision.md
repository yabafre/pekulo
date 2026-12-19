# Triage Decision

- **Issue**: Multi-agent product audit (9 `agency-agents`, average 5.8/10) — 22 findings verified in code (including 3 escalations/bonus bugs)
- **Date**: 2026-11-27
- **Classification**: MIXED — 10 BUG, 10 FEATURE, 2 QUESTION (1 already decided by ADR-0013)
- **Priority**: HIGH (Lot A security/GDPR/FX/webhook bugs) → MEDIUM/HIGH (Lot B Epic 13 pre-sale) → DEFER-EPIC-14 (Lot C mobile stores after 50 web clients) → DEFER (Lot D `.cadenz/.out-of-scope/`)
- **Route**:
  - **Lot A (Hardening bugs, priority 1 before pre-sale)** → stories at the top of Epic 13 (`cadenz-arch` if an ADR is required → `cadenz-epics` → `cadenz-story`)
  - **Lot B (Web Pre-sale & Product)** → **Epic 13** (consolidates `docs/gtm/2026-11-26-plan-50-clients-janvier-2027.md` + `docs/spikes/2026-11-26-securite-chiffrement-rust.md` + B2 real-euros/scenarios projection)
  - **Lot C (Mobile Store Readiness)** → **Epic 14** (frozen until after 50 web clients; requires IAP ADR via `cadenz-arch`)
  - **Lot D (Out-of-scope)** → 5 entries created in `.cadenz/.out-of-scope/2026-11-27-*.md`
  - **Doc questions (B1, CSP)** → resolved inline and aligned in `docs/gtm/`, `docs/security.md`, and `docs/spikes/`
- **Scope check**:
  - `docs/state.yaml`: `pipeline.current_phase: sprint`, `sprint.active_epic: 10`, **Epics 0 → 12 (62/62 stories) all `done`**.
  - Lot A bugs are violations of already-shipped specs (NFR-13, NFR-19, NFR-25, ADR-0016, `docs/architecture.md` L92/L165/L168).
  - Lot B/C evolutions extend scope beyond Epics 0–12 and must be formalized into Epic 13 / Epic 14 via `cadenz-arch` + `cadenz-epics` before any story creation or code writing.
- **Evidence & validated decisions (Fred, 2026-11-27)**:
  - **Decision A8 (IBAN)**: fast HMAC hash (blind index) on `accounts.provider_account_key` in **Lot A**, then full per-user envelope encryption + crypto-shredding in **13-15**.
  - **Decision B2 (Projection)**: include **real euros (inflation-adjusted) + pessimistic / realistic / optimistic range** in **Epic 13** before pre-sale.
  - **Decision B1 (Founding offer)**: aligned with `plan-50-clients-janvier-2027.md` (**100 seats · €49/year locked while subscription stays active — no lifetime offer**). Bridge per-user unit cost remains a blocking ops prerequisite to quote before opening.
  - **Bonus CSP finding**: `apps/web/src/lib/security/headers.ts:22` already serves `Content-Security-Policy` in **enforced** mode (not Report-Only) — `docs/security.md`, `plan-50-clients-janvier-2027.md`, and `docs/spikes/2026-11-26-securite-chiffrement-rust.md` aligned.

## Validated Triage Matrix (2026-11-27)

### Lot A — Security, GDPR, Reliability & Accuracy Bugs (Priority 1 — before pre-sale)

| ID  | Verified finding                                             | Code / spec evidence                                                                                                                                                                                                | Classif. | Route                                                                  |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------- |
| A1  | Raw `userId` in oRPC logs                                    | `apps/api/src/platform/http/request-log.ts:28`, `orpc-mount.ts:74` vs NFR-25 (`docs/prd.md:365`); use `hash-user-id.ts`                                                                                             | BUG      | Lot A story (Hardening)                                                |
| A2  | Hardcoded advisory key + `SUPABASE_SERVICE_ROLE_KEY` reuse   | `advisory.module.ts:50-52` (literal fallback) + `runtime-dependencies.ts:318` (Supabase admin key reused for AES)                                                                                                   | BUG      | Lot A story (require `ADVISORY_ENCRYPTION_KEY`)                        |
| A3  | OpenRouter counted as EU + `eu-*` bypass                     | `advisory-posture.ts:30` (`openrouter.ai` US + `hostname.startsWith("eu-")`) vs ADR-0016 §3                                                                                                                         | BUG      | Lot A story                                                            |
| A4  | Advisory LLM missing user opt-in check                       | `advisory-llm.service.ts:57` missing `opt-in-guard` (allowlist active in `advisory.routes.ts:30-46`, but consent required by NFR-13)                                                                                | BUG      | Lot A story                                                            |
| A5  | Global CORS and rate-limiting missing from `apps/api`        | Missing from `apps/api/src/app.ts` and `Caddyfile.snippet` vs `docs/architecture.md:165-168`                                                                                                                        | BUG      | Lot A story                                                            |
| A6  | Bridge webhook returns `204` before DB persistence           | `bridge-webhook-router.ts:75-82` (in-memory `void handleWebhookEvent` before 204)                                                                                                                                   | BUG      | Lot A story (DB inbox/outbox before 204)                               |
| A7  | Silent 1:1 FX + Web & Mobile Portfolio without FX conversion | `portfolio-fx.ts:30-31` (missing currency → 1:1 with `fxSource: "live"`); 0 UI badges web/mobile (NFR-19 / `architecture.md:92`); `portfolio-section.tsx:58` & `use-mobile-queries.ts:715` skip `computeSnapshotFx` | BUG      | Lot A story                                                            |
| A8  | Plaintext IBAN stored in `accounts.provider_account_key`     | `bridge-client.ts:148` (`iban:${iban}`), `accounts.prisma:13`, `settings.export.ts:70`                                                                                                                              | BUG      | Lot A story (HMAC blind index) + Epic 13 (`13-15` envelope encryption) |

### Lot B — Web Pre-sale & Product (Epic 13)

| ID  | Verified finding                                       | Evidence                                                                        | Classif. | Route                                                                      |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------- |
| B1  | GTM founding offer contradiction + unknown Bridge cost | `analyse-gtm-business-plan.md:133` vs `plan-50-clients-janvier-2027.md:148-153` | QUESTION | Docs aligned (2026-11-27); Bridge pricing = founder ops action             |
| B2  | Nominal projection without inflation/fees or scenarios | `projection-curve.ts:57-89` (meets FR-57..59, insufficient for FIRE pre-sale)   | FEATURE  | Epic 13 (real euros + pessimistic/realistic/optimistic range)              |
| B3  | No Stripe billing                                      | 0 billing integration                                                           | FEATURE  | Epic 13 (`13-2` Stripe + `13-9` Paywall)                                   |
| B4  | No TOTP MFA                                            | `auth-actions.ts`, `architecture.md:137`, `rgpd-readiness.md:54`                | FEATURE  | Epic 13 (`13-10` 2FA + alerts)                                             |
| B5  | No API-side JWT revocation after logout                | `jwt-verifier.ts:55-86` (stateless until `exp`) vs FR-47                        | BUG      | Short JWT TTL (Supabase ops) + `revoked_before` in Epic 13 (`13-18`)       |
| B6  | Single-layer `where: { userId }` isolation             | Decided in ADR-0013 (`docs/security.md:7-9`)                                    | QUESTION | Automated IDOR tests Epic 13 (`13-16`); per-request RLS → `.out-of-scope/` |

### Lot C — Mobile Store Readiness (Epic 14 — after 50 web clients)

| ID  | Verified finding                                | Evidence                                                                                         | Classif. | Route                            |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------- | -------------------------------- |
| C1  | No store IAP strategy                           | `REVIEW-NOTES.md:49`, `.app-review-readiness.json:12`                                            | FEATURE  | ADR (`cadenz-arch`) + Epic 14    |
| C2  | No signup or demo mode in mobile                | `apps/mobile/app/login.tsx` (sign-in only; preview hidden when `requireAuth`)                    | FEATURE  | Epic 14                          |
| C3  | No mobile crash reporting (Sentry → GlitchTip)  | Missing from `apps/mobile/package.json` (NFR-27 gap)                                             | BUG      | Epic 14                          |
| C4  | No EAS release or OTA (`expo-updates`) pipeline | `eas.json` (`submit.production: {}`), `deploy.yml`, `apps/mobile/package.json`                   | FEATURE  | Epic 14                          |
| C5  | Unvirtualized mobile transactions list          | `transactions/index.tsx:323-334` inside `<ScrollView>` (`screen-shell.tsx:48`, up to 1,000 rows) | BUG      | Epic 14 (`FlatList`/`FlashList`) |
| C6  | No FR store listing + generic "P" app icon      | `apps/mobile/assets/icon.png` + `.app-review-readiness.json` (`screenshots_match_build: todo`)   | FEATURE  | Epic 14                          |

### Lot D — Deferred (`.cadenz/.out-of-scope/`)

- `2026-11-27-web-ssr-prefetch.md` (D1) — reopen if Lighthouse < 90 or TTFMP > 2.5 s.
- `2026-11-27-durable-job-queue.md` (D2) — reopen before multi-replica or > 100 synced users.
- `2026-11-27-mobile-offline-mode.md` (D3) — reopen post-Epic 14 (V1.6).
- `2026-11-27-mobile-biometric-lock.md` (D4) — reopen post-50 clients / V1.6.
- `2026-11-27-rls-per-request-api.md` (B6 follow-up) — reopen post-50 clients or if 13-16 reveals a gap.

---

## Prior Triage Decision (2026-05-25 — Resolved)

- **Issue**: Bank aggregator (AISP) selection for transaction sync — Pekulo
- **Classification**: FEATURE
- **Priority**: HIGH (in-scope V1)
- **Route**: Epic 5 — stories `5-6-bridge-connector` (#93) + `5-7-bridge-ui` (#94) — **DONE** (`docs/adr/0015-bank-aggregator-bridge-with-provider-abstraction.md`, `.cadenz/.out-of-scope/bank-aggregator-resolved-2026-05-25.md`).
