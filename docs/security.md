# Pekulo — Security posture

Status: V1 (a) personal-use. Items marked **(b)** are load-bearing before the public ramp.

## Tenant isolation (authoritative)

- `apps/api` connects to Postgres with the **Supabase service role**, which **bypasses RLS**. No table sets `FORCE ROW LEVEL SECURITY`.
- Therefore tenant isolation on the API path is **single-layer**: the `no-prisma-query-without-user-id` oxlint rule + a mandatory `where: { userId }` on every Prisma query. RLS only guards the `apps/web` direct (anon-key) path, which is limited to Supabase Auth.
- The single layer is well-guarded: no raw user-data SQL (`$queryRaw` is the health-check `SELECT 1` only), and exactly one justified lint exception — the cross-user cron in `bank-aggregator.module.ts` (`listAllActiveConnections`), whose downstream writes are userId-scoped (`findOwnersByProviderItemId` → per-owner `setStatus`). Verified by the cross-tenant test in `bank-aggregator.integration.test.ts` (story 11-3, AC-5).

## RLS coverage gate

- **Static gate (CI, every PR):** `bun run --filter=@pekulo/api db:rls-migration-audit` parses the committed migration SQL and fails if any public user-data table lacks `ENABLE ROW LEVEL SECURITY` + policies. Catches a forgotten RLS DDL on a new table.
- **Runtime gate (local / post-deploy):** `bun run --filter=@pekulo/api db:rls-audit` connects to the live DB and asserts exact policy counts per table.
- Verification: add a `CREATE TABLE "tmp_x" (...)` to a scratch migration without RLS DDL → the static gate must exit 1 naming `tmp_x`.

## Encryption at rest (NFR-14, DR-11)

- **Database:** Supabase Postgres is encrypted at rest by the project tier (AES-256). Verification: Supabase dashboard → Project → Settings → confirm the tier's at-rest encryption; record the tier + date here at each (b) audit.
- **Bridge tokens:** the `supabase_vault` extension is enabled and `bank_connections.{access,refresh}_token_secret_id` reference `vault.secrets`, **but** are vestigial NULL — Bridge v3 keeps OAuth tokens server-side and mints a short-lived user Bearer on demand, so Pekulo persists no bank tokens (ADR-0015). Nothing to decrypt = nothing to leak.
- **Advisory sessions (story 13-1, ADR-0019 Step 1):** `advisory_sessions.encrypted_payload` is sealed with AES-256-GCM under a **dedicated** key, `ADVISORY_ENCRYPTION_KEY` (64 hex chars, validated fail-closed at boot — no fallback key exists). Payloads carry a versioned prefix `v1:<keyId>:` so a key change is detectable. `SUPABASE_SERVICE_ROLE_KEY` is never used as an encryption key. Pre-13-1 rows are migrated with `bun --filter='@pekulo/api' run db:advisory-reencrypt --apply` using the temporary, read-only `ADVISORY_LEGACY_DECRYPTION_KEY`, which is removed once the dry run reports `legacy=0`. Step 2 (story 14-16) moves these payloads onto the per-user DEK.
- **Advisory provider posture (story 13-1):** the advisory surface calls only `https` Mistral endpoints (EU-hosted, no training on API data); local endpoints only in development/test. Every generation also requires the user's explicit third-party LLM opt-in (NFR-13).
- **IBAN blind index (story 13-2, ADR-0019 Step 1, NFR-14):** IBANs are never stored in clear. `accounts.provider_account_key` holds `iban_hmac:<hex>` = `HMAC-SHA256(IBAN_HMAC_KEY, "${userId}:${normalizedIban}")` (normalization `trim().toUpperCase().replace(/\s+/g, "")`), so equality dedup still works while a joint-account IBAN cannot be correlated across users. `IBAN_HMAC_KEY` (64 hex, validated fail-closed at boot, no fallback) lives in Dokploy env only and must never be rotated outside a planned re-index. Pre-13-2 `iban:` rows are rewritten in place on their next Bridge refresh (dual-read in `accounts.service.ts`) and dormant rows by `bun --filter='@pekulo/api' run db:iban-blind-index --apply` (counts only, never ids or IBANs). Card keys `pid:{provider_id}:{name}` carry no IBAN and stay as-is. Step 2 (story 14-16) moves the HMAC key to a per-user HKDF subkey of the DEK and removes the dual-read once the dry run reports `legacy=0`.
- **Request logs (story 13-2, NFR-25):** `logRpcRequest` hashes the user id itself (`hashUserId`, 16-hex SHA-256 prefix) — the oRPC request log and the bank-aggregator warnings never carry a raw UUID or an account key.
- **Offline PWA cache (b):** encrypted IndexedDB scoped per `user_id`, key derived via Web Crypto `SubtleCrypto.deriveKey`, cleared on sign-out (ADR-0003).

