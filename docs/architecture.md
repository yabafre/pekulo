---
artefact: architecture
project: Pekulo
created: 2026-05-03T00:00:00Z
last_updated: 2026-11-27T18:00:00Z
current_subphase: done
amendments:
  - id: A-2026-11-27
    subject: Data protection, runtime language, Stripe/IAP billing, webhook inbox & API perimeter, real-euros projection (ADR-0019..ADR-0023)
    status: done
    current_subphase: done
    completed_subphases:
      - context-analysis
      - technology-decisions
      - council-dispatches
      - implementation-patterns
      - structure-mapping
      - validation
    adrs: [ADR-0019, ADR-0020, ADR-0021, ADR-0022, ADR-0023]
    watch_items: 3
    residual_gaps: 5
    epic_zero_stories: 3
completed_subphases:
  - context-analysis
  - technology-decisions
  - council-dispatches
  - implementation-patterns
  - structure-mapping
  - validation
phases_planned:
  - context-analysis
  - technology-decisions
  - council-dispatches
  - implementation-patterns
  - structure-mapping
  - validation
---

# Architecture — Pekulo

> Built incrementally by `cadenz-arch`. Sections fill as each subphase is validated.

## Phase 1 — Context Analysis

> Validated 2026-05-03. Drives every decision in Phases 2–4.

### Functional drivers

- **Compass core (FR-1 → FR-8)** — new `milestones` table sibling of `hypotheses`; compass-progress computation; compass audit trail (FR-2); compass-incomplete state surfaced as a distinct UI mode, not a misleading 0 % (FR-8).
- **Provider chain (FR-16, FR-17)** — 4 tiers (`prices-service` → `yahoo-finance2` → Boursorama → Twelve Data) with 60 s in-memory cache keyed by `ticker|kind|currency`; already implemented in `apps/web/src/lib/services/prices.ts`; extended to `crypto` (Yahoo + Twelve Data both cover BTC/ETH).
- **LLM routing hybrid (FR-31 → FR-34)** — three transports (Apple FoundationModels iOS / Ollama Dokploy / 3rd-party API opt-in); rule-based transfer bypass (FR-30); manual override always wins (FR-33); per-user opt-in for 3rd-party path (FR-34). _(Shipped 2026-05-31, story 6-4 Extension: the 3rd-party route is now reached via a **failure-fallback** — when the primary Ollama route errors/times out AND the user opted in, `categorise()` escalates to third-party. `decideRoute` itself still never auto-selects it; the low-confidence escalation variant stays deferred. See ADR-0008 Consequences.)_
- **Audit + GDPR (FR-2, FR-27, FR-35, FR-49, FR-50)** — three distinct audit trails (compass, real-estate valuations, LLM calls); one-action JSON export and cascade deletion within 60 s.
- **PWA + DS unification (FR-53 → FR-56)** — install affordance, offline read-only on dashboard/portefeuille/immobilier; from V1.5, _zero_ Tailwind ↔ NativeWind divergence via `packages/ui`.

### Non-functional drivers

- **Latency** — NFR-1 (compass p95 < 300 ms), NFR-2 (quote chain 1.5 s p95 cached / 4 s cold), NFR-3 (Lighthouse ≥ 90), NFR-4 (TTFMP < 2.5 s mid-Android 4G), NFR-5 (LLM per-route p95: 600 ms / 1.5 s / 3 s). → SSR + RSC + tag-driven cache + minimised hydrated JS.
- **Security RLS** — NFR-8 (100 % RLS coverage with build-failing automated check), NFR-9 (401 < 100 ms via existing `apps/web/src/proxy.ts`), NFR-12 (zero PII in LLM prompt, ≤ 2 kb), NFR-13 (zero 3rd-party LLM calls without opt-in), NFR-14 (at-rest encryption documented).
- **Scalability** — NFR-15 (100 concurrent users at (b)), NFR-16 (50 k tx / 500 holdings / 50 properties per user), NFR-17 (`apps/prices` ≥ 30 rps no 5xx).
- **Reliability** — NFR-18 (provider fallback 500 ms), NFR-19 (FX fallback 1:1 in 50 ms, recorded in snapshot), NFR-20 (cache offline 60 min), NFR-21 (restore drill before (b)).
- **Observability** — NFR-25 (structured logs at (b), no PII other than hashed user-id), NFR-26 (LLM call log, no prompt content, ≤ 90 days), NFR-27 (Sentry-equivalent with PII scrubbing).
- **Integration** — NFR-28 (Supabase JS SDK v2 only, zero direct DB access from web tier), NFR-29 (Bearer token on `apps/prices`), NFR-30 (versioned export schema `docs/exports/schema-v1.json`).

### Scale

- **V1 (a):** single user (Alex). **V1.5 (b):** ≤ 100 concurrent users.
- **Per-user max:** 50 000 transactions, 500 holdings, 50 properties.
- **Surfaces:** `apps/web` (Next 16 PWA), `apps/mobile` (Expo, V1.5), `apps/prices` (FastAPI, Dokploy), `packages/ui` (Pekulo DS).
- **Geo:** France / EU only at V1; multi-base-currency is V2+.
- **Infra cost target:** < €25/month for first 100 users (PRD B3).

### Integration points

| System                                                                  | Role                                                                                            | Phase       | Required?                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------- |
| Supabase (Postgres + Auth)                                              | Sole datastore + identity, RLS-only authz                                                       | V1          | yes                                                                    |
| `apps/prices` (Dokploy VPS)                                             | Tier-1 quote provider, yfinance + curl_cffi Chrome session                                      | V1          | optional (`PRICES_SERVICE_URL`)                                        |
| Yahoo Finance (`yahoo-finance2` npm)                                    | Tier-2 quote provider                                                                           | V1          | implicit fallback                                                      |
| Boursorama (HTML scraping)                                              | Tier-3 quote provider, Euronext FR coverage                                                     | V1          | implicit fallback                                                      |
| Twelve Data                                                             | Tier-4 fallback, US-only, 800 req/day free                                                      | V1          | optional (`TWELVE_DATA_API_KEY`)                                       |
| frankfurter.app                                                         | ECB FX rates, EUR-base, fallback 1:1                                                            | V1          | implicit                                                               |
| Vercel                                                                  | `apps/web` hosting                                                                              | V1          | yes                                                                    |
| Dokploy VPS                                                             | `apps/prices` hosting + future Ollama endpoint                                                  | V1          | yes                                                                    |
| Apple FoundationModels                                                  | LLM on-device, iOS ≥ 15 Pro                                                                     | V1.5 mobile | optional                                                               |
| Ollama (Dokploy)                                                        | LLM self-hosted server-side, default for web + Android                                          | V1          | yes (when LLM enabled)                                                 |
| 3rd-party LLM API (Mistral Small EU default — OpenAI-compatible client) | LLM failure-fallback when Ollama is down, **opt-in mandatory**                                  | V1          | optional                                                               |
| Brandfetch (Brand Search + Logo Link)                                   | Merchant-logo resolution (server-side, cached), tier 1 of the transaction logo fallback (FR-65) | V1          | optional (`BRANDFETCH_API_KEY`; unconfigured → bank/category fallback) |

### Compliance

| Framework                               | Trigger phase                            | Architectural action                                                                           |
| --------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **GDPR** + CNIL                         | (b) public ramp                          | DPA with Supabase, processing register, lawful basis, subject rights, 72 h breach notification |
| **EU AI Act 2024/1689** (transparency)  | LLM enabled by default (after M3 ≥ 80 %) | AI transparency notice (DR-12), 3rd-party opt-out always available                             |
| **WCAG 2.2 AA** (EAA from 2025-06-28)   | DS phase / before (b)                    | Tokens already meet contrast; axe-core CI scans + 1 manual screen-reader pass                  |
| **MiCA**                                | Out of CASP scope at V1 (tracking-only)  | Re-evaluate if exchange API ever lands at V2+ (DR-10)                                          |
| **PSD2 / DSP2**                         | Only if Powens / Bridge ever lands (V2+) | Gated by ADR + user approval (DR-9)                                                            |
| **PCI DSS / KYC-AML / MiFID II / DORA** | Never (by design)                        | Maintain "no funds custody / no order routing" invariants (DR-1, DR-2, DR-3)                   |

### Tensions to resolve (drive Phase 2 decisions)

1. **DS Tailwind v4 (V1 web) ↔ Tamagui Core (V1.5 mobile)** — T2 demands "no per-app Tailwind/NativeWind divergence from V1.5". Either keep Tailwind v4 for V1 web and rebuild on Tamagui at V1.5 (= web rewrite when mobile lands, double-migration risk), or migrate `apps/web` to Tamagui _before_ mobile work (= blocks V1 features for the DS phase). Hard call required in Phase 2 — Frontend.
2. **LLM routing topology heterogeneity (FR-31)** — three transports (FoundationModels client / Ollama server / 3rd-party API server). Where lives the routing policy? Client-side = uniform audit log harder (NFR-26). Server-side = loses on-device latency edge. Hard call required in Phase 2 — Council dispatch.
3. **No test framework installed** — NFR-1/2/4/5/6/7/8/18/21/22 all require measurement. Architecture must prescribe the pyramid (unit / integration / contract / perf / a11y) with concrete framework picks in Phase 2.
4. **Offline PWA (FR-54) ↔ RLS (NFR-8)** — read-only views served from last cached snapshot when Supabase is unreachable. Decision: Service Worker scoped per user ID, IndexedDB (encrypted via Web Crypto?) or Cache API, automatic purge on logout. To be settled in Phase 2 — Frontend / Phase 3 — Process Rules.
5. **Cache invalidation graph (`setTagRegistry`)** — in place; story 7-1 wired the dashboard read-aggregator (`dashboardKeys.overview()`) so accounts / holdings / realestate / transactions / compass list-tag mutations refresh the Cap view total wealth (FR-44). The dashboard is read-only (no `dashboardTags`). Codified as a Phase 3 hard rule. The dashboard `getOverview` (story 7-1) prices holdings LIVE via the holdings 4-tier chain behind the 60 s PricesCache (quotes deduped per `ticker|kind|currency` + bounded concurrency); NFR-1 (compass-progress < 300 ms p95) holds on cache-warm loads, cold-cache loads accept the NFR-2 price-chain latency as a documented deviation. The OVERVIEW half stays pure composition over accounts / holdings / realestate / compass ports, but its DTO gained `recentActivity` (server-resolved label / direction / amount / logo, story 7-2 D3). Story 7-2 also added the dashboard's first table — `dashboard_layout` (one JSONB `widgets` row per user, RLS-scoped `user_id = auth.uid()`) — behind `dashboard.getLayout` / `saveLayout`, powering the configurable widget grid (dnd-kit lazy-loaded behind `dynamic(ssr:false)`, out of the default bundle — NFR-3; FR-41 guaranteed on the default layout only; `dashboardLayoutTags.current()` invalidates only `dashboardLayoutKeys.layout()`). See ADR-0017.
6. **Cascade delete < 60 s (NFR-7, DR-5) ↔ scale 50 k tx (NFR-16)** — synchronous `ON DELETE CASCADE` holds for Persona #1 but may break at scale. Decision: synchronous V1, tombstone + background purge promoted only at the (b)→(c) ramp.
7. **FX fallback silence** — `derive-portfolio-fx.ts` currently silent on 1:1 fallback; NFR-19 demands the fallback be recorded in the snapshot for transparency. Add `fxSource` field to `PortfolioSnapshotFx` + UI badge; touches FR-18.
8. **Compass schema reuse (`hypotheses.objectif` / `horizon_years`) ↔ audit trail FR-2** — must be settled in Phase 2 — Data Layer: either snapshot prior compass values into a `compass_history` sister table, or make `hypotheses` append-only with an `is_current` flag.
9. **Real-estate audit (FR-27)** — requires either a `real_estate_valuations` history table or a JSONB `valuation_history` column on `real_estate`. Settled in Phase 2 — Data Layer.
10. **Secrets topology** — single root `.env` today; target (b) is Vercel project secrets + Dokploy env, with `PRICES_SERVICE_TOKEN` rotation. Codified as Phase 3 process rule.

## Phase 2 — Technology Decisions

> Validated 2026-05-03. Brownfield defaults retained unless explicitly overridden. C1 (DS strategy) and C2 (LLM routing) deferred to Phase 2b — Council. ADRs 0001–0006 written for hard-to-reverse decisions.

### Data Layer

- **Datastore: Supabase Postgres** (brownfield) — single source of truth for every persisted row. Satisfies FR-1 → FR-59 (storage). NFR-28 amended (see Authentication & Security): web tier opens zero direct DB connections ; `apps/api` is the sole Postgres consumer aside from Supabase Auth's internal access.
- **Query layer: Prisma 7.8.0 + `@prisma/adapter-pg`** in `apps/api`. Direct connection on port 5432 (long-running Bun process on Dokploy ; PgBouncer pooler at port 6543 reserved for future edge deployment). Connection string in Dokploy env only. **See ADR-0012.**
- **Schema folder** at `apps/api/prisma/schema/` — one file per Elysia domain module:
  - `_base.prisma` — `datasource db`, `generator client`, `previewFeatures = ["prismaSchemaFolder"]`
  - `enums.prisma` — every domain enum (`AccountType`, `HoldingKind`, `TransactionType`, `LotType`, `LlmRoute`, `MilestoneStatus`, `PropertyType`, …)
  - `accounts.prisma`, `holdings.prisma`, `transactions.prisma`, `compass.prisma`, `realestate.prisma`, `llm.prisma`, `monthly.prisma`, `hypothesis.prisma`, `dashboard.prisma`, `bank_aggregator.prisma` (added 2026-05-25 per ADR-0015 — `BankConnection` model with `pgcrypto` column-level encryption on OAuth token columns), `logos.prisma` (added 2026-06-01 — story 6-10 / FR-65, the two logo reference caches; see "Reference caches" below)
- **Prefixed IDs Prisma extension** (Trafi pattern, ported as-is) at `apps/api/src/database/prefixed-ids.extension.ts`. `Prisma.defineExtension` intercepts `create` / `createMany` / `createManyAndReturn` / `upsert` to inject `{prefix}_{base62_21chars}` (~125 bits entropy) when `id` is undefined. Central config at `apps/api/src/database/id-prefixes.config.ts`. **See ADR-0012.**

  | Model           | Prefix | Model               | Prefix |
  | --------------- | ------ | ------------------- | ------ |
  | Account         | `acc`  | Hypothesis          | `hyp`  |
  | Holding         | `hld`  | CompassHistory      | `cph`  |
  | HoldingLot      | `lot`  | Milestone           | `mst`  |
  | Transaction     | `tx`   | RealEstate          | `res`  |
  | Kpi             | `kpi`  | RealEstateRental    | `resr` |
  | MonthlyTracking | `mtr`  | RealEstateValuation | `resv` |
  | LlmCallLog      | `llm`  | LlmOptIn            | `llmo` |
  | BankConnection  | `bnk`  | WaitlistEntry       | `wle`  |
  | FunnelEvent     | `fte`  |                     |        |

  `User` carries no prefix (managed by Supabase Auth, native UUID). `BankConnection` row added 2026-05-25 per ADR-0015.

- **Brownfield table names retained** via `@@map("kpis")` / `@@map("monthly_tracking")` / `@@map("holding_lots")` ; new tables follow plural-snake-case convention (`milestones`, `compass_history`, `real_estate`, `real_estate_rental`, `real_estate_valuations`, `llm_call_log`, `llm_opt_in`).
- **Caching strategy:**
  - Wire-level: oRPC client → React Query bridge via zapaction `@zapaction/query`. RQ keys are the single source of truth for client cache invalidation ; tag registry retained for invalidation graph hints across feature mutations.
  - Service-level (Elysia `apps/api`): in-memory `Map` cache for price quotes (60 s, key `ticker|kind|currency`) ported from current `apps/web/src/lib/services/prices.ts`. Satisfies FR-17, NFR-2.
  - DB-level: Prisma's per-request connection ; no second-level cache at V1.
