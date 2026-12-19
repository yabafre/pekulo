# Project Context: Pekulo

> Brownfield snapshot refreshed on 2026-12-19 (git SHA `cfdb9077`, Cadenz v7.6.1).
> Goal-based personal finance app — Persona #1: Alex. Central verb: _"set a compass, everything aligns"_.

## Monorepo & Toolchain

- **Workspaces** — Bun `1.3.14` (`bun.lock`) + Turborepo `^2.9.6` (`apps/*`, `packages/*`).
- **Lint & Format** — `oxlint` `1.62.0` + `oxfmt` `0.47.0` + custom plugin `@pekulo/oxlint-config` (4 invariant rules: NFR-8, FR-55, L168, L505). Git hooks via `lefthook`.
- **Env** — root `.env` / `.env.local` loaded via `dotenv-cli` (`dotenv -c -e .env -e .env.local --`).
- **CI** — `.github/workflows/{pr.yml,deploy.yml,e2e-mobile.yml}`.
- **TypeScript** — `^6.0.3` with shared presets in `@pekulo/tsconfig`.

## Apps

| App                                  | Stack                                                                                                                                                            | Purpose & Entry Points                                                                                                                                                                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`apps/web`** (`@pekulo/web`)       | Next.js `16.4.6` (App Router, Turbopack), React `19.3.0`, Tamagui `2.3.1`, `@zapaction/{core,query}`, `@orpc/client`, `@supabase/ssr`, `@sentry/nextjs` `11.9.0` | Web PWA + public landing/pricing/waitlist (`src/app/(public)/`, `(auth)/`, `(cap)/`, `(legal)/`, `api/`, `v1/`). Port `3002`.                                                                                                                               |
| **`apps/api`** (`@pekulo/api`)       | Bun + Elysia `1.4.28` + `@elysiajs/cors` + oRPC `1.14.1` + Prisma `7.8.0` (schema folder + prefixed IDs) + OpenTelemetry + `@sentry/bun`                         | Domain API (`src/main.ts`, `src/app.ts`). 16 modules: `accounts`, `advisory`, `bank-aggregator`, `compass`, `dashboard`, `health`, `holdings`, `hypothesis`, `llm`, `logos`, `milestones`, `monthly`, `realestate`, `settings`, `transactions`, `waitlist`. |
| **`apps/mobile`** (`@pekulo/mobile`) | Expo `~58.0.25`, `expo-router` `~58.0.31`, React Native `0.88.1`, React `19.3.0`, Tamagui `2.3.1`, `@orpc/client`, `@supabase/supabase-js`                       | Native iOS/Android client (`app/(tabs)/`, `login.tsx`, `parametres.tsx`, `ds/`, `sheets/`). Maestro E2E in CI.                                                                                                                                              |
| **`apps/prices`**                    | Python FastAPI `0.115.6` + Uvicorn + `yfinance` + `curl_cffi` Chrome session                                                                                     | Self-hosted Tier-1 quote microservice (`main.py`, Docker/Dokploy).                                                                                                                                                                                          |

## Shared Packages (`packages/*`)

| Package                 | Role                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@pekulo/contracts`     | oRPC contracts mirroring `apps/api` modules (ADR-0009, ADR-0011).                                                                                      |
| `@pekulo/finance`       | Zero-dep pure financial projection engine — exact Fisher real rates, net-of-fees, effective monthly compounding, 3 deterministic scenarios (ADR-0023). |
| `@pekulo/observability` | Shared Sentry event PII scrubbing helpers (story `11-6`).                                                                                              |
| `@pekulo/oxlint-config` | Custom oxlint rules enforcing tenant isolation & architecture invariants.                                                                              |
| `@pekulo/tsconfig`      | Shared TS presets and canonical TS version.                                                                                                            |
| `@pekulo/types`         | Shared domain TS types.                                                                                                                                |
| `@pekulo/ui`            | Pekulo Design System on Tamagui Core `2.3.1` (sole styling surface for web + mobile, ADR-0007).                                                        |
| `@pekulo/validators`    | Shared Zod validation schemas (including canonical transaction category taxonomy).                                                                     |
| `@pekulo/zod`           | Single monorepo source of Zod v4 + finance primitives.                                                                                                 |

## Database & Security

- **Database** — Supabase Postgres managed via **Prisma `7.8.0` migrations** (`apps/api/prisma/{schema,migrations}`, ADR-0012/ADR-0014). Audit scripts: `bun run db:rls-audit`, `bun run prisma:check`.
- **Tenant isolation** — `apps/api` connects with Supabase service role (bypasses RLS); isolation enforced by explicit `user_id` scoping + `no-prisma-query-without-user-id` oxlint rule (ADR-0013, `docs/security.md`).
- **Auth & Sessions** — Supabase Auth; web uses `HttpOnly` cookie sessions (`@supabase/ssr`, ADR-0018); mobile uses `expo-secure-store`.
- **Perimeter & Durability** — Elysia CORS + per-`userId` rate limiting + Postgres `webhook_inbox` durability (ADR-0022). Per-user envelope crypto roadmap in ADR-0019.
- **External Integrations** — Bridge (bank aggregator, ADR-0015), Yahoo/`apps/prices`/Boursorama/Twelve Data (price fallback chain), frankfurter.app (ECB FX), GlitchTip/Sentry + OpenTelemetry (ADR-0005), Dokploy (VPS).

## Test Pyramid & Quality Gates

- **`apps/web`** — Vitest `^3.2.6` (`test`) + Playwright `^1.52.0` + axe WCAG E2E (`bun run test:e2e:axe`).
- **`apps/api`** — `bun test` (unit + integration + `app.perimeter.test.ts`).
- **`apps/mobile`** — Jest `~30.5.2` (`bun run test:mobile`) + Maestro E2E.
- **`packages/ui`** — Vitest (`test:ui`) + axe (`test:ui:axe`) + visual snapshots (`test:ui:visual`).
- **Root checks** — `bun run lint`, `bun run format:check`, `bun run typecheck`, `bun run prisma:check`, `bun run db:rls-audit`.

## Key Constraints

- **Next.js 16** — Always check `apps/web/node_modules/next/dist/docs/` before modifying Next App Router APIs.
- **yfinance + `curl_cffi`** — `apps/prices/main.py` MUST keep the explicit Chrome-impersonating session (`curl_cffi`).
- **Orchestration boundary** — Component → Hook → Server Action / oRPC (ADR-0010).
- **Tamagui SSOT** — Run `bun run generate:tamagui-css` when changing `@pekulo/ui` tokens; design-token preview lives in `docs/ux-preview/`.
- **Runtime language** — TypeScript only; Rust adoption is gated by a measured trigger (ADR-0020).
- **Billing strategy** — Web Stripe over `subscription_grants` (Epic 14), mobile RevenueCat IAP (Epic 15, ADR-0021).
- **No AI buy/sell advice** — LLM surface is scoped to categorisation and private advisory (`ADR-0008`, `ADR-0016`, EU AI Act notice).

## Live Planning State

- **Active epic:** `14` (Web pre-sale, Stripe billing, real-euros projection & launch security) — umbrella `main`.
- **Completed:** Epics 0–12 + Epic 13 (except `13-1` in `review`) + `14-1` + `14-2` (78/99 stories `done`).
- **Entry points:** `docs/INDEX.md`, `docs/events/` (JSONL v5), `docs/state.yaml` (legacy v4 mirror, schema-valid), `docs/architecture.md`, `docs/epics.md`, `docs/security.md`.