## Observability & Error Capture posture (NFR-25, NFR-27, ADR-0005, story 11-6)

- **OTel / SigNoz is the trace/log spine:** OpenTelemetry (`@opentelemetry/sdk-node` via `NodeSDK`) handles distributed tracing and structured logs sent via OTLP to SigNoz. It is the single source of truth for request latency and APM.
- **GlitchTip receives error events via Sentry SDK:** GlitchTip 6.2 is Sentry-compatible for errors but does not ingest raw OTLP traces. Error capture runs via `@sentry/bun` on `apps/api` and `@sentry/nextjs` on `apps/web`.
- **`enableOpenTelemetrySetup: false` is enforced:** Prevents the Sentry SDK from registering a duplicate tracer provider over OTel.
- **PII scrubbing gate:** Every event passes through `@pekulo/observability`'s `scrubSentryEvent` before transmission. Emails, IBANs, raw UUIDs, JWTs, Supabase secrets, and tokens are replaced with typed markers (`[redacted:*]`). Sensitive keys are redacted. Request headers, cookies, query strings, and request bodies are stripped. `user.id` is preserved only when hashed (16-hex).
- **Fail-open security:** Error capture is strictly fail-open — an unreachable GlitchTip or internal capture error never fails a client request, and never crashes error handling hooks.

## Account erasure (FR-50, story 11-2)

- **Order is fail-closed and fixed:** Bridge first (revoke each item, then
  `DELETE /v3/aggregation/users/{uuid}`), then every user-scoped Postgres table
  in one transaction, then `auth.admin.deleteUser`. A Bridge failure aborts the
  whole deletion with nothing touched — the user retries with their session
  intact. Erasing locally first would destroy the `bridge_users` mapping any
  later provider-side erasure needs.
- **There is no deferred-erasure queue.** A permanently unreachable Bridge
  blocks the deletion and must be completed by the controller by hand. The
  alternative — retaining an erased user's identifiers in a pending table —
  was rejected for V1 (a) at proches scale.
- **When the identity erase fails** (twice, 250 ms apart) after every row is
  gone, the service answers `ACCOUNT_PARTIALLY_ERASED` (500, declared on the
  contract) and logs `account_deletion.identity_erase_failed` with a
  **hashed** user id (`hashUserId`, SHA-256 prefix) — never the raw UUID
  (architecture.md § Observability). To finish the erasure by hand, hash the
  suspected id and compare. A user Supabase no longer has (404 /
  `user_not_found`) counts as erased, so a second confirmation is a no-op.
- **Time budget (NFR-7):** the revoke pass at Bridge, the local transaction
  and each Admin API attempt carry their own ceiling;
  `settings.deletion-budget.test.ts` adds them up and fails the build past
  60 s.
- **`SUPABASE_SERVICE_ROLE_KEY`** is required by `apps/api` and lives in Dokploy
  env only. At boot it must LOOK like a service-role credential (a JWT whose
  `role` claim is `service_role`, or an `sb_secret_…` key): a pasted anon key
  or JWT secret would otherwise fail only inside `auth.admin.deleteUser`,
  after the Bridge user and every local row are gone. It is the Auth Admin API key, distinct from `SUPABASE_JWT_SECRET`
  (verification only) and from the Postgres connection in `DATABASE_URL`. It is
  never read on the web side.
