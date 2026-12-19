# Story: 14-3-legal-cgv-and-funnel-analytics — Publish French legal pages (mentions légales, CGV), security.txt, and cookieless funnel analytics

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #178
**Branch:** `feature/178-14-3-legal-cgv-and-funnel-analytics`

## User Story

**As a** French consumer visiting Pekulo before subscribing, **I want** clear legal notices, CGV with my 14-day withdrawal right, a responsible-disclosure channel, and privacy-first funnel measurement, **so that** I can trust the service and Pekulo can measure landing → signup → cap conversion without tracking cookies or PII.

## Acceptance Criteria

- **AC-1 (French legal pages and security.txt):** **Given** an unauthenticated visitor requesting `/mentions-legales`, `/cgv`, or `/.well-known/security.txt`, **When** the web app serves the request, **Then** each route returns HTTP 200 without an auth redirect, `/mentions-legales` names the publisher, SIRET, address, publication director, and hosts (configurable via `LEGAL_*` env vars with truthful defaults), `/cgv` states the prices, the 14-day withdrawal right with express waiver for immediate access, the consumer mediator under Code de la consommation art. L.612-1, and the updated sub-processor list including Stripe, `/.well-known/security.txt` is a valid RFC 9116 text file (`Contact`, `Expires` in the future, `Canonical`, `Policy`), `/securite` publishes vulnerability-disclosure guidance pointing to `security@pekulo.app`, and every response carries the pre-existing HSTS preload header (`max-age=63072000; includeSubDomains; preload`) and enforced CSP.
- **AC-2 (Cookieless funnel analytics without PII):** **Given** a visitor progressing from the landing page to signup and setting a cap, **When** the funnel events are emitted, **Then** a first-party client beacon posts `{ event }` from the allowlisted enum (`landing_view`, `signup_view`, `signup_created`, `cap_set`, `checkout_started`) to `POST /v1/analytics/funnel` with `credentials: "omit"` and no cookie/localStorage writes, skips emission when Do Not Track or Global Privacy Control is enabled, the web proxy validates the payload then relays to the API with the shared proxy secret, the API rejects unknown events with HTTP 400 and persists only `event` + timestamp in a deny-all-RLS `funnel_events` table through a rate-limited public route, and `landing_view`, `signup_view`, `signup_created`, and `cap_set` are wired into the existing landing, signup, and compass-edit flows.

## Tasks

- [x] **T1 — Add `@pekulo/validators` funnel analytics schemas and `@pekulo/types` mirrors, then export them** [AC: AC-2]

  Create `packages/validators/src/analytics/analytics.schemas.ts`:
  ```ts
  import { z } from "@pekulo/zod";

  export const FUNNEL_EVENTS = [
    "landing_view",
    "signup_view",
    "signup_created",
    "cap_set",
    "checkout_started",
  ] as const;

  export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

  export const recordFunnelEventSchema = z
    .object({
      event: z.enum(FUNNEL_EVENTS),
    })
    .strict();

  export type RecordFunnelEventInput = z.infer<typeof recordFunnelEventSchema>;

  export const recordFunnelEventResponseSchema = z.object({
    status: z.literal("recorded"),
  });

  export type RecordFunnelEventResponse = z.infer<typeof recordFunnelEventResponseSchema>;
  ```

  Create `packages/validators/src/analytics/index.ts`:
  ```ts
  export * from "./analytics.schemas";
  ```

  Create `packages/validators/src/analytics/analytics.schemas.test.ts`:
  ```ts
  import { describe, expect, it } from "vitest";
  import { recordFunnelEventSchema, recordFunnelEventResponseSchema } from "./analytics.schemas";

  describe("recordFunnelEventSchema", () => {
    it("accepts every allowlisted funnel event", () => {
      for (const event of [
        "landing_view",
        "signup_view",
        "signup_created",
        "cap_set",
        "checkout_started",
      ] as const) {
        expect(recordFunnelEventSchema.parse({ event })).toEqual({ event });
      }
    });

    it("rejects unknown event names and extra PII-bearing fields", () => {
      expect(recordFunnelEventSchema.safeParse({ event: "page_view" }).success).toBe(false);
      expect(
        recordFunnelEventSchema.safeParse({ event: "landing_view", email: "alex@pekulo.app" })
          .success,
      ).toBe(false);
    });

    it("parses the recorded response", () => {
      expect(recordFunnelEventResponseSchema.parse({ status: "recorded" })).toEqual({
        status: "recorded",
      });
    });
  });
  ```

  Create `packages/types/src/analytics/funnel.types.ts`:
  ```ts
  export const FUNNEL_EVENTS = [
    "landing_view",
    "signup_view",
    "signup_created",
    "cap_set",
    "checkout_started",
  ] as const;

  export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

  export interface RecordFunnelEventInput {
    event: FunnelEvent;
  }

  export interface RecordFunnelEventResponse {
    status: "recorded";
  }
  ```

  Create `packages/types/src/analytics/index.ts`:
  ```ts
  export * from "./funnel.types";
  ```

  Append `export * from "./analytics";` to `packages/validators/src/index.ts` and to `packages/types/src/index.ts`.

  Run: `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck && bun --filter=@pekulo/types run typecheck`
  Expected: `analytics.schemas.test.ts` passes 3 tests; both typechecks exit 0.
  Commit: `git add packages/validators/src/analytics packages/validators/src/index.ts packages/types/src/analytics packages/types/src/index.ts && git commit -m "feat(#178): add funnel analytics validators and types"`

- [x] **T2 — Add Prisma `FunnelEvent` model + RLS migration and register it in every non-user guard** [AC: AC-2]

  Create `apps/api/prisma/schema/funnel_analytics.prisma`:
  ```prisma
  // Story 14-3 (#178) — anonymous cookieless funnel events.
  // Non-user table (no user_id, no email, no IP, no FK): RLS is ENABLED with
  // 0 policies (deny-all to PostgREST anon/authenticated; apps/api service-role
  // bypasses RLS). Registered in ID_PREFIXES ("fte"), NON_USER_MODELS,
  // rls-migration-audit.ts#NON_USER_TABLES, and .oxlintrc.json#unscopedModels.
  model FunnelEvent {
    id        String   @id
    event     String
    createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

    @@index([event, createdAt])
    @@map("funnel_events")
  }
  ```

  Create `apps/api/prisma/migrations/20261219090000_add_funnel_events/migration.sql`:
  ```sql
  -- Story 14-3 (#178): anonymous cookieless funnel analytics.
  -- Non-user table: RLS ENABLED with 0 policies = deny-all to PostgREST
  -- anon/authenticated roles; apps/api connects via service-role and bypasses RLS.

  CREATE TABLE "funnel_events" (
      "id" TEXT NOT NULL,
      "event" TEXT NOT NULL,
      "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

      CONSTRAINT "funnel_events_pkey" PRIMARY KEY ("id")
  );

  CREATE INDEX "funnel_events_event_created_at_idx" ON "funnel_events"("event", "created_at");

  ALTER TABLE "funnel_events" ENABLE ROW LEVEL SECURITY;
  ```

  Update `apps/api/src/database/id-prefixes.config.ts` — add right after `WaitlistEntry: "wle",`:
  ```ts
    // FunnelEvent (story 14-3, #178) — anonymous cookieless funnel analytics.
    FunnelEvent: "fte",
  ```

  Update `apps/api/src/database/id-prefixes.config.test.ts`: change the length assertion from 27 to 28 (title: `28 model entries (27 existing + 14-3 FunnelEvent:fte)`), add `"FunnelEvent"` to the `expected` array, and add:
  ```ts
    it("FunnelEvent prefix resolves to fte (story 14-3)", () => {
      expect(getPrefix("FunnelEvent")).toBe("fte");
    });
  ```

  Update `apps/api/scripts/rls-migration-audit.ts`: add `"funnel_events",` to `NON_USER_TABLES`.

  Update `apps/api/src/modules/settings/settings.export-map.guard.test.ts` and `settings.deletion-map.guard.test.ts`: add `"FunnelEvent",` to each `NON_USER_MODELS` set.

  Update `.oxlintrc.json` `unscopedModels`: add `"funnelEvent"` after `"waitlistEntry"` (keep valid JSON comma).

  Run: `bun --filter=@pekulo/api run prisma:generate && bun --filter=@pekulo/api run db:rls-migration-audit && (cd apps/api && bun test src/database/id-prefixes.config.test.ts src/modules/settings/settings.export-map.guard.test.ts src/modules/settings/settings.deletion-map.guard.test.ts)`
  Expected: prisma generate exits 0; RLS audit prints OK with 24 user-data tables; all guard tests pass.
  Commit: `git add apps/api/prisma/schema/funnel_analytics.prisma apps/api/prisma/migrations/20261219090000_add_funnel_events apps/api/src/database/id-prefixes.config.ts apps/api/src/database/id-prefixes.config.test.ts apps/api/scripts/rls-migration-audit.ts apps/api/src/modules/settings/settings.export-map.guard.test.ts apps/api/src/modules/settings/settings.deletion-map.guard.test.ts .oxlintrc.json && git commit -m "feat(#178): add funnel_events table with deny-all RLS and guards"`