- **Schema migrations: Prisma Migrate** (`apps/api/prisma/migrations/<timestamp>_<verb_noun>/`). Local: `prisma migrate dev` ; production: `prisma migrate deploy` in the Dokploy deploy hook. Forward-only ; baseline collapse from the brownfield `apps/web/supabase-schema.sql` via `prisma db pull`. RLS policy DDL appended manually to migration files (Prisma does not introspect Postgres policies) ; the static `rls-migration-audit` CI gate (every PR) catches a forgotten RLS DDL on a new table, and the DB-backed `rls-audit` probe re-asserts exact policy counts locally / post-deploy. **See ADR-0014 (supersedes ADR-0006).**
- **Audit history pattern (D5): sister tables** — `compass_history`, `real_estate_valuations` are append-only siblings of `hypotheses` and `real_estate`, indexed on `(userId, valuedOn desc)`. RLS policies: `INSERT` + `SELECT` only ; `UPDATE` and `DELETE` intentionally omitted. **See ADR-0001.**
- **Reference caches (non-user data, story 6-10 / FR-65):** `merchant_logo_cache` (PK `merchant_key`) and `provider_logo_cache` (PK `provider_id` = Bridge institution id) hold public brand / bank logo URLs for the 3-tier transaction-logo fallback (merchant → bank → category icon). They carry **no `user_id`, no FK to `auth.users`, and no RLS _policies_** — but RLS itself is **enabled** (migration `20260602150000`) with zero policies = deny-all to the anon PostgREST role (Supabase advisor `0013_rls_disabled_in_public`), so the only access path is `apps/api`'s service-role connection (bypasses RLS); their non-PII content is the secondary safeguard (both model names listed in `.oxlintrc.json` `unscopedModels` so `no-prisma-query-without-user-id` is satisfied ; both stay in `rls-migration-audit`'s `NON_USER_TABLES` because deny-all = 0 policies is intentional, not the ≥ 2 a user-data table needs). Semantics: a `logo_url = NULL` row is a NEGATIVE cache entry, refreshed on a per-tier TTL window (`logos.service.ts` — 14 d for misses, 90 d for hits) so a once-failed lookup recovers rather than sticking on the fallback forever. `accounts.provider_id` (migration `20260602100000`) stores the Bridge institution id at import so the bank-logo tier resolves on IBAN accounts whose dedup key (`iban:…`) carries none. **See ADR-0015.**
- **Pagination convention (D2): cursor-based** — every user-scoped list endpoint with potential row count > 100 (`transactions`, `llm_call_log`, `holding_lots`) uses `(createdAt desc, id desc)` keyset pagination with a `nextCursor` in the response. Offset pagination forbidden **except for two bounded, numbered-page UI views** that need random-access page N (which a cursor can't give): the pending-suggestion list (`listPendingByUser`) and the transactions **Récentes** view (`listByUser` `page` mode, story 6-9 ext). Both are small at Persona #1 scale (a few hundred rows), each returns a `totalCount`, and each is a conscious, documented deviation to revisit if a user nears the 50k cap; the cursor path remains the default for every other caller. A third, _distinct_ deviation: the `llm_call_log` **90-day activity-log read** (`listRecentOutcomesByUser`, story 6-5 / FR-36) keeps the `(createdAt desc, id desc)` keyset **ordering** but returns a bounded **200-row** window with **no `nextCursor`** — the web tier paginates that bounded window client-side (10/page), since at Persona #1 scale (≤ 200 LLM calls / 90 d) it cannot grow unbounded. Escalate to a server cursor/offset only if the 200 cap is raised past that scale. A **fourth** deviation, ratified in the cadenz-review of story 11-1: the GDPR portability export (`settings.export.ts#EXPORT_NODES`, `GET /v1/export`) reads each of the 21 user tables with an unpaginated `findMany` — `transactions`, `llm_call_log` and `holding_lots` included. A portability dump is by definition the complete set, so a `nextCursor` has no caller: the consumer is a file on disk, not a UI. Bounding is done one level up instead — the response is streamed one JSON fragment per table (AC-8), so peak memory tracks the LARGEST single table rather than the whole payload. The residual exposure is a single user whose largest table alone approaches the NFR-16 50k ceiling; revisit by making `ExportNode.read` a generator that emits `rows` page by page, which the chunked design already accommodates. Satisfies NFR-16.
- **Validation: Zod v4 via `@pekulo/validators`** (camelCase + `Schema` suffix — `createCompassSchema`, `recordValuationSchema`, `attestLlmCallSchema`). Schemas consumed by oRPC contracts (`@pekulo/contracts`), TanStack Form on the web, and env validation at boot. Derived TS types via `z.infer<typeof Schema>` re-exported from `@pekulo/types`.

### Authentication & Security

- **Auth: Supabase Auth — email + password** (brownfield, retained), session via SSR cookie (`@supabase/ssr` v0.10) on `apps/web`. The Supabase-issued JWT is forwarded as `Authorization: Bearer <jwt>` to `apps/api` on every oRPC call. Supabase TOTP MFA reserved for the (b) ramp. Satisfies FR-45 → FR-47, NFR-9 (401 < 100 ms via `apps/web/src/proxy.ts` middleware _and_ Elysia's `bearer` plugin on `apps/api`), NFR-11 (12-char password + 10/IP/hour rate-limit, both Supabase-native).
- **Authorization (NFR-8 amended — defense in depth):**
  - **Primary enforcement** — `apps/api` services use a mandatory `requireUserContext(request)` helper that verifies the Supabase JWT (using `SUPABASE_JWT_SECRET`) and returns `{ userId, email, jwtClaims }` or throws `UnauthorizedError`. Every Prisma query touching a user-scoped table MUST include `where: { userId: ctx.userId, … }`. Lint-enforced by `no-prisma-query-without-user-id` rule in `@pekulo/oxlint-config`.
  - **`apps/api` connects with the Supabase service role** (bypasses RLS) — connection string only on Dokploy ; never in `apps/web` env or any public surface.
  - **Defense in depth** — RLS stays active on every user-scoped table. Every table carries `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` + four `auth.uid() = user_id` policies (SELECT, INSERT, UPDATE, DELETE), except audit tables (`compass_history`, `real_estate_valuations`, `llm_call_log`) which omit UPDATE / DELETE policies (append-only). RLS is the safety net for the **`apps/web` direct path** (anon key) only; the `apps/api` service-role connection **bypasses RLS**, so a repository that omits the `userId` guard is caught by the `no-prisma-query-without-user-id` lint rule, **not** by RLS. Isolation on the `apps/api` path is single-layer (lint rule + `where: { userId }`), and that layer is the one to protect. (Corrected 2026-05-29, story 11-3 — see ADR-0013.)
  - **`apps/web` direct queries** are limited to Supabase Auth API only ; data reads/writes go through `apps/api` via oRPC. The Supabase anon key (in `NEXT_PUBLIC_*`) talks to RLS-protected endpoints.
  - **Public read exception — transaction-logo proxy (story 6-10 / FR-65):** `GET /v1/logos?ref=<opaque>` (Elysia-native on `apps/api`) and its same-origin forwarder (`apps/web/src/app/v1/logos/route.ts`) serve public reference bytes (brand / bank logos) carrying **no user data**, so `apps/web/src/proxy.ts` skips the per-request Supabase `getUser()` for the **EXACT** path `/v1/logos` only (a transactions page fires 20+ logo requests; gating each on an auth round-trip is slow and pointless). Anti-SSRF (AC-5): `ref` is an opaque base64url cache index decoded **server-side** to a cached upstream URL — never a caller-supplied address; the `apps/api` proxy additionally pins the resolved URL to `https` + a Brandfetch / Bridge host allowlist and relays `image/*` content-types only, and the web forwarder builds the api URL from `API_BASE_URL` + the ref (no client-controlled host).
  - **Public read, legal, waitlist & analytics exceptions — landing, security, demo, calculator, legal, waitlist capture, and cookieless funnel (stories 10-7, 14-2, 14-3, 14-6 & 14-7 / Apple 5.1.1, Google Data Safety, EAA Annex V, LCEN, NFR-3):** `apps/web/src/app/page.tsx` (`/`), `apps/web/src/app/(public)/{securite,demo,calculateur}/page.tsx` (`/securite`, `/demo`, `/calculateur`), and `apps/web/src/app/(legal)/{mentions-legales,cgv,privacy,terms,support,account-deletion}/page.tsx` render marketing, verified security/neutrality, the unauthenticated `/demo` sandbox (story 14-6), the 100 % client-side zero-backend Cap calculator `/calculateur` powered by `@pekulo/finance` (story 14-7, exact `@pekulo/finance` parity, no PII stored before signup), and legal disclosures (`public/.well-known/security.txt` serves RFC 9116). `apps/web/src/proxy.ts` exempts the **EXACT** `PUBLIC_MARKETING_AND_LEGAL_PATHS` set (`{"/", "/demo", "/calculateur", "/securite", "/privacy", "/terms", "/support", "/account-deletion", "/mentions-legales", "/cgv", "/.well-known/security.txt"}`) and `PUBLIC_API_PROXY_PATHS` set (`{"/v1/logos", "/v1/waitlist", "/v1/analytics/funnel"}`) from Supabase authentication so visitors get HTTP 200 with full security/CSP headers and canonical 308 trailing-slash redirects on page paths while non-exact sibling prefixes remain protected. `POST /v1/waitlist` (`apps/web/src/app/v1/waitlist/route.ts` → `apps/api/src/modules/waitlist/`) persists idempotently into `waitlist_entries` (non-user table, prefix `wle`, 0-policy deny-all RLS). `POST /v1/analytics/funnel` (`apps/web/src/app/v1/analytics/funnel/route.ts` → `apps/api/src/modules/funnel-analytics/`) validates an allowlisted enum (`recordFunnelEventSchema.strict()`) and persists only `{ id, event, created_at }` into `funnel_events` (non-user table, prefix `fte`, 0-policy deny-all RLS, registered in `NON_USER_TABLES` / `NON_USER_MODELS` / `.oxlintrc.json#unscopedModels`).
  - **Mobile security, privacy & compliance posture (story 10-7):** `apps/mobile/lib/supabase/secure-storage.ts` writes every Keychain token/chunk with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (excluded from iCloud backups); `apps/mobile/lib/auth/auth-context.tsx#assertReleaseSupabaseConfigured` fails fast in release builds if Supabase env vars are missing unless `EXPO_PUBLIC_ALLOW_PREVIEW=1` is set explicitly (EAS `e2e-test` profile and the `.github/workflows/e2e-mobile.yml` CI builds, kept in sync by `apps/mobile/__tests__/e2e-build-env.test.ts`); `apps/mobile/app.json` declares `usesNonExemptEncryption: false`, `privacyManifests` (`NSPrivacyTracking: false`, `CA92.1`/`C617.1`/`35F9.1`, Email + OtherFinancialInfo linked for App Functionality), and canonical 1024×1024 RGB no-alpha icons; Settings gates third-party AI opt-in behind an explicit provider-naming consent modal (Apple 5.1.2(i)), Transactions mounts the mobile `AiTransparencyNotice` (EU AI Act Art. 50 / DR-12), mutations and destructive prompts trigger non-throwing `expo-haptics` feedback (`apps/mobile/lib/haptics.ts`), and `apps/mobile/.app-review-readiness.json` + `apps/mobile/docs/REVIEW-NOTES.md` track manual store-submission prerequisites.
  - **See ADR-0013.**
- **RLS coverage automation: build-failing CI check** — the CI gate (`rls-migration-audit`, every PR) statically parses the committed migration SQL and fails if any public user-data table is created without `ENABLE ROW LEVEL SECURITY` + policies (no DB needed — catches a forgotten RLS DDL on a new table). A complementary DB-backed probe (`rls-audit`) iterates `pg_tables WHERE schemaname='public'` and asserts exact per-table policy counts (full quartet for domain tables, INSERT+SELECT only for audit tables), run locally / post-deploy until Supabase is provisioned in CI. Build fails on any drift. Satisfies NFR-8 + DR-4. (Story 11-3.)

  Story 11-2 added a second pass to the same script: **cascade reachability**. RLS
  proves who may read a row; it says nothing about whether the row dies when the
  account does. `auditCascadeReachability` walks the FK graph in the committed
  migration SQL and fails the build if any user-data table cannot reach
  `auth.users` through `ON DELETE CASCADE` — directly, or through a parent that
  can (the `account_balance_log → accounts` shape). This closes the gap that let
  four tables ship with no path to `auth.users` while three of their migrations
  carried a comment asserting the opposite.

- **Secrets management (D8):**
  - V1 (a): single root `.env` + `.env.local`, gitignored, loaded via `dotenv -e .env -e .env.local --` (existing convention).
  - Pre-(b): **Vercel project secrets** for `apps/web` + **Dokploy environment** for `apps/api`, `apps/prices` and Ollama. Rotate `PRICES_SERVICE_TOKEN` at the (b) flip.
  - **`SUPABASE_SERVICE_ROLE_KEY`** lives only in Dokploy env ; never in `apps/web` env. **`SUPABASE_JWT_SECRET`** in Dokploy env (used by `apps/api` to verify forwarded JWTs).
  - Pre-commit `gitleaks` hook fails on accidental secret commits. No secret in git, ever.
- **CORS / rate-limiting / JWT revocation (amended 2026-11-27 — see ADR-0022):**
  - `apps/web` API routes: same-origin only (Next 16 default).
  - `apps/api` (Dokploy): `@elysiajs/cors` allowlist restricted to `apps/web` Vercel + localhost dev (`credentials: false`), allowing missing `Origin` (SSR Server Actions, native mobile `fetch`, webhooks) and preserving raw-body `onParse` capture.
  - `apps/prices` (Dokploy): Bearer token `Authorization: Bearer $PRICES_SERVICE_TOKEN`, reject within 100 ms (existing). Satisfies NFR-29.
  - Failed login rate-limit: Supabase-native, 10/IP/hour (NFR-11).
  - Authenticated API routes (`orpc-mount`, `settings.export-routes`, `llm.attest-router`): bounded-LRU in-memory per-`userId` rate-limiter enforced inside `requireUserContext` (avoids Vercel shared-NAT IP false positives; tightest caps on `/v1/export`, `refreshConnection`, `advisory.*`). Public routes (`/v1/logos`, `POST /v1/waitlist` at 15 req / 60 s, `POST /v1/analytics/funnel` at 120 req / 60 s API / 30 req / 60 s web) carry a bounded-LRU Caddy-pinned client-IP limit (`apps/web/src/app/v1/waitlist/route.ts` and `apps/web/src/app/v1/analytics/funnel/route.ts` share `createWebIpRateLimiter` for isolated per-IP web buckets and forward the visitor IP via `x-pekulo-client-ip` authenticated with `WAITLIST_PROXY_SECRET` so Vercel NAT egress never collapses distinct visitors into one bucket). Structured logs hash `userId` via `hashUserId` (NFR-25).
  - Session revocation (FR-47): extract `iat` in `jwt-verifier.ts`, lower Supabase JWT TTL to 10–15 min **after** shipping mobile proactive refresh + 1 silent 401 retry (`apps/mobile/lib/auth/auth-context.tsx`), and enforce `tokens_revoked_before` (`iat < revoked_before_sec`, write-through 15–30 s memory cache, direct-DB bypass on `/v1/export`, `deleteAccount`, `bankAggregator.*`, `advisory.*`).
- **Field-level encryption & crypto-shredding (added 2026-11-27 — see ADR-0019, ADR-0020):**
  - Two-step per-user envelope encryption: Step 1 (Epic 13 `13-1`/`13-2`) replaces plaintext IBANs in `accounts.provider_account_key` with user-scoped HMAC-SHA-256 blind indexes (`HMAC(IBAN_HMAC_KEY, "${userId}:${normalizedIban}")`), introduces fail-closed `ADVISORY_ENCRYPTION_KEY` (removing fallback literal and `SUPABASE_SERVICE_ROLE_KEY` reuse), and decrypts `advisory_sessions` in GDPR export; Step 2 (Epic 14 `14-16`) adds `user_keys` (RLS enabled, 0 policies, delete-only), offline erasure ledger, boot canary, and explicit repository-boundary `UserCryptoService` (AES-256-GCM + HKDF-SHA-256 + AAD `table|column|rowId|userId|formatVersion` — **never** a blanket Prisma `$extends`). Full E2EE rejected for core; compute stays 100 % TypeScript (Rust adoption rule in ADR-0020).
- **Billing & monetization entitlements (added 2026-11-27 — see ADR-0021):**
  - Web-first Stripe Checkout + Billing Portal + dedicated ≤ 3-click Settings cancellation (Epic 14) writing into a server-authoritative multi-grant `subscription_grants` table (`(provider, external_subscription_id)`), followed by mobile-only RevenueCat IAP in Epic 15 (Web Stripe bypasses RevenueCat MTR meter). Private advisory (ADR-0016) strictly excluded from paid tiers.
- **Transport: TLS 1.2+ via Vercel + Caddy auto-TLS on Dokploy.** HSTS preload enabled at the (b) flip. Satisfies NFR-10.

### API Design

- **Style: contract-first oRPC + Elysia, tri-stack by surface**
  - **Domain API (`apps/api`)** — Bun + ElysiaJS exposing every domain operation via **oRPC** under `/rpc/v1/<module>/<method>`. Contracts live in `@pekulo/contracts` (one sub-tree per module). Mount layout:
    - `/rpc/v1/auth` `/rpc/v1/compass` `/rpc/v1/milestones`
    - `/rpc/v1/accounts` `/rpc/v1/holdings` `/rpc/v1/realestate`
    - `/rpc/v1/transactions` `/rpc/v1/monthly` `/rpc/v1/dashboard`
    - `/rpc/v1/settings` `/rpc/v1/hypothesis` `/rpc/v1/llm`
    - `/rpc/v1/bankaggregator` (added 2026-05-25 per ADR-0015 — Bridge connector + connection CRUD)
    - `/health`, `/ready` (Elysia-native, public)
    - `/internal/llm/attest` (Elysia-native private listener for iOS FoundationModels attestation, JWT-verified)
    - `/internal/bridge/webhook` (Elysia-native private listener for Bridge webhooks ; HMAC signature verified per NFR-33 ; added 2026-05-25 per ADR-0015)
  - **Web tier (`apps/web`)** — Next.js server actions stay as **thin `'use server'` wrappers** (`<feature>-actions.ts`, single file per feature, multiple verbs co-located via zapaction `defineAction`) that call the oRPC client and return typed responses. **`zapaction` retained** as the React Query bridge ; `setTagRegistry` retained for cross-feature invalidation hints.
  - **`apps/prices`** — REST + Bearer token (FastAPI 0.115, brownfield). Stateless. Called by `apps/api`'s holdings module via internal HTTP. Satisfies FR-16, NFR-29, NFR-17.
  - **See ADR-0009.**
- **Hard layering** (lint-enforced via `no-server-action-in-component` in `@pekulo/oxlint-config`):
  ```
  Component (.tsx)
    └─ uses → Custom Hook (use<Verb><Resource> | use<Feature>Form)
                └─ uses → Server Action (<feature>-actions.ts, 'use server')
                            └─ uses → oRPC client → /rpc/v1/<module>/<method>
                                                     └─ Elysia handler → service → Prisma
  ```
  **See ADR-0010.**
- **oRPC routing conventions**: kebab-case ; resource-oriented ; plural on resources ; verb in the contract method, never in URL ; non-CRUD actions use an explicit kebab verb at the end (`/llm/attest`, `/transactions/import-csv`, `/sessions/revoke-all`). Sub-trees of the contract are bumpable independently (`/rpc/v1/llm` could become `/rpc/v2/llm` while other modules stay v1).
- **Versioning:** `/rpc/v1/*` from day 1. `apps/prices` keeps unversioned until reused beyond `apps/api` (V2+).
- **Error handling (uniform):**
  - **`apps/api` services** throw typed domain errors extending a base `PekuloError { code: string, cause?: unknown }`. Concrete subclasses per module: `CompassError`, `LlmRoutingError`, `LlmOptInError`, `PriceProviderError`, `RlsViolationError`, `MigrationError`, `UnauthorizedError`. The Elysia error mapper converts these to oRPC error responses with stable `code` + `message` (4xx) or `code` + `requestId` (5xx, where `requestId` is the OTel trace_id).
  - **oRPC client on `apps/web`** receives typed errors ; server action wrappers re-throw to `zapaction` which propagates to React Query.
  - **Custom hooks** translate typed errors to UX (toast / error boundary / form field error).
  - **Prices provider chain** returns the winning provider name ; on full failure throws composite `PriceProviderError.attempts` (port from existing logic). Satisfies NFR-18.
- **Pagination:** see Data Layer D2 (cursor-based for any list potentially > 100 rows). oRPC contract types include `nextCursor?: string` consistently.

### Frontend

- **Framework: Next.js 16.2 App Router (RSC + Turbopack) on React 19.2** (brownfield). RSC by default; client components only when interactivity demands it. Satisfies NFR-3 (Lighthouse ≥ 90), NFR-4 (TTFMP < 2.5 s mid-Android 4G).
- **State management — three-layer split:**
  - **Server state**: `@tanstack/react-query` v5 + zapaction tag registry (brownfield). Sole owner of any value sourced from Supabase.
  - **Client cross-component state**: **Zustand** (small, ~1 kb, no provider, RSC-friendly). Owns values that survive a route change and need to be shared without prop-drilling — theme, language, AI activity badge state, transactions filter panel, optimistic compass-edit drafts, third-party LLM opt-in mirror for client-only gating. Stores live at `apps/web/src/lib/stores/<feature>-store.ts`. **Persisted slices** use `zustand/middleware` `persist` with `localStorage` ; secrets / per-user data NEVER persisted.
  - **Component-local state**: React 19 `useState` / `useReducer` / `useOptimistic`.
  - **Boundary rule (Phase 3 process rule)**: a value lives in exactly one layer. Never mirror server state into Zustand ; never duplicate Zustand state into a parent component.
- **Hooks tier system** (lint-enforced) — three families ; components consume only custom hooks, never server actions or `useForm` directly:

  | Tier              | Convention               | Pekulo example                                                              |
  | ----------------- | ------------------------ | --------------------------------------------------------------------------- |
  | Query (read)      | `use<Feature><Resource>` | `useDashboardCompass`, `usePortfolioHoldings`, `useTransactionsPending`     |
  | Mutation (write)  | `use<Verb><Resource>`    | `useUpdateCompass`, `useRecordValuation`, `useConfirmCategorisation`        |
  | Form orchestrator | `use<Feature>Form`       | `useEditCompassForm`, `useAddMilestoneForm`, `useImportTransactionsCsvForm` |

  Form orchestrators wrap TanStack Form's `useForm` together with the corresponding mutation hook ; expose `{ form, send, isSubmitting, … }`. Components consume only the orchestrator. **See ADR-0010.**

- **Local vs Global tier split** (mirrors Bonjour pattern):

  | Family         | Local (route-scoped)                                     | Global (cross-route)                                      |
  | -------------- | -------------------------------------------------------- | --------------------------------------------------------- |
  | Hooks          | `apps/web/src/app/<route>/_hooks/`                       | `apps/web/src/lib/hooks/`                                 |
  | Components     | `apps/web/src/app/<route>/_components/`                  | `apps/web/src/components/` (top-level, **not** in `lib/`) |
  | Server Actions | `apps/web/src/app/<route>/_actions/<feature>-actions.ts` | `apps/web/src/lib/actions/<feature>-actions.ts`           |

- **Form handling: TanStack Form + Zod v4 via `@pekulo/validators`** — schemas re-used in oRPC contracts (`@pekulo/contracts`) and form orchestrators.
- **UI primitives & DS: Tamagui Core (MIT) on `@pekulo/ui`** — Pekulo Design System ships as the only component library consumed by `apps/web` (and `apps/mobile` at V1.5). `@base-ui/react`, `shadcn` `base-nova`, `tailwindcss`, `tw-animate-css`, `class-variance-authority`, `clsx`, `tailwind-merge` are removed from `apps/web` in the migration sequence. `lucide-react` v1.11 retained as the single icon family. `recharts` v3.8 retained for non-trivial charts; the compass curve and trajectory chart stay as inline SVG per UX spec. UX tokens at `docs/ux-preview/src/tokens/` ported into Tamagui's theme system as `pekulo-dark` + `pekulo-light` themes.
- **Animation strategy (revised post-C1)**: Tamagui's `animations` prop on web AND mobile (single API). Framer Motion 12 removed from web. Moti on Reanimated 4 retained for mobile-specific gestures at V1.5 ; React Native Skia reserved for the compass donut hot-path if jank profiles at V1.5. All animations honour `prefers-reduced-motion`.
- **C1 decision (DS migration to Tamagui _now_)** — see **ADR-0007**. Pre-flight spikes required before kickoff: Tamagui v2 ↔ Next 16 RSC integration; proto `App.tsx` port without losing palette discipline; WCAG 2.2 AA contrast preservation across both themes.
- **PWA + offline (D7):**
  - Service Worker: hand-written `apps/web/public/sw.js` (no `next-pwa`, no Serwist — Next 16's PWA guide prescribes `public/sw.js` + manual registration; there is NO native `app/sw.ts` convention). Runtime caching only: navigations to `/dashboard`, `/dashboard/portefeuille`, `/dashboard/immobilier` are network-first with cache fallback; `/_next/static/*` is cache-first; non-GET (Server-Action mutations) and cross-origin pass through. Satisfies FR-53, FR-54.
  - Offline cache: **encrypted IndexedDB scoped per `user_id`** (`pekulo-cache-<userId>`), AES-GCM under a NON-EXTRACTABLE `CryptoKey` generated client-side — the session cookie is httpOnly since story 11-7, so no session-derived key is reachable from JS. Purged on the sign-out success path and on identity change. Cache TTL = 60 min (NFR-20). Persists the React Query cache, because the screens read through Server Actions (POST) that a Service Worker cannot cache.
  - **See ADR-0018** (supersedes ADR-0003). Satisfies FR-54, NFR-8, NFR-20.
- **Lint + format toolchain:**
  - **`oxlint`** (Oxc, Rust-based) replaces `eslint-config-next` — drop-in for the rules currently active, ~50–100× faster on monorepo-wide runs. Project-context flagged the existing ESLint setup as the only quality gate; oxlint keeps the gate while removing the perf cost.
  - **`oxfmt`** (Oxc formatter, alpha) replaces ad-hoc Prettier. Accepted risk: oxfmt is pre-1.0 ; pin a known-good version, audit on every bump.
  - Both run on pre-commit (via `lefthook`) + CI (`pr.yml`). See Phase 3 — Process Rules.

### Infrastructure

- **Hosting:**
  - `apps/web`: **Vercel** (brownfield), Edge runtime where compatible, Node runtime for any `node:` import. Vercel project secrets at (b).
  - `apps/api` (new) + `apps/prices` + **Ollama**: **Dokploy on the existing VPS** behind the same Caddy reverse proxy. Caddy mounts `/rpc/v1/*`, `/health`, `/ready`, `/internal/*` to `apps/api`. `apps/prices` reachable only via internal Docker network from `apps/api` (no public port). Ollama bound to localhost ; proxied through `apps/api`'s LLM module exclusively. Bearer auth on `apps/prices` (NFR-29). Satisfies B3 (< €25/mo).
- **CI/CD (D9): GitHub Actions + Turborepo remote cache (free tier)** — single workflow `pr.yml` triggered on PR + push to `main`. Matrix:
  - `lint` (oxlint, monorepo-wide, Pekulo custom rules from `@pekulo/oxlint-config`)
  - `format-check` (oxfmt --check)
  - `typecheck` (`tsc --noEmit` per app + per package)
  - `test:unit` (vitest for web/packages, **bun test** for `apps/api`)
  - `test:e2e` (playwright, smoke tier on PR; full tier on main)
  - `rls-audit` (static migration-SQL gate — fails build if a new public user-data table is created without RLS DDL; DB-backed exact-count probe runs local/post-deploy — NFR-8)
  - `prisma:check` (`prisma format --check` + `prisma validate` + `prisma migrate diff --exit-code` against deployed schema)
  - `lighthouse-ci` (NFR-3 budgets)
  - `axe-a11y` (NFR-22, on representative routes)
  - **Deploy hooks**: `apps/web` → Vercel auto-deploy on `main` ; `apps/api` → Dokploy webhook running `prisma migrate deploy` then `bun run build` then container restart.
- **Test pyramid (D6):** **Vitest** (unit + integration, Web Crypto polyfill via `happy-dom`) for `apps/web` + `packages/*` ; **bun test** for `apps/api` modules (handler / service / repository / whole-module wired with real test DB) ; **Playwright** (E2E web) ; **Jest + jest-expo + RNTL** for `apps/mobile`, including the web ↔ native text-style token-parity gate against `@pekulo/ui/parity` (story 10-5) and the store-compliance invariant meta-test `store-compliance.test.ts` (story 10-7) ; **Maestro on GitHub Actions** (`.github/workflows/e2e-mobile.yml`: iOS Simulator on `macos-26` and Android emulator on `ubuntu-24.04`, preview mode: smoke / navigation / preview-guard on every mobile PR, per-platform DS-gallery screenshot goldens in 4 shards only when the DS / gallery / goldens change — stories 10-5, 10-6) ; Jest `ios` + `android` projects in `apps/mobile` (story 10-6) ; **Mobile Agent Testers kit** (`apps/mobile/.agent-testers/`, 8 FR/EN iOS+Android personas on public GitHub Actions runners with encrypted reports — story 10-7) ; **vitest-axe** (a11y) ; **Lighthouse CI** (perf budgets) ; **pytest** (`apps/prices`). Satisfies NFR-1/2/3/4/5/6/7/8/18/21/22. **See ADR-0002.**
- **Observability (D10): OpenTelemetry SDK as the spine.**
  - **Instrumentation:** `@opentelemetry/sdk-node` for `apps/web` server actions and route handlers ; `@opentelemetry/instrumentation-elysia` (or manual middleware) for `apps/api` ; `@opentelemetry/instrumentation-prisma` on the Prisma extended client ; `opentelemetry-instrumentation-fastapi` for `apps/prices`. Trace + log + metric pillars enabled. Vendor-neutral.
  - **Sinks (V1 (a)):** stdout (`OTLPLogExporter` to console) — sufficient for local development and personal-use phase.
  - **Sinks (b+ public):**
    - Errors → **GlitchTip** (Sentry-compatible, MIT, self-hosted on Dokploy) through the **Sentry SDK** (`@sentry/bun` + `@sentry/nextjs`), PII scrubbed in `beforeSend` by `@pekulo/observability`. GlitchTip 6.2 has no OTLP trace receiver, so errors do **not** travel over OTLP; traces go to SigNoz instead (ADR-0005 amendment 2026-10-23).
    - Logs → structured stdout collected by Vercel logs (web) + journald (api/prices/Ollama on Dokploy) ; ship to GlitchTip OTLP receiver if forensic needs arise.
    - Metrics → Prometheus scrape on `apps/api` + `apps/prices` ; Vercel native metrics on `apps/web`. Aggregated dashboards optional at (b), required at (c).
  - **LLM call audit log (NFR-26)** is a separate domain table `llm_call_log` (route*requested, route_actual, latency_ms, outcome — \_no prompt content*), retention ≤ 90 days, surfaced via Settings → IA → Journal d'activité (FR-36). Single ingestion writer = `apps/api/src/modules/llm/llm.service.ts#recordLlmCall(intent | outcome)`.
  - **See ADR-0005.**
- **Background schedulers (Bun `setInterval`, started in `app.ts`, stopped in `lifecycle.ts`):** (1) **bank-refresh** — `refresh-scheduler.ts`, cadence `BRIDGE_REFRESH_CRON_HOURS` (default 6 h), calls `bankAggregator.refreshAll()`. (2) **suggestion-backfill** (added 2026-05-31, story 6-4 Extension) — `suggestion-backfill-scheduler.ts`, cadence `SUGGESTION_BACKFILL_CRON_HOURS` (default 1 h), calls `transactions.service.backfillAllUsers()` to LLM-categorise still-`autre`, never-attempted rows that bulk import (transfer-rules only) left uncategorised. Idempotent via the `transactions.suggested_attempted_at` column: a suggestion or clean abstention stamps it (never re-swept); a transport failure leaves it NULL and stops the batch (LLM down → retried next tick). On-demand trigger: `apps/api/scripts/run-suggestion-backfill.ts`. (3) **webhook-inbox-drainer** (added 2026-11-27, **ADR-0022**) — drains `webhook_inbox` (Bridge + Stripe webhooks persisted after HMAC verification, before returning `204`) via `FOR UPDATE SKIP LOCKED` with crash-recovery `locked_until` leases, per-`providerItemId` serialization preserving `1010/sca_required`, exponential backoff, and GlitchTip dead-lettering. All schedulers are single-process (no distributed lock at single-container V1; see ADR-0022 pivot conditions for ≥ 2 replicas).
- **Environments:** `dev` (local) + `prod` (Vercel + Dokploy). **No staging at V1 (a)** (single user). Staging branch + preview deploys promoted at (b).
- **Restore drill (NFR-21):** scheduled before (b) flip — Supabase snapshot → fresh staging project → `bun --filter=@pekulo/api db:restore-drill-check` (migration parity + RLS coverage + zero NULL `user_id` + non-empty `auth.users` + Auth password round-trip + oRPC `settings.get` 200). The procedure and the dated result live in `docs/security.md` § Restore-from-snapshot drill.

## Phase 2b — Council Dispatches

> High-stakes decisions arbitrated by 4 specialists each, dispatched in parallel for convergence-resistance (C1–C2 on 2026-05-03; C3 in § A2b below and C4–C6 on 2026-11-27).

### C1 — Design system strategy (Tailwind v4 ↔ Tamagui Core)

**Framing.** PRD T2 demands "no per-app Tailwind/NativeWind divergence from V1.5". `apps/web` is currently Tailwind v4 + shadcn `base-nova` + `@base-ui/react`; the grill locked Tamagui Core (MIT) as the cross-platform substrate; UX spec is built on the existing web stack. Three options weighed: (A) status quo + V1.5 rebuild ; (B) migrate web to Tamagui _now_ ; (C) Tamagui primitives + Tailwind adapter shim.

**Specialist verdicts:**

| Specialist        | Pick | One-line rationale                                                                    |
| ----------------- | ---- | ------------------------------------------------------------------------------------- |
| Winston (Systems) | A    | Ship V1 on known tech ; retrofit cleanly at V1.5 once mobile reveals real constraints |
| Lena (Pragmatic)  | A    | Shipping > purity ; Tamagui in 2026 is solid but not zero-risk on RSC + Next 16       |
| Nina (Cost & Ops) | C    | Adapter shields from Tamagui volatility at acceptable maintenance cost                |
| Maya (Edge cases) | A    | C couples two incompatible animation runtimes ; B blocks compass                      |

**Areas of consensus.** B is **not unanimously rejected**; only A-favouring specialists rated it as "blocking V1 features 2-4 weeks = unacceptable". C is rejected by 3 out of 4 as a "graveyard trap" (long-lived adapter that will be ripped out at V1.5 anyway).

**Areas of genuine disagreement.** Nina alone defended C on the basis that the adapter shields V1 from Tamagui ecosystem volatility (RSC bugs, compiler changes). The 3 A-voters agreed the adapter ends up as dead weight at V1.5 when web also needs to migrate.

**Final pick: B — Migrate `apps/web` to Tamagui Core _now_, before V1 feature work resumes.**

**Rationale (user override against 3-1 Council).** Pekulo is in ramp stage (a) personal use — no business pressure on V1 ship date (B1 requires ≥ 60 days in production for Persona #1 before any (b) decision). Paying the design-system unification debt up-front eliminates the collision the Council unanimously flagged as the primary risk of option A: web rewrite + mobile launch landing in the same 2-week window at V1.5. The pattern aligns with prior project commitments — Tamagui Core was locked at the grill (rejecting Pro), DS discipline is recorded in the user's feedback memories (zero card borders, palette strict to monetary deltas). Accepted cost: 2–4 weeks of paused V1 feature work to land `packages/ui` on Tamagui Core before features resume.

**Minority view kept as future-pivot signal.**

- Winston (A) — _if_ the Tamagui migration takes longer than 4 weeks (compiler regressions, RSC integration bugs), pivot back to A and ship V1 on the existing Tailwind stack.
- Nina (C) — _if_ the V1 feature freeze creates business pressure (e.g. external interest forces an early (b) ramp), the C adapter shim is the fastest unblock path even though it's long-term suboptimal.
- Universal pre-flight checks before starting B: confirm `apps/ux-preview/src/App.tsx` ports cleanly to Tamagui; confirm Next 16 RSC plays with Tamagui v2 compiler in a spike; confirm Pekulo's strict palette + animation discipline survives Tamagui's theme system.

**See ADR-0007.**

### C2 — LLM routing topology

**Framing.** FR-31 specifies three transports — Apple FoundationModels (client iOS ≥ 15 Pro), Ollama self-hosted on Dokploy VPS (server-side default), 3rd-party API (Claude Haiku 4.5 or Mistral Small, opt-in only). NFR-12/13 enforce zero PII in prompts and zero 3rd-party calls without opt-in. NFR-26 + FR-36 require a unified per-call audit log surfaced to the user. Three options weighed: (A) server-side router only ; (B) client-aware router with three audit emitters ; (C) hybrid policy with single audit ingestion.

**Specialist verdicts:**

| Specialist        | Pick | One-line rationale                                                               |
| ----------------- | ---- | -------------------------------------------------------------------------------- |
| Winston (Systems) | C    | Single audit ingestion + on-device latency preserved                             |
| Raj (Security)    | A    | Server seul signe l'audit ; iOS attestation untrusted (GDPR Art. 5(1)(f))        |
| Nina (Cost & Ops) | A    | Cascade gracieuse Ollama 502, audit garanti même sur crash client                |
| Maya (Edge cases) | C    | Tolérance flakes réseau, server-side cloud-arbitration, on-device fallback clean |

**Areas of consensus.** B is unanimously rejected — three independent audit emitters guarantee schema drift, NFR-26 broken, opt-in unverifiable.

**Areas of genuine disagreement.** A vs C split 2-2 on the binding constraint:

- A wins on **audit integrity / compliance** (server is single source of truth; client cannot forge "FoundationModels" to hide a 3rd-party call).
- C wins on **on-device latency** (NFR-5 budgets 600 ms p95 for FoundationModels; synchronous attest round-trip eats 50–100 ms = 10–15 % of budget).

**Synthesis.** A and C are nearly identical in compute behaviour — in both, iOS calls FoundationModels locally and the server arbitrates Ollama-vs-3rd-party for cloud-eligible prompts. The real distinction is whether the iOS attestation POST is **synchronous** (gates the UI on network) or **async fire-and-forget** (UI shows the result immediately, audit syncs in background).

**Final pick: A\* — Server-side audit authority with async client-side attestation.**

- Server is the _authority_ for `llm_call_log`. Every cloud-eligible request (Ollama or 3rd-party) is server-initiated and server-logged with a single `intent → outcome` row pair.
- Client iOS calls FoundationModels locally and **renders the suggestion immediately** in the UI ; the attestation POST to `/api/llm/attest` is async fire-and-forget with a durably-persisted retry queue (IndexedDB) flushed on reconnect.
- Server records an _intent_ row (`requested_at`, `route_requested`) before any call ; the _outcome_ row (`completed_at`, `route_actual`, `latency_ms`, `outcome`) is appended after the call (server-initiated) or after attestation receipt (client-initiated FoundationModels). Mismatch between intent and outcome routes is flagged for forensic review (Raj's worry addressed).
- **Opt-in for 3rd-party API is checked server-side before _every_ cloud-eligible call** — never trusted from the client. DR-7 architecturally locked.
- Server returns the _actual_ route in the response payload ; the client's "iOS / Ollama / Cloud" badge mirrors the server's truth, not the client's intention (Maya's badge-truth concern addressed).
- For iOS-initiated FoundationModels calls (no server arbitration possible since the model lives on-device), the server still owns the audit log via the attestation endpoint ; the model's output is shown immediately so latency budget is preserved (Winston's concern addressed).

**Minority view kept as future-pivot signal.**

- Pure A (synchronous attest) — _if_ the async retry queue ever loses entries beyond audit tolerance (≥ 1 % drop rate), pivot to synchronous attest and accept the latency hit.
- C (server-arbitrated cloud + client-decided on-device) — equivalent in substance to A* ; if architectural diagrams later need a clearer "where does the routing decision live?" answer, label this design as C-with-async-attest. Functional behaviour is identical to A*.

**See ADR-0008.**

### C3 — Application-level data protection model (2026-11-27)

See **§ Amendment 2026-11-27 → A2b — Council C3** below (**ADR-0019**, amended with Step 1 Lot A IBAN blind index / `ADVISORY_ENCRYPTION_KEY` / decrypted advisory export and explicit repository-boundary `UserCryptoService` instead of blanket Prisma `$extends`, paired with **ADR-0020** for the TypeScript-only runtime rule).

### C4 — Web billing (Stripe) & mobile store IAP strategy (2026-11-27)

**Framing.** Epic 14 targets 50 paying web clients (€49/yr Founder 100 spots guaranteed while active; €69/yr or €7.99/mo Plus) with French 3-click cancellation and 14-day withdrawal law, while mobile stores are frozen until Epic 15. Three options weighed: (A) Web Stripe Checkout/Portal + unified entitlement table in `apps/api`, then RevenueCat IAP in Epic 15 ; (B) Web Stripe + permanent Reader/Companion mobile app with no IAP ; (C) Web Stripe + Apple/Google EEA DMA external purchase links.

**Specialist verdicts:**

| Specialist        | Pick | One-line rationale                                                                                                |
| ----------------- | ---- | ----------------------------------------------------------------------------------------------------------------- |
| Winston (Systems) | A    | €0 fixed Stripe in E14, provider-agnostic entitlement table, compliant RevenueCat path in E15                     |
| Raj (Security)    | A    | Zero PCI scope via Stripe SAQ A, clean French 3-click cancel, avoids Apple 3.1.1 rejection and DMA reporting trap |
| Nina (Cost & Ops) | A\*  | Captures 98 % web margin; keeping Web Stripe off RevenueCat MTR preserves €0 tier up to ~435 mobile subs          |
| Maya (Edge cases) | A\*  | Multi-grant `subscription_grants` table prevents cross-provider clobbering, 100-spot races, and 3DS downgrades    |

**Areas of consensus.** Unanimous 4–0 on Option A\*; unanimous rejection of B (Apple 3.1.3(a) Reader does not cover finance SaaS utilities) and C (12–15 % combined EEA fees + reporting APIs + EU OSS VAT + conversion drop).

**Areas of genuine disagreement.** None on core choice; refinements merged into A\* (multi-grant table, dedicated ≤ 3-click cancel flow, pause-not-revoke Bridge on downgrade, Step 1 Stripe cancel inside FR-50's 60 s budget, Epic 12 advisory permanently excluded from paid tiers).

**Final pick: A\* — Web-first Stripe Checkout/Portal over multi-grant `subscription_grants` (Epic 14), then mobile-only RevenueCat IAP bypassing web MTR (Epic 15).**

**Minority view kept as future-pivot signal.** None (4–0 unanimous). Pivot triggers: if Bridge unit cost > €2.50/user/mo erodes IAP margin, uplift mobile pricing or adopt un-paywalled companion posture; if RevenueCat pricing/privacy drifts, swap directly to StoreKit 2 + Play Developer API webhooks feeding the same `subscription_grants` table.

**See ADR-0021.**

### C5 — Bridge webhook durability & API security perimeter (2026-11-27)

**Framing.** `apps/api` currently ACKs Bridge webhooks `204` before DB write (dropping events on crash/deploy, with unsigned `t=` replay and dropped `1010/sca_required` coalescing), lacks CORS and global rate limiting in `app.ts`, logs raw `userId` (NFR-25), and runs stateless 1h JWTs (while mobile signs out immediately on any 401). Three options weighed: (A) Postgres `webhook_inbox` + Elysia CORS/rate-limit + short-TTL JWT & `tokens_revoked_before` cache ; (B) Redis/BullMQ + Caddy perimeter + per-request Supabase `getUser()` ; (C) synchronous webhook processing + Caddy CORS + stateless 5-min JWT.

**Specialist verdicts:**

| Specialist        | Pick | One-line rationale                                                                                                    |
| ----------------- | ---- | --------------------------------------------------------------------------------------------------------------------- |
| Winston (Systems) | A    | Reuses Postgres + Bun scheduler at €0 infra, avoiding Redis ops and Bridge's proven timeout failure mode              |
| Raj (Security)    | A\*  | Inbox dedup closes unsigned `t=` replay; direct-DB revocation bypass protects `/v1/export` and `deleteAccount`        |
| Nina (Cost & Ops) | A    | €0 infra; avoids guaranteed Supabase GoTrue 429 global outage from per-request `getUser()` over one Dokploy egress IP |
| Maya (Edge cases) | A\*  | Fixes dropped `1010/sca_required`, Vercel NAT IP collisions, `iat` clock skew, and mobile's instant-signout-on-401    |

**Areas of consensus.** Unanimous 4–0 on Option A\*; unanimous rejection of B (Redis VPS bloat + GoTrue 429/latency SPOF) and C (re-introduces Bridge timeout storms and leaves 5-min revocation exposure).

**Areas of genuine disagreement.** None on core choice; Raj and Maya contributed binding A\* invariants (payload-identity dedup, `FOR UPDATE SKIP LOCKED` + per-item serialization, `requireUserContext` per-`userId` rate-limit across all 3 auth entry points, strict `<` whole-second `iat`, and mandatory mobile 401 refresh-retry shipped **before** lowering JWT TTL).

**Final pick: A\* — Reusable Postgres `webhook_inbox` (Bridge + Stripe) + Elysia perimeter (`@elysiajs/cors`, `requireUserContext` per-`userId` rate-limit, hashed logs) + short-TTL JWT & write-through `tokens_revoked_before` after mobile 401 fix.**

**Minority view kept as future-pivot signal.** None (4–0 unanimous). Pivot triggers: horizontal scaling to ≥ 2 `apps/api` replicas or > 50 webhooks/sec forces moving rate-limiting, revocation cache, and queue workers to shared Redis/Valkey (still never per-request `getUser()`); NTP clock skew > 3 s forces `session_id` denylisting.

**See ADR-0022.**

### C6 — Real-euros projection engine & shared `@pekulo/finance` package (2026-11-27)

**Framing.** `projection-curve.ts` computes single-rate nominal compounding rejecting negative rates, overstating 20–30y purchasing power by 45–100 % for French FIRE users. Three options weighed: (A) exact Fisher real-rate deflation + net-of-fees + 3 deterministic scenarios (`r_net ± spread`) defaulting to `'real'` ; (B) 10,000-path server-side Monte Carlo in Bun ; (C) nominal-only math with static inflation footnote.

**Specialist verdicts:**

| Specialist        | Pick | One-line rationale                                                                                               |
| ----------------- | ---- | ---------------------------------------------------------------------------------------------------------------- |
| Winston (Systems) | A\*  | < 0.05 ms deterministic math extracted into `@pekulo/finance` keeps API/calculator/mobile in lock-step           |
| Raj (Security)    | A    | Transparent user-editable assumptions stay inside AMF safe harbor and eliminate public-calculator event-loop DoS |
| Nina (Cost & Ops) | A\*  | Client-side public calculator (`14-7`) runs at €0 API compute; reserves Monte Carlo as future Pro upsell         |
| Maya (Edge cases) | A\*  | Effective monthly compounding, `expm1`/`log1p`, negative-rate support, `P < 0` band guard, real-basis gap parity |

**Areas of consensus.** Unanimous 4–0 on Option A\*; unanimous rejection of B (70–95 ms Bun event-loop blocking = trivial CPU DoS on unauthenticated calculator `14-7` + AMF volatility modeling exposure) and C (destroys FIRE ICP credibility).

**Areas of genuine disagreement.** None on core choice; Winston, Nina, and Maya converged on extracting a zero-dep `@pekulo/finance` package and locking effective monthly compounding `(1 + r)^(1/12) - 1`, exact `FV_real === FV_nom / (1 + inf)^k` parity, real-basis `objectif`/`gapEurPerMonth` comparison, and `P < 0` band-inversion protection.

**Final pick: A\* — Exact Fisher real-rate + net-of-fees + 3 deterministic scenarios in zero-dep `@pekulo/finance` package, defaulting to `'real'` euros with AMF non-advice disclaimers.**

**Minority view kept as future-pivot signal.** None (4–0 unanimous). Pivot trigger: validated post-50-client demand for retirement drawdown / sequence-of-returns probabilities adds Monte Carlo strictly as an opt-in **client-side Web Worker** (never on `apps/api`'s event loop).

**See ADR-0023.**

## Phase 3 — Implementation Patterns

> Conventions binding for every story implemented by `cadenz-dev` and audited by `cadenz-review`. Brownfield rules carried verbatim where they exist ; new rules introduced for Phase 2 + 2b decisions (Tamagui migration, Zustand, oxlint, OTel, audit trails).

### Naming Conventions

> Generic case rules (kebab-case files, PascalCase components, camelCase identifiers, SCREAMING_SNAKE_CASE constants, etc.) are enforced by `oxlint` (`unicorn/filename-case`, `new-cap`, …) — not duplicated here. This section captures only project-specific conventions oxlint cannot enforce.

**File patterns:**

| Type                         | Convention                                                                                             | Example                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Next.js private folders      | `_kebab-case`                                                                                          | `_components/`, `_hooks/`, `_actions/`, `_skeletons/`                                                                                                        |
| Server Action files          | `<feature>-actions.ts` (plural, **single `'use server'` file per feature**, multiple verbs co-located) | `compose-actions.ts` (createDraft, sendDraft, deleteDraft), `auth-actions.ts` (logout, refreshSession), `compass-actions.ts` (updateCompass, archiveCompass) |
| Zod schemas                  | `camelCase` + `Schema` suffix                                                                          | `loginSchema`, `createCompassSchema`, `attestLlmCallSchema`                                                                                                  |
| Prisma model files           | `<module>.prisma` in `apps/api/prisma/schema/`                                                         | `compass.prisma`, `holdings.prisma`, `enums.prisma`, `_base.prisma`                                                                                          |
| Prisma migration directories | `<timestamp>_<verb_noun>/` (Prisma-generated)                                                          | `20260601120000_create_milestones/`                                                                                                                          |
| Test files                   | `<source>.test.ts` (unit) ; `<source>.a11y.test.tsx` (axe) ; `<journey>.spec.ts` (E2E)                 | `derive-compass.test.ts`, `pekulo-donut.a11y.test.tsx`, `j2-daily-check.spec.ts`                                                                             |

**Hook conventions** (binding ; lint-enforced via `@pekulo/oxlint-config`):

| Tier              | Convention               | Example                                                                                  |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| Query (read)      | `use<Feature><Resource>` | `useDashboardCompass`, `usePortfolioHoldings`, `useTransactionsPending`                  |
| Mutation (write)  | `use<Verb><Resource>`    | `useUpdateCompass`, `useRecordValuation`, `useConfirmCategorisation`, `useDeleteAccount` |
| Form orchestrator | `use<Feature>Form`       | `useEditCompassForm`, `useAddMilestoneForm`, `useImportTransactionsCsvForm`              |

Form orchestrators wrap TanStack Form's `useForm` together with the corresponding mutation hook. They expose `{ form, send, isSubmitting, … }`. Components consume only the orchestrator — never `useForm` directly, never the mutation hook directly when both are needed in the same form.

**Local vs Global tier** (applies to hooks, components, actions):

| Family         | Local (route-scoped)                                     | Global (cross-route)                                          |
| -------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| Hooks          | `apps/web/src/app/<route>/_hooks/`                       | `apps/web/src/lib/hooks/`                                     |
| Components     | `apps/web/src/app/<route>/_components/`                  | `apps/web/src/components/` (top-level, **NOT** inside `lib/`) |
| Server Actions | `apps/web/src/app/<route>/_actions/<feature>-actions.ts` | `apps/web/src/lib/actions/<feature>-actions.ts`               |

**Boundary rule — Components ↔ Actions** (hard; client components only): a (client) component never imports a Server Action directly. It calls a custom hook (local or global) that encapsulates the action plus its UX orchestration (optimistic state, success/error toast, query invalidation, navigation, retry policy). RSCs that call a server function directly are not bound by this (server-to-server). See ADR-0010.

> **Exception — Supabase Auth actions (story 8-1).** The `(auth)` client components (`auth-form.tsx`, `recover-form.tsx`) and the dashboard client `sign-out-button.tsx` import `(auth)/_actions/auth-actions.ts` **directly**, without an intervening hook. Those actions wrap Supabase Auth SDK calls (`signInWithPassword`/`signUp`/`signOut`/`resetPasswordForEmail`/`updateUser`) — the one documented direct-Supabase path (see Authentication & Security, "apps/web direct queries are limited to Supabase Auth API only") — **not** oRPC data reads, so there is no React Query cache for a hook to orchestrate and the hook layer would add ceremony with no invalidation value. This is an accepted, deliberate exception. (The layering exception is distinct from the direct-Supabase-query exception: the latter governs _which queries_ the web tier may issue, not the import boundary.)
>
> **Enforcement gap (tracked — follow-up, not 8-1).** `no-server-action-in-component` does **not** currently catch this class: its filename anchoring (`apps/web/src/…`) does not match the cwd-relative paths `oxlint src` feeds it from `apps/web`, so the rule is inert; and it has no `'use client'` gate, so naively fixing the anchoring false-positives on legitimate RSC server-to-server calls (e.g. `bank/callback/page.tsx`). Hardening it (cwd-relative anchoring + `'use client'` gate + a per-feature allowlist for the auth exception) is a dedicated lint-infra task, deliberately out of scope for this auth story.

**Pekulo DS components** (`@pekulo/ui`): `PascalCase` with `Pekulo` prefix on top-level domain primitives (`PekuloDonut`, `PekuloHero`, `PekuloSection`, `PekuloKpiTile`, `PekuloMilestoneRow`). Sub-parts unprefixed (`Donut.Track`, `Donut.Sweep`).

**Domain TS types** (in `@pekulo/types` or apps): `PascalCase` (`Account`, `Holding`, `MonthlyRecord`, `CompassSnapshot`, `LlmCallLog`). Prefixed-ID strings typed as branded primitives (`type AccountId = string & { __brand: 'AccountId' }`).

**Domain literals** (in `@pekulo/types` or apps): `as const` arrays + inferred unions (`ACCOUNT_TYPES`, `HOLDING_KINDS`, `LLM_ROUTES = ['foundation_models', 'ollama', 'third_party'] as const`).

**Prisma model names**: `PascalCase` singular (`Account`, `Holding`, `HoldingLot`, `CompassHistory`, `RealEstateValuation`, `LlmCallLog`). Brownfield tables retained via `@@map("kpis")` ; new tables follow `plural_snake_case` (`milestones`, `real_estate`, `real_estate_valuations`).

**Prisma model columns**: `camelCase` in TS (`userId`, `valuedOn`, `routeRequested`, `routeActual`, `latencyMs`) mapped to `snake_case` in DB via `@map("user_id")` (default Prisma convention).

**Prefixed IDs** (Trafi pattern, ADR-0012): `{prefix}_{base62_21chars}` ; central config at `apps/api/src/database/id-prefixes.config.ts`. Prefixes registered for every model that has a sovereign `id` column (see Phase 2 — Data Layer table).

**oRPC routes**: kebab-case ; resource-oriented ; plural on resources ; verb in contract method, never in URL ; non-CRUD = explicit kebab verb at end (`/llm/attest`, `/transactions/import-csv`, `/sessions/revoke-all`). Versioning: `/rpc/v1/...` from day 1 ; sub-trees bumpable independently.

**Mount layout for Elysia** (apps/api):

```
/rpc/v1/auth        /rpc/v1/compass        /rpc/v1/milestones
/rpc/v1/accounts    /rpc/v1/holdings       /rpc/v1/realestate
/rpc/v1/transactions  /rpc/v1/monthly      /rpc/v1/dashboard
/rpc/v1/settings    /rpc/v1/hypothesis     /rpc/v1/llm
/health   /ready                           (Elysia-native, public)
/internal/llm/attest                       (Elysia-native private listener, JWT-verified)
```

**Zustand stores**: `apps/web/src/lib/stores/<feature>-store.ts` exporting a hook named `use<Feature>Store` (`useThemeStore`, `useTransactionFiltersStore`).

**Branches**: `<type>/<short-slug>` where `type ∈ {feat, fix, chore, docs, refactor, test, perf, ci, security, ds, llm, story}`. Story branches follow Cadenz `story/<epic-key>-<story-key>`.

### Code Structure

**Monorepo layout** (full tree in Phase 4 ; here, the boundary contract):

```
pekulo/
├── apps/
│   ├── web/                         ← Next.js 16 PWA (consumer)
│   │   ├── src/
│   │   │   ├── app/                 ← routes ; route groups (auth) (cap)
│   │   │   │   └── <route>/
│   │   │   │       ├── _components/    ← LOCAL components (route-scoped)
│   │   │   │       ├── _hooks/         ← LOCAL hooks
│   │   │   │       ├── _actions/       ← LOCAL server actions (<feature>-actions.ts)
│   │   │   │       └── _skeletons/     ← LOCAL loading skeletons
│   │   │   ├── components/          ← GLOBAL components (cross-route)
│   │   │   ├── lib/
│   │   │   │   ├── hooks/           ← GLOBAL hooks (cross-route)
│   │   │   │   ├── actions/         ← GLOBAL server actions (<feature>-actions.ts)
│   │   │   │   ├── stores/          ← Zustand stores (<feature>-store.ts)
│   │   │   │   ├── supabase/        ← {server,client}.ts SSR + browser Auth clients
│   │   │   │   ├── orpc/            ← oRPC client init + per-module typed clients
│   │   │   │   ├── zapaction/       ← context + tag registry
│   │   │   │   └── otel/            ← {tracer,logger,meter}.ts SDK init
│   │   │   ├── proxy.ts             ← middleware (auth gate)
│   │   │   └── (public/sw.js)       ← Service Worker (PWA app shell — ADR-0018)
│   │   └── e2e/                     ← Playwright specs (j1-…spec.ts)
│   │
│   ├── api/                         ← Bun + Elysia HTTP service
│   │   └── src/
│   │       ├── main.ts                              (entry, top-level await)
│   │       ├── app.ts                               (Elysia + module mounts)
│   │       ├── bootstrap/
│   │       │   ├── runtime-dependencies.ts          (composition root)
│   │       │   ├── lifecycle.ts                     (startup/shutdown hooks)
│   │       │   └── readiness.ts                     (deps health probes)
│   │       ├── modules/                             (DOMAIN: factory + handler + service + repo)
│   │       │   ├── auth/      compass/   milestones/
│   │       │   ├── accounts/  holdings/  realestate/
│   │       │   ├── transactions/  monthly/  dashboard/
│   │       │   ├── settings/  hypothesis/  llm/
│   │       │   └── health/                          (Elysia-native /health, /ready)
│   │       ├── platform/                            (CROSS-CUTTING infra)
│   │       │   ├── http/                            (request-id, error-mapper, cors, bearer, rate-limit)
│   │       │   ├── logging/                         (OTel logger wrapper)
│   │       │   ├── audit/                           (audit-row helpers, no PII)
│   │       │   ├── security/                        (jwt verifier, requireUserContext helper)
│   │       │   └── observability/                   (OTel SDK init for Bun)
│   │       ├── database/
│   │       │   ├── prisma.service.ts                (Prisma client + extensions)
│   │       │   ├── prefixed-ids.extension.ts        (Trafi pattern, ADR-0012)
│   │       │   ├── id-prefixes.config.ts
│   │       │   └── index.ts
│   │       ├── config/
│   │       │   ├── runtime-config.ts
│   │       │   └── env.ts                           (Zod env validation, @pekulo/validators)
│   │       ├── prisma/
│   │       │   ├── schema/                          (multi-file schema folder)
│   │       │   │   ├── _base.prisma   enums.prisma
│   │       │   │   ├── accounts.prisma  holdings.prisma  transactions.prisma
│   │       │   │   ├── compass.prisma   realestate.prisma   llm.prisma
│   │       │   │   └── monthly.prisma   hypothesis.prisma   dashboard.prisma
│   │       │   └── migrations/                      (Prisma-generated, ADR-0014)
│   │       ├── common/                              (PURE, no I/O)
│   │       │   ├── errors/                          (PekuloError base + factories)
│   │       │   ├── time/                            (Clock abstraction + FakeClock)
│   │       │   ├── security-primitives/             (constant-time compare, masking)
│   │       │   └── ids/                             (random base62 helpers)
│   │       └── test/                                (cross-module ONLY)
│   │           ├── flows/                           (whole-module wired flows)
│   │           ├── fakes/                           (in-memory fakes shared across modules)
│   │           ├── fixtures/                        (shared test data)
│   │           └── helpers/
│   │
│   ├── prices/                      ← FastAPI Python (brownfield, unchanged)
│   └── mobile/                      ← Expo + expo-router (V1.5)
│
└── packages/                       ← R11 — folder-by-domain inside each src/ (see L770)
    ├── zod/                         ← @pekulo/zod (re-export + helpers — SSOT R1)
    ├── types/                       ← @pekulo/types (UserId, CompassSnapshot, …)
    ├── validators/                  ← @pekulo/validators (Zod schemas, camelCase + Schema suffix)
    ├── contracts/                   ← @pekulo/contracts (oRPC contracts per module)
    ├── tsconfig/                    ← @pekulo/tsconfig (base + presets)
    ├── oxlint-config/               ← @pekulo/oxlint-config (rules + Pekulo customs)
    └── ui/                          ← @pekulo/ui (Pekulo DS on Tamagui Core)
        └── src/{provider,toast,components,primitives,tokens,themes,animations,config}/
```

**Module shape — self-similar in `apps/api/src/modules/<name>/`:**

```
modules/<name>/
├── <name>.module.ts                ← createXxxModule(deps): factory, returns { router, service }
├── <name>.module.test.ts           ← whole-module wired (handler + service + repo, real test DB + fake platform)
├── <name>.handler.ts               ← oRPC handlers bound to contract from @pekulo/contracts
├── <name>.handler.test.ts          ← handler with fake service
├── <name>.service.ts               ← business logic, throws typed errors
├── <name>.service.test.ts          ← service with fakes for repo + sibling modules
├── <name>.repository.ts            ← Prisma queries, ALWAYS includes where: { userId: ctx.userId }
├── <name>.repository.test.ts       ← repository against test DB
├── <name>.errors.ts                ← typed error classes for the module (factories)
├── <name>.schema.ts                ← Zod schemas for INTERNAL boundaries (not @pekulo/validators)
└── <name>.types.ts                 ← XxxDeps + internal types
```

**Layer separation in `apps/api`:**

- `modules/` — DOMAIN modules (factories returning `{ router, service }`)
- `platform/` — CROSS-CUTTING infra (HTTP, logging, audit, security, OTel)
- `common/` — PURE utilities (no I/O, no logger, no DB, no network)
- `bootstrap/` — COMPOSITION ROOT (`runtime-dependencies.ts` wires everything)

**Import hierarchy R1** (lint-enforced via `@pekulo/oxlint-config`):

```
@pekulo/zod → @pekulo/validators → @pekulo/contracts → apps
                  ↑                                       ↓
              @pekulo/types ← apps
```

`@pekulo/types` is the only bidirectional package (apps import types ; lower packages re-export type-only definitions). All other deps flow strictly downward.

**Loading / Error / Skeleton matrix** (Pekulo routes, mirrors Bonjour pattern):

| Route                             | `loading.tsx` | `error.tsx` | `not-found.tsx` |
| --------------------------------- | ------------- | ----------- | --------------- |
| `/` (landing/redirect)            | ❌            | ❌          | —               |
| `/(auth)/login`                   | ❌            | ❌          | —               |
| `/(auth)/signup`                  | ❌            | ❌          | —               |
| `/(auth)/callback`                | ✅            | ✅          | —               |
| `/(auth)/recover`                 | ✅            | ✅          | —               |
| `/(cap)/dashboard`                | ✅            | ✅          | —               |
| `/(cap)/transactions`             | ✅            | ✅          | —               |
| `/(cap)/transactions/[id]`        | ✅            | ✅          | ✅              |
| `/(cap)/mensuel`                  | ✅            | ✅          | —               |
| `/(cap)/portefeuille`             | ✅            | ✅          | —               |
| `/(cap)/portefeuille/[holdingId]` | ✅            | ✅          | ✅              |
| `/(cap)/immobilier`               | ✅            | ✅          | —               |
| `/(cap)/immobilier/[propertyId]`  | ✅            | ✅          | ✅              |
| `/(cap)/parametres`               | ✅            | ✅          | —               |
| root                              | —             | —           | ✅              |

**Module / layer boundaries (binding):**

- **Hard layering on the web tier**: Component → Custom Hook → Server Action (`<feature>-actions.ts`, `'use server'`) → oRPC client → Elysia handler → service → repository → Prisma. Never skip a tier. Lint-enforced via `no-server-action-in-component`.
- **`'use server'` files are grouped per feature** (not per verb) ; multiple verbs co-located in a single `<feature>-actions.ts` file.
- **No cross-feature action imports**: `compose-actions.ts` MUST NOT import from `auth-actions.ts`. Cross-feature work goes via the global hooks layer or is exposed as a separate oRPC contract method. Lint-enforced via `no-cross-feature-action-import`.
- **Repository layer** — every Prisma query touching a user-scoped table includes `where: { userId: ctx.userId, … }`. Lint-enforced via `no-prisma-query-without-user-id`.
- **`@pekulo/ui` is the sole styling surface** for `apps/web` and `apps/mobile` after the ADR-0007 Tamagui migration completes. `tailwindcss` import outside `@pekulo/ui` is forbidden (oxlint rule `no-tailwind-outside-ui`).
- **Zustand never mirrors server state** — React Query owns server state, Zustand owns client cross-component state, `useState`/`useReducer` own component-local. A value lives in exactly one layer.
- **Audit tables append-only**: `compass_history`, `real_estate_valuations`, `llm_call_log` carry no `UPDATE`/`DELETE` RLS policies ; deletion only via cascade from `auth.users`.

**Import conventions:**

- TypeScript path aliases via `@pekulo/tsconfig` presets at workspace boundaries (`@pekulo/ui`, `@pekulo/types`, `@pekulo/contracts`, `@pekulo/validators`, `@pekulo/zod`). No deep relatives beyond `../../`.
- Import order: `import "server-only"` (when applicable) → external → `@pekulo/*` → internal → type-only.
- Public API of `packages/*` exported via `src/index.ts` only.

**Test file locations & naming:**

- Unit: `<source>.ts` + `<source>.test.ts` co-located.
- Module-level (`apps/api`): `<name>.module.test.ts`, `<name>.handler.test.ts`, `<name>.service.test.ts`, `<name>.repository.test.ts` per Trafi shape.
- Integration (`apps/web`): `apps/web/src/lib/__tests__/integration/<feature>.test.ts`.
- A11y: `<component>.a11y.test.tsx` co-located in `@pekulo/ui`.
- E2E: `apps/web/e2e/<journey>.spec.ts` ; one spec file per PRD User Journey (J1–J9).
- Lighthouse budget: `apps/web/lighthouserc.json`.
- Cross-module flows: `apps/api/src/test/flows/<flow>.test.ts` (whole-API wired against real test DB).

### Communication Patterns

**Error format (uniform end-to-end):**

- **`apps/api` services** throw typed domain errors extending a base class:
  ```ts
  class PekuloError extends Error {
    code: string;
    cause?: unknown;
  }
  ```
  Concrete subclasses per module (factories in `<name>.errors.ts`): `CompassError`, `MilestoneError`, `HoldingsError`, `RealEstateError`, `TransactionsError`, `LlmRoutingError`, `LlmOptInError`, `PriceProviderError`, `RlsViolationError`, `MigrationError`, `UnauthorizedError`.
- **Elysia error mapper** (`platform/http/error-mapper.ts`) converts thrown errors to oRPC error responses with stable `{ code, message, requestId? }`. 4xx errors carry `code + message` ; 5xx errors carry `code + requestId` (the OTel `trace_id`, for forensic cross-reference).
- **oRPC client on `apps/web`** receives typed errors decoded from the contract.
- **Server action wrappers** (`<feature>-actions.ts`) re-throw to zapaction unchanged ; React Query consumers see typed errors.
- **Custom hooks** translate typed errors to UX (toast / error boundary / form field error).
- **Repository layer** wraps Prisma errors via `prisma-error-mapper.ts` → `RlsViolationError` on `P2025` if the row didn't match the userId guard, etc.
- **`<ErrorBoundary>`** + toast component live in `@pekulo/ui` ; consumed in route groups.

**Logging format & levels:**

- OTel SDK in each runtime ; structured attributes per event ; vendor-neutral (ADR-0005).
- Levels: `debug` (dev only), `info`, `warn`, `error`.
- **Mandatory attributes on every server-side log**: `trace_id`, `span_id`, `user_id_hash`, `route` (or `module.method` for oRPC handlers).
- **Forbidden in any log**: raw `userId`, `email`, `account_number`, `prompt_content`, JWT, secret. Lint grep guard in CI.
- Email masking helper: `maskEmail("f***@bonjour.email")` — used wherever a user-identifier surface is shown (admin tooling, error pages with email-of-record).
- Client-side: only `warn` and `error` emitted to OTel (volume control). `debug` and `info` stay in browser DevTools.
- **Prisma queries** logged via `@opentelemetry/instrumentation-prisma` — query SQL captured at `debug` level only (PII scrubbing disabled in dev, enabled in prod).

**Event / message patterns:**

- **LLM call** (ADR-0008): `intent → outcome` row pair in `llm_call_log`. `apps/api`-initiated calls (Ollama, 3rd-party API) emit both rows in the service. iOS-initiated FoundationModels calls emit `intent` + `outcome` together from the `/internal/llm/attest` handler. Single writer = `apps/api/src/modules/llm/llm.service.ts#recordLlmCall`.
- **Compass updates** (FR-2): write to `hypotheses` + insert into `compass_history` within the same Prisma `$transaction`.
- **Real-estate valuation updates** (FR-27): same pattern with `real_estate` + `real_estate_valuations`.
- **Cache invalidation**: React Query keys + zapaction tag registry are the **only** client-side event channels. No custom EventEmitter / pub-sub. New mutation hooks declare their invalidation tags at hook definition (matches PR template).
- **Spans**: every Elysia handler binds `span = tracer.startSpan('module.<name>.<method>')` ; every server action emits `span = tracer.startSpan('action.<feature>.<verb>')` ; nested operations inherit parent context automatically via OTel context propagation.
- **Service Worker → main thread**: `postMessage` with versioned payloads `{ type, version, …data }` ; consumers ignore unknown versions (forward compat).
- **Bearer token propagation**: `apps/web` server actions extract the Supabase session JWT from cookies, forward as `Authorization: Bearer <jwt>` on every oRPC call to `apps/api`. The `apps/api` `requireUserContext()` helper verifies via `SUPABASE_JWT_SECRET`.

### Process Rules

**Branch naming:** `<type>/<short-slug>` per Naming Conventions.

**Commit messages:** Conventional Commits — `<type>(<scope>): <subject>`. `scope` = feature folder name (`compass`, `realestate`, `llm`, `ds`, `api`, `web`). 72-char hard limit on subject. Co-author footer when Claude-assisted.

**PR requirements (every PR, every author including Persona #1):**

- All CI checks green: `lint` (oxlint with `@pekulo/oxlint-config`), `format-check` (oxfmt --check), `typecheck` (per app + per package), `test:unit` (vitest for web/packages, **bun test** for `apps/api`), `test:e2e:smoke` (playwright), `rls-audit`, `prisma:check`, `lighthouse-ci` (when `apps/web` changes), `axe-a11y` (when `@pekulo/ui` changes).
- Linked story file referenced in PR body (`story/<epic-key>/<story-key>.md`).
- Squash-merge to `main` ; merge commit message = PR title.
- Self-review via `cadenz-review` acceptable at V1 (a) ; external reviewer required at (b) ramp.

**Test coverage rules:**

- **`apps/api/src/modules/<name>/<name>.service.ts`** + pure helpers: 100 % branch coverage.
- **`<name>.repository.ts`**: at least 1 happy-path + 1 RLS-isolation test (call from another `userId` returns empty/404).
- **`<name>.handler.ts`**: at least 1 happy + 1 `UnauthorizedError` test.
- **`<name>.module.test.ts`**: whole-module wired against a real test DB (Postgres in Docker) + fake platform deps.
- **`apps/web/src/lib/hooks/<feature>-hooks.ts`** mutation orchestrators: 1 happy + 1 error-translation test (renders the right toast for each error code).
- **`@pekulo/ui` components**: 1 visual snapshot + 1 vitest-axe a11y spec per public component.
- **E2E**: every PRD User Journey (J1–J9) has at least 1 Playwright spec before V1 (a) ships.

**Pre-commit (lefthook):**

- `oxlint --fix --staged` (with `@pekulo/oxlint-config`)
- `oxfmt --staged`
- `gitleaks detect --staged --no-banner`
- `prisma format` if a `*.prisma` file is staged

**Schema migration discipline (Prisma — ADR-0014):**

- Every schema-touching PR includes a Prisma migration generated by `prisma migrate dev --name <verb_noun>` (forward-only).
- Manual edits to the baseline collapse migration are forbidden after merge.
- Every new user-scoped table includes 4 RLS policies appended manually to the migration SQL (Prisma does not introspect policies). Audit tables (`compass_history`, `real_estate_valuations`, `llm_call_log`) include only INSERT + SELECT policies (append-only enforcement).
- The `rls-migration-audit` CI gate statically verifies every new public user-data table ships its RLS DDL (every PR) ; the DB-backed `rls-audit` probe re-asserts exact policy coverage locally / post-deploy ; build fails otherwise (NFR-8).
- The `prisma:check` job runs `prisma format --check`, `prisma validate`, and `prisma migrate diff --exit-code` against the deployed schema.

**Prefixed-IDs discipline:**

- Every new model registered in `apps/api/src/database/id-prefixes.config.ts` BEFORE the first migration.
- Prefix collision check : the `id-prefixes.config.test.ts` asserts every prefix is unique.
- Wire-format docs reference `{prefix}_{base62}` everywhere a userId is shown ; OTel logs use `userId` (Supabase UUID) for `user_id_hash` derivation, but domain-row IDs in logs/audit MUST carry their prefix.

**Tamagui migration discipline (in force until ADR-0007 epic completes):**

- No new Tailwind utility classes in `apps/web/src/app/**` ; all new UI lives in `@pekulo/ui`.
- Migration tracked as a sequence of stories under epic `ds-tamagui-migration` (sequenced by cadenz-story).
- Each migration story includes a visual-snapshot diff vs. proto reference (`docs/ux-preview/`) ; deviations require explicit ADR amendment.
- Pre-flight spikes (Tamagui ↔ Next 16 RSC ; proto port ; WCAG contrast) MUST land before any feature story resumes.

**State-management boundary rule (Zustand vs RQ vs local):**

- A value lives in exactly one layer. Mirroring is a review fail.
- New Zustand store PR includes a one-line justification for _why_ the value is not in RQ (server) or `useState` (local).

**Hooks-orchestration boundary (ADR-0010, lint-enforced):**

- Components NEVER import a `<feature>-actions.ts` file directly. Lint rule `no-server-action-in-component` blocks the import.
- Components NEVER import TanStack Form's `useForm` directly when a mutation is in scope ; they consume `use<Feature>Form` orchestrators.
- New mutation flows ship hook + action together (single PR) ; reviewer checks orchestrator covers optimistic state, toast, invalidation tags, navigation.

**Cross-feature isolation (lint-enforced):**

- A `<feature>-actions.ts` file MUST NOT import from another `<feature>-actions.ts`. Lint rule `no-cross-feature-action-import` blocks the import. Cross-feature work goes through global hooks layer or a separate oRPC contract method.

**Repository userId-guard (lint-enforced):**

- Every Prisma query inside `apps/api/src/modules/**/*.repository.ts` that touches a user-scoped model includes `where: { userId: ctx.userId, … }`. Lint rule `no-prisma-query-without-user-id` blocks omissions. Edge cases (global lookup tables) handled via explicit-allow comments.

**Server-action file grouping:**

- One `<feature>-actions.ts` file per feature ; multiple verbs co-located. Single `'use server'` directive at the top.
- `compose-actions.ts` carries `createDraft`, `sendDraft`, `deleteDraft`, `undoSend` together. `compass-actions.ts` carries `updateCompass`, `archiveCompass`, etc.
- Splitting one verb to its own file is a review fail (cohesion broken).

**Secret discipline:**

- Pre-commit `gitleaks` blocks accidental commits (no exceptions).
- All `NEXT_PUBLIC_*` vars are anon / surface keys only.
- `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET` live ONLY in Dokploy env ; physically absent from `apps/web` env files.
- `DATABASE_URL` (Prisma direct connection) lives ONLY in Dokploy env.
- `PRICES_SERVICE_TOKEN` rotated at the (b) flip ; rotation procedure documented in `docs/security.md`.

**LLM call discipline:**

- Server-side opt-in check before _every_ cloud-eligible call (DR-7) — `apps/api/src/modules/llm/llm.service.ts` calls `requireOptIn(ctx.userId)` before any 3rd-party API hit.
- Prompt builder helper enforces the 2 kb cap + zero-PII allowlist (`{label, amount, currency, date, optional merchant}`) — NFR-12. Prompt construction outside the helper is forbidden (lint rule + code review).
- Every `llm_call_log` insert goes through `recordLlmCall(intent | outcome)` ; direct Prisma `llmCallLog.create` calls forbidden outside the LLM service.

**Observability discipline:**

- Every new Elysia handler emits a span named `module.<name>.<method>` (matches the oRPC route).
- Every new server action emits a span named `action.<feature>.<verb>`.
- Logging the `prompt_content`, raw `user_id`, `email`, `account_number`, JWT, or any secret is forbidden ; CI grep guards the rule (fails the build on match).

### Audit-derived conventions (2026-05-20 — PR #86)

These rules were ratified during the archi-deadcode audit pass after multiple sub-agents kept reaching for the wrong primitive (raw TanStack, direct `zod` imports, pre-exported clients without an api route). They were always implicit ; codifying them here means the next agent who reads this file before touching code can't miss them.

**R1 — `@pekulo/zod` is the sole zod entry point (amends ADR-0011).**

- No file under `packages/*` or `apps/*` is allowed to `import { z } from "zod"` (or any zod export) directly. Every consumer goes through `@pekulo/zod`.
- `@pekulo/zod` re-exports zod and (incrementally) ships the Pekulo helpers (Money, EuroAmount, IsoDate, Percent, tabularNum). Consumers won't need a second migration when the helpers land.
- The direct `zod` dependency MUST NOT appear in `apps/web/package.json`, `apps/api/package.json`, or `packages/validators/package.json`. Each declares `@pekulo/zod: workspace:*` instead.
- Future enforcement: a custom oxlint rule (`pekulo/no-direct-zod-import`) tracks this — pre-rule, knip flags violations.

**R2 — `@pekulo/types` and `@pekulo/validators` are correctly layered (re-affirmed).**

- `@pekulo/validators` consumes `@pekulo/zod` and exports Zod schemas + their inferred types. Apps that need a schema (input parsing, action `defineAction({ input })`) consume validators.
- `@pekulo/types` consumes `@pekulo/validators` for inferred types AND adds UI-only types (no schemas). Apps that only need a type for prop typing consume types.
- Apps consume EITHER package depending on what they need. The dependency `@pekulo/types → @pekulo/validators` is intentional, not a back-dep mistake. Reviewers MUST NOT flag it.

**R3 — ZapAction is the only allowed React-Query consumer in `apps/web` hooks.**

- Every hook under `apps/web/src/app/**/_hooks/` MUST consume actions via `useActionQuery` / `useActionMutation` from `@zapaction/query` (or `useAction` from `@zapaction/react` for imperative flows).
- Direct `useQuery` / `useMutation` from `@tanstack/react-query` is **BANNED** in hooks. Reviewers MUST treat this as a hard fail.
- `useQueryClient` from `@tanstack/react-query` is **ONLY** allowed inside `onMutate` / `onError` / `onSettled` of `useActionMutation` for the documented optimistic-update recipe (R9).
- The single legitimate `@tanstack/react-query` import outside a hook is the `QueryClient` + `QueryClientProvider` boot in `apps/web/src/components/providers.tsx`.

**R4 — Tag registry centralises invalidation ; hooks never invalidate manually.**

- Cross-feature invalidation maps live in `apps/web/src/lib/zapaction/keys.ts` via `setTagRegistry({...})`. Each action declares its tags ; the registry resolves tags → query keys.
- Reads MUST pass `readPolicy: "read-only"` to `useActionQuery` ; mutations rely on `invalidateOnSuccess: true` (default) to fire the tag registry.
- Manual `queryClient.invalidateQueries({ queryKey })` in a hook body is a review fail — it bypasses the registry and creates orphan invalidation paths.

**R5 — oRPC client export policy (D2 finding).**

- `apps/web/src/lib/orpc/modules.ts` exports ONLY clients whose router is actually mounted in `apps/api/src/bootstrap/runtime-dependencies.ts#orpcRouter`.
- As of the audit, the api mounts 5 modules: `hypothesis`, `compass`, `milestones`, `accounts`, `holdings`. The exported clients track that exact list.
- Each story that lands a new api module re-adds its client here in the same PR. Pre-exporting a client whose route isn't mounted yet causes runtime 404s and dead exports — review fail.

**R6 — Tag registry forward-pointer policy (D3 finding).**

- `lib/zapaction/keys.ts` registers only keys + tags whose consumer hook AND mounted api route both exist. Forward-pointer registry edges (`monthlyTags.all() → monthlyKeys.list()`) fire no-op invalidations — keep them out until the consuming story lands.
- Module-key constants (e.g. `HOLDINGS_KEY`) stay file-local (`const`, no `export`) unless an external consumer actually needs them.

**R7 — `@pekulo/ui` barrel discipline (H3 finding — amends ADR-0007).**

- `packages/ui/src/provider/` is the single client boundary (mounts `NextThemeProvider` + `TamaguiProvider` + toast viewport). It MUST NOT import from `packages/ui/src/components/`.
- If the provider needs a UI piece (toast, modal root, error boundary mount point), that piece lives in its OWN sibling top-level dir — never under `components/`.
- Current sibling layout: `provider/`, `toast/`, `components/`, `primitives/`, `tokens/`, `themes/`, `animations/`, `config/`. Each module self-contained ; the public `src/index.ts` barrel re-exports each once.
- Rationale: `components/` is a barrel of Pekulo\* domain components. The day one of them legitimately needs the provider, an A↔B barrel cycle closes — pre-empt by keeping the dependency direction one-way.

**R8 — Visibility default is `unexported` ; `export` requires a justification.**

- Types, functions, and consts consumed only inside their defining file MUST NOT be `export`-ed. `export` widens the public API surface and is the wrong default.
- Audit-corrected examples (do not re-introduce as exports): `ReadinessProbe`, `ReadinessReport`, `BoursoramaQuote`, `TwelveDataQuote`, `YahooQuote`, `OrpcErrorBody`, `ORPC_HTTP_STATUS_BY_CODE`, `PlaceholderVariant`, `deriveAvantages`, `deriveDepensesTotales`, `HOLDINGS_KEY`.
- Knip-driven re-scan periodically catches new violations (`bunx knip --reporter symbols` — config kept in agent workflows).

**R9 — Optimistic mutation recipe with ZapAction.**

- The supported optimistic pattern uses `useQueryClient` inside `useActionMutation`:
  - `onMutate(input)`: `await queryClient.cancelQueries({ queryKey })` → snapshot via `queryClient.getQueryData` → optimistic `queryClient.setQueryData(updater)` → return `{ previous }` context.
  - `onError(err, input, ctx)`: surgical restore from `ctx.previous` (per-row rollback, not blanket overwrite, so concurrent mutations don't resurrect each other's deletes).
  - Trust the tag registry for the success path — NO manual `onSettled` invalidate.
- Envelope `{ ok: false, code, message }` returns are DATA, not errors. The tag registry still invalidates on success (the action didn't throw) ; the no-op refetch on a `false-ok` response is an acceptable cost for a single coherent pattern across simple and optimistic mutations.

**R10 — Aggregate-root Prisma layout exception (amends ADR-0012).**

- ADR-0012 ("one `.prisma` file per Elysia domain module") is enforced module-by-module, BUT carves an exception for aggregates that share a root entity.
- Concrete example: `apps/api/prisma/schema/accounts.prisma` declares `Account`, `Holding`, and `HoldingLot` together because `Account` is the aggregate root for the holdings sub-aggregate. There is intentionally no `holdings.prisma` even though `apps/api/src/modules/holdings/` exists.
- New aggregate clusters that share a root MUST be co-located in a single `.prisma` file. Splitting an aggregate across files creates relation-resolution pain (Prisma cross-file `@relation` refs require client codegen flag + extra mental overhead).
- Reviewers MUST NOT flag a missing `<module>.prisma` if the module's tables live in an aggregate-root file under a different name.

**R11 — Folder-by-domain layout for every workspace package.**

Every `packages/<pkg>/src/` follows the same structure:

```
packages/<pkg>/src/
├── index.ts                       (aggregate barrel — re-exports each domain)
├── <domain>/
│   ├── <domain>.<suffix>.ts       (the actual code ; suffix = .schemas / .contract / .types / .tsx / .helpers / etc.)
│   ├── <domain>.<suffix>.test.ts  (tests co-located)
│   ├── __snapshots__/             (vitest snapshots, if any)
│   └── index.ts                   (domain barrel — `export * from "./<domain>.<suffix>"`)
└── <other-domain>/…
```

Concrete suffix conventions per package (match the apps/api `modules/<n>/<n>.{service,repository,routes}.ts` pattern):

- `@pekulo/validators` → `<domain>/<domain>.schemas.ts`
- `@pekulo/contracts` → `<domain>/<domain>.contract.ts`
- `@pekulo/types` → `<domain>/<domain>.types.ts`
- `@pekulo/ui` components → `components/PekuloX/PekuloX.tsx` (+ `PekuloX.a11y.test.tsx`, `PekuloX.snapshot.test.tsx`)

Rules:

- The aggregate `src/index.ts` MUST re-export every domain via `export * from "./<domain>"` (or named re-exports for surface-control, see contracts) — consumers always import from the package root, never from a domain barrel directly across package boundaries.
- Cross-domain imports inside a package use the domain barrel: `from "../accounts"`, not `from "../accounts/accounts.schemas"`. The implementation file inside the folder stays a refactor-private detail.
- Adding a new domain = new folder + new `index.ts` + new `<domain>.<suffix>.ts`. Editing the aggregate barrel is the only top-level edit ; reviewers MUST refuse a "flat file at the package root" addition.
- Test files live in the same folder as the source they cover. Snapshots live in `__snapshots__/` inside the same folder so vitest's relative resolution keeps working.

This was ratified after the audit pass surfaced flat-file growth in three packages (validators, types, contracts) that made cross-domain navigation needlessly costly. Restructured in PR #86 commit dfaa280 (validators + types + contracts) and ec8115e (ui components — 38 components × 4 files).

**Audit lessons baked into agent prompts:**

- Always check the actual branch state before flagging missing files. Realestate models were flagged "CRITICAL missing" by a sub-agent on `main` even though they were in flight on `feature/24-4-1-realestate-domain`. The branch-aware reading is in the audit checklist now.
- Knip false-positives are systemic for: lint-rule machinery (`packages/oxlint-config/src/rules/*.js`), Tamagui runtime resolution (`react-native-web`, `@tamagui/web`), Next.js / Prisma generated artifacts (`@generated/prisma/client`), and module-level config imports (`tsconfig#extends` for `@pekulo/tsconfig`). Verify with grep before deleting flagged deps or files.
- "Delete" is the last-resort move when something looks orphan. Default action is **relocate to the canonical home** — schemas to `@pekulo/validators`, UI types to `@pekulo/types`, forward-pointer scaffolds keep their forward-pointer location (with a header comment documenting why). The audit pass deleted six files that should have been relocated and had to re-author them in commit 26b367f.

## Phase 4 — Structure & Mapping

> Concrete file layout, FR-to-file mapping, integration surfaces, and shared-code inventory. Every FR-ID from the PRD lands in a specific file ; every external system has an explicit boundary owner.

### Directory Tree

```
pekulo/
├── apps/
│   │
│   ├── web/                                          ← Next.js 16 App Router PWA on Vercel
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx                        Root + providers (Tamagui, RQ, Zustand boot, OTel)
│   │   │   │   ├── page.tsx                          / Landing → redirect to /dashboard or /login
│   │   │   │   ├── manifest.ts                       PWA manifest (FR-53)
│   │   │   │   ├── (auth)/
│   │   │   │   │   ├── login/{page,_components,_hooks,_actions}/    FR-46
│   │   │   │   │   ├── signup/{page,_components,_hooks,_actions}/   FR-45
│   │   │   │   │   ├── callback/{page,loading,error}/               FR-46 (Supabase OAuth-style cb)
│   │   │   │   │   └── recover/{page,loading,error,_actions}/       FR-48 password reset
│   │   │   │   ├── (legal)/                                         Public store & GDPR/EAA pages (story 10-7)
│   │   │   │   │   ├── layout.tsx
│   │   │   │   │   └── {privacy,terms,support,account-deletion}/page.tsx
│   │   │   │   └── (cap)/                              ← single authed shell ; everything nests under dashboard/
│   │   │   │       └── dashboard/                      FR-41-44, FR-1-8 (page, layout, loading, error)
│   │   │   │           ├── {_components,_hooks,_actions,_lib,_widgets}/   dashboard-local building blocks
│   │   │   │           ├── {_accounts,_bank,_compass,_hypothesis,_llm}/   feature-scoped slices
│   │   │   │           ├── portefeuille/{page,loading,error,_components,_hooks,_actions}/   FR-13-20
│   │   │   │           ├── mensuel/{page,loading,error,_components,_hooks,_actions}/        FR-37-40
│   │   │   │           ├── transactions/{page,loading,error,_components,_hooks,_actions}/   FR-28-36
│   │   │   │           ├── immobilier/{page,loading,error,_components,_hooks,_actions}/     FR-21-27
│   │   │   │           ├── parametres/{page,loading,error}/  +  journal-ia/page.tsx          FR-34, FR-36, FR-49-52, FR-57
│   │   │   │           └── bank/callback/{page,classify-callback.ts}/                        Bridge reconnect callback
│   │   │   ├── components/                          ← GLOBAL components (ErrorBoundary, ToastContainer, ContextualAddButton)
│   │   │   ├── lib/
│   │   │   │   ├── hooks/                           ← GLOBAL cross-route hooks
│   │   │   │   │   ├── use-current-user.ts
│   │   │   │   │   ├── use-theme-preference.ts
│   │   │   │   │   └── use-llm-opt-in.ts
│   │   │   │   ├── actions/                         ← GLOBAL server actions
│   │   │   │   │   ├── auth-actions.ts              logout, refreshSession (FR-47)
│   │   │   │   │   ├── settings-actions.ts          updateTheme, updateLang (FR-51-52 ; FR-49 needs no action, FR-50 lives in (cap)/dashboard/_data/_actions — see FR → File Mapping)
│   │   │   │   │   └── llm-attest-actions.ts        proxies to /internal/llm/attest from web (rare path)
│   │   │   │   ├── stores/
│   │   │   │   │   ├── theme-store.ts               useThemeStore (FR-51)
│   │   │   │   │   ├── lang-store.ts                useLangStore (FR-52)
│   │   │   │   │   ├── transactions-filters-store.ts
│   │   │   │   │   └── compose-draft-store.ts
│   │   │   │   ├── supabase/
│   │   │   │   │   ├── server.ts                    SSR Supabase client (Auth only)
│   │   │   │   │   ├── client.ts                    Browser Supabase client (Auth only)
│   │   │   │   │   └── jwt.ts                       extract session JWT for forwarding to apps/api
│   │   │   │   ├── orpc/
│   │   │   │   │   ├── client.ts                    oRPC client init pointing to apps/api
│   │   │   │   │   └── modules.ts                   per-module typed clients (auth, compass, holdings, …)
│   │   │   │   ├── zapaction/
│   │   │   │   │   ├── context.ts                   ActionContext factory (resolves session JWT)
│   │   │   │   │   └── keys.ts                      RQ keys + tag registry
│   │   │   │   ├── llm/
│   │   │   │   │   └── attest-queue.ts              IndexedDB-persisted retry queue (ADR-0008)
│   │   │   │   └── otel/
│   │   │   │       └── tracer.ts                    ← OTel tracer only. GlitchTip error capture lives in src/lib/observability/sentry.ts (story 11-6); logger/meter remain out of scope.
│   │   │   ├── proxy.ts                             middleware (Supabase auth gate, NFR-9)
│   │   │   └── (public/sw.js)                       Service Worker app shell (FR-54, ADR-0018)
│   │   ├── e2e/                                     ← Playwright specs (j1-…spec.ts → j9-…spec.ts)
│   │   ├── lighthouserc.json                        Lighthouse CI budgets (NFR-3)
│   │   └── package.json
│   │
│   ├── api/                                         ← Bun + Elysia HTTP service on Dokploy
│   │   └── src/
│   │       ├── main.ts                              entry, top-level await
│   │       ├── app.ts                               Elysia + module mounts + plugin chain
│   │       ├── bootstrap/
│   │       │   ├── runtime-dependencies.ts          composition root (deps DI)
│   │       │   ├── lifecycle.ts                     startup/shutdown hooks
│   │       │   └── readiness.ts                     deps health probes (/ready)
│   │       ├── modules/
│   │       │   ├── accounts/                        FR-9-12
│   │       │   ├── bank-aggregator/                 Bridge ingestion (provider abstraction + routes + services/)
│   │       │   ├── compass/                         FR-1-8 + compass_history audit
│   │       │   ├── dashboard/                       FR-41-44 (read-aggregator)
│   │       │   ├── health/                          /health, /ready (Elysia-native, public)
│   │       │   ├── holdings/                        FR-13-20 + lots subcomponent
│   │       │   ├── hypothesis/                      FR-57-59
│   │       │   ├── llm/                             FR-31-36 + audit log + opt-in + /internal/llm/attest
│   │       │   ├── logos/                           merchant-logo proxy (/v1/logos) — domains + key derive + services/
│   │       │   ├── milestones/                      FR-3, FR-4, FR-6, FR-8
│   │       │   ├── monthly/                         FR-37-40
│   │       │   ├── realestate/                      FR-21-27 + valuations audit
│   │       │   └── transactions/                    FR-28-30, FR-33, FR-37-38 (CSV import)
│   │       ├── platform/
│   │       │   ├── http/{error-mapper, orpc-mount, request-log}.ts
│   │       │   ├── security/
│   │       │   │   ├── jwt-verifier.ts              SUPABASE_JWT_SECRET verify
│   │       │   │   ├── require-user-context.ts      ctx = { userId, email, jwtClaims }
│   │       │   │   └── opt-in-guard.ts              requireOptIn(userId) for 3rd-party LLM (DR-7)
│   │       │   └── observability/
│   │       │       └── otel-sdk.ts                  @opentelemetry/sdk-node init
│   │       ├── database/
│   │       │   ├── prisma.service.ts                PrismaPg adapter + extension chain (ADR-0012)
│   │       │   ├── prefixed-ids.extension.ts        Trafi pattern, ADR-0012
│   │       │   ├── id-prefixes.config.ts            Record<ModelName, prefix>
│   │       │   ├── prisma-error-mapper.ts           P2025 → RlsViolationError, etc.
│   │       │   └── index.ts
│   │       ├── config/
│   │       │   ├── runtime-config.ts
│   │       │   └── env.ts                           Zod env validation (consumes @pekulo/validators)
│   │       ├── prisma/
│   │       │   ├── schema/
│   │       │   │   ├── _base.prisma                 datasource + generators + previewFeatures
│   │       │   │   ├── enums.prisma                 AccountType, HoldingKind, TransactionType, LotType, LlmRoute, MilestoneStatus, PropertyType
│   │       │   │   ├── accounts.prisma              Account, brownfield @@map("accounts")
│   │       │   │   ├── holdings.prisma              Holding, HoldingLot, brownfield @@map
│   │       │   │   ├── transactions.prisma          Transaction, brownfield @@map
│   │       │   │   ├── compass.prisma               CompassHistory (Hypothesis carries compass via brownfield)
│   │       │   │   ├── milestones.prisma            Milestone (new)
│   │       │   │   ├── realestate.prisma            RealEstate, RealEstateRental, RealEstateValuation (all new)
│   │       │   │   ├── llm.prisma                   LlmCallLog, LlmOptIn (new)
│   │       │   │   ├── monthly.prisma               MonthlyTracking, brownfield @@map("monthly_tracking")
│   │       │   │   ├── hypothesis.prisma            Hypothesis, brownfield @@map("hypotheses") + objectif/horizon_years (compass)
│   │       │   │   ├── kpis.prisma                  Kpi, brownfield @@map("kpis")
│   │       │   │   └── dashboard.prisma             (read-only view definitions if any)
│   │       │   └── migrations/                      Prisma-generated forward-only (ADR-0014)
│   │       ├── common/
│   │       │   ├── errors/
│   │       │   │   ├── pekulo-error.ts              base class
│   │       │   │   └── request-id-tag.ts            request-id error tagging
│   │       │   └── derive/                          ← pure, zero-IO domain helpers (each `<name>.ts` + `<name>.test.ts`)
│   │       │       ├── close-window.ts              sign-off close window (mirror of apps/web/src/lib/derive/close-window.ts, story 5-5)
│   │       │       ├── compass-curve.ts             compass-progress curve points
│   │       │       ├── compass-progress.ts          1-decimal compass progress %
│   │       │       ├── decimal-to-number.ts         Prisma Decimal → number at euro scale
│   │       │       ├── holding-pnl.ts               holding P&L derive
│   │       │       ├── holding-quantity.ts          net quantity from lots
│   │       │       ├── milestone-status.ts          {ahead, on-track, behind}
│   │       │       ├── monthly-aggregates.ts        monthly tracking aggregates
│   │       │       ├── portfolio-fx.ts              multi-currency portfolio conversion
│   │       │       ├── projection-curve.ts          hypothesis projection vs cap-required curve
│   │       │       ├── property-equity.ts           real-estate equity derive
│   │       │       ├── rental-cashflow.ts           rental cashflow derive
│   │       │       └── transfer-rule.ts             transfer-rule derive
│   │       └── test/
│   │           ├── flows/                           cross-module wired flows (J1-J9 mapping where API touches multiple modules)
│   │           ├── fakes/
│   │           │   ├── fake-clock.ts
│   │           │   ├── fake-prices-client.ts
│   │           │   ├── fake-llm-providers.ts        FoundationModels / Ollama / 3rd-party fakes
│   │           │   └── fake-supabase-jwt.ts
│   │           ├── fixtures/
│   │           │   ├── persona-1-snapshot.ts        Alex's data shape for tests
│   │           │   └── csv-imports/                 sample CSV blobs
│   │           └── helpers/
│   │               ├── test-db.ts                   Postgres-in-Docker setup
│   │               └── test-elysia.ts               in-memory Elysia for handler tests
│   │
│   ├── prices/                                      ← FastAPI Python (brownfield, unchanged)
│   │   ├── main.py                                  /health, /quote, /quotes
│   │   ├── Dockerfile
│   │   └── requirements.txt
│   │
│   └── mobile/                                      ← Expo + expo-router (V1.5)
│       └── (V1.5 detailed in a future revision)
│
├── packages/                                        ← R11 — folder-by-domain (each src/ has `index.ts` + `<domain>/<domain>.<suffix>.ts` + `<domain>/index.ts`)
│   ├── zod/                                         @pekulo/zod — SSOT zod entry point (R1)
│   │   └── src/index.ts                             re-export of zod ; Money/EuroAmount/IsoDate/Percent/tabularNum land in a follow-up story
│   ├── types/                                       @pekulo/types
│   │   └── src/                                     domain folders : shared/, account/, holding/, transaction/, milestone/, monthly/, realestate/, composition/, stat/, compass/
│   │       └── <domain>/<domain>.types.ts           e.g. `account/account.types.ts` (AccountType, AccountCardItem, Account re-export from validators)
│   ├── validators/                                  @pekulo/validators
│   │   └── src/                                     domain folders : accounts/, compass/, holdings/, hypothesis/, milestones/, monthly/, transactions/ (Epic 4 lands realestate/)
│   │       └── <domain>/<domain>.schemas.ts         Zod source of truth + inferred types
│   ├── contracts/                                   @pekulo/contracts
│   │   └── src/                                     domain folders : auth/, compass/, milestones/, accounts/, holdings/, realestate/, transactions/, llm/, monthly/, dashboard/, settings/, hypothesis/, bank-aggregator/ (added 2026-05-25 per ADR-0015)
│   │       └── <domain>/<domain>.contract.ts        oRPC contract for the module (`<module>ContractV1`, `<module>Contract` alias, `<module>ContractMeta`)
│   ├── tsconfig/                                    @pekulo/tsconfig
│   │   └── {base,apps,packages,next}.json
│   ├── oxlint-config/                               @pekulo/oxlint-config
│   │   └── src/{index,rules/{no-server-action-in-component,no-cross-feature-action-import,no-prisma-query-without-user-id,no-tailwind-outside-ui}}.ts
│   └── ui/                                          @pekulo/ui (Pekulo DS on Tamagui Core, ADR-0007)
│       └── src/
│           ├── provider/                            single client boundary — NextThemeProvider + TamaguiProvider + toast viewport (R7)
│           ├── toast/                               ToastProvider, PekuloToast, PekuloToastViewport (sibling of provider/ to avoid A↔B barrel cycle — R7)
│           ├── tokens/                              ported from docs/ux-preview/src/tokens/
│           ├── themes/{pekulo-dark,pekulo-light}.ts
│           ├── animations/                          useCountUp, useStagger
│           ├── primitives/                          Section, Stack, Text, Pressable
│           ├── config/                              tamagui.config.ts
│           └── components/                          R11 — each Pekulo* component in its own folder:
│                                                    `components/PekuloX/PekuloX.tsx` + `PekuloX.a11y.test.tsx` + `PekuloX.snapshot.test.tsx` + `index.ts`.
│                                                    PekuloAccountRow, PekuloAccountsSection, PekuloActivityRow, PekuloClassRow,
│                                                    PekuloCompositionCard, PekuloCompositionRow, PekuloContextualAddButton,
│                                                    PekuloCountUpEUR, PekuloCountUpPct, PekuloDonut, PekuloDonutCard,
│                                                    PekuloEmptyState, PekuloErrorBoundary, PekuloHero, PekuloHeroCard,
│                                                    PekuloHoldingRow, PekuloHypothesisCard, PekuloHypothesisVerdict,
│                                                    PekuloKpiTile, PekuloMilestoneRow, PekuloMilestonesCard,
│                                                    PekuloMobileBottomNav, PekuloMonthlyRow, PekuloNavRail,
│                                                    PekuloProjectionChart, PekuloPropertyCard, PekuloRecentActivityCard,
│                                                    PekuloSegmentedControl, PekuloSettingRow, PekuloSkeleton,
│                                                    PekuloStaggerList, PekuloStat, PekuloSuggestionRow, PekuloToggleRow,
│                                                    PekuloTopTabToggle, PekuloTrajectoryCard, PekuloTrajectoryChart,
│                                                    PekuloUserDot.
│
├── docs/                                            ← Cadenz artefacts (this folder)
├── turbo.json                                       Turborepo task graph
├── bun.lock                                         Bun monorepo lockfile
├── package.json                                     workspaces glob {apps,packages}/*
├── lefthook.yml                                     pre-commit hooks (oxlint, oxfmt, gitleaks, prisma format)
└── .github/workflows/pr.yml                         CI matrix (lint, format, typecheck, test, e2e, rls-audit, prisma:check, lighthouse, axe)
```

### FR → File Mapping

> Every PRD FR ID lives in a sovereign location. The `apps/api` module owns business logic ; `apps/web` owns presentation + orchestration via hooks/server-actions.

#### Group A — Compass & Milestones (V1 differentiator)

| FR   | Definition (PRD)                                | API module                                                                                                                            | Web surface                                                                                                                                             |
| ---- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-1 | Declare compass (target capital + horizon year) | `apps/api/src/modules/compass/compass.{handler,service,repository}.ts` (uses `Hypothesis` brownfield row)                             | `apps/web/src/app/(cap)/parametres/_components/compass-edit-form.tsx` + `_hooks/use-edit-compass-form.ts` + `_actions/compass-actions.ts#updateCompass` |
| FR-2 | Edit compass with audit trail                   | `compass.service.ts#updateCompass` writes to `Hypothesis` + `CompassHistory` in `prisma.$transaction`                                 | same UX as FR-1 ; history panel in `parametres/_components/compass-history-panel.tsx`                                                                   |
| FR-3 | Add up to 20 milestones                         | `apps/api/src/modules/milestones/milestones.{handler,service,repository}.ts`                                                          | `apps/web/src/app/(cap)/dashboard/_components/milestones-section.tsx` + `add-milestone-form.tsx`                                                        |
| FR-4 | Reorder/edit/delete milestones                  | `milestones.service.ts#{reorder,update,delete}`                                                                                       | same as FR-3                                                                                                                                            |
| FR-5 | Compute compass progress (1 decimal %)          | `apps/api/src/modules/compass/compass.service.ts#computeProgress` (pure helper from `apps/api/src/common/derive/compass-progress.ts`) | `dashboard/_hooks/use-dashboard-compass.ts` (RQ query)                                                                                                  |
| FR-6 | Per-milestone status {ahead, on-track, behind}  | `milestones.service.ts#computeStatuses` (pure helper)                                                                                 | rendered in `PekuloMilestoneRow`                                                                                                                        |
| FR-7 | Compass-progress curve                          | `dashboard.service.ts#getCompassCurve` aggregates (uses `KpiSnapshot` history)                                                        | `dashboard/_components/trajectory-section.tsx` + `PekuloTrajectoryChart`                                                                                |
| FR-8 | Compass-incomplete state                        | `compass.service.ts#getSetupState` returns `'incomplete'` if no milestone                                                             | `dashboard/_components/compass-setup-cta.tsx` rendered conditionally                                                                                    |

#### Group B — Accounts (brownfield extended)

| FR    | Definition                                                         | API module                                                           | Web surface                                                                     |
| ----- | ------------------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| FR-9  | Create account                                                     | `apps/api/src/modules/accounts/accounts.service.ts#create`           | `(cap)/parametres/_components/accounts-section.tsx` + `account-create-form.tsx` |
| FR-10 | Edit / delete account (deletion blocked if holdings/tx referenced) | `accounts.service.ts#{update,delete}` enforces FK guard              | `account-edit-form.tsx`, `account-delete-confirm.tsx`                           |
| FR-11 | Manual cash-balance change with date                               | `accounts.service.ts#recordBalanceChange`                            | `account-balance-form.tsx`                                                      |
| FR-12 | List user's accounts (RLS enforced)                                | `accounts.repository.ts#findByUser` (with `where: { userId }` guard) | `(cap)/dashboard?tab=patrimoine` `_components/accounts-list.tsx`                |

#### Group C — Holdings & Portfolio

| FR    | Definition                                                   | API module                                                                                                                                                                                         | Web surface                                              |
| ----- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------- | --- |
| FR-13 | Create holding (ticker, kind, currency, account)             | `apps/api/src/modules/holdings/holdings.service.ts#create`                                                                                                                                         | `(cap)/portefeuille/_components/holding-create-form.tsx` |
| FR-14 | Record buy/sell lots                                         | `holdings.service.ts#recordLot`                                                                                                                                                                    | `_components/lot-form.tsx`                               |
| FR-15 | Derive quantity + WAC from lots                              | `apps/api/src/common/derive/holding-quantity.ts` (pure)                                                                                                                                            | called via `holdings.service.ts#getDerivedHolding`       |
| FR-16 | 4-tier price chain                                           | `apps/api/src/modules/holdings/holdings.service.ts#resolveQuote` calls `services/prices-client.ts` (HTTP to `apps/prices`) → fallback to `yahoo-finance2` (npm) → Boursorama scraper → Twelve Data | n/a (server side only)                                   |
| FR-17 | 60 s in-memory quote cache                                   | `apps/api/src/modules/holdings/holdings.cache.ts` (Map keyed by `ticker                                                                                                                            | kind                                                     | currency`) | n/a |
| FR-18 | FX-adjusted EUR snapshot, fallback 1:1 with `fxSource` field | `apps/api/src/common/derive/portfolio-fx.ts` (port of brownfield `derive-portfolio-fx.ts`)                                                                                                         | `(cap)/portefeuille/_hooks/use-portfolio-snapshot.ts`    |
| FR-19 | Per-holding unrealised PnL (holding ccy + EUR)               | `apps/api/src/common/derive/holding-pnl.ts`                                                                                                                                                        | `PekuloHoldingRow`                                       |
| FR-20 | Mark holding closed (preserve lots)                          | `holdings.service.ts#close`                                                                                                                                                                        | `holding-close-confirm.tsx`                              |

#### Group D — Real-estate (V1 new)

| FR    | Definition                                                 | API module                                                                                            | Web surface                                             |
| ----- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| FR-21 | Create property (label, type, valuation, last-valued date) | `apps/api/src/modules/realestate/realestate.service.ts#createProperty`                                | `(cap)/immobilier/_components/property-create-form.tsx` |
| FR-22 | Attach mortgage                                            | `realestate.service.ts#attachMortgage`                                                                | `mortgage-form.tsx`                                     |
| FR-23 | Attach rental block                                        | `realestate.service.ts#attachRental`                                                                  | `rental-form.tsx`                                       |
| FR-24 | Derive monthly cash-flow                                   | `apps/api/src/common/derive/rental-cashflow.ts`                                                       | shown on `PekuloPropertyCard`                           |
| FR-25 | Derive net equity                                          | `apps/api/src/common/derive/property-equity.ts`                                                       | shown on `PekuloPropertyCard`                           |
| FR-26 | Include net equity in compass total wealth                 | `dashboard.service.ts#computeTotalWealth` (consumes realestate equity)                                | n/a                                                     |
| FR-27 | Update valuation with audit trail                          | `realestate.service.ts#recordValuation` writes `RealEstate` + `RealEstateValuation` in `$transaction` | `valuation-update-form.tsx`                             |

#### Group E — Transactions & LLM categorisation

| FR    | Definition                                                        | API module                                                                                                                                                                 | Web surface                                                                                                |
| ----- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --- |
| FR-28 | Record transaction (date, amount, type, category, account, label) | `apps/api/src/modules/transactions/transactions.service.ts#create`                                                                                                         | `(cap)/transactions/_components/transaction-form.tsx`                                                      |
| FR-29 | CSV bulk import (preview before persist)                          | `transactions.service.ts#importCsv` (handler `/transactions/import-csv`)                                                                                                   | `_components/csv-import-form.tsx` + `csv-preview-table.tsx` + `_hooks/use-import-transactions-csv-form.ts` |
| FR-30 | Rule-based transfer detection (bypass LLM)                        | `apps/api/src/common/derive/transfer-rule.ts` (pure) called by `transactions.service.ts#categorise`                                                                        | n/a                                                                                                        |
| FR-31 | LLM routing policy                                                | `apps/api/src/modules/llm/llm.service.ts#route` (returns `{route, providerCall}`)                                                                                          | `transactions/_components/suggestion-row.tsx` shows `route_actual` badge                                   |
| FR-32 | LLM suggestion + confidence                                       | `llm.service.ts#categorise` returns `{category, confidence}`                                                                                                               | `PekuloSuggestionRow`                                                                                      |
| FR-33 | Accept/override suggestion                                        | `transactions.service.ts#confirmCategorisation` (override wins)                                                                                                            | `_hooks/use-confirm-categorisation.ts`                                                                     |
| FR-34 | Opt-in toggle for 3rd-party LLM                                   | `apps/api/src/modules/settings/settings.service.ts#updateLlmOptIn` writes `LlmOptIn` row                                                                                   | `(cap)/parametres/_components/llm-opt-in-toggle.tsx`                                                       |
| FR-35 | Per-call audit (no prompt content)                                | `llm.service.ts#recordLlmCall(intent                                                                                                                                       | outcome)` is the sole writer                                                                               | n/a |
| FR-36 | View 90-day LLM activity log                                      | `llm.repository.ts#findByUserSince`                                                                                                                                        | `(cap)/parametres/_components/llm-activity-log.tsx`                                                        |
| FR-60 | Connect bank via Bridge Connect widget (OAuth + SCA)              | `apps/api/src/modules/bank-aggregator/bank-aggregator.{handler,service,repository}.ts#initiateConnection` + `services/bridge-client.ts` (`BankProvider` impl per ADR-0015) | `(cap)/parametres/_components/bank-connections-section.tsx` + `bank-connect-redirect.tsx`                  |
| FR-61 | Cron-refresh bank transactions (dedup on provider + tx_id)        | `bank-aggregator.service.ts#refreshAll` (Bun scheduled task) + `transactions.service.ts#importFromProvider`                                                                | n/a (background)                                                                                           |
| FR-62 | View, rename, revoke bank connections                             | `bank-aggregator.service.ts#{listConnections,rename,revoke}` + Bridge token revoke API                                                                                     | `bank-connection-row.tsx` + `bank-connection-rename-form.tsx` + `bank-connection-revoke-confirm.tsx`       |
| FR-63 | Surface SCA-required + reconnect CTA (90-day refresh)             | `bank-aggregator.service.ts#getConnectionState` + Bridge webhook handler on `ITEM_SCA_REQUIRED` (`/internal/bridge/webhook`)                                               | `bank-connection-row.tsx` SCA badge + `bank-reconnect-button.tsx`                                          |
| FR-64 | Navigate transactions + monthly stat cards by calendar month      | existing transactions + monthly list routes, filtered by month (story 6-9)                                                                                                 | `transactions/_components/month-navigator.tsx` (defaults to the latest month with activity)                |

#### Group F — Monthly tracking (brownfield)

| FR    | Definition                                               | API module                                                                  | Web surface                                  |
| ----- | -------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------- |
| FR-37 | Record monthly aggregates                                | `monthly.service.ts#record`                                                 | `(cap)/mensuel/_components/monthly-form.tsx` |
| FR-38 | Derive aggregates from categorised tx (default override) | `apps/api/src/common/derive/monthly-aggregates.ts` (port of brownfield)     | `mensuel/_hooks/use-monthly-aggregates.ts`   |
| FR-39 | Sign off month (immutable freeze)                        | `monthly.service.ts#signOff` (sets `signedOffAt`, blocks UPDATE in service) | `_components/sign-off-button.tsx`            |
| FR-40 | Re-open signed month with confirmation                   | `monthly.service.ts#reopen`                                                 | `_components/reopen-confirm.tsx`             |

#### Group G — Dashboard & KPIs

| FR    | Definition                                                                          | API module                                                                                                    | Web surface                                                               |
| ----- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| FR-41 | Dashboard first viewport: total wealth + compass % + next milestone delta           | `dashboard.service.ts#getOverview` (read-aggregator)                                                          | `(cap)/dashboard/_components/{hero-block,donut-card,milestones-card}.tsx` |
| FR-42 | One-tap navigation to detail pages                                                  | `apps/web/src/app/(cap)/{transactions,mensuel,portefeuille,immobilier}/page.tsx` reachable from dashboard nav | `PekuloNavRail` (lg) + bottom nav (mobile)                                |
| FR-43 | Total wealth = cash + FX-adjusted holdings + net real-estate equity                 | `dashboard.service.ts#computeTotalWealth` aggregates accounts + holdings + realestate                         | n/a                                                                       |
| FR-44 | Cache-invalidation registry refreshes dashboard after any wealth-affecting mutation | `apps/web/src/lib/zapaction/keys.ts` (tag registry) + RQ keys ; mutation hooks declare invalidation tags      | every mutation hook documents tags                                        |

#### Group H — Auth, settings, lifecycle

| FR    | Definition                                   | API module                                                                                                                                                                                                                                                                                                                                 | Web surface                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-45 | Sign up email + 12-char password             | Supabase Auth (web direct) ; `apps/api/src/modules/auth/auth.service.ts#postSignupHook` syncs profile row if needed                                                                                                                                                                                                                        | `(auth)/signup/page.tsx` + `_hooks/use-signup-form.ts` + `_actions/auth-actions.ts#signUp`                                                                                                                                                                                                                                                                                                                  |
| FR-46 | Login email + password (SSR cookie session)  | Supabase Auth (web direct)                                                                                                                                                                                                                                                                                                                 | `(auth)/login/page.tsx` + `_actions/auth-actions.ts#logIn`                                                                                                                                                                                                                                                                                                                                                  |
| FR-47 | Logout from any page (invalidate session)    | Supabase Auth ; `auth-actions.ts#logout`                                                                                                                                                                                                                                                                                                   | `components/user-menu.tsx` (global)                                                                                                                                                                                                                                                                                                                                                                         |
| FR-48 | Password reset via email link                | Supabase Auth                                                                                                                                                                                                                                                                                                                              | `(auth)/recover/page.tsx`                                                                                                                                                                                                                                                                                                                                                                                   |
| FR-49 | One-action JSON export                       | `apps/api/src/modules/settings/settings.export.ts#streamUserDataExport` behind the Elysia-native `settings.export-routes.ts` (`GET /v1/export`) — a stream cannot travel through the oRPC envelope, so this is NOT an oRPC procedure (story 11-1)                                                                                          | `app/v1/export/route.ts` (same-origin authenticated proxy) + `(cap)/dashboard/_data/_components/{data-section,export-data-row}.tsx`. **No hook, no server action**: ADR-0010's triad governs oRPC calls and the browser makes none — the anchor's `download` plus the proxy's `Content-Disposition` do the work (story 11-1)                                                                                |
| FR-50 | Cascade account deletion < 60 s              | `settings.service.ts#deleteAccount` — Bridge erasure first (fail-closed, `bank-aggregator.service.ts#eraseUserAtProvider`), then `settings.deletion.ts#deleteUserData` (explicit `DELETION_NODES` fan-out over all 21 user tables in one transaction), then `platform/auth#createSupabaseAuthAdmin` (`auth.admin.deleteUser`) (story 11-2) | `(cap)/dashboard/_data/_components/{delete-account-row,delete-account-confirm}.tsx` → `_hooks/use-delete-account.ts#useDeleteUserAccount` → `_actions/data-actions.ts#deleteUserAccount` (ADR-0010 triad; typed failures return as an `{ ok: false, code }` envelope — `BANK_PROVIDER_UNAVAILABLE`, `ACCOUNT_PARTIALLY_ERASED`, `FORBIDDEN` — and the success path clears the session then `redirect("/")`) |
| FR-51 | Theme switch {dark, light, system} persisted | `settings.service.ts#updateTheme` writes to user prefs row ; mirrored client-side via `useThemeStore` (Zustand persist)                                                                                                                                                                                                                    | `parametres/_components/theme-segmented-control.tsx`                                                                                                                                                                                                                                                                                                                                                        |
| FR-52 | Language switch {fr, en} persisted           | `settings.service.ts#updateLang` ; `useLangStore` mirror                                                                                                                                                                                                                                                                                   | `parametres/_components/lang-segmented-control.tsx`                                                                                                                                                                                                                                                                                                                                                         |

#### Group I — PWA, mobile, design system

| FR    | Definition                                                      | Surface                                                                                                                                                                                                                                                     |
| ----- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-53 | Install affordance (PWA on iOS/Android home screen)             | `apps/web/src/app/manifest.ts` + `apps/web/public/icons/*` + `apps/web/src/components/install-prompt.tsx`                                                                                                                                                   |
| FR-54 | Offline read-only on dashboard/portefeuille/immobilier          | `apps/web/public/sw.js` (app shell) + `apps/web/src/lib/offline/*` (encrypted IndexedDB per userId, ADR-0018)                                                                                                                                               |
| FR-55 | Single styling primitive layer from V1.5 (`@pekulo/ui` Tamagui) | `@pekulo/ui` consumed by `apps/web` and `apps/mobile` — lint rule `no-tailwind-outside-ui` enforces                                                                                                                                                         |
| FR-56 | Visual parity web ↔ mobile via per-component snapshot           | `@pekulo/ui/src/components/<comp>/<comp>.snapshot.test.tsx` (web) + `@pekulo/ui/parity` token-parity gate (`apps/mobile/__tests__/ds-token-parity.test.tsx`) + Maestro iOS / Android DS goldens (`apps/mobile/.maestro/gallery/{ios,android}/shard-*.yaml`) |

#### Group J — Hypotheses & projections (brownfield)

| FR    | Definition                                                        | API module                                                                                                                                                                                                                                                                                                                                                         | Web surface                                                                                                                                                                               |
| ----- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-57 | Record hypothesis (compass + monthly contribution + assumed rate) | `hypothesis.service.ts#recordProjection` upserts 4 projection cols incl. new `monthly_contribution`                                                                                                                                                                                                                                                                | `(cap)/parametres/_components/hypothesis-form.tsx`                                                                                                                                        |
| FR-58 | Project future wealth curve                                       | `@pekulo/finance` (`packages/finance/src/projection.ts`, pure) ← `hypothesis.service.ts#getProjection(currentWealthEur)` → `HypothesisProjection` (offset-indexed, Fisher real rate, net-of-fees, 3 scenarios, ADR-0023)                                                                                                                                           | `dashboard/_components/hypothesis-card.tsx` + `PekuloProjectionChart`                                                                                                                     |
| FR-59 | Compare projection vs cap-required, gap in €/month                | `dashboard.service.ts#getHypothesisGap(userId, currentWealthEur)` → full `HypothesisGap` (`gapEurPerMonth`, `reachesCap`, `projectedFinalEur`, `requiredFinalEur`, `deltaAtCapEur`, `horizonYears`, linear `requiredPoints`), `null` when no compass; pure math in `@pekulo/finance` (`packages/finance/src/gap.ts`: `computeMonthlyGap` + `computeRequiredCurve`) | `dashboard/_hypothesis/_components/hypothesis-card.tsx` (`PekuloProjectionChart` + `PekuloHypothesisVerdict` w/ `gapEurPerMonth` line) + read-only `hypothesis-settings.tsx` (Paramètres) |

### Integration Boundaries

> Every external system has exactly one owning surface ; secrets and rate limits are bound to that owner.

| External system                                           | Owner                                                                                                               | Boundary file(s)                                                                      | Auth mechanism                                                                                    | Failure mode                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Supabase Auth**                                         | `apps/web` (direct)                                                                                                 | `apps/web/src/lib/supabase/{server,client}.ts`                                        | anon key in `NEXT_PUBLIC_*` ; SSR cookie session                                                  | redirect to `/login` via `proxy.ts` middleware                                                           |
| **Supabase Postgres**                                     | `apps/api` (sole consumer)                                                                                          | `apps/api/src/database/prisma.service.ts` (PrismaPg adapter, port 5432, service-role) | `DATABASE_URL` in Dokploy env                                                                     | `prisma-error-mapper.ts` → typed errors ; data readers fallback to safe defaults                         |
| **Apple FoundationModels**                                | `apps/mobile` (V1.5, client-side)                                                                                   | `apps/mobile/src/llm/foundation-models-client.ts`                                     | iOS framework, no key                                                                             | fall back to oRPC `/llm/categorise` (server route Ollama)                                                |
| **Ollama**                                                | `apps/api/src/modules/llm/providers/ollama-client.ts`                                                               | localhost-bound on Dokploy ; not exposed publicly                                     | none (internal)                                                                                   | timeout → fall back to 3rd-party (only if opt-in true) ; else surface `LlmRoutingError`                  |
| **3rd-party LLM API** (Claude Haiku 4.5 or Mistral Small) | `apps/api/src/modules/llm/providers/third-party-client.ts`                                                          | `THIRD_PARTY_LLM_API_KEY` in Dokploy env ; opt-in gated server-side                   | rate-limit → mark request as failed in `llm_call_log` ; UI surfaces "categorisation indisponible" |
| **`apps/prices`** (FastAPI)                               | `apps/api/src/modules/holdings/services/prices-client.ts`                                                           | internal Docker network ; Bearer `PRICES_SERVICE_TOKEN`                               | Tier-1 fallback chain to `yahoo-finance2`                                                         |
| **Yahoo Finance** (`yahoo-finance2`)                      | `apps/api/src/modules/holdings/services/yahoo-client.ts`                                                            | npm SDK, no key                                                                       | Tier-2 fallback to Boursorama                                                                     |
| **Boursorama** (HTML scraping)                            | `apps/api/src/modules/holdings/services/boursorama-scraper.ts`                                                      | none                                                                                  | Tier-3 fallback to Twelve Data                                                                    |
| **Twelve Data**                                           | `apps/api/src/modules/holdings/services/twelve-data-client.ts`                                                      | `TWELVE_DATA_API_KEY` in Dokploy env (free tier 800 req/day)                          | Tier-4 ; on full-chain failure throws `PriceProviderError.attempts`                               |
| **frankfurter.app** (FX)                                  | `apps/api/src/modules/holdings/services/frankfurter-client.ts`                                                      | none                                                                                  | fallback to 1:1 in `derive/portfolio-fx.ts` ; recorded in snapshot via `fxSource`                 |
| **Vercel**                                                | `apps/web` deploy target                                                                                            | `vercel.json` + Vercel project secrets                                                | n/a                                                                                               | Vercel auto-rollback on failed deploy                                                                    |
| **Dokploy VPS**                                           | `apps/api` + `apps/prices` + Ollama deploy target                                                                   | `apps/api/Dockerfile` + `apps/prices/Dockerfile` + Caddy config                       | Dokploy webhook                                                                                   | Dokploy auto-restart on container crash ; Caddy 502 → `apps/web` retry queue                             |
| **GlitchTip** ((b)+)                                      | `apps/api/src/platform/observability/sentry.ts` + `apps/web/src/lib/observability/sentry.ts` (Sentry SDK, not OTLP) | self-hosted on Dokploy                                                                | `GLITCHTIP_DSN` (server) + `NEXT_PUBLIC_GLITCHTIP_DSN` (browser) in Dokploy env                   | capture is fail-open: an unreachable GlitchTip never fails a request; traces remain on OTel/SigNoz       |
| **GitHub Actions**                                        | CI/CD owner                                                                                                         | `.github/workflows/pr.yml`                                                            | `GITHUB_TOKEN` (auto) ; secrets via repo settings                                                 | failed check blocks merge                                                                                |
| **Supabase backups**                                      | Operational owner                                                                                                   | external Supabase dashboard                                                           | dashboard credentials                                                                             | NFR-21 restore drill before (b) flip                                                                     |
| **Stripe** (Epic 14 — web billing)                        | `apps/api/src/modules/billing/`                                                                                     | `stripe-client.ts`, `stripe-webhook-router.ts` → `webhook_inbox`                      | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` in Dokploy env                                       | HMAC verified first; persisted to `webhook_inbox` before 204; 7–14 d 3DS grace (ADR-0021, ADR-0022)      |
| **RevenueCat** (Epic 15 — mobile IAP only)                | `apps/mobile` SDK + `apps/api/src/modules/billing/`                                                                 | `revenuecat-webhook-router.ts` → `webhook_inbox` → `subscription_grants`              | `REVENUECAT_WEBHOOK_SECRET` in Dokploy env ; public SDK key in EAS                                | Bearer webhook auth (Web Stripe bypasses RevenueCat MTR); `subscription_grants` authoritative (ADR-0021) |

### Shared Code Inventory

> Reusable across apps/packages. Promotion rule: a utility lands in shared code on its **second** consumer (not the first — premature DRY trap).

#### `@pekulo/zod` — primitive helpers

- `Money` — Zod `z.number().int().nonnegative()` for cents
- `EuroAmount` — `Money` branded `EuroAmount`
- `Percent` — `z.number().min(0).max(1)` (0–1 range)
- `IsoDate` — `z.string().date()` (YYYY-MM-DD)
- `tabularNum(n)` — formatter using `Intl.NumberFormat` with `tabular-nums` (matches UX spec section 2.2)

#### `@pekulo/types` — branded primitives + domain types

- IDs: `UserId`, `AccountId`, `HoldingId`, `HoldingLotId`, `TransactionId`, `MilestoneId`, `RealEstateId`, `LlmCallLogId` (all `string & { __brand: 'X' }`)
- Domain: `CompassSnapshot`, `MilestoneStatus`, `LlmRoute = 'foundation_models' | 'ollama' | 'third_party'`, `PortfolioSnapshotFx`, `PriceQuote`, `MonthlyRecord`, `HypothesisProjection`, `LlmCallIntent`, `LlmCallOutcome`
- Re-exports of Prisma-generated types where appropriate (`Account`, `Holding`, …)

#### `@pekulo/validators` — Zod schemas (camelCase + `Schema` suffix)

- One file per module mirroring `apps/api/src/modules/<name>/`
- `createCompassSchema`, `updateCompassSchema`, `createMilestoneSchema`, `recordValuationSchema`, `attestLlmCallSchema`, `confirmCategorisationSchema`, `importCsvSchema`, `signupSchema`, `loginSchema`, `recoverSchema`, `exportDataSchema`, `deleteAccountSchema`, `updateThemeSchema`, `updateLangSchema`, `updateLlmOptInSchema`
- Env schemas (`webEnvSchema`, `apiEnvSchema`, `pricesEnvSchema`)

#### `@pekulo/contracts` — oRPC contracts

- One contract per Elysia module: `authContract`, `compassContract`, `milestonesContract`, `accountsContract`, `holdingsContract`, `realestateContract`, `transactionsContract`, `llmContract`, `monthlyContract`, `dashboardContract`, `settingsContract`, `hypothesisContract`, `bankAggregatorContract` (added 2026-05-25 per ADR-0015). Mount paths follow the same all-lowercase no-separator convention: `/rpc/v1/realestate` (not `/rpc/v1/real-estate`), `/rpc/v1/bankaggregator` (not `/rpc/v1/bank-aggregator`) — the database tables remain snake_case for SQL but the contract surface is uniform across the 13 modules.
- Each contract bumpable independently (sub-tree versioning per Phase 2 — API Design)

#### `@pekulo/ui` — Pekulo DS (Tamagui Core)

- All Pekulo\* components listed in Directory Tree above ; consumed by `apps/web` and `apps/mobile` (V1.5)
- Tokens, themes, primitives ported from `docs/ux-preview/`

#### `@pekulo/finance` — pure financial projection engine (added 2026-11-27, ADR-0023)

- Zero-dependency pure TypeScript workspace package consumed by `apps/api`, `apps/web` (including 100 % client-side public calculator `14-7`), and `apps/mobile`
- Exports `projection-curve.ts` (exact Fisher real-rate deflation, net-of-fees, effective monthly compounding `(1 + r)^(1/12) - 1`, `expm1`/`log1p`, 3 deterministic scenarios, `P < 0` band-inversion guard), `hypothesis-gap.ts`, and `compass-curve.ts`

#### `apps/api/src/common/` — pure helpers (no I/O)

- `errors/{pekulo-error,factories}.ts` — base class + per-module factories
- `time/{clock,fake-clock}.ts` — Clock abstraction for testable time-dependent logic
- `security-primitives/{constant-time-compare,mask-email}.ts` — masking + timing-safe comparisons
- `ids/{random-base62,request-id}.ts` — base62 generator (Trafi pattern), UUID v7 for request correlation
- `derive/` — **shared computation helpers** consumed by multiple modules:
  - `compass-progress.ts` (FR-5)
  - `holding-quantity.ts` (FR-15)
  - `portfolio-fx.ts` (FR-18)
  - `holding-pnl.ts` (FR-19)
  - `rental-cashflow.ts` (FR-24)
  - `property-equity.ts` (FR-25)
  - `monthly-aggregates.ts` (FR-38)
  - `projection-curve.ts` (FR-58)
  - `transfer-rule.ts` (FR-30)

#### `apps/api/src/platform/` — cross-cutting infra

- `http/{request-id,error-mapper,cors,bearer,rate-limit}.ts`
- `logging/otel-logger.ts`
- `audit/audit-row.ts`
- `security/{jwt-verifier,require-user-context,opt-in-guard}.ts`
- `observability/{otel-sdk,prisma-instrumentation}.ts`

#### `apps/api/src/database/` — Prisma layer

- `prisma.service.ts` — extended client, lifecycle hooks
- `prefixed-ids.extension.ts` — Trafi-pattern `$extends`
- `id-prefixes.config.ts` — central prefix registry
- `prisma-error-mapper.ts` — Prisma errors → typed `PekuloError` subclasses

#### `apps/web/src/lib/` — web-tier shared

- `supabase/{server,client,jwt}.ts` — Auth surfaces only
- `orpc/{client,modules}.ts` — oRPC client init + per-module typed clients
- `zapaction/{context,keys}.ts` — ActionContext + RQ tag registry
- `llm/attest-queue.ts` — IndexedDB durable retry queue (ADR-0008)
- `otel/{tracer,logger,meter}.ts` — OTel SDK init
- `stores/{theme,lang,transactions-filters,compose-draft}-store.ts` — Zustand stores

#### `apps/web/src/components/` — global UI components (NOT in `lib/`)

- `error-boundary.tsx` (consumes `@pekulo/ui` `PekuloErrorBoundary`)
- `toast-container.tsx`
- `user-menu.tsx`
- `install-prompt.tsx`
- `contextual-add-button.tsx`

## Phase 5 — Validation

> Final coherence + self-review pass. All gates passed 2026-05-03 ; user accepted via final A/C gate `[C]`.

### Coherence checklist

- [x] **All technology decisions work together** — Prisma + Elysia + oRPC + zapaction (web bridge) + Tamagui + OTel cohabitation explicit in Phase 2 sections + ADR-0009 ; no double-stack conflict.
- [x] **Every FR/NFR has implementation path** — oracle confirmed 59 FRs referenced ; NFR citations across Phase 2 + Phase 3.
- [x] **Security requirements addressed** — RLS defense-in-depth (ADR-0013), JWT verification, server-side opt-in (DR-7), prompt-builder helper enforcing zero-PII (NFR-12), gitleaks pre-commit, lint customs (`no-prisma-query-without-user-id`, `no-server-action-in-component`).
- [x] **Scale requirements supported** — `apps/api` on Dokploy with vertical scaling, Prisma direct connection 5432 (long-running), React Query caching + tag registry, per-user Elysia rate-limit plugin, cursor-based pagination.
- [x] **No orphan decisions** — every choice cites FR/NFR/DR.

### Self-review checklist

- [x] **Placeholder lint** — `bash .cadenz/scripts/lint-placeholders.sh docs/architecture.md` exit 0.
- [x] **Oracle pass** — `OK arch oracle: 59 FRs referenced; all components have Owner+Tech stack; all ADR fields filled` (exit 0).
- [x] **FR implementation paths** — 59/59 FRs mapped in Phase 4 § FR → File Mapping with verbatim FR-IDs.
- [x] **No conflicting decisions** — Phase 2 internally consistent ; ADR-0006 explicitly marked `superseded by ADR-0014`.
- [x] **Council minority views recorded** — C1 (Winston / Lena / Maya = A, Nina = C) and C2 (Winston / Maya = C, Raj / Nina = A) ; pivot conditions documented per dispatch.
- [x] **Frontmatter coherent** — `current_subphase: done` after this step ; 6 subphases in `completed_subphases`.

### Final stats

- **Technology decisions**: 54+ across Phase 2 (11 brownfield reaffirmations + 10 Pile B mid-stakes + 3 user additions oxfmt / oxlint / OTel + 6 Council picks).
- **Council dispatches**: 6 (C1 DS strategy, C2 LLM routing, C3 data protection / envelope encryption, C4 web Stripe + mobile IAP, C5 webhook inbox + API perimeter, C6 real-euros projection `@pekulo/finance`) ; 4 specialists each, all in parallel.
- **ADRs**: 23 written (`ADR-0001`..`ADR-0023`; `ADR-0006` superseded by `ADR-0014`, `ADR-0003` superseded by `ADR-0018`).
- **Validation gaps**: 0.

## Watch Items

> Risks worth surveillance during V1 build and at the (b) ramp flip. Each carries a pivot condition lifting it to a higher-priority decision.

- **W1 — `oxfmt` is alpha (pre-1.0)** — pin a known-good version ; audit on every bump ; revert to Prettier if a rule change breaks the codebase. _(ADR-0004)_
- **W2 — Tamagui Core ↔ Next 16 RSC integration** — pre-flight spike MUST land before any feature story resumes ; if the compiler emits "use client" everywhere or RSC context serialisation breaks, pivot back to A (status quo + V1.5 rebuild). _(ADR-0007)_
- **W3 — Async LLM attestation queue drop rate** — instrument `attest-queue.ts` for queue-flush success rate ; if drops exceed 1 % over a rolling 7-day window, pivot to synchronous attestation (pure A) and accept the latency hit. _(ADR-0008)_
- **W4 — Ollama VPS RAM headroom** — Ollama with a 7B model needs 5–8 GB ; current Dokploy spec to be measured before opening signup ; vertical scaling budget (€20 → €35/mo) stays under B3 ceiling. _(C2 Council, Nina)_
- **W5 — Custom oxlint rules in `@pekulo/oxlint-config`** — `no-server-action-in-component`, `no-cross-feature-action-import`, `no-prisma-query-without-user-id`, `no-tailwind-outside-ui` ship as JS rules ; each rule must have its own test fixture set ; rule changes audited.
- **W6 — Prisma `prismaSchemaFolder` is a preview feature** — monitor Prisma release notes ; if removed or breaking-changed before stable promotion, fall back to a single `schema.prisma` with stricter file ordering discipline.
- **W7 — Tamagui Core ecosystem 2026** — track v3 RC announcements ; if compiler regressions or community drift appear, ADR-0007 pivot conditions activate (back to A).

## Residual Gaps

> Known unresolved questions that DO NOT block V1 (a) but require explicit decision before their respective trigger phase.

- **G1 — `apps/mobile` detailed structure deferred to V1.5** — Expo + expo-router skeleton + Tamagui native consumer + Maestro E2E suite ; out of scope for V1 architecture, in scope for V1.5 architecture revision (`cadenz-arch` re-run before V1.5 mobile work begins).
- **G2 — PSD2 / open-banking connectivity (Powens / Bridge)** — V2+ deferred per DR-9 ; ADR required at decision time covering AISP licence vs agent-of relationship ; not in scope for V1 / V1.5.
- **G3 — Crypto module depth (manual vs exchange API vs xpub tracking)** — V1.5+ scoped grill required per `grill-summary.md` deferred items ; manual entry only at V1 (DR-10 keeps Pekulo out of MiCA CASP perimeter).

## Epic Zero — Foundation Stories

> Stories that MUST land before V1 feature work resumes. They establish the package layout, tooling, and runtime substrate that every subsequent story consumes. Sequenced as a single epic `epic-0-foundations` for `cadenz-epics` to consume.

- **E0.1 — Packages reorg under `@pekulo/*`** — create `packages/{zod, types, validators, contracts, tsconfig, oxlint-config, ui}` workspaces with placeholder exports + Bun workspace bootstrap. (ADR-0011)
- **E0.2 — oxc adoption** — install `oxlint` + `oxfmt` ; remove `eslint-config-next` ; remove ad-hoc Prettier ; wire pre-commit (lefthook) and CI matrix entries. (ADR-0004)
- **E0.3 — `apps/api` scaffold** — Bun + Elysia entrypoint + `bootstrap/runtime-dependencies.ts` + `app.ts` mount layout + `health` module + `platform/{http,security,observability}` skeletons + Dockerfile + Dokploy mount via Caddy. (ADR-0009)
- **E0.4 — Prisma 7.8.0 setup** — `apps/api/prisma/schema/{_base,enums}.prisma` + `@prisma/adapter-pg` + `prefixed-ids.extension.ts` (Trafi pattern) + `id-prefixes.config.ts` (Pekulo prefix table) + baseline migration collapsing brownfield `apps/web/supabase-schema.sql`. (ADR-0012, ADR-0014)
- **E0.5 — `@pekulo/contracts` oRPC scaffold** — one contract per Elysia module ; sub-tree per module under `/rpc/v1/*` ; client init in `apps/web/src/lib/orpc/`.
- **E0.6 — zapaction ↔ oRPC bridge wiring** — refactor existing `apps/web/src/lib/zapaction/` so server actions become thin `'use server'` wrappers calling the oRPC client ; first migration target = a single existing brownfield module to validate the pattern. (ADR-0009)
- **E0.7 — OTel SDK init in three runtimes** — `apps/web` (`@opentelemetry/sdk-node`), `apps/api` (Elysia + Prisma instrumentations), `apps/prices` (`opentelemetry-instrumentation-fastapi`) ; stdout exporter for V1 (a). (ADR-0005)
- **E0.8 — GitHub Actions `pr.yml`** — full matrix (lint, format-check, typecheck, test:unit, test:e2e:smoke, rls-audit, prisma:check, lighthouse-ci, axe-a11y) + Turborepo remote cache + per-app deploy hooks (Vercel + Dokploy webhook).
- **E0.9 — Tamagui pre-flight spike** — Next 16 RSC integration spike + proto `App.tsx` port spike + WCAG 2.2 AA contrast preservation spike ; gate to E0.10 kickoff. (ADR-0007 pre-flight checks)
- **E0.10 — `@pekulo/ui` Tamagui DS migration** — port `docs/ux-preview/src/tokens/` into Tamagui themes ; build Pekulo\* primitives + components matching UX spec catalog ; visual snapshot suite ; vitest-axe a11y suite. Sequenced as a sub-epic by `cadenz-story`. (ADR-0007)
- **E0.11 — Pre-commit + secret discipline** — lefthook config (`oxlint --fix --staged`, `oxfmt --staged`, `gitleaks detect --staged`, `prisma format` on `*.prisma`) ; documented onboarding steps in `apps/web/README.md` and `apps/api/README.md`.
- **E0.12 — Custom oxlint rules in `@pekulo/oxlint-config`** — implement and ship `no-server-action-in-component`, `no-cross-feature-action-import`, `no-prisma-query-without-user-id`, `no-tailwind-outside-ui` ; rule fixtures + tests ; CI gate.

After E0.\* ships, `cadenz-epics` may schedule the V1 feature epics: `compass-and-milestones`, `real-estate`, `llm-categorisation`, `crypto-holdings`, `pwa-offline`, `gdpr-flows` (and the brownfield reaffirmations: `accounts`, `holdings-extended`, `transactions-extended`, `monthly-tracking-extended`, `hypothesis-extended`).

## Amendment 2026-11-27 — Data protection & runtime language

> Targeted `cadenz-arch` re-run (architecture stays `done`). Input: `docs/spikes/2026-11-26-securite-chiffrement-rust.md`. Outputs: ADR-0019 (per-user envelope encryption + crypto-shredding), ADR-0020 (Rust adoption rule). Sections fill as each amendment gate is validated.

### A1 — Context Analysis

> Validated 2026-11-27.

**Code facts that correct the spike**

- While there is no dedicated `iban` column, **`accounts.provider_account_key` persists raw IBANs** (`bridge-client.ts:148` writes `iban:${iban}`), so Step 1 (`13-2`) replaces `iban:*` with a user-scoped HMAC-SHA-256 blind index (`HMAC(IBAN_HMAC_KEY, "${userId}:${normalizedIban}")`) after backfilling `accounts.providerId`. The other sensitive data is free text: `transactions.label` (counterparty names), `notes` on transactions / accounts / holdings, `real_estate.label` (may carry an address), `bank_connections.display_name`, `milestones.label` (`accounts.label` stays unencrypted for CSV `findAccountIdByLabelForUser`).
- Application-level encryption already exists in `apps/api/src/modules/advisory/advisory-encryption.ts` (AES-256-GCM, story 12-3), but `advisory.module.ts:51` carries a hardcoded fallback literal, `runtime-dependencies.ts:318` derives its key from `SUPABASE_SERVICE_ROLE_KEY`, and `settings.export.ts:179-182` exports raw `advisory_sessions.encrypted_payload` ciphertext instead of decrypted JSON. Step 1 (`13-1`) fixes all three immediately via a dedicated fail-closed `ADVISORY_ENCRYPTION_KEY`, before Step 2 (`14-16`) migrates advisory onto the per-user DEK.

**Functional drivers**

- **FR-50 / NFR-7** — cascade deletion ≤ 60 s with a fixed fail-closed order (Bridge → Postgres → Auth, `docs/security.md`). Backups are not covered today; crypto-shredding closes that gap.
- **FR-49 / NFR-6 / NFR-30** — the export must decrypt everything within 60 s.
- **FR-60 → FR-63 (Bridge sync), FR-31 → FR-34 (LLM categorisation), monthly digest (story 13-7)** — the server writes and computes while the user is offline, so the server must hold the keys. Full E2EE is excluded.
- **NFR-12** — labels are decrypted server-side immediately before prompt building; the no-identifier rule is unchanged.

**Non-functional drivers**

- **DR-11 / NFR-14** — at-rest encryption via the Supabase tier is already satisfied; the amendment adds an application layer on top.
- **NFR-1 / NFR-15 / NFR-16 / M1** — 300 ms p95 dashboard, 500 ms at 100 concurrent users, 800 ms at 50 000 transactions per user.

**Scale and measurements (Bun 1.3.13, dev machine, 2026-11-26/27)**

| Measurement                                        | Result                                              |
| -------------------------------------------------- | --------------------------------------------------- |
| AES-256-GCM over 50 000 labels                     | encrypt 53–60 ms · decrypt 35 ms · 0.7 µs per field |
| Wrapping / unwrapping a 32-byte DEK                | 0.8 µs                                              |
| Monte Carlo worst case (10 000 paths × 480 months) | 70–95 ms                                            |

**Integration points** — Supabase Postgres (Vault keeps keys in the same database and pgsodium is pending deprecation: neither is used); Dokploy environment (KEK v1), later an EU-hosted KMS; a Prisma 7 client extension (precedent: `prefixed-ids`); `node:crypto` in Bun; `settings.export.ts` and `settings.deletion.ts`; the PWA offline cache (ADR-0003 / ADR-0018) receives decrypted DTOs and stays locally encrypted; mobile is unchanged (oRPC).

**Compliance** — GDPR art. 32 (encryption is a named security measure); art. 17 (erasure reaches backups); art. 34(3)(a) (data rendered unintelligible by encryption lifts the obligation to notify each data subject of a breach); honest marketing claims (no "end-to-end").

**Tensions**

| #   | Tension                                                                                       | Direction                                                                                                                                                                                                               |
| --- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | KEK loss vs restore drill (NFR-21): losing the KEK loses all encrypted data                   | KEK escrowed outside the database (offline), versioned; the restore drill includes the KEK                                                                                                                              |
| T2  | NFR-31 prescribes `pgcrypto` for Bridge tokens; the columns are vestigial NULL since ADR-0015 | Supersede in ADR-0019; propose the NFR-31 amendment via `cadenz-course`                                                                                                                                                 |
| T3  | Advisory key derived from the service-role key                                                | Migrate advisory onto the per-user DEK                                                                                                                                                                                  |
| T4  | Encrypted fields vs server features (categorisation, logo matching, CSV de-duplication)       | Decrypt in the service layer; HMAC blind index for equality. No `contains` search exists today                                                                                                                          |
| T5  | DEK destruction inside the fixed deletion order                                               | Inside the Postgres transaction; failure aborts like today                                                                                                                                                              |
| T6  | Rust vs latency budgets                                                                       | Measurements show CPU is not the bottleneck; the verdict is already computed once server-side for web, PWA and mobile, so cross-surface consistency is already guaranteed. Rust is justified only for on-device compute |
| T7  | E2EE wish vs server-side sync, LLM and digest                                                 | Full E2EE out of scope; an optional client-side "private vault" stays a V2 residual gap                                                                                                                                 |

### A2 — Technology Decisions

> Validated 2026-11-27.

**Authentication & Security — application-level data protection.** Per-user envelope encryption, KEK in the Dokploy environment behind a `KeyProvider` interface (option B1), AES-256-GCM via `node:crypto` in a Prisma client extension on an explicit free-text field list, crypto-shredding on deletion, nine mandatory controls. Satisfies DR-11 / NFR-14 (strengthened), FR-50 / NFR-7 (erasure reaching backups), FR-49 / NFR-6 (export decrypts within budget), NFR-12 (labels decrypted server-side only for prompt building), NFR-1 / NFR-15 / NFR-16 (0.7 µs per field). Supersedes the `pgcrypto` wording of NFR-31. → **ADR-0019** (Council C3).

**Infrastructure — runtime language.** TypeScript-only; Rust only on a measured CPU trigger (NFR-1 / NFR-15 / NFR-16 / M1 breached and CPU-bound) or an on-device compute requirement; shape fixed to uniffi native module + wasm-bindgen, no WebAssembly inside React Native, no custom cryptography. Decided without Council (reversible policy). → **ADR-0020**.

Data Layer, API Design and Frontend: unchanged by this amendment.

### A2b — Council C3: application-level data protection model

**Framing.** A — disk encryption only; B — per-user envelope encryption (B1 KEK in Dokploy env, B2 EU KMS from day one); C — single global application key; D — client-side E2EE. Context: FR-50 / NFR-7, FR-49 / NFR-6, NFR-21, NFR-12, NFR-31, GDPR art. 17 / 32 / 34; measured 0.7 µs per field.

| Specialist        | Pick                   | Key argument                                                                                                                                                                                                                                   |
| ----------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Winston — Systems | B1                     | Encrypting now is cheaper than re-encrypting after launch; a KMS on the hot path is an outage mode for no gain at this scale                                                                                                                   |
| Raj — Security    | B1 → B2 at public ramp | Only B makes dumps and backups unreadable; five disqualifying conditions (AAD, per-user blind-index key, KEK never in Postgres, advisory migration, DEK destroyed inside the deletion transaction)                                             |
| Nina — Cost & Ops | B1                     | Zero run cost; B1 → B2 is a re-wrap of one 32-byte DEK per user; freeze by 2026-12-21, defer past 2027-01-08 if it slips beyond 2026-12-28                                                                                                     |
| Maya — Edge cases | B with conditions      | Five concrete break points: `distinct` on ciphertext, extension cannot resolve the user on `where: { id }` updates or the cross-user cron, unkeyed `label_hash`, global `merchant_key` cache derived from labels, wrapped DEK restored by PITR |

**Consensus.** B over A, C and D. "Deleted even in our backups" is false without an erasure ledger outside Postgres replayed after each restore. The art. 34(3)(a) exemption cannot be claimed (amounts and dates stay in clear next to emails). Derived plaintext copies of labels must be closed.

**Disagreement.** When to move the KEK to a KMS: Raj at the public ramp; Winston and Nina only on a concrete trigger.

**Final pick.** B1 with the nine controls of ADR-0019; KMS trigger = second person with infrastructure access, 1 000 users, or first security incident. Fallback C (dedicated versioned global key) if B1 threatens the 2027-01-31 launch goal.

**Minority view (future-pivot signal).** Raj: move to B2 at the public ramp, because the KEK sitting next to `DATABASE_URL` in the Dokploy env does not stop a leaked-environment attacker.

### A3 — Implementation Patterns

> Validated 2026-11-27.

**Naming**

- Table `user_keys`, model `UserKey`; primary key `user_id` (no prefixed id, same opt-out as `BridgeUser`).
- Blind-index column: `<field>_bidx` (e.g. `label_bidx`).
- Environment: `PEKULO_KEK_V1`, `PEKULO_KEK_V2`, … (32 bytes, base64) and `PEKULO_KEK_ACTIVE_VERSION`.
- Ciphertext format: `pk1.<iv>.<tag>.<ct>` (base64url). The `pk1.` prefix is the format version; a value without prefix is legacy plaintext during the backfill.

**Code structure**

- All cryptography lives in `apps/api/src/platform/crypto/` behind an explicit repository-boundary **`UserCryptoService`** (bounded LRU DEK cache evicted on `deleteAccount`, DEK provisioned outside interactive `$transaction` blocks). **Blanket Prisma `$extends` `$allModels` interception is prohibited** because live queries rely on SQL `distinct: ["label"]` without `userId` (`transactions.repository.ts:721-730`), nested `account` selects (`transactions.repository.ts:706`), and 5 s interactive bulk transactions (`transactions.repository.ts:424-443`).
- Field registry: `encrypted-fields.config.ts` (same pattern as `id-prefixes.config.ts`).
- Repositories, `streamUserDataExport` (validating the DEK before emitting HTTP 200 chunk 1), and the cross-user Bridge cron pass `userId` explicitly to `UserCryptoService`. A write whose user cannot be resolved fails closed (`USER_CONTEXT_MISSING`), never in clear.

**Communication**

- `CryptoError extends PekuloError` with codes `KEK_MISSING`, `DEK_UNAVAILABLE`, `DECRYPT_FAILED`, `USER_CONTEXT_MISSING`; surfaced to clients as a generic 500.
- Log events: `crypto.boot_canary.ok|failed`, `crypto.dek.created`, `crypto.dek.shredded`, with `hashUserId`. Never plaintext or key material in logs, traces or GlitchTip.

**Process rules**

- Every new free-text column is classified in the registry (encrypted, or clear with a justification). A CI test diffs Prisma `String` fields against the registry, like `db:rls-migration-audit`.
- A PR touching `platform/crypto` passes the ADR-0019 nine-control checklist.
- The NFR-21 restore drill uses the escrowed KEK and replays the erasure ledger.
- Performance work starts with a profile (ADR-0020).
- **Erasure order:** the deletion request is appended to the erasure ledger as step 0, before the Bridge revoke. If the deletion later fails and is never retried, a restore still shreds the DEK — consistent with the user's request. The ledger is an append-only JSONL file on a Dokploy persistent volume, backed up separately from Supabase backups.

### A4 — Structure & Mapping

> Validated 2026-11-27.

**New files**

```
apps/api/src/platform/crypto/
  key-provider.ts · env-key-provider.ts      # KeyProvider interface; Dokploy env implementation (KMS later)
  envelope.ts · blind-index.ts               # AES-256-GCM with AAD; HKDF per-user HMAC blind index
  user-crypto.service.ts                     # Explicit repository-boundary service + bounded LRU DEK cache (no Prisma $extends)
  encrypted-fields.config.ts                 # field registry
  user-key.repository.ts · boot-canary.ts · erasure-ledger.ts
apps/api/prisma/schema/crypto.prisma         # UserKey (+ migration: RLS enabled 0 policies, cascade to auth.users)
apps/api/scripts/
  crypto-backfill.ts · crypto-rewrap-kek.ts · crypto-replay-erasure-ledger.ts
```

**FR → file mapping**

| Requirement                    | Surface                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| FR-49 (export)                 | `settings.export.ts` validates DEK before streaming and decrypts via `UserCryptoService`                             |
| FR-50 / NFR-7 (deletion)       | `settings.deletion.ts`, `erasure-ledger.ts`, `user-key.repository.ts`                                                |
| FR-31 → FR-34 (categorisation) | `llm-prompt-builder.ts`: label decrypted; `hashLabel` → keyed HMAC                                                   |
| FR-60 → FR-63 (Bridge sync)    | `bank-aggregator.module.ts` passing explicit `userId` to `UserCryptoService`                                         |
| FR-29 (CSV import)             | `UserCryptoService` + `label_bidx` for de-duplication (`accounts.label` kept clear)                                  |
| FR-65 (logos)                  | `distinct` on `label_bidx` / bounded-window in-memory dedup in `transactions.repository.ts`; guard on `merchant_key` |
| NFR-21 (restore drill)         | `docs/security.md` + ledger replay script                                                                            |

Advisory drops `advisory-encryption.ts` for `envelope.ts`.

**Integration boundaries** — `KeyProvider` (env now, EU KMS later); the erasure ledger on a Dokploy volume; Supabase backups (retention to be confirmed).

**Shared code** — stays in `apps/api`; `hashUserId` reused; the web `cache-crypto.ts` stays separate (different purpose).

### A5 — Validation

> Validated 2026-11-27 (final gate `[C]`).

- [x] Decisions fit together: encryption rides the existing Prisma layer (ADR-0012 / ADR-0013); ADR-0020 leaves the stack unchanged.
- [x] Every requirement in scope has a surface: FR-29, FR-31 → FR-34, FR-49, FR-50, FR-60 → FR-63, FR-65, NFR-21.
- [x] Security: the nine ADR-0019 controls are the review checklist.
- [x] Scale: 0.7 µs per field fits NFR-1, NFR-15, NFR-16.
- [x] No orphan decision.
- Oracle: `OK arch oracle: 65 FRs referenced` — after mapping FR-64 (story 6-9), a pre-existing E010 gap on the committed version.
- Structure validator (warn-only): heading drift predates the amendment, except the deliberate `Amendment 2026-11-27` heading.

### A6 — Watch Items

- **W-A1 — KEK custody.** The KEK is one Dokploy env var next to `DATABASE_URL` until the KMS trigger (ADR-0019 control 9). Re-assess at each new infrastructure access.
- **W-A2 — Launch schedule.** Encryption frozen by 2026-12-21; if it slips past 2026-12-28, defer to after 2027-01-08; fallback C if it threatens the 2027-01-31 goal.
- **W-A3 — Derived plaintext copies.** `merchant_logo_cache.merchant_key`, logs, OTel traces, GlitchTip events and export files must never carry decrypted labels.

### A7 — Residual Gaps

- **G-A1 — Supabase plan and backup retention unknown.** Blocks the "deleted even in our backups" claim until confirmed.
- **G-A2 — PRD amendment.** Rewrite NFR-31 (Bridge tokens are not stored) and add an NFR-34 for per-user field encryption + crypto-shredding, via `cadenz-course`.
- **G-A3 — Erasure ledger location.** Dokploy persistent volume assumed; confirm volume backup and retention.
- **G-A4 — Client-side private vault (E2EE).** Optional V2 premium feature; would trigger ADR-0020 rule 2.
- **G-A5 — `merchant_key` and person-to-person labels.** Decide in the implementing story how transfer labels between individuals are kept out of the shared cache.

### A8 — Foundation stories (Epic 13)

- **E13.A1 — Crypto foundation.** `platform/crypto` (KeyProvider, envelope with AAD, blind index, crypto context, Prisma extension, field registry), `user_keys` migration with RLS + cascade, boot canary, registry CI test. (ADR-0019 controls 1–6)
- **E13.A2 — Backfill and advisory migration.** Versioned backfill of existing rows, `label_bidx` + `distinct` switch, keyed HMAC for `llm_call_log.label_hash`, advisory moved to the per-user DEK. (controls 4, 5, 8)
- **E13.A3 — Crypto-shredding and erasure ledger.** Ledger as deletion step 0, DEK destroyed inside the deletion transaction, replay script, NFR-21 drill updated with the escrowed KEK, `docs/security.md` field list. (control 7)