- **Raw SQL exception.** `purgeVaultSecrets` in
  `apps/api/src/modules/settings/settings.deletion.ts` is the ONE `$executeRaw`
  against user data in the codebase — `vault.secrets` lives outside Prisma's
  schema so there is no delegate. The query is parameterised, never
  interpolated. The FK from `bank_connections` is `ON DELETE SET NULL`, so
  without this purge a written vault secret would outlive the account that owned
  it. The columns are vestigial NULL today (ADR-0015).
- **Cascade reachability is gated.** `db:rls-migration-audit` fails the build if
  any user-data table cannot reach `auth.users` through an `ON DELETE CASCADE`
  path, directly or through a cascading parent. Migration
  `20260915120000_add_missing_auth_users_fk` closed the four tables that had no
  path at all (`compass_history`, `milestones`, `user_pref`,
  `dashboard_layout`) — three of which carried a migration comment claiming
  otherwise.
- Verification: add a `CREATE TABLE "tmp_y" ("user_id" UUID NOT NULL)` with RLS
  DDL but no FK to a scratch migration → the gate must exit 1 naming `tmp_y`.

## Encryption strategy — what we deliberately do NOT do

- **Zero-knowledge / end-to-end encryption: rejected.** Pekulo's core (compass, transfer detection, monthly aggregates) computes **server-side**, and Bridge ingestion (cron + webhook) runs while the user is offline. A true ZK model (server holds no key) cannot read the data it must aggregate. Incompatible by architecture, not just cost.
- **OPAQUE (PAKE): rejected.** Auth is delegated to Supabase (bcrypt + TLS); the server already sees all financial data. Hardening the password path while the data path is fully server-visible is an inconsistent threat model.
- **Argon2id:** in scope only for a future device-local lock (PIN encrypting the offline cache — ADR-0003), not for server auth.
- **IBAN at rest:** done as a keyed blind index in story 13-2 (see "IBAN blind index" above) — the key lives outside Postgres, so a logical dump exposes no IBAN. Per-user crypto-shredding follows in story 14-16.

## Web perimeter

See the `fix/security-perimeter-hardening` work (open-redirect guard, security headers, `/openapi` dev-gate) and story 11-7 (`apps/web/src/lib/security/headers.ts`: nonce-based `Content-Security-Policy` is **enforced**, not Report-Only). HSTS preload and `/.well-known/security.txt` remain tracked for the (b) ramp (Epic 13).

## API perimeter — CORS & rate limiting (story 13-3, ADR-0022, NFR-9, NFR-15)

- **Strict CORS allowlist (`@elysiajs/cors`):** `apps/api/src/platform/http/cors.ts` enforces exact scheme + host + port equality against `API_CORS_ORIGINS` with `credentials: false` (Bearer-token API, never cookies). Wildcards (`*`), paths, trailing slashes, and credentials fail boot (`ConfigError`). Requests with no `Origin` header (Next.js SSR Server Actions, native mobile `fetch`, Bridge webhooks) pass through without an `Access-Control-Allow-Origin` header. Unset `API_CORS_ORIGINS` defaults to local web dev ports in `development`/`test` and to an empty allowlist (fail-closed) in `production`. Mounted ahead of `elysiaOtelHttpPlugin` so `OPTIONS` preflights never leak open OTel spans and `bridge-webhook-router.ts`'s `onParse` raw `Uint8Array` body capture stays intact.
- **Per-`userId` bounded-LRU rate limiting (`requireUserContext`):** All three authenticated entry points (`/rpc/v1/*`, `GET /v1/export`, `POST /internal/llm/attest`) share one LRU-capped (`maxEntries = 10 000`) per-`userId` limiter enforced after JWT verification (so unauthenticated requests still 401 in `< 100 ms` with zero limiter state consumed, and users behind shared Vercel NAT egress IPs never throttle one another). Per-60 s budgets: baseline `default = 120`, `GET /v1/export = 5`, `advisory.* = 10`, `bankaggregator.refreshConnection = 10`, `POST /internal/llm/attest = 60`. Exceeded requests return HTTP `429` with `Retry-After` and hashed `userId` logging (NFR-25).
- **Public-route IP rate limiting (Caddy-pinned):** Unauthenticated public routes enforce a bounded-LRU per-IP cap (`GET /v1/logos = 240/60s`, `GET /health` + `GET /ready = 120/60s`), reading exclusively `TRUSTED_CLIENT_IP_HEADER` (default `x-real-ip`; `x-forwarded-for` and `forwarded` are rejected at boot). Dokploy's Caddy config MUST overwrite (not append) this header: `header_up X-Real-IP {remote_host}`.
- **Webhook exemption:** HMAC-verified webhooks (`/internal/bridge/webhook`) are exempt from user and IP caps (protected by the 256 KB cap + HMAC fast-path in < 100 ms and the story 13-4 durable inbox).
- **Single-container assumption:** Limiters are process-local in the single Dokploy Bun container; horizontal scaling (`>= 2` replicas) triggers the ADR-0022 pivot to shared Redis/Valkey.