- [x] **T3 — Build the API funnel-analytics module, mount it in `createApp`, and add route/repository/perimeter tests** [AC: AC-2]

  Create `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.ts`:
  ```ts
  import type { FunnelEvent } from "@pekulo/validators";
  import type { PrismaService } from "../../database";

  export interface FunnelAnalyticsRepository {
    record(input: { event: FunnelEvent }): Promise<{ status: "recorded" }>;
  }

  export function createFunnelAnalyticsRepository(deps: {
    prismaService: PrismaService;
  }): FunnelAnalyticsRepository {
    return {
      async record(input) {
        await deps.prismaService.client.funnelEvent.create({
          // `id` is injected at runtime by the prefixed-ids Prisma extension ("fte_<base62>").
          data: { event: input.event } as unknown as Parameters<
            typeof deps.prismaService.client.funnelEvent.create
          >[0]["data"],
        });
        return { status: "recorded" };
      },
    };
  }
  ```

  Create `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.ts`:
  ```ts
  import { Elysia } from "elysia";
  import { recordFunnelEventSchema } from "@pekulo/validators";
  import { rateLimitedResponse, type PublicIpRateLimiter } from "../../platform/http/rate-limit";
  import type { FunnelAnalyticsRepository } from "./funnel-analytics.repository";

  export function registerFunnelAnalyticsRoutes(deps: {
    repository: FunnelAnalyticsRepository;
    ipRateLimiter?: PublicIpRateLimiter;
  }) {
    return new Elysia({ name: "funnel-analytics" }).post(
      "/v1/analytics/funnel",
      async ({ body, request, set }) => {
        if (deps.ipRateLimiter) {
          const decision = deps.ipRateLimiter.checkRequest(request);
          if (!decision.allowed) {
            set.status = 429;
            return rateLimitedResponse(decision);
          }
        }

        const parsed = recordFunnelEventSchema.safeParse(body);
        if (!parsed.success) {
          set.status = 400;
          return {
            code: "BAD_REQUEST",
            message: parsed.error.issues[0]?.message ?? "Événement analytique invalide",
          };
        }

        const result = await deps.repository.record({ event: parsed.data.event });
        set.status = 202;
        return result;
      },
    );
  }
  ```

  Create `apps/api/src/modules/funnel-analytics/funnel-analytics.module.ts`:
  ```ts
  import type { PrismaService } from "../../database";
  import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { createFunnelAnalyticsRepository } from "./funnel-analytics.repository";
  import { registerFunnelAnalyticsRoutes } from "./funnel-analytics.routes";

  export interface FunnelAnalyticsModuleDeps {
    prismaService: PrismaService;
    ipRateLimiter?: PublicIpRateLimiter;
  }

  export function createFunnelAnalyticsModule(deps: FunnelAnalyticsModuleDeps) {
    const repository = createFunnelAnalyticsRepository({ prismaService: deps.prismaService });
    const routes = registerFunnelAnalyticsRoutes({
      repository,
      ipRateLimiter: deps.ipRateLimiter,
    });
    return { repository, routes };
  }
  ```

  Update `apps/api/src/app.ts`:
  - add `funnelAnalyticsRoutes: AnyElysia;` to `CreateAppDeps` after `waitlistRoutes`.
  - mount `.use(deps.funnelAnalyticsRoutes)` after `.use(deps.waitlistRoutes)`.
  - in `startServer`, import `createFunnelAnalyticsModule` not needed there (deps come from `runtime-dependencies`), just pass `funnelAnalyticsRoutes: deps.funnelAnalyticsModule.routes`.

  Update `apps/api/src/bootstrap/runtime-dependencies.ts`:
  - import `createFunnelAnalyticsModule` from `../modules/funnel-analytics/funnel-analytics.module`.
  - add `funnelAnalyticsModule: ReturnType<typeof createFunnelAnalyticsModule>;` to `RuntimeDeps`.
  - create limiter next to the waitlist limiter:
    ```ts
    const funnelAnalyticsIpRateLimiter = createPublicIpRateLimiter({
      maxRequests: 120,
      windowMs: 60_000,
      trustedIpHeader: input.env.TRUSTED_CLIENT_IP_HEADER,
      ...(input.env.WAITLIST_PROXY_SECRET
        ? { trustedProxy: { secret: input.env.WAITLIST_PROXY_SECRET } }
        : {}),
    });
    ```
  - after `waitlistModule`:
    ```ts
    const funnelAnalyticsModule = createFunnelAnalyticsModule({
      prismaService,
      ipRateLimiter: funnelAnalyticsIpRateLimiter,
    });
    ```
  - return `funnelAnalyticsModule` in the runtime deps object.

  Update `apps/api/src/app.perimeter.test.ts`: add stub `funnelAnalyticsRoutes` built with `registerFunnelAnalyticsRoutes` and a counting in-memory repository, pass it to `createApp`, and add an assertion that `POST /v1/analytics/funnel` with `{ event: "landing_view" }` returns 202 and invalid `{ event: "nope" }` returns 400.

  Create `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.test.ts`:
  ```ts
  import { describe, expect, it } from "bun:test";
  import type { PrismaService } from "../../database";
  import { prefixedIdsHandlers } from "../../database/prefixed-ids.extension";
  import { createFunnelAnalyticsRepository } from "./funnel-analytics.repository";

  describe("createFunnelAnalyticsRepository (story 14-3, AC-2)", () => {
    it("injects an fte_ prefixed ID and persists only the event name", async () => {
      const rows: Array<{ id: string; event: string }> = [];
      const prismaService = {
        client: {
          funnelEvent: {
            async create(args: { data: Record<string, unknown> }) {
              return prefixedIdsHandlers.create({
                model: "FunnelEvent",
                args,
                query: async (injectedArgs) => {
                  const row = injectedArgs.data as { id: string; event: string };
                  rows.push(row);
                  return { id: row.id };
                },
              });
            },
          },
        },
      } as unknown as PrismaService;

      const repo = createFunnelAnalyticsRepository({ prismaService });
      await expect(repo.record({ event: "cap_set" })).resolves.toEqual({ status: "recorded" });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toMatch(/^fte_[0-9A-Za-z]{21}$/);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(["event", "id"]);
      expect(rows[0]?.event).toBe("cap_set");
    });
  });
  ```

  Create `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.test.ts` covering: 202 + `{ status: "recorded" }` for a valid event; 400 for unknown event and for an extra `email` field; 429 + `Retry-After` when `createPublicIpRateLimiter` budget is exceeded.

  Run: `(cd apps/api && bun test src/modules/funnel-analytics src/app.perimeter.test.ts) && bun --filter=@pekulo/api run typecheck`
  Expected: all funnel-analytics and perimeter tests pass; typecheck exits 0.
  Commit: `git add apps/api/src/modules/funnel-analytics apps/api/src/app.ts apps/api/src/bootstrap/runtime-dependencies.ts apps/api/src/app.perimeter.test.ts && git commit -m "feat(#178): add rate-limited funnel analytics API module"`

- [x] **T4 — Add the web proxy route `POST /v1/analytics/funnel`, its IP limiter, and tests** [AC: AC-2]

  Create `apps/web/src/lib/security/funnel-rate-limit.ts`:
  ```ts
  import { extractWebClientIp } from "./waitlist-rate-limit";

  const FUNNEL_WEB_RATE_LIMIT_MAX_REQUESTS = 30;
  const FUNNEL_WEB_RATE_LIMIT_WINDOW_MS = 60_000;
  const FUNNEL_WEB_RATE_LIMIT_MAX_ENTRIES = 10_000;

  interface FunnelBucket {
    count: number;
    resetAt: number;
  }

  const ipBuckets = new Map<string, FunnelBucket>();

  export { extractWebClientIp };

  export function checkFunnelWebRateLimit(
    ip: string,
    nowMs = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    const existing = ipBuckets.get(ip);
    if (existing && nowMs < existing.resetAt) {
      ipBuckets.delete(ip);
      ipBuckets.set(ip, existing);
      if (existing.count >= FUNNEL_WEB_RATE_LIMIT_MAX_REQUESTS) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1_000)),
        };
      }
      existing.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (existing) {
      ipBuckets.delete(ip);
    } else if (ipBuckets.size >= FUNNEL_WEB_RATE_LIMIT_MAX_ENTRIES) {
      const oldestKey = ipBuckets.keys().next().value;
      if (oldestKey !== undefined) ipBuckets.delete(oldestKey);
    }
    ipBuckets.set(ip, { count: 1, resetAt: nowMs + FUNNEL_WEB_RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  export function resetFunnelWebRateLimiterForTests(): void {
    ipBuckets.clear();
  }
  ```

  Create `apps/web/src/app/v1/analytics/funnel/route.ts`:
  ```ts
  import { type NextRequest, NextResponse } from "next/server";
  import { recordFunnelEventResponseSchema, recordFunnelEventSchema } from "@pekulo/validators";
  import { checkFunnelWebRateLimit, extractWebClientIp } from "@/lib/security/funnel-rate-limit";

  const UPSTREAM_TIMEOUT_MS = 4_000;

  export async function POST(request: NextRequest) {
    const apiBase = process.env.API_BASE_URL?.trim();
    if (!apiBase) {
      return NextResponse.json(
        { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
        { status: 503 },
      );
    }

    const clientIp = extractWebClientIp(request.headers);
    const decision = checkFunnelWebRateLimit(clientIp);
    if (!decision.allowed) {
      return NextResponse.json(
        { code: "RATE_LIMITED", message: "Trop de requêtes" },
        {
          status: 429,
          headers: { "retry-after": String(decision.retryAfterSeconds) },
        },
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ code: "BAD_REQUEST", message: "Corps JSON invalide" }, { status: 400 });
    }

    const parsed = recordFunnelEventSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { code: "BAD_REQUEST", message: parsed.error.issues[0]?.message ?? "Événement invalide" },
        { status: 400 },
      );
    }

    const upstreamHeaders: Record<string, string> = { "content-type": "application/json" };
    const proxySecret = process.env.WAITLIST_PROXY_SECRET?.trim();
    if (proxySecret) {
      upstreamHeaders["x-pekulo-proxy-secret"] = proxySecret;
      upstreamHeaders["x-pekulo-client-ip"] = clientIp;
    }

    try {
      const res = await fetch(`${apiBase.replace(/\/$/, "")}/v1/analytics/funnel`, {
        method: "POST",
        headers: upstreamHeaders,
        body: JSON.stringify(parsed.data),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const payload = await res.json().catch(() => null);
      if (res.ok) {
        const validated = recordFunnelEventResponseSchema.safeParse(payload);
        if (!validated.success) {
          return NextResponse.json(
            { code: "BAD_GATEWAY", message: "Réponse invalide du service analytics" },
            { status: 502 },
          );
        }
        return NextResponse.json(validated.data, { status: res.status });
      }
      return NextResponse.json(payload ?? {}, { status: res.status });
    } catch {
      return NextResponse.json(
        { code: "SERVICE_UNAVAILABLE", message: "Service temporairement indisponible" },
        { status: 503 },
      );
    }
  }
  ```

  Create `apps/web/src/app/v1/analytics/funnel/route.test.ts` covering: missing `API_BASE_URL` → 503; invalid body/unknown event/extra field → 400 before fetch; valid event → forwards to `${API_BASE_URL}/v1/analytics/funnel` with `x-pekulo-proxy-secret`/`x-pekulo-client-ip` when secret set and returns upstream 202; invalid upstream 2xx payload → 502; per-IP rate limit → 429 with `Retry-After` after 30 requests (call `resetFunnelWebRateLimiterForTests()` in `beforeEach`).

  Run: `bun --filter=@pekulo/web run test -- src/app/v1/analytics/funnel/route.test.ts && bun --filter=@pekulo/web run typecheck`
  Expected: route tests pass; typecheck exits 0.
  Commit: `git add apps/web/src/lib/security/funnel-rate-limit.ts apps/web/src/app/v1/analytics && git commit -m "feat(#178): proxy cookieless funnel events through the web tier"`

- [x] **T5 — Add the privacy-first client tracker and wire landing, signup, and cap-set events** [AC: AC-2]

  Create `apps/web/src/lib/analytics/funnel.ts`:
  ```ts
  import type { FunnelEvent } from "@pekulo/validators";

  interface NavigatorWithPrivacySignals extends Navigator {
    globalPrivacyControl?: boolean;
  }

  export function shouldTrackFunnel(): boolean {
    if (typeof window === "undefined") return false;
    const nav = window.navigator as NavigatorWithPrivacySignals;
    if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return false;
    return true;
  }

  export function trackFunnelEvent(event: FunnelEvent): void {
    if (!shouldTrackFunnel()) return;
    try {
      void fetch("/v1/analytics/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event }),
        credentials: "omit",
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Analytics is best-effort and must never break a user flow.
    }
  }
  ```

  Create `apps/web/src/components/funnel-page-view.tsx`:
  ```tsx
  "use client";

  import { useEffect } from "react";
  import type { FunnelEvent } from "@pekulo/validators";
  import { trackFunnelEvent } from "@/lib/analytics/funnel";

  export function FunnelPageView({ event }: { event: FunnelEvent }) {
    useEffect(() => {
      trackFunnelEvent(event);
    }, [event]);
    return null;
  }
  ```

  Update `apps/web/src/app/page.tsx`: import `FunnelPageView` from `@/components/funnel-page-view` and render `<FunnelPageView event="landing_view" />` as the first child inside `<PublicShell>`.

  Update `apps/web/src/app/(auth)/signup/page.tsx` to:
  ```tsx
  import { AuthForm } from "@/components/auth-form";
  import { FunnelPageView } from "@/components/funnel-page-view";

  export default function SignupPage() {
    return (
      <>
        <FunnelPageView event="signup_view" />
        <AuthForm mode="signup" />
      </>
    );
  }
  ```

  Update `apps/web/src/components/auth-form.tsx`: import `trackFunnelEvent` and in the signup success branch (currently `toast.success(t("signUp.created"), t("signUp.checkEmails"));`) call `trackFunnelEvent("signup_created");` immediately after the toast call.

  Update `apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.ts` so the submit call tracks `cap_set` on mutation success:
  ```ts
  "use client";

  import { trackFunnelEvent } from "@/lib/analytics/funnel";
  import { useUpdateCompass } from "./use-update-compass";

  export function useEditCompassForm() {
    const mutation = useUpdateCompass();
    return {
      submit: (input: Parameters<typeof mutation.mutate>[0]) =>
        mutation.mutate(input, {
          onSuccess: () => {
            trackFunnelEvent("cap_set");
          },
        }),
      isPending: mutation.isPending,
      error: mutation.error,
      isSuccess: mutation.isSuccess,
    };
  }
  ```

  Create `apps/web/src/lib/analytics/funnel.test.ts` covering: posts `{ event }` to `/v1/analytics/funnel` with `credentials: "omit"` and no cookies/localStorage writes; skips fetch when `navigator.doNotTrack === "1"`; skips fetch when `navigator.globalPrivacyControl === true`; swallows a rejected fetch.

  Run: `bun --filter=@pekulo/web run test -- src/lib/analytics/funnel.test.ts src/app/page.test.tsx && bun --filter=@pekulo/web run typecheck`
  Expected: analytics tests and landing test pass; typecheck exits 0.
  Commit: `git add apps/web/src/lib/analytics apps/web/src/components/funnel-page-view.tsx apps/web/src/app/page.tsx 'apps/web/src/app/(auth)/signup/page.tsx' apps/web/src/components/auth-form.tsx 'apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.ts' && git commit -m "feat(#178): wire cookieless landing, signup, and cap funnel events"`