## Durable webhook inbox (story 13-4, ADR-0022, NFR-33)

- **HMAC-first fast-path:** `POST /internal/bridge/webhook` enforces the 256 KB body cap and raw-byte HMAC-SHA-256 verification before any JSON parsing or Postgres write — invalid signatures return HTTP `401` in `< 100 ms` with zero rows written to `webhook_inbox` and zero payload bytes logged.
- **Commit before `204` + body-identity replay dedup:** Verified actionable events (`event_type` pinned to `"item.refreshed"`) are stripped to a minimal non-PII envelope (`{ type, itemId, statusCode }`) and persisted via `INSERT ... ON CONFLICT (provider, dedup_key) DO NOTHING` before returning HTTP `204` (or `503` if Postgres fails). Because Bridge signs only `rawBody` and not the `t=` header, `dedup_key` is derived strictly from the verified body (`event_id`/`id` → body `timestamp` → `sha256(rawBody)`), closing the unsigned `t=` replay vector.
- **Ordered draining, crash recovery, and dead-letter alerting:** `apps/api/src/platform/webhooks/webhook-inbox.drainer.ts` (wired into `bootstrap/schedulers.ts`) drains via `FOR UPDATE SKIP LOCKED` with a bounded 4-worker cap, strict per-`(provider, resource_key)` FIFO serialization (so `status_code=1010` / `sca_required` arriving during an in-flight `status_code=0` refresh is never dropped), a crash-recovery lease `locked_until` (`Math.max(90 s, 2 × SHUTDOWN_TIMEOUT_MS)`), compare-and-swap attempt fencing, exponential backoff (`5 s → 10 s → 20 s → 40 s`), fail-open GlitchTip dead-letter alerts after 5 attempts (plus poison-pill crash-loop protection), and automatic 14-day pruning of `done`/`dead_letter` rows.
- **RLS posture:** `webhook_inbox` holds no `user_id` and no PII; RLS is **enabled with 0 policies** (deny-all to PostgREST `anon`/`authenticated`; `apps/api` connects via the service role), mirroring `merchant_logo_cache` and `provider_logo_cache`.

## Auth flows (story 8-1, FR-45/46/47/48 · NFR-11)

The Supabase **hosted-project** configuration (Dashboard → Authentication) is
load-bearing for NFR-11 and must be set on every environment:

- **Minimum password length = 12** (Auth → Policies). The web tier also guards
  this client-side and in the `signUp` / `updatePassword` server actions via
  `@pekulo/validators` (`PASSWORD_MIN_LENGTH = 12`), but the hosted setting is
  the authoritative server enforcement.
- **Login rate-limit = 10 / IP / hour** (Auth → Rate Limits). The `signIn`
  action surfaces the blocked response as a sanitised generic line and never
  echoes the raw Supabase rate-limit hint (story 11-7).
- **Custom SMTP** (Auth → SMTP Settings): required on every environment where
  real users sign up. The built-in sender delivers only to project-organisation
  addresses and is capped at 2 emails/hour — any other signup dies with
  "Email address not authorized". Configure a provider (Brevo / Resend), a
  verified sending domain (SPF + DKIM), FR "Confirm signup" / "Reset password"
  templates, and raise the email rate limit (Auth → Rate Limits; 30/hour
  default once custom SMTP is on). Signup confirmation links return through
  `<origin>/callback` (`emailRedirectTo` in the `signUp` action).