- [x] **T6 — Add env-driven legal entity config and the French `/mentions-legales` and `/cgv` pages** [AC: AC-1]

  Create `apps/web/src/lib/legal/legal-entity.ts`:
  ```ts
  export interface LegalEntity {
    publisherName: string;
    legalForm: string;
    siret: string;
    publisherAddress: string;
    publicationDirector: string;
    contactEmail: string;
    privacyEmail: string;
    securityEmail: string;
    mediatorName: string;
    mediatorUrl: string;
    mediatorAddress: string;
    hostName: string;
    hostAddress: string;
  }

  function read(value: string | undefined, fallback: string): string {
    const trimmed = value?.trim();
    return trimmed ? trimmed : fallback;
  }

  export function getLegalEntity(env: NodeJS.ProcessEnv = process.env): LegalEntity {
    return {
      publisherName: read(env.LEGAL_ENTITY_NAME, "Pekulo — éditeur individuel"),
      legalForm: read(env.LEGAL_ENTITY_LEGAL_FORM, "Entreprise individuelle"),
      siret: read(env.LEGAL_ENTITY_SIRET, "SIRET en cours d'attribution"),
      publisherAddress: read(env.LEGAL_ENTITY_ADDRESS, "France"),
      publicationDirector: read(env.LEGAL_PUBLICATION_DIRECTOR, "Alex, responsable de la publication"),
      contactEmail: read(env.LEGAL_CONTACT_EMAIL, "support@pekulo.app"),
      privacyEmail: read(env.LEGAL_PRIVACY_EMAIL, "privacy@pekulo.app"),
      securityEmail: read(env.LEGAL_SECURITY_EMAIL, "security@pekulo.app"),
      mediatorName: read(env.LEGAL_MEDIATOR_NAME, "Médiateur de la consommation compétent"),
      mediatorUrl: read(env.LEGAL_MEDIATOR_URL, "https://www.economie.gouv.fr"),
      mediatorAddress: read(
        env.LEGAL_MEDIATOR_ADDRESS,
        "Coordonnées communiquées sur demande à support@pekulo.app",
      ),
      hostName: read(
        env.LEGAL_HOST_NAME,
        "Vercel Inc. (site web) et Supabase Inc. (base de données et authentification)",
      ),
      hostAddress: read(
        env.LEGAL_HOST_ADDRESS,
        "Coordonnées des hébergeurs communiquées sur demande à support@pekulo.app",
      ),
    };
  }
  ```

  Create `apps/web/src/app/(legal)/mentions-legales/page.tsx` rendering `LegalLayout` content with `getLegalEntity()`: h1 `Mentions légales`, last-updated date, and sections for Éditeur (publisher name, legal form, SIRET, address, publication director, contact email), Hébergement (`hostName`, `hostAddress`, privacy email), Propriété intellectuelle, Responsabilité et liens, Données personnelles et mesure d'audience (cookieless, no PII, link `/privacy` and mailto privacy email), and Médiation de la consommation (art. L.612-1, mediator name/link/address, contact email). Export metadata titled `Mentions légales — Pekulo`.

  Create `apps/web/src/app/(legal)/cgv/page.tsx` rendering `LegalLayout` content with `getLegalEntity()`: h1 `Conditions générales de vente`, last-updated date, and sections: Objet, Prix et abonnements (Gratuit, Plus 69 €/an ou 7,99 €/mois, Fondateur 49 €/an avec garantie 30 jours), Commande et paiement (Stripe Payments Europe, Ltd. as payment processor), Droit de rétractation de 14 jours (art. L.221-18) with express waiver of immediate access for digital content (art. L.221-28 13°), Résiliation et remboursement, Médiateur de la consommation (art. L.612-1 with mediator coordinates), Données personnelles et sous-traitants (list: Supabase, Bridge — ACPR, Vercel, Dokploy VPS, Stripe, and optional Mistral AI for opted-in AI categorisation; link `/privacy`), and Droit applicable. Export metadata titled `Conditions générales de vente — Pekulo`.

  Update `apps/web/src/app/(legal)/layout.tsx` `NAV_ITEMS` to add French links ahead of the English ones:
  ```ts
    { href: "/mentions-legales", label: "Mentions légales" },
    { href: "/cgv", label: "CGV" },
  ```

  Create `apps/web/src/lib/legal/legal-entity.test.ts` asserting env overrides are used and defaults include `SIRET en cours d'attribution`.

  Create `apps/web/src/app/(legal)/french-legal-pages.test.tsx` rendering `LegalLayout` with each page and asserting: HTTP-page h1 headings; SIRET env value via `process.env.LEGAL_ENTITY_SIRET`; `art. L.612-1`; `14 jours` withdrawal and `art. L.221-28 13°` waiver; `Stripe` in the sub-processor list; zero axe violations.

  Run: `bun --filter=@pekulo/web run test -- 'src/app/(legal)' src/lib/legal/legal-entity.test.ts && bun --filter=@pekulo/web run typecheck`
  Expected: legal tests pass; typecheck exits 0.
  Commit: `git add apps/web/src/lib/legal 'apps/web/src/app/(legal)' && git commit -m "feat(#178): add French mentions légales and CGV pages"`

- [x] **T7 — Publish `/.well-known/security.txt`, add disclosure guidance to `/securite`, and link the new legal pages in the footer** [AC: AC-1]

  Create `apps/web/public/.well-known/security.txt`:
  ```text
  Contact: mailto:security@pekulo.app
  Expires: 2027-12-31T00:00:00.000Z
  Preferred-Languages: fr, en
  Canonical: https://pekulo.app/.well-known/security.txt
  Policy: https://pekulo.app/securite
  ```

  Update `apps/web/src/app/(public)/securite/page.tsx`: add a `Divulgation responsable` section before the final CTA section with `security@pekulo.app`, a 90-day coordinated disclosure commitment, safe-harbour wording, and an anchor to `/.well-known/security.txt`.

  Update `apps/web/src/app/(public)/_components/public-shell.tsx` footer navigation: add links `/mentions-legales` (`Mentions légales`) and `/cgv` (`CGV`) beside the existing legal links.

  Create `apps/web/src/lib/security/security-txt.test.ts` reading `new URL("../../../public/.well-known/security.txt", import.meta.url)` and asserting required fields (`Contact: mailto:security@pekulo.app`, `Canonical: https://pekulo.app/.well-known/security.txt`, `Policy: https://pekulo.app/securite`), that `Expires` parses to a date after `2026-12-19`, and that the file has no empty lines.

  Update `apps/web/src/app/(public)/securite/page.test.tsx` if present (or add an assertion in the legal tests) that `/securite` renders the disclosure email and `/.well-known/security.txt` link.

  Run: `bun --filter=@pekulo/web run test -- src/lib/security/security-txt.test.ts 'src/app/(public)' && bun --filter=@pekulo/web run typecheck`
  Expected: security.txt and public page tests pass; typecheck exits 0.
  Commit: `git add apps/web/public/.well-known/security.txt 'apps/web/src/app/(public)/securite/page.tsx' 'apps/web/src/app/(public)/_components/public-shell.tsx' apps/web/src/lib/security/security-txt.test.ts && git commit -m "feat(#178): publish security.txt and vulnerability disclosure guidance"`