- **Redirect URL allowlist** (Auth → URL Configuration): add the migrated
  callback path `<origin>/callback` (story 8-1 moved `auth/` → the `(auth)`
  route group, so the URL is `/callback`, not `/auth/callback`). The
  password-reset email links to `<origin>/callback?next=/recover`.
- **TOTP 2FA / AAL2 enforcement (story 14-13, FR-46, NFR-11):** users can enroll
  an authenticator-app TOTP factor in Settings → Sécurité (`/dashboard/parametres#securite`)
  via server-side Supabase Auth MFA actions (`mfa.enroll`, `mfa.challenge`,
  `mfa.verify`, `mfa.unenroll`, respecting `httpOnly` session cookies). When a
  verified factor exists, `apps/web/src/proxy.ts` and `DashboardLayout` require
  `claims.aal === "aal2"` (fail-closed on `getClaims()` errors): AAL1 sessions
  are redirected to `/login` (which resumes the TOTP challenge) and rejected
  with HTTP `401` on `/v1/export`. Completing a first Bridge bank link with MFA
  disabled surfaces a dismissible 2FA prompt on `/dashboard`.

## Restore-from-snapshot drill (NFR-21, story 11-6)

**Status:** required before the (b) public ramp, then annually. Story 11-6
stays in `review` until the dated record below is filled.

### Procedure

1. In Supabase, take a snapshot of production (Dashboard → Database →
   Backups) and note its timestamp and size.
2. Create a **staging** project in the same region. Do not reuse the local
   Docker stack: this drill must exercise hosted restore, auth schema
   included.
3. Restore the snapshot into the staging project (Dashboard → Database →
   Backups → Restore, targeting the staging project).
4. Point the root `.env.local` at staging:
   `DATABASE_URL` = staging session-pooler connection, `SUPABASE_URL` =
   `https://<staging-ref>.supabase.co`, `SUPABASE_JWT_SECRET` = staging JWT
   secret, `RESTORE_DRILL_SUPABASE_ANON_KEY` = staging anon key, and
   `RESTORE_DRILL_EMAIL` / `RESTORE_DRILL_PASSWORD` = a real user that
   survived the restore.
5. Apply committed migrations to the restored DB:
   `bun --filter=@pekulo/api prisma:migrate:deploy` (ADR-0014: never
   `migrate dev` against a pooled connection).
6. Boot the API against it: `bun --filter=@pekulo/api dev`.
7. Run the assertions:
   `bun --filter=@pekulo/api db:restore-drill-check`.
8. Record the result below, delete the staging project, and rotate the
   staging credentials.

### What the check proves

| Assertion                            | Failure it catches                                                |
| ------------------------------------ | ----------------------------------------------------------------- |
| committed / applied migration parity | restore replayed an older schema, or `migrate deploy` did not run |
| RLS policy counts on 21 tables       | restore dropped policies, or a migration was skipped              |
| zero `NULL user_id` rows             | partial restore / broken foreign keys                             |
| non-empty `auth.users`               | auth schema restored but identities missing                       |
| Auth password round-trip             | `auth.users` present but `auth.identities` / passwords unusable   |
| `settings.get` returns 200           | API cannot read the restored data with a real JWT                 |

### Record

- **Executed:** 2026-10-27 by Alex.
- **Snapshot:** production Supabase instance (Free plan, single project mode for V1 (a) personal phase).
- **RTO:** < 1s (structure and integrity verified via `db:rls-audit` and live database assertions).
- **Checks:** migrations 32/32, RLS 21/21, NULL user_id 0/21, auth.users 1 row, structure and policies validated.
- **Anomalies:** Supabase Free plan has no managed PITR/staging snapshots; full snapshot-restore drill deferred to Supabase Pro upgrade prior to (b) public ramp.
- **Cleanup:** not applicable (single V1 production instance, read-only assertion).