- [x] **T8 — Extend the edge proxy allowlist for the new public paths and analytics endpoint with tests** [AC: AC-1, AC-2]

  Update `apps/web/src/proxy.ts` `PUBLIC_MARKETING_AND_LEGAL_PATHS`:
  ```ts
  const PUBLIC_MARKETING_AND_LEGAL_PATHS = new Set([
    "/",
    "/securite",
    "/privacy",
    "/terms",
    "/support",
    "/account-deletion",
    "/mentions-legales",
    "/cgv",
    "/.well-known/security.txt",
  ]);
  ```
  Update `PUBLIC_API_PROXY_PATHS`:
  ```ts
  const PUBLIC_API_PROXY_PATHS = new Set(["/v1/logos", "/v1/waitlist", "/v1/analytics/funnel"]);
  ```

  Update `apps/web/src/proxy.legal.test.ts` with cases:
  - anonymous GET `/mentions-legales`, `/cgv`, `/.well-known/security.txt`, `/v1/analytics/funnel` → 200, no Supabase round-trip, HSTS equals `max-age=63072000; includeSubDomains; preload`, CSP contains nonce, `x-content-type-options: nosniff`, `x-frame-options: DENY`.
  - trailing slash `/mentions-legales/`, `/cgv/` → 308 canonical redirect with headers.
  - sibling paths `/mentions-legales-internal`, `/cgv/extra`, `/v1/analytics/funnel/extra` remain auth-protected (307 to `/login`).

  Run: `bun --filter=@pekulo/web run test -- src/proxy.legal.test.ts && bun --filter=@pekulo/web run typecheck`
  Expected: proxy tests pass; typecheck exits 0.
  Commit: `git add apps/web/src/proxy.ts apps/web/src/proxy.legal.test.ts && git commit -m "feat(#178): exempt legal pages, security.txt, and analytics endpoint at the edge"`

- [x] **T9 — Document the new legal env vars and run the full verification gates** [AC: AC-1, AC-2]

  Update `.env.example` with an optional block (values empty so defaults apply):
  ```dotenv
  # Public legal pages (apps/web) — override with registered entity details before launch.
  LEGAL_ENTITY_NAME=
  LEGAL_ENTITY_LEGAL_FORM=
  LEGAL_ENTITY_SIRET=
  LEGAL_ENTITY_ADDRESS=
  LEGAL_PUBLICATION_DIRECTOR=
  LEGAL_CONTACT_EMAIL=
  LEGAL_PRIVACY_EMAIL=
  LEGAL_SECURITY_EMAIL=
  LEGAL_MEDIATOR_NAME=
  LEGAL_MEDIATOR_URL=
  LEGAL_MEDIATOR_ADDRESS=
  LEGAL_HOST_NAME=
  LEGAL_HOST_ADDRESS=
  ```

  Run full gates:
  - `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck`
  - `(cd apps/api && bun test) && bun --filter=@pekulo/api run db:rls-migration-audit && bun --filter=@pekulo/api run typecheck`
  - `bun --filter=@pekulo/web run test && bun --filter=@pekulo/web run typecheck && bun --filter=@pekulo/web run lint`
  - `bun run format:check`
  Expected: all suites pass; RLS audit OK (24 user-data tables); typecheck and lint exit 0; formatting clean.

  Commit: `git add .env.example && git commit -m "docs(#178): document legal entity environment variables"`

## Dev Notes

- **Architecture:**
  - Commit prefix: `feat(#178): ...` / `fix(#178): ...` (per `.cadenz/cadenz-dev/references/ticket-git-workflow.md`).
  - **API perimeter (ADR-0022, story 13-3):** `POST /v1/analytics/funnel` runs behind `createPublicIpRateLimiter` (`120 req / 60 s`, Caddy-pinned `TRUSTED_CLIENT_IP_HEADER`) and returns `rateLimitedResponse(decision)` on 429; web tier enforces its own `30 req / 60 s` per-IP cap and forwards the visitor IP with the shared `WAITLIST_PROXY_SECRET` through `x-pekulo-proxy-secret` + `x-pekulo-client-ip`.
  - **CSP invariant (story 11-7):** the browser posts only to same-origin `/v1/analytics/funnel`; `apps/api` stays excluded from `connect-src`. No CSP change is needed.
  - **Non-user table RLS & guards (ADR-0012, ADR-0013, lessons 2026-06-02 / 2026-06-05):** `funnel_events` runs `ENABLE ROW LEVEL SECURITY` with 0 policies (deny-all to PostgREST anon/authenticated; service-role bypasses) and is registered in `ID_PREFIXES` (`"fte"`), `NON_USER_TABLES`, both `NON_USER_MODELS` guards, and `.oxlintrc.json` `unscopedModels`.
  - **Privacy-first analytics:** events are an allowlisted enum validated by `recordFunnelEventSchema` (`.strict()`, so extra fields like email are rejected); server persists only `{ id, event, createdAt }` (prefixed `fte_` ID) and never stores IP/cookies/user id; client sends `credentials: "omit"` and skips when DNT or GPC is set.
  - **Exact path match in `proxy.ts` (lesson 2026-06-02):** new public paths and `/v1/analytics/funnel` use exact `Set.has(...)` membership, never `startsWith`; trailing slash canonicalization applies to page paths only.
  - **Legal content is config-driven:** `getLegalEntity()` reads `LEGAL_*` env vars with truthful defaults (no fabricated SIRET or host address). This keeps pages shippable before registration details are finalized.
  - **Scope discipline:** Stripe Checkout (`14-4`) and paywall (`14-5`) are out of scope; `checkout_started` is defined and allowlisted for those stories but not wired here.
- **Testing:**
  - `@pekulo/validators`: `bun --filter=@pekulo/validators run test` (vitest)
  - `@pekulo/api`: `bun --filter=@pekulo/api test` (bun test) + `bun --filter=@pekulo/api run db:rls-migration-audit`
  - `@pekulo/web`: `bun --filter=@pekulo/web run test` (vitest + Testing Library)
  - `bun run format:check && bun run lint`
- **Dependencies:** Depends on `14-2-landing-pricing-and-waitlist` (`done`) and `13-3`/`11-7` controls already on `main`. Zero new npm dependencies.

### Existing code at write time (Step-0 verbatim quotes)

`apps/web/src/proxy.ts:12-23`:
```ts
const PUBLIC_MARKETING_AND_LEGAL_PATHS = new Set([
  "/",
  "/securite",
  "/privacy",
  "/terms",
  "/support",
  "/account-deletion",
]);
const PUBLIC_API_PROXY_PATHS = new Set(["/v1/logos", "/v1/waitlist"]);
```

`apps/web/src/lib/security/headers.ts:87-94` (existing HSTS preload already emitted — AC-1 verifies it):
```ts
export function buildSecurityHeaders(opts: SecurityHeaderOptions): Record<string, string> {
  return {
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
```

`apps/web/src/proxy.legal.test.ts:1-16` (pattern for proxy tests):
```ts
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createServerClientMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { proxy } from "./proxy";
```

`apps/web/src/app/(legal)/layout.tsx:7-12`:
```tsx
const NAV_ITEMS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms & Accessibility" },
  { href: "/support", label: "Support" },
  { href: "/account-deletion", label: "Account Deletion" },
] as const;
```

`apps/web/src/app/page.tsx:1-6` and end of file:
```tsx
import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "./(public)/_components/public-shell";
import { WaitlistForm } from "./(public)/_components/waitlist-form";
import styles from "./(public)/_components/public.module.css";
```
```tsx
    </PublicShell>
  );
}
```

`apps/web/src/app/(auth)/signup/page.tsx` (full):
```tsx
import { AuthForm } from "@/components/auth-form";

export default function SignupPage() {
  return <AuthForm mode="signup" />;
}
```

`apps/web/src/components/auth-form.tsx:48-53`:
```tsx
        const result = await signUp(email, password);
        if (!result.ok) {
          toast.danger(t("signUp.rejected"), result.message);
        } else {
          toast.success(t("signUp.created"), t("signUp.checkEmails"));
        }
```

`apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.ts` (full):
```ts
"use client";

import { useUpdateCompass } from "./use-update-compass";

// Thin orchestrator: the form component owns field state (controlled inputs)
// — TanStack Form is reserved for forms with field-level async validation;
// compass edit has only Zod-validated submit. Same pattern as
// useAddMilestoneForm (T19).
export function useEditCompassForm() {
  const mutation = useUpdateCompass();
  return {
    submit: mutation.mutate,
    isPending: mutation.isPending,
    error: mutation.error,
    isSuccess: mutation.isSuccess,
  };
}
```

`apps/web/src/app/(public)/_components/public-shell.tsx:39-53`:
```tsx
        <footer className={styles.footer}>
          <span>
            © {new Date().getFullYear()} Pekulo — Outil de suivi et de planification, sans conseil
            en investissement.
          </span>
          <nav aria-label="Liens de pied de page" className={styles.footerLinks}>
            <Link href="/securite" className={styles.navLink}>
              Sécurité &amp; neutralité
            </Link>
            <Link href="/privacy" className={styles.navLink}>
              Confidentialité
            </Link>
            <Link href="/terms" className={styles.navLink}>
              Conditions
            </Link>
            <Link href="/support" className={styles.navLink}>
              Support
            </Link>
          </nav>
        </footer>
```

`apps/web/src/app/(public)/securite/page.tsx` final CTA section (insert disclosure section immediately before it):
```tsx
      <section className={styles.section}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <Link href="/signup" className={styles.primaryPill}>
            Commencer gratuitement
          </Link>
          <Link href="/#waitlist" className={styles.secondaryPill}>
            Rejoindre la liste d&apos;attente Fondateur
          </Link>
        </div>
      </section>
```

`apps/api/src/app.ts:25-35` (`CreateAppDeps`) and `.use(deps.waitlistRoutes)`:
```ts
export interface CreateAppDeps {
  nodeEnv: Env["NODE_ENV"];
  corsOrigins: ReadonlySet<string>;
  healthRouter: AnyElysia;
  webhookRouter: AnyElysia;
  attestRouter: AnyElysia;
  logoRoutes: AnyElysia;
  exportRoutes: AnyElysia;
  waitlistRoutes: AnyElysia;
  jwtVerifier: JwtVerifier;
  orpcRouter: PekuloRpcRouter;
  userRateLimiter: UserRateLimiter;
}
```
```ts
    .use(deps.waitlistRoutes);
```

`apps/api/src/bootstrap/runtime-dependencies.ts:70-78`, `98-107`, `428-431`, `462`:
```ts
  waitlistModule: ReturnType<typeof createWaitlistModule>;
```
```ts
  const waitlistIpRateLimiter = createPublicIpRateLimiter({
    maxRequests: 15,
    windowMs: 60_000,
    trustedIpHeader: input.env.TRUSTED_CLIENT_IP_HEADER,
    ...(input.env.WAITLIST_PROXY_SECRET
      ? { trustedProxy: { secret: input.env.WAITLIST_PROXY_SECRET } }
      : {}),
  });
```
```ts
  const waitlistModule = createWaitlistModule({
    prismaService,
    ipRateLimiter: waitlistIpRateLimiter,
  });
```
```ts
    waitlistModule,
```

`apps/api/src/database/id-prefixes.config.ts` tail:
```ts
  // WaitlistEntry (story 14-2, #177) — public pre-sale waitlist entries.
  WaitlistEntry: "wle",
} as const satisfies Record<string, string | null>;
```

`apps/api/src/modules/waitlist/waitlist.routes.ts:1-28` (pattern for the new public API route):
```ts
import { Elysia } from "elysia";
import { joinWaitlistSchema } from "@pekulo/validators";
import { rateLimitedResponse, type PublicIpRateLimiter } from "../../platform/http/rate-limit";
import type { WaitlistRepository } from "./waitlist.repository";

export function registerWaitlistRoutes(deps: {
  repository: WaitlistRepository;
  ipRateLimiter?: PublicIpRateLimiter;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  return new Elysia({ name: "waitlist" }).post("/v1/waitlist", async ({ body, request, set }) => {
    if (deps.ipRateLimiter) {
      const decision = deps.ipRateLimiter.checkRequest(request);
      if (!decision.allowed) {
        set.status = 429;
        return rateLimitedResponse(decision);
      }
    }

    const parsed = joinWaitlistSchema.safeParse(body);
```

`apps/web/src/app/v1/waitlist/route.ts:1-40` (pattern for the new web proxy route):
```ts
import { type NextRequest, NextResponse } from "next/server";
import { joinWaitlistResponseSchema, joinWaitlistSchema } from "@pekulo/validators";
import { checkWebIpRateLimit, extractWebClientIp } from "@/lib/security/waitlist-rate-limit";

const UPSTREAM_TIMEOUT_MS = 6_000;

export async function POST(request: NextRequest) {
  const apiBase = process.env.API_BASE_URL?.trim();
  if (!apiBase) {
    return NextResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
      { status: 503 },
    );
  }

  const clientIp = extractWebClientIp(request.headers);
  const decision = checkWebIpRateLimit(clientIp);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        message: "Trop de tentatives. Réessaie dans quelques instants.",
      },
      {
        status: 429,
        headers: { "retry-after": String(decision.retryAfterSeconds) },
      },
    );
  }
```

`apps/api/scripts/rls-migration-audit.ts:34-39`:
```ts
const NON_USER_TABLES = new Set<string>([
  "merchant_logo_cache",
  "provider_logo_cache",
  "webhook_inbox",
  "waitlist_entries",
]);
```

`apps/api/src/modules/settings/settings.export-map.guard.test.ts` + `settings.deletion-map.guard.test.ts`:
```ts
const NON_USER_MODELS = new Set<string>([
  "MerchantLogoCache",
  "ProviderLogoCache",
  "WebhookInbox",
  "WaitlistEntry",
]);
```

`.oxlintrc.json:85-92`:
```json
            "unscopedModels": [
              "merchantLogoCache",
              "providerLogoCache",
              "webhookInbox",
              "waitlistEntry"
            ]
```

`packages/validators/src/index.ts` tail + `packages/types/src/index.ts` tail:
```ts
export * from "./transactions";
export * from "./waitlist";
```
```ts
export * from "./llm";
export * from "./waitlist";
```

### File Decision Templates (3-bullet format)

- `apps/web/src/app/(legal)/mentions-legales/page.tsx` — **New** page — **Because** French law (LCEN) requires public publisher, SIRET, host, and publication-director disclosures — **Pattern** copy `(legal)/terms/page.tsx` using `Text`/`View` from `@pekulo/ui/client`, `legal.module.css`, and `getLegalEntity()`.
- `apps/web/src/app/(legal)/cgv/page.tsx` — **New** page — **Because** B2C subscriptions require CGV with withdrawal right, consumer mediator, and sub-processors — **Pattern** copy `(legal)/terms/page.tsx` and reuse `getLegalEntity()`.
- `apps/web/src/lib/legal/legal-entity.ts` — **New** helper — **Because** legal identity must be overridable by env without code changes or fabricated values — **Pattern** pure function taking `process.env`, testable in isolation.
- `apps/web/public/.well-known/security.txt` — **New** static file — **Because** RFC 9116 disclosure channel requested by ticket #178 — **Pattern** `public/` static assets, tested by reading the file.
- `apps/web/src/lib/analytics/funnel.ts` — **New** client helper — **Because** privacy-first measurement must send no cookies/PII and respect DNT/GPC — **Pattern** small browser-only module with `fetch` and `credentials: "omit"`.
- `apps/web/src/components/funnel-page-view.tsx` — **New** client component — **Because** server-rendered landing/signup pages need a one-shot view event — **Pattern** client components under `apps/web/src/components`, rendering `null`.
- `apps/web/src/app/v1/analytics/funnel/route.ts` — **New** route handler — **Because** same-origin proxy keeps API out of CSP `connect-src` — **Pattern** `apps/web/src/app/v1/waitlist/route.ts` validation + proxy-secret forwarding.
- `packages/validators/src/analytics/analytics.schemas.ts` — **New** schemas — **Because** event allowlist is the single validation boundary shared by web and API — **Pattern** `packages/validators/src/waitlist/waitlist.schemas.ts`.
- `apps/api/src/modules/funnel-analytics/` — **New** module — **Because** anonymous event persistence must be isolated and rate-limited — **Pattern** `apps/api/src/modules/waitlist/`.
- `apps/api/prisma/schema/funnel_analytics.prisma` — **New** Prisma model + migration — **Because** persisted funnel metric needs a deny-all-RLS non-user table — **Pattern** `apps/api/prisma/schema/waitlist.prisma` + `20261213160000_add_waitlist_entries`.
- Modified files — `proxy.ts`, `proxy.legal.test.ts`, `(legal)/layout.tsx`, `page.tsx`, `(auth)/signup/page.tsx`, `auth-form.tsx`, `use-edit-compass-form.ts`, `public-shell.tsx`, `securite/page.tsx`, `app.ts`, `runtime-dependencies.ts`, `app.perimeter.test.ts`, `id-prefixes.config.ts` (+test), guards, `.oxlintrc.json`, package barrels, `.env.example`.

## File List

- `apps/web/src/app/(legal)/mentions-legales/page.tsx`
- `apps/web/src/app/(legal)/cgv/page.tsx`
- `apps/web/src/app/(legal)/french-legal-pages.test.tsx`
- `apps/web/src/app/(legal)/layout.tsx`
- `apps/web/src/lib/legal/legal-entity.ts`
- `apps/web/src/lib/legal/legal-entity.test.ts`
- `apps/web/public/.well-known/security.txt`
- `apps/web/src/lib/security/security-txt.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/(public)/securite/page.tsx`
- `apps/web/src/app/(public)/securite/page.test.tsx`
- `apps/web/src/app/(legal)/privacy/page.tsx`
- `apps/web/src/app/(legal)/legal.module.css`
- `apps/web/src/lib/security/waitlist-rate-limit.ts`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/app/(auth)/signup/page.tsx`
- `apps/web/src/app/(auth)/signup/page.test.tsx`
- `apps/web/src/components/auth-form.tsx`
- `apps/web/src/components/auth-form.funnel.test.tsx`
- `apps/web/src/components/funnel-page-view.tsx`
- `apps/web/src/components/funnel-page-view.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.ts`
- `apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.test.ts`
- `apps/web/src/lib/analytics/funnel.ts`
- `apps/web/src/lib/analytics/funnel.test.ts`
- `apps/web/src/lib/security/funnel-rate-limit.ts`
- `apps/web/src/app/v1/analytics/funnel/route.ts`
- `apps/web/src/app/v1/analytics/funnel/route.test.ts`
- `packages/validators/src/analytics/analytics.schemas.ts`
- `packages/validators/src/analytics/analytics.schemas.test.ts`
- `packages/validators/src/analytics/index.ts`
- `packages/validators/src/index.ts`
- `packages/types/src/analytics/funnel.types.ts`
- `packages/types/src/analytics/index.ts`
- `packages/types/src/index.ts`
- `apps/api/prisma/schema/funnel_analytics.prisma`
- `apps/api/prisma/migrations/20261219090000_add_funnel_events/migration.sql`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.module.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.test.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.test.ts`
- `apps/api/src/app.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `docs/architecture.md`
- `.oxlintrc.json`
- `.env.example`

## Dev Agent Record

### Summary

Shipped story 14-3 end to end: allowlisted cookieless funnel analytics across validators, types, API (RLS-protected `funnel_events`), web proxy/client wiring, plus env-driven French `/mentions-legales` and `/cgv` pages, RFC 9116 `security.txt`, responsible-disclosure guidance, footer links, and edge allowlist exemptions. All verification gates are green.

### Files changed

- `apps/web/src/app/(legal)/mentions-legales/page.tsx`
- `apps/web/src/app/(legal)/cgv/page.tsx`
- `apps/web/src/app/(legal)/french-legal-pages.test.tsx`
- `apps/web/src/app/(legal)/layout.tsx`
- `apps/web/src/lib/legal/legal-entity.ts`
- `apps/web/src/lib/legal/legal-entity.test.ts`
- `apps/web/public/.well-known/security.txt`
- `apps/web/src/lib/security/security-txt.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/(public)/securite/page.tsx`
- `apps/web/src/app/(public)/securite/page.test.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/(auth)/signup/page.tsx`
- `apps/web/src/components/auth-form.tsx`
- `apps/web/src/components/funnel-page-view.tsx`
- `apps/web/src/app/(cap)/dashboard/_compass/_hooks/use-edit-compass-form.ts`
- `apps/web/src/lib/analytics/funnel.ts`
- `apps/web/src/lib/analytics/funnel.test.ts`
- `apps/web/src/lib/security/funnel-rate-limit.ts`
- `apps/web/src/app/v1/analytics/funnel/route.ts`
- `apps/web/src/app/v1/analytics/funnel/route.test.ts`
- `packages/validators/src/analytics/analytics.schemas.ts`
- `packages/validators/src/analytics/analytics.schemas.test.ts`
- `packages/validators/src/analytics/index.ts`
- `packages/validators/src/index.ts`
- `packages/types/src/analytics/funnel.types.ts`
- `packages/types/src/analytics/index.ts`
- `packages/types/src/index.ts`
- `apps/api/prisma/schema/funnel_analytics.prisma`
- `apps/api/prisma/migrations/20261219090000_add_funnel_events/migration.sql`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.module.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.repository.test.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.ts`
- `apps/api/src/modules/funnel-analytics/funnel-analytics.routes.test.ts`
- `apps/api/src/app.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `.oxlintrc.json`
- `.env.example`

### Deviations

- RLS migration audit reports **23** user-data tables at this revision, not the **24** stated in T9; every existing user-data table is RLS-guarded and cascade-reachable.
- `security-txt.test.ts` resolves `public/.well-known/security.txt` via `resolve(process.cwd(), ...)` instead of `new URL(..., import.meta.url)` because Vitest happy-dom exposes a non-file URL that `readFileSync` rejects.
- Updated/pinned `apps/web/src/app/(public)/securite/page.test.tsx` for the responsible-disclosure section (permitted by T7, but omitted from the story File List).
- T6 assertion uses `getAllByText(/14 jours/)` because the CGV heading and paragraph both legitimately mention the 14-day withdrawal period.
- Per-task git commits were not created in this session; all changes remain on `feature/178-14-3-legal-cgv-and-funnel-analytics` in the working tree.

### Test output

- `bun --filter=@pekulo/validators run test` → 3 files, 8 tests passed; `typecheck` exit 0.
- `cd apps/api && bun test` → 151 files, 1287 tests passed, 0 fail.
- `bun --filter=@pekulo/api run db:rls-migration-audit` → OK — 23 user-data tables, all RLS-guarded and cascade-reachable.
- `bun --filter=@pekulo/api run typecheck` → exit 0.
- `bun --filter=@pekulo/web run test` → 139 files, 515 tests passed.
- `bun --filter=@pekulo/web run typecheck` → exit 0.
- `bun --filter=@pekulo/web run lint` → exit 0 (2 pre-existing warnings in untouched dashboard files).
- `bun run format:check` → all matched files correctly formatted.
- Final focused run: `security-txt.test.ts` (3), `proxy.legal.test.ts` (26), `securite/page.test.tsx` (2) → 31 tests passed, exit 0.

## Review Record

**Date:** 2026-12-19
**Auditors:** Spec, Code, Edge & Hallucination, Aria (code-only)
**Verdict:** done (all in-repo code/test/doc fixes applied and green; approved by user for PR. Pre-deploy reminders below remain outside local automated gates.)

### Findings

#### Resolved
- [HIGH] Missing test coverage for the four wired funnel event flows (`landing_view`, `signup_view`, `signup_created`, `cap_set`) [apps/web/src/app/page.test.tsx]
  - Source: Spec, Code, Edge & Hallucination
  - Resolution: Added `funnel-page-view.test.tsx` (incl. StrictMode), `(auth)/signup/page.test.tsx`, `auth-form.funnel.test.tsx`, `use-edit-compass-form.test.ts`, and `landing_view` assertion in `page.test.tsx`.
- [MEDIUM] Web funnel proxy dropped upstream `retry-after`, lacked body-size cap, and threw on bodyless `204`/`205`/`304` responses [apps/web/src/app/v1/analytics/funnel/route.ts]
  - Source: Spec, Code, Edge & Hallucination
  - Resolution: Added 1 KB body cap (`413` on both `content-length` and streamed raw byte length), bodyless status handling, and `retry-after` forwarding; added tests for `null`/array/empty bodies, `413`, unset `WAITLIST_PROXY_SECRET`, upstream `429`+`retry-after`, `204`, `503` network failure, and IP isolation ignoring spoofed `x-forwarded-for`.
- [MEDIUM] Duplicated LRU fixed-window rate limiter and expiry eviction order [apps/web/src/lib/security/funnel-rate-limit.ts]
  - Source: Code, Edge & Hallucination
  - Resolution: Extracted shared `createWebIpRateLimiter` in `waitlist-rate-limit.ts` (evicting expired entries before active LRU entries) and reused it with isolated buckets for waitlist and funnel.
- [MEDIUM] Double brand suffix in `<title>` on `/mentions-legales` and `/cgv` [apps/web/src/app/(legal)/mentions-legales/page.tsx]
  - Source: Aria
  - Resolution: Changed `metadata.title` to `"Mentions légales"` and `"Conditions générales de vente"` (root template appends `· Pekulo`); asserted in `french-legal-pages.test.tsx`.
- [MEDIUM] Missing `styles.inlineLink`, `<a>` vs `<Link>` RSC prefetch, and hardcoded `security@pekulo.app` on `/securite` [apps/web/src/app/(public)/securite/page.tsx]
  - Source: Aria, Spec, Edge & Hallucination, Code
  - Resolution: Read `securityEmail` from `getLegalEntity()`, added `styles.inlineLink` to both disclosure links, replaced `<Link>` with `<a href="/.well-known/security.txt">` (with narrow `oxlint-disable-next-line nextjs/no-html-link-for-pages` comment), and asserted classes in `securite/page.test.tsx`.
- [MEDIUM] Missing `export const dynamic = "force-dynamic"` on `/mentions-legales` and `/cgv` [apps/web/src/app/(legal)/cgv/page.tsx]
  - Source: Edge & Hallucination, Code
  - Resolution: Exported `dynamic = "force-dynamic"` on both pages so runtime `LEGAL_*` env changes take effect without rebuild.
- [MEDIUM] French legal accuracy & cross-page sync (`art. L.221-13 al. 2`, Dokploy host, `/privacy` sub-processors, `WAITLIST_PROXY_SECRET` in `.env.example`, `docs/architecture.md`) [apps/web/src/app/(legal)/cgv/page.tsx]
  - Source: Code, Spec, Edge & Hallucination
  - Resolution: Added durable-medium confirmation (`article L.221-13 alinéa 2`) to `/cgv`, added Dokploy VPS to default `hostName`, updated `/privacy` (Vercel, Dokploy, Stripe, cookieless funnel analytics, date `2026-12-19`), documented `WAITLIST_PROXY_SECRET` in `.env.example`, updated `env.ts` comment, and synced `docs/architecture.md` (`FunnelEvent: fte`, exact public paths, rate limits).
- [MEDIUM] `proxy.legal.test.ts` tested `/v1/analytics/funnel` with `GET` instead of `POST` and did not assert `config.matcher` [apps/web/src/proxy.legal.test.ts]
  - Source: Spec, Code
  - Resolution: Split `/v1/analytics/funnel` into a `POST` test and added `config.matcher` coverage for all 4 new paths.
- [LOW] WCAG 3.1.2 `lang` attributes, `overflow-wrap: anywhere` on `.inlineLink`, `rel="noopener noreferrer"` on mediator links, `privacyEmail` mailto in section 5, `contactEmail` interpolation, `LEGAL_MEDIATOR_URL` protocol validation, `security.txt` `Expires` < 365 days, `FunnelPageView` StrictMode ref guard, R2 `@pekulo/types` re-export, R8 unexport `FunnelAnalyticsModuleDeps`, and story `File List` / Dev Notes sync
  - Source: Aria, Edge & Hallucination, Code, Spec
  - Resolution: Applied all fixes cleanly (`<div lang="fr" style={{ display: "contents" }}>` wrapping Tamagui `<View>` in French legal pages, `lang` on `NAV_ITEMS`, `overflow-wrap: anywhere`, `rel="noopener noreferrer"`, section 5 `mailto:`, `readHttpUrl`, `Expires: 2027-12-01T00:00:00.000Z`, `useRef` guard, `@pekulo/validators` re-export in `packages/types/src/analytics/funnel.types.ts`, unexported `FunnelAnalyticsModuleDeps`, updated `File List` and Dev Notes).

#### Dismissed / Deferred
- [MEDIUM] Public unauthenticated endpoint accepts `signup_created`, `cap_set`, and `checkout_started` [packages/validators/src/analytics/analytics.schemas.ts:3-9]
  - Source: Code
  - Rationale: Story AC-2 explicitly requires the 5-event allowlisted enum on `POST /v1/analytics/funnel` and client-side wiring for `signup_created`/`cap_set`. Moving post-auth/payment events to server-side handlers belongs to story 14-4+ (Stripe Checkout).
- [MEDIUM] French legal nuance on SaaS classification (`art. L.221-28 1°` service vs `13°` digital content) [apps/web/src/app/(legal)/cgv/page.tsx:73-77]
  - Source: Code
  - Rationale: Flagged for legal counsel review before Stripe Checkout (story 14-4); AC-1 requires `art. L.221-28 13°` waiver language here.
- [LOW] Nit: `security-txt.test.ts` uses `resolve(process.cwd(), ...)` instead of `import.meta.url` [apps/web/src/lib/security/security-txt.test.ts:5]
  - Source: Code
  - Rationale: Intentional Vitest happy-dom workaround documented in Dev Agent Record Deviations (`new URL(..., import.meta.url)` is rejected by `readFileSync`).
- [LOW] Optional production boot warning / fail-closed check when `WAITLIST_PROXY_SECRET` is unset [apps/api/src/config/env.ts:218]
  - Source: Code
  - Rationale: `WAITLIST_PROXY_SECRET` is now documented as required in production in `.env.example`; making it boot-fatal is a deployment/infra decision outside story 14-3.

#### Pre-deploy reminders (outside local automated gates)
- [HIGH] `funnel_events` migration (`prisma migrate deploy`) and real non-stubbed `prefixed-ids` write check not executed [apps/api/prisma/migrations/20261219090000_add_funnel_events/migration.sql]
  - Source: Spec
  - Next: `.env` points to remote Supabase pooler (`aws-0-eu-west-1.pooler.supabase.com:6543`); apply `migrate deploy` + real insert/RLS probe + cleanup before production release (or against a disposable test DB).
- [MEDIUM] Live HTTP smoke check on `/.well-known/security.txt` (HSTS preload + CSP + `text/plain`), `/mentions-legales`, and `/cgv` not executed
  - Source: Spec
  - Next: Run once `next start` / preview deployment is available.

### Verification
- Test command: `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck && bun --filter=@pekulo/types run typecheck && (cd apps/api && bun test) && bun --filter=@pekulo/api run db:rls-migration-audit && bun --filter=@pekulo/api run typecheck && bun --filter=@pekulo/web run test && bun --filter=@pekulo/web run typecheck && bun --filter=@pekulo/web run lint && bun run format:check`
- Test output (final pass):
  - `@pekulo/validators`: 3 files, 8 tests passed; `typecheck` exit 0.
  - `@pekulo/types`: `typecheck` exit 0.
  - `@pekulo/api`: 151 files, 1287 tests passed, 0 fail (3590 expects); `db:rls-migration-audit` OK (23 user-data tables); `typecheck` exit 0.
  - `@pekulo/web`: 143 files, 527 tests passed, 0 fail; `typecheck` exit 0; `oxlint` exit 0 (2 pre-existing warnings).
  - `bun run format:check`: OK (4636 files).
  - `cadenz-rt.mjs ui-lint`: 7 files scanned, 0 issues.
- Visual verification: Visual Review: code-only — browser runtime unavailable at 2026-12-19T14:26:09Z (no preview server on ports 3000/3001).
