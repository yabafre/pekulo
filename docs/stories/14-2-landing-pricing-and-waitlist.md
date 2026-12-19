# Story: 14-2-landing-pricing-and-waitlist — Build public landing page, pricing tiers, security/neutrality page, and rate-limited waitlist capture

**Epic:** Epic 14 — Web pre-sale, Stripe billing, real-euros projection & launch security
**Status:** done
**Ticket:** #177
**Branch:** `feature/177-14-2-landing-pricing-and-waitlist`

## User Story

**As a** visitor arriving at `pekulo.app`, **I want** to understand Pekulo's promise, pricing, and security/neutrality commitments — and join the waitlist or start my account — **so that** I can evaluate Pekulo before hitting a login wall.

## Acceptance Criteria

- **AC-1 (Public landing & pricing page `/` in HTTP 200, Lighthouse ≥ 90):** **Given** an unauthenticated visitor hitting `/`, **When** the page loads, **Then** the French landing + pricing page renders HTTP 200 with zero auth redirect, reaches Lighthouse Performance ≥ 90 (NFR-3), follows the dark-first minimalist visual system (zero gradients, glows, or drop shadows in dark mode; DR-1..DR-3 compliant copy with zero yield promises or investment advice), and presents: promise, old vs new way, 3 differentiators (zero "AI" mention), illustrative verdict preview, Free vs Plus (€69/yr / €7.99/mo) vs Founder (€49/yr, 100 spots locked while active, no fake countdown), FAQ (security, neutrality), founder section, and waitlist signup form.
- **AC-2 (Public `/securite` page aligned with verified security posture):** **Given** a visitor opening `/securite`, **When** the page renders, **Then** it returns HTTP 200 without auth redirect and documents only verified production controls: read-only bank access via Bridge (ACPR-licensed payment institution, zero bank OAuth tokens stored), encryption at rest (Postgres AES-256, keyed HMAC blind index on IBANs, encrypted offline PWA cache), CI-audited per-user isolation, full JSON GDPR export + cascading account deletion under 60 s, neutrality (zero investments sold, zero commissions), and a 90-day reversibility commitment (notice, full export, prorated refund, open-source release) — with **zero false E2EE / zero-knowledge claims**.
- **AC-3 (Idempotent, IP-rate-limited waitlist capture with deny-all RLS):** **Given** a visitor submitting a valid email with explicit consent (`consent: true`) on `/`, **When** `POST /v1/waitlist` runs, **Then** the entry persists idempotently in Postgres (email normalized to lowercase and unique — duplicate submissions return HTTP 200 without creating a duplicate row), invalid email or missing consent returns HTTP 400, exceeding the per-IP rate limit (15 requests / 60 s) returns HTTP 429 with `Retry-After`, and the waitlist table enforces deny-all RLS for public PostgREST roles while passing all repository schema, RLS, GDPR, and lint gates.
- **AC-4 (Exact public route exemptions with full edge security headers):** **Given** an unauthenticated request to `/`, `/securite`, or `/v1/waitlist`, **When** the edge auth gate evaluates the request, **Then** those exact paths are served without an auth redirect or session lookup, `/securite/` redirects canonically with HTTP 308 to `/securite`, non-exact sibling paths (`/securite-internal`, `/securite/extra`, `/v1/waitlist/extra`) remain auth-protected, and every response carries full edge security headers (enforced nonce CSP, HSTS, X-Frame-Options, X-Content-Type-Options).
- **AC-5 (Tutoiement harmonization across Settings & Compass):** **Given** a French user viewing Settings → "Tes données" or the Cap donut, **When** the UI renders, **Then** every string uses consistent informal French *tutoiement* ("Tes données", "Saisis {email} pour confirmer.", "de ton cap", etc.) and all unit and accessibility tests pass.

## Tasks

- [x] **T1 — Create `packages/validators/src/waitlist/waitlist.schemas.ts`, `packages/validators/src/waitlist/index.ts`, `packages/validators/src/waitlist/waitlist.schemas.test.ts`, and export from `packages/validators/src/index.ts`** [AC: AC-3]

  Create `packages/validators/src/waitlist/waitlist.schemas.ts`:
  ```ts
  import { z } from "zod";

  export const WAITLIST_SOURCES = [
    "landing_hero",
    "landing_waitlist",
    "pricing_founder",
    "pricing_plus",
  ] as const;

  export type WaitlistSource = (typeof WAITLIST_SOURCES)[number];

  export const joinWaitlistSchema = z.object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Adresse e-mail invalide")
      .max(254, "Adresse e-mail trop longue"),
    consent: z.literal(true, {
      error: "Le consentement explicite est requis",
    }),
    source: z.enum(WAITLIST_SOURCES).default("landing_waitlist"),
  });

  export type JoinWaitlistInput = z.infer<typeof joinWaitlistSchema>;

  export const joinWaitlistResponseSchema = z.object({
    status: z.enum(["created", "already_registered"]),
  });

  export type JoinWaitlistResponse = z.infer<typeof joinWaitlistResponseSchema>;
  ```

  Create `packages/validators/src/waitlist/index.ts`:
  ```ts
  export * from "./waitlist.schemas";
  ```

  Add the export line to `packages/validators/src/index.ts`:
  ```ts
  export * from "./waitlist";
  ```

  Create `packages/validators/src/waitlist/waitlist.schemas.test.ts`:
  ```ts
  import { describe, expect, it } from "vitest";
  import { joinWaitlistSchema } from "./waitlist.schemas";

  describe("joinWaitlistSchema", () => {
    it("normalizes email to lowercase and defaults source", () => {
      const parsed = joinWaitlistSchema.parse({
        email: "  Alex.Dupont@Example.FR ",
        consent: true,
      });
      expect(parsed).toEqual({
        email: "alex.dupont@example.fr",
        consent: true,
        source: "landing_waitlist",
      });
    });

    it("rejects missing or false consent", () => {
      const result = joinWaitlistSchema.safeParse({
        email: "alex@pekulo.app",
        consent: false,
      });
      expect(result.success).toBe(false);
    });

    it("rejects invalid email and unknown source", () => {
      expect(
        joinWaitlistSchema.safeParse({ email: "not-an-email", consent: true }).success,
      ).toBe(false);
      expect(
        joinWaitlistSchema.safeParse({
          email: "alex@pekulo.app",
          consent: true,
          source: "arbitrary",
        }).success,
      ).toBe(false);
    });
  });
  ```

  Run: `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck`
  Expected: `3 passed` in `waitlist.schemas.test.ts`, typecheck exits 0.
  Commit: `git add packages/validators/src/waitlist packages/validators/src/index.ts && git commit -m "feat(#177): add waitlist zod schemas"`

- [x] **T2 — Create `apps/api/prisma/schema/waitlist.prisma` + SQL migration, and register `WaitlistEntry` across `id-prefixes.config.ts`, `rls-migration-audit.ts`, export/deletion guards, and `.oxlintrc.json`** [AC: AC-3]

  Create `apps/api/prisma/schema/waitlist.prisma`:
  ```prisma
  // Story 14-2 (#177) — public pre-sale waitlist entries.
  // Non-user table (no user_id, no FK to auth.users): RLS is ENABLED with
  // 0 policies (deny-all to PostgREST anon/authenticated; apps/api service-role
  // bypasses RLS). Registered in ID_PREFIXES ("wle"), NON_USER_MODELS,
  // rls-migration-audit.ts#NON_USER_TABLES, and .oxlintrc.json#unscopedModels.
  model WaitlistEntry {
    id          String   @id
    email       String   @unique
    consentedAt DateTime @map("consented_at") @db.Timestamptz(6)
    source      String   @default("landing_waitlist")
    createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

    @@map("waitlist_entries")
  }
  ```

  Create `apps/api/prisma/migrations/20261213160000_add_waitlist_entries/migration.sql`:
  ```sql
  -- Story 14-2 (#177): public pre-sale waitlist capture.
  -- Non-user table: RLS ENABLED with 0 policies = deny-all to PostgREST
  -- anon/authenticated roles (Supabase linter 0013); apps/api connects via
  -- service-role and bypasses RLS.

  CREATE TABLE "waitlist_entries" (
      "id" TEXT NOT NULL,
      "email" TEXT NOT NULL,
      "consented_at" TIMESTAMPTZ(6) NOT NULL,
      "source" TEXT NOT NULL DEFAULT 'landing_waitlist',
      "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

      CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
  );

  CREATE UNIQUE INDEX "waitlist_entries_email_key" ON "waitlist_entries"("email");

  ALTER TABLE "waitlist_entries" ENABLE ROW LEVEL SECURITY;
  ```

  Update `apps/api/src/database/id-prefixes.config.ts` — add inside `ID_PREFIXES` right after `WebhookInbox: "whk",`:
  ```ts
    // WaitlistEntry (story 14-2, #177) — public pre-sale waitlist signups.
    WaitlistEntry: "wle",
  ```

  Update `apps/api/src/database/id-prefixes.config.test.ts`:
  - Update length expectation from `26` to `27` (and test title).
  - Add `"WaitlistEntry"` to `expected`.
  - Add test:
  ```ts
    it("WaitlistEntry prefix resolves to wle (story 14-2)", () => {
      expect(getPrefix("WaitlistEntry")).toBe("wle");
    });
  ```

  Update `apps/api/scripts/rls-migration-audit.ts` — add `"waitlist_entries"` to `NON_USER_TABLES`:
  ```ts
  const NON_USER_TABLES = new Set<string>([
    "merchant_logo_cache",
    "provider_logo_cache",
    "webhook_inbox",
    "waitlist_entries",
  ]);
  ```

  Update `apps/api/src/modules/settings/settings.export-map.guard.test.ts` — add `"WaitlistEntry"` to `NON_USER_MODELS`:
  ```ts
    const NON_USER_MODELS = new Set<string>([
      "MerchantLogoCache",
      "ProviderLogoCache",
      "WebhookInbox",
      "WaitlistEntry",
    ]);
  ```

  Update `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts` — add `"WaitlistEntry"` to `NON_USER_MODELS`:
  ```ts
  const NON_USER_MODELS = new Set<string>([
    "MerchantLogoCache",
    "ProviderLogoCache",
    "WebhookInbox",
    "WaitlistEntry",
  ]);
  ```

  Update `.oxlintrc.json` line 85 — add `"waitlistEntry"` to `unscopedModels`:
  ```json
  "unscopedModels": ["merchantLogoCache", "providerLogoCache", "webhookInbox", "waitlistEntry"]
  ```

  Run: `bun --filter=@pekulo/api run prisma:generate && bun --filter=@pekulo/api run db:rls-migration-audit && bun --filter=@pekulo/api test src/database/id-prefixes.config.test.ts src/modules/settings/settings.export-map.guard.test.ts src/modules/settings/settings.deletion-map.guard.test.ts && bun --filter=@pekulo/api run typecheck`
  Expected: `prisma:generate` exits 0, `db:rls-migration-audit` exits 0, all prefix + export + deletion guard tests pass, `typecheck` exits 0.
  Commit: `git add apps/api/prisma/schema/waitlist.prisma apps/api/prisma/migrations/20261213160000_add_waitlist_entries apps/api/src/database/id-prefixes.config.ts apps/api/src/database/id-prefixes.config.test.ts apps/api/scripts/rls-migration-audit.ts apps/api/src/modules/settings/settings.export-map.guard.test.ts apps/api/src/modules/settings/settings.deletion-map.guard.test.ts .oxlintrc.json && git commit -m "feat(#177): add waitlist_entries model, 0-policy RLS migration, and guards"`

- [x] **T3 — Create `waitlist.repository.ts`, `waitlist.routes.ts`, `waitlist.module.ts`, and `waitlist.routes.test.ts` under `apps/api/src/modules/waitlist/`** [AC: AC-3]

  Create `apps/api/src/modules/waitlist/waitlist.repository.ts`:
  ```ts
  import type { PrismaService } from "../../database";
  import type { WaitlistSource } from "@pekulo/validators";

  export interface WaitlistCreateResult {
    status: "created" | "already_registered";
  }

  export interface WaitlistRepository {
    register(input: {
      email: string;
      consentedAt: Date;
      source: WaitlistSource;
    }): Promise<WaitlistCreateResult>;
  }

  export function createWaitlistRepository(deps: {
    prismaService: PrismaService;
  }): WaitlistRepository {
    return {
      async register(input) {
        // Idempotent insert: unique constraint on email guarantees concurrent
        // duplicate submissions never create duplicate rows or 500.
        const existing = await deps.prismaService.client.waitlistEntry.findUnique({
          where: { email: input.email },
          select: { id: true },
        });
        if (existing) {
          return { status: "already_registered" };
        }
        try {
          await deps.prismaService.client.waitlistEntry.create({
            data: {
              email: input.email,
              consentedAt: input.consentedAt,
              source: input.source,
            },
            select: { id: true },
          });
          return { status: "created" };
        } catch (err) {
          // Handle race condition where two identical requests pass findUnique simultaneously.
          if (
            typeof err === "object" &&
            err !== null &&
            "code" in err &&
            (err as { code?: unknown }).code === "P2002"
          ) {
            return { status: "already_registered" };
          }
          throw err;
        }
      },
    };
  }
  ```

  Create `apps/api/src/modules/waitlist/waitlist.routes.ts` (inferred Elysia return type per lesson 2026-05-04):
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
      if (!parsed.success) {
        set.status = 400;
        return {
          code: "BAD_REQUEST",
          message: parsed.error.issues[0]?.message ?? "Requête invalide",
        };
      }

      const result = await deps.repository.register({
        email: parsed.data.email,
        consentedAt: now(),
        source: parsed.data.source,
      });

      set.status = result.status === "created" ? 201 : 200;
      return result;
    });
  }
  ```

  Create `apps/api/src/modules/waitlist/waitlist.module.ts`:
  ```ts
  import type { PrismaService } from "../../database";
  import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { createWaitlistRepository } from "./waitlist.repository";
  import { registerWaitlistRoutes } from "./waitlist.routes";

  export interface WaitlistModuleDeps {
    prismaService: PrismaService;
    ipRateLimiter?: PublicIpRateLimiter;
  }

  export function createWaitlistModule(deps: WaitlistModuleDeps) {
    const repository = createWaitlistRepository({ prismaService: deps.prismaService });
    const routes = registerWaitlistRoutes({
      repository,
      ipRateLimiter: deps.ipRateLimiter,
    });
    return { repository, routes };
  }
  ```

  Create `apps/api/src/modules/waitlist/waitlist.routes.test.ts`:
  ```ts
  import { describe, expect, it } from "bun:test";
  import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { registerWaitlistRoutes } from "./waitlist.routes";
  import type { WaitlistRepository } from "./waitlist.repository";

  function createInMemoryWaitlistRepo(): WaitlistRepository & { emails: Set<string> } {
    const emails = new Set<string>();
    return {
      emails,
      async register(input) {
        if (emails.has(input.email)) return { status: "already_registered" };
        emails.add(input.email);
        return { status: "created" };
      },
    };
  }

  describe("POST /v1/waitlist (story 14-2, AC-3)", () => {
    it("persists a valid email with explicit consent and returns 201, then 200 idempotently", async () => {
      const repo = createInMemoryWaitlistRepo();
      const app = registerWaitlistRoutes({ repository: repo });

      const first = await app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "Alex@Pekulo.APP",
            consent: true,
            source: "pricing_founder",
          }),
        }),
      );
      expect(first.status).toBe(201);
      expect(await first.json()).toEqual({ status: "created" });
      expect(repo.emails.has("alex@pekulo.app")).toBe(true);

      const second = await app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "alex@pekulo.app",
            consent: true,
          }),
        }),
      );
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({ status: "already_registered" });
      expect(repo.emails.size).toBe(1);
    });

    it("rejects missing consent or invalid email with 400", async () => {
      const repo = createInMemoryWaitlistRepo();
      const app = registerWaitlistRoutes({ repository: repo });

      const noConsent = await app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "alex@pekulo.app", consent: false }),
        }),
      );
      expect(noConsent.status).toBe(400);

      const badEmail = await app.handle(
        new Request("http://localhost/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "invalid", consent: true }),
        }),
      );
      expect(badEmail.status).toBe(400);
      expect(repo.emails.size).toBe(0);
    });

    it("enforces Caddy-pinned IP rate limit and returns 429 with Retry-After", async () => {
      const repo = createInMemoryWaitlistRepo();
      const ipRateLimiter = createPublicIpRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        trustedIpHeader: "x-real-ip",
      });
      const app = registerWaitlistRoutes({ repository: repo, ipRateLimiter });

      const send = (ip: string, email: string) =>
        app.handle(
          new Request("http://localhost/v1/waitlist", {
            method: "POST",
            headers: { "content-type": "application/json", "x-real-ip": ip },
            body: JSON.stringify({ email, consent: true }),
          }),
        );

      expect((await send("203.0.113.10", "a@pekulo.app")).status).toBe(201);
      expect((await send("203.0.113.10", "b@pekulo.app")).status).toBe(201);
      const blocked = await send("203.0.113.10", "c@pekulo.app");
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      // Distinct IP is unaffected
      expect((await send("203.0.113.11", "d@pekulo.app")).status).toBe(201);
    });
  });
  ```

  Run: `bun --filter=@pekulo/api test src/modules/waitlist/waitlist.routes.test.ts && bun --filter=@pekulo/api run typecheck`
  Expected: `3 pass, 0 fail`, typecheck exits 0.
  Commit: `git add apps/api/src/modules/waitlist && git commit -m "feat(#177): add waitlist api module with ip rate limiting"`

- [x] **T4 — Mount `waitlistRoutes` in `apps/api/src/app.ts`, instantiate `waitlistModule` with `waitlistIpRateLimiter` (15 req / 60 s) in `apps/api/src/bootstrap/runtime-dependencies.ts`, and update `apps/api/src/app.perimeter.test.ts`** [AC: AC-3]

  In `apps/api/src/bootstrap/runtime-dependencies.ts`:
  - Import `createWaitlistModule` from `"../modules/waitlist/waitlist.module"`.
  - Add `waitlistModule: ReturnType<typeof createWaitlistModule>;` to `RuntimeDeps`.
  - Create `waitlistIpRateLimiter` right after `healthIpRateLimiter`:
  ```ts
  const waitlistIpRateLimiter = createPublicIpRateLimiter({
    maxRequests: 15,
    windowMs: 60_000,
    trustedIpHeader: input.env.TRUSTED_CLIENT_IP_HEADER,
  });
  ```
  - Instantiate `waitlistModule`:
  ```ts
  const waitlistModule = createWaitlistModule({
    prismaService,
    ipRateLimiter: waitlistIpRateLimiter,
  });
  ```
  - Return `waitlistModule` from `createRuntimeDependencies`.

  In `apps/api/src/app.ts`:
  - Add `waitlistRoutes?: AnyElysia;` (or required `waitlistRoutes: AnyElysia;`) to `CreateAppDeps` — make it required `waitlistRoutes: AnyElysia;` and pass it in `startServer()` and `app.perimeter.test.ts`.
  - Mount `.use(deps.waitlistRoutes)` right after `.use(deps.exportRoutes)` (before `mountOrpc`).
  - Pass `waitlistRoutes: deps.waitlistModule.routes` in `startServer()`.

  In `apps/api/src/app.perimeter.test.ts`:
  - Pass `waitlistRoutes: new Elysia({ name: "waitlist-stub" }).post("/v1/waitlist", () => ({ status: "created" }))` into `createApp(...)`.

  Run: `bun --filter=@pekulo/api test src/app.perimeter.test.ts src/modules/waitlist/waitlist.routes.test.ts && bun --filter=@pekulo/api run typecheck && bun --filter=@pekulo/api run lint`
  Expected: all tests pass, typecheck & lint exit 0.
  Commit: `git add apps/api/src/bootstrap/runtime-dependencies.ts apps/api/src/app.ts apps/api/src/app.perimeter.test.ts && git commit -m "feat(#177): wire waitlist routes and IP rate limiter in api app"`

- [x] **T5 — Update `apps/web/src/proxy.ts` and extend `apps/web/src/proxy.legal.test.ts` for `/`, `/securite`, `/securite/`, `/v1/waitlist`, and non-exact sibling protection** [AC: AC-1, AC-2, AC-4]

  In `apps/web/src/proxy.ts`, update lines 9-12 and lines 69-79:
  ```ts
  // Story 10-7 (AC-1) + Story 14-2 (AC-1, AC-2, AC-4) — public marketing,
  // security, and legal pages. Exact path match only so sibling prefixes stay
  // auth-protected. Skipping getUser() here keeps TTFB/Lighthouse >= 90 (NFR-3).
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
  And in `proxy(request)`:
  ```ts
  const requestPathname = request.nextUrl.pathname;
  if (
    PUBLIC_API_PROXY_PATHS.has(requestPathname) ||
    PUBLIC_MARKETING_AND_LEGAL_PATHS.has(requestPathname)
  ) {
    return withSecurity(response);
  }
  if (requestPathname.length > 1 && requestPathname.endsWith("/")) {
    const withoutTrailingSlash = requestPathname.slice(0, -1);
    if (PUBLIC_MARKETING_AND_LEGAL_PATHS.has(withoutTrailingSlash)) {
      const canonicalUrl = new URL(`${withoutTrailingSlash}${request.nextUrl.search}`, request.url);
      return withSecurity(NextResponse.redirect(canonicalUrl, 308));
    }
  }
  ```

  In `apps/web/src/proxy.legal.test.ts`, add cases covering `/`, `/securite`, `/v1/waitlist`, `/securite/` (308 → `/securite`), and protected siblings (`/securite-internal`, `/securite/extra`, `/v1/waitlist/extra`):
  ```ts
  describe("proxy public landing, security, and waitlist routes (story 14-2, AC-4)", () => {
    it.each(["/", "/securite", "/v1/waitlist"])(
      "allows anonymous access to %s with security/CSP headers and zero Supabase round-trip",
      async (pathname) => {
        createServerClientMock.mockClear();
        const request = new NextRequest(`https://pekulo.app${pathname}`);
        const response = await proxy(request);

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("content-security-policy")).toContain("default-src");
        expect(createServerClientMock).not.toHaveBeenCalled();
      },
    );

    it("canonically redirects /securite/ with 308 without calling Supabase", async () => {
      createServerClientMock.mockClear();
      const request = new NextRequest("https://pekulo.app/securite/");
      const response = await proxy(request);

      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe("https://pekulo.app/securite");
      expect(createServerClientMock).not.toHaveBeenCalled();
    });

    it.each(["/securite-internal", "/securite/extra", "/v1/waitlist/extra"])(
      "keeps non-exact sibling path %s auth-protected",
      async (pathname) => {
        createServerClientMock.mockReset();
        createServerClientMock.mockReturnValue({
          auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
        });
        const request = new NextRequest(`https://pekulo.app${pathname}`);
        const response = await proxy(request);

        expect(response.status).toBe(307);
        expect(response.headers.get("location")).toBe("https://pekulo.app/login");
        expect(createServerClientMock).toHaveBeenCalledTimes(1);
      },
    );
  });
  ```

  Run: `bun --filter=@pekulo/web run test -- src/proxy.legal.test.ts && bun --filter=@pekulo/web run typecheck`
  Expected: all tests in `proxy.legal.test.ts` pass, typecheck exits 0.
  Commit: `git add apps/web/src/proxy.ts apps/web/src/proxy.legal.test.ts && git commit -m "feat(#177): exempt exact /, /securite, and /v1/waitlist paths in proxy"`

- [x] **T6 — Create `apps/web/src/app/v1/waitlist/route.ts` and `apps/web/src/app/v1/waitlist/route.test.ts`** [AC: AC-3]

  Create `apps/web/src/app/v1/waitlist/route.ts` (preserves strict CSP `connect-src` without exposing `apps/api` to the browser):
  ```ts
  import { type NextRequest, NextResponse } from "next/server";
  import { joinWaitlistSchema } from "@pekulo/validators";

  const UPSTREAM_TIMEOUT_MS = 6_000;

  export async function POST(request: NextRequest) {
    const apiBase = process.env.API_BASE_URL;
    if (!apiBase) {
      return NextResponse.json(
        { code: "SERVICE_UNAVAILABLE", message: "Service indisponible" },
        { status: 503 },
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { code: "BAD_REQUEST", message: "Corps JSON invalide" },
        { status: 400 },
      );
    }

    const parsed = joinWaitlistSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          code: "BAD_REQUEST",
          message: parsed.error.issues[0]?.message ?? "Requête invalide",
        },
        { status: 400 },
      );
    }

    const upstream = `${apiBase.replace(/\/$/, "")}/v1/waitlist`;
    try {
      const res = await fetch(upstream, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      const payload = await res.json().catch(() => ({}));
      const headers = new Headers();
      const retryAfter = res.headers.get("retry-after");
      if (retryAfter) headers.set("retry-after", retryAfter);

      return NextResponse.json(payload, { status: res.status, headers });
    } catch {
      return NextResponse.json(
        { code: "SERVICE_UNAVAILABLE", message: "Service temporairement indisponible" },
        { status: 503 },
      );
    }
  }
  ```

  Create `apps/web/src/app/v1/waitlist/route.test.ts`:
  ```ts
  import { afterEach, describe, expect, it, vi } from "vitest";
  import { NextRequest } from "next/server";
  import { POST } from "./route";

  describe("POST /v1/waitlist web proxy (story 14-2, AC-3)", () => {
    const originalApiBase = process.env.API_BASE_URL;

    afterEach(() => {
      process.env.API_BASE_URL = originalApiBase;
      vi.restoreAllMocks();
    });

    it("rejects invalid payloads with 400 before calling upstream", async () => {
      process.env.API_BASE_URL = "http://api.internal";
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const req = new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "bad", consent: false }),
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("forwards valid payload to API_BASE_URL/v1/waitlist and relays status + Retry-After", async () => {
      process.env.API_BASE_URL = "http://api.internal";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "created" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      );

      const req = new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "Alex@Pekulo.app",
          consent: true,
          source: "pricing_founder",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ status: "created" });
    });

    it("relays 429 and Retry-After header from upstream", async () => {
      process.env.API_BASE_URL = "http://api.internal";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "42" },
        }),
      );

      const req = new NextRequest("https://pekulo.app/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "alex@pekulo.app", consent: true }),
      });
      const res = await POST(req);
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("42");
    });
  });
  ```

  Run: `bun --filter=@pekulo/web run test -- src/app/v1/waitlist/route.test.ts && bun --filter=@pekulo/web run typecheck`
  Expected: `3 passed`, typecheck exits 0.
  Commit: `git add apps/web/src/app/v1/waitlist && git commit -m "feat(#177): add same-origin /v1/waitlist proxy route handler"`

- [x] **T7 — Create `apps/web/src/app/(public)/_components/public.module.css`, `public-shell.tsx`, `apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts`, `waitlist-form.tsx`, and `waitlist-form.test.tsx`** [AC: AC-1, AC-2, AC-3]

  Create `apps/web/src/app/(public)/_components/public.module.css` (strict Trade Republic chromatic restraint: `#000000` / `#0F0F0F` / `#1A1A1A`, zero gradients, zero glows, zero drop shadows in dark mode, `font_body` compatibility, tabular-nums for figures, WCAG 2.2 AA focus rings):
  ```css
  .page {
    min-height: 100dvh;
    background: var(--background);
    color: var(--color);
  }

  .container {
    width: 100%;
    max-width: 1040px;
    margin: 0 auto;
    padding: 0 20px;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 20px 0;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--color);
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.02em;
    text-decoration: none;
    border-radius: 6px;
  }

  .nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 20px;
  }

  .navLink {
    color: var(--colorSecondary);
    font-size: 14px;
    font-weight: 500;
    text-decoration: none;
    padding: 6px 2px;
    border-radius: 6px;
    transition: color 150ms ease;
  }

  .navLink:hover {
    color: var(--color);
  }

  .primaryPill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 20px;
    border-radius: 9999px;
    background: var(--color);
    color: var(--background);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
    border: 0;
    cursor: pointer;
    transition: opacity 150ms ease;
  }

  .primaryPill:hover {
    opacity: 0.88;
  }

  .primaryPill:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .secondaryPill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 20px;
    border-radius: 9999px;
    background: var(--backgroundMuted);
    color: var(--color);
    font-size: 14px;
    font-weight: 500;
    text-decoration: none;
    border: 0;
    cursor: pointer;
    transition: background-color 150ms ease;
  }

  .secondaryPill:hover {
    background: var(--backgroundElevated);
  }

  .section {
    padding: 48px 0;
  }

  .card {
    background: var(--backgroundCard);
    border-radius: 16px;
    padding: 24px;
  }

  .cardElevated {
    background: var(--backgroundElevated);
    border-radius: 16px;
    padding: 24px;
  }

  .gridTwo {
    display: grid;
    grid-template-columns: 1fr;
    gap: 16px;
  }

  .gridThree {
    display: grid;
    grid-template-columns: 1fr;
    gap: 16px;
  }

  @media (min-width: 768px) {
    .gridTwo {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .gridThree {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  .heroTitle {
    font-size: clamp(32px, 5vw, 52px);
    line-height: 1.08;
    letter-spacing: -0.03em;
    font-weight: 600;
    margin: 0;
    color: var(--color);
  }

  .heroSub {
    font-size: 18px;
    line-height: 1.55;
    color: var(--colorSecondary);
    max-width: 660px;
    margin: 20px 0 0;
  }

  .sectionTitle {
    font-size: 24px;
    line-height: 1.25;
    letter-spacing: -0.02em;
    font-weight: 600;
    margin: 0 0 12px;
    color: var(--color);
  }

  .sectionSub {
    font-size: 15px;
    line-height: 1.6;
    color: var(--colorSecondary);
    margin: 0 0 24px;
    max-width: 640px;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .gain {
    color: var(--success);
  }

  .loss {
    color: var(--danger);
  }

  .muted {
    color: var(--colorTertiary);
  }

  .input {
    width: 100%;
    min-height: 44px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid transparent;
    background: var(--backgroundMuted);
    color: var(--color);
    font-size: 15px;
  }

  .input::placeholder {
    color: var(--colorTertiary);
  }

  .checkboxRow {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--colorSecondary);
    cursor: pointer;
  }

  .checkbox {
    margin-top: 2px;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    accent-color: var(--color);
  }

  .footer {
    margin-top: 48px;
    padding: 32px 0 48px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    font-size: 13px;
    color: var(--colorTertiary);
  }

  .footerLinks {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
  }

  .focusable:focus-visible,
  .brand:focus-visible,
  .navLink:focus-visible,
  .primaryPill:focus-visible,
  .secondaryPill:focus-visible,
  .input:focus-visible {
    outline: 2px solid var(--borderFocus);
    outline-offset: 2px;
  }
  ```

  Create `apps/web/src/app/(public)/_components/public-shell.tsx` (carries `font_body` class per lesson 2026-07-13 so Geist renders everywhere):
  ```tsx
  import Link from "next/link";
  import type { ReactNode } from "react";
  import styles from "./public.module.css";

  export interface PublicShellProps {
    children: ReactNode;
  }

  export function PublicShell({ children }: PublicShellProps) {
    return (
      <div className={`${styles.page} font_body`}>
        <div className={styles.container}>
          <header className={styles.header}>
            <Link href="/" className={styles.brand}>
              Pekulo
            </Link>
            <nav aria-label="Navigation principale" className={styles.nav}>
              <Link href="/#tarifs" className={styles.navLink}>
                Tarifs
              </Link>
              <Link href="/securite" className={styles.navLink}>
                Sécurité
              </Link>
              <Link href="/login" className={styles.navLink}>
                Se connecter
              </Link>
              <Link href="/signup" className={styles.primaryPill}>
                Commencer gratuitement
              </Link>
            </nav>
          </header>

          <main id="main-content">{children}</main>

          <footer className={styles.footer}>
            <span>© {new Date().getFullYear()} Pekulo — Outil de suivi et de planification, sans conseil en investissement.</span>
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
        </div>
      </div>
    );
  }
  ```

  Create `apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts`:
  ```ts
  "use client";

  import { useState } from "react";
  import { joinWaitlistSchema, type WaitlistSource } from "@pekulo/validators";

  export type WaitlistUiState =
    | { kind: "idle" }
    | { kind: "submitting" }
    | { kind: "success"; alreadyRegistered: boolean }
    | { kind: "error"; message: string };

  export function useWaitlistSignup() {
    const [state, setState] = useState<WaitlistUiState>({ kind: "idle" });

    async function submit(input: { email: string; consent: boolean; source: WaitlistSource }) {
      const parsed = joinWaitlistSchema.safeParse(input);
      if (!parsed.success) {
        setState({
          kind: "error",
          message: parsed.error.issues[0]?.message ?? "Vérifie ton adresse e-mail et ton consentement.",
        });
        return;
      }

      setState({ kind: "submitting" });
      try {
        const res = await fetch("/v1/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        });

        if (res.status === 429) {
          setState({
            kind: "error",
            message: "Trop de tentatives. Réessaie dans une minute.",
          });
          return;
        }

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { message?: string };
          setState({
            kind: "error",
            message: errBody.message ?? "Impossible d'enregistrer ton inscription pour le moment.",
          });
          return;
        }

        const data = (await res.json().catch(() => ({}))) as { status?: string };
        setState({
          kind: "success",
          alreadyRegistered: data.status === "already_registered",
        });
      } catch {
        setState({
          kind: "error",
          message: "Erreur réseau. Vérifie ta connexion et réessaie.",
        });
      }
    }

    return { state, submit };
  }
  ```

  Create `apps/web/src/app/(public)/_components/waitlist-form.tsx`:
  ```tsx
  "use client";

  import { useId, useState, type FormEvent } from "react";
  import type { WaitlistSource } from "@pekulo/validators";
  import { useWaitlistSignup } from "../_hooks/use-waitlist-signup";
  import styles from "./public.module.css";

  export interface WaitlistFormProps {
    source?: WaitlistSource;
    submitLabel?: string;
  }

  export function WaitlistForm({
    source = "landing_waitlist",
    submitLabel = "Rejoindre la liste d'attente",
  }: WaitlistFormProps) {
    const emailId = useId();
    const consentId = useId();
    const [email, setEmail] = useState("");
    const [consent, setConsent] = useState(false);
    const { state, submit } = useWaitlistSignup();

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      await submit({ email, consent, source });
    }

    if (state.kind === "success") {
      return (
        <div role="status" className={styles.cardElevated}>
          <p className={styles.gain} style={{ margin: 0, fontWeight: 600 }}>
            {state.alreadyRegistered
              ? "Tu es déjà inscrit sur la liste d'attente."
              : "Inscription confirmée — tu seras prévenu dès l'ouverture de l'offre Fondateur."}
          </p>
        </div>
      );
    }

    return (
      <form onSubmit={handleSubmit} noValidate style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "grid", gap: 8 }}>
          <label htmlFor={emailId} style={{ fontSize: 13, color: "var(--colorSecondary)" }}>
            Adresse e-mail
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <input
              id={emailId}
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="toi@exemple.fr"
              className={styles.input}
              style={{ flex: "1 1 240px" }}
            />
            <button
              type="submit"
              disabled={state.kind === "submitting"}
              className={styles.primaryPill}
            >
              {state.kind === "submitting" ? "Enregistrement…" : submitLabel}
            </button>
          </div>
        </div>

        <label htmlFor={consentId} className={styles.checkboxRow}>
          <input
            id={consentId}
            name="consent"
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className={styles.checkbox}
          />
          <span>
            J&apos;accepte de recevoir un e-mail de Pekulo à l&apos;ouverture de l&apos;offre
            Fondateur (désinscription en un clic, zéro revente de données).
          </span>
        </label>

        {state.kind === "error" && (
          <p role="alert" className={styles.loss} style={{ margin: 0, fontSize: 13 }}>
            {state.message}
          </p>
        )}
      </form>
    );
  }
  ```

  Create `apps/web/src/app/(public)/_components/waitlist-form.test.tsx`:
  ```tsx
  import { afterEach, describe, expect, it, vi } from "vitest";
  import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
  import { WaitlistForm } from "./waitlist-form";

  describe("WaitlistForm (story 14-2, AC-3)", () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
    });

    it("blocks submission when consent is unchecked", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      render(<WaitlistForm />);

      fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
        target: { value: "alex@pekulo.app" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/consentement/i);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("submits valid email + consent and renders confirmation", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "created" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      );
      render(<WaitlistForm source="pricing_founder" />);

      fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
        target: { value: "alex@pekulo.app" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(/Inscription confirmée/i);
      });
    });

    it("surfaces rate-limit 429 cleanly", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "RATE_LIMITED" }), { status: 429 }),
      );
      render(<WaitlistForm />);

      fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
        target: { value: "alex@pekulo.app" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/Trop de tentatives/i);
    });
  });
  ```

  Run: `bun --filter=@pekulo/web run test -- src/app/\\(public\\)/_components/waitlist-form.test.tsx && bun --filter=@pekulo/web run typecheck`
  Expected: `3 passed`, typecheck exits 0.
  Commit: `git add apps/web/src/app/\(public\)/_components apps/web/src/app/\(public\)/_hooks && git commit -m "feat(#177): add public shell and waitlist signup form"`

- [x] **T8 — Replace `apps/web/src/app/page.tsx` and add `apps/web/src/app/page.test.tsx`** [AC: AC-1]

  Replace `apps/web/src/app/page.tsx`:
  ```tsx
  import type { Metadata } from "next";
  import Link from "next/link";
  import { PublicShell } from "./(public)/_components/public-shell";
  import { WaitlistForm } from "./(public)/_components/waitlist-form";
  import styles from "./(public)/_components/public.module.css";

  export const metadata: Metadata = {
    title: "Pekulo — Fixe ton cap financier",
    description:
      "Fixe ton cap. Chaque mois, Pekulo te dit si tu es dans les temps — avec tes vrais comptes, et sans jamais te vendre un placement.",
  };

  const FAQ_ITEMS = [
    {
      q: "Pekulo peut-il déplacer mon argent ou passer des ordres ?",
      a: "Non, jamais. Pekulo est un outil de suivi et de planification uniquement. La connexion bancaire passe par Bridge (établissement de paiement agréé ACPR) en lecture seule.",
    },
    {
      q: "Comment Pekulo gagne-t-il sa vie ?",
      a: "Uniquement grâce aux abonnements. Zéro placement vendu, zéro rétrocommission, zéro revente de données. Ton intérêt et le nôtre restent alignés.",
    },
    {
      q: "Mes données sont-elles chiffrées ?",
      a: "Tes données transitent en TLS et sont chiffrées au repos (AES-256 sur Postgres, blind index HMAC sur les IBAN, cache hors-ligne chiffré). Les calculs de trajectoire tournant côté serveur, Pekulo n'est pas zero-knowledge — tout est détaillé sur la page Sécurité.",
    },
    {
      q: "Puis-je partir facilement si j'arrête Pekulo ?",
      a: "Oui. Export JSON complet et suppression en cascade de ton compte en un clic depuis les paramètres, en moins de 60 secondes.",
    },
  ] as const;

  export default function LandingPage() {
    return (
      <PublicShell>
        {/* 1. Promise / Hero */}
        <section className={styles.section} aria-labelledby="hero-title">
          <h1 id="hero-title" className={styles.heroTitle}>
            Fixe ton cap. Chaque mois, sache si tu es dans les temps.
          </h1>
          <p className={styles.heroSub}>
            Pekulo relie ton objectif d&apos;indépendance financière à tes vrais comptes — épargne,
            bourse, crypto et immobilier net — sans jamais te vendre un placement.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 28 }}>
            <Link href="/signup" className={styles.primaryPill}>
              Commencer gratuitement
            </Link>
            <Link href="#waitlist" className={styles.secondaryPill}>
              Offre Fondateur — 49 €/an
            </Link>
          </div>
        </section>

        {/* 2. Old vs New way */}
        <section className={styles.section} aria-labelledby="compare-title">
          <h2 id="compare-title" className={styles.sectionTitle}>
            Pourquoi les outils existants laissent un vide
          </h2>
          <div className={styles.gridTwo}>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Avant Pekulo</h3>
              <p className={styles.muted} style={{ margin: 0, lineHeight: 1.6, fontSize: 14 }}>
                Les simulateurs FIRE gratuits calculent un objectif sans jamais voir tes vrais
                comptes. Les agrégateurs affichent ton patrimoine sans te dire si tu tiens ton cap —
                et finissent par te vendre leurs propres placements. Les tableurs finissent
                abandonnés au bout de trois mois.
              </p>
            </div>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Avec Pekulo</h3>
              <p style={{ margin: 0, lineHeight: 1.6, fontSize: 14, color: "var(--colorSecondary)" }}>
                Ton cap structure chaque écran. Chaque mois, tes comptes, tes lignes d&apos;actifs et
                ton immobilier net mettent à jour un verdict clair : dans les temps, ou l&apos;écart
                mensuel exact à combler — selon tes propres hypothèses.
              </p>
            </div>
          </div>
        </section>

        {/* 3. Three differentiators (zero AI mention) */}
        <section className={styles.section} aria-labelledby="diff-title">
          <h2 id="diff-title" className={styles.sectionTitle}>
            Trois engagements, rien de superflu
          </h2>
          <div className={styles.gridThree}>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Un vrai verdict mensuel</h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                « Tu atteins ton cap en 2041 » ou « Il manque 230 € / mois ». Des paliers
                intermédiaires et une clôture mensuelle pour garder le rythme.
              </p>
            </div>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Neutre par construction</h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                Zéro placement vendu, zéro commission d&apos;affiliation, zéro conseil
                d&apos;investissement. Pekulo est financé uniquement par ses utilisateurs.
              </p>
            </div>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Tout ton patrimoine compte</h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                Comptes bancaires, PEA, CTO, crypto, import CSV (dont Trade Republic) et immobilier
                net après crédit restant dû.
              </p>
            </div>
          </div>
        </section>

        {/* 4. Verdict preview (illustrative example, DR-1..DR-3 safe) */}
        <section className={styles.section} aria-labelledby="verdict-title">
          <h2 id="verdict-title" className={styles.sectionTitle}>
            Ton cap lisible en 5 secondes
          </h2>
          <p className={styles.sectionSub}>
            Exemple illustratif basé sur des hypothèses saisies par l&apos;utilisateur (ceci ne
            constitue pas un conseil en investissement ni une promesse de rendement).
          </p>
          <div className={styles.card}>
            <div className={styles.gridThree}>
              <div>
                <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                  Patrimoine net suivi
                </p>
                <p className={styles.tabular} style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>
                  180 400 €
                </p>
                <p className={`${styles.gain} ${styles.tabular}`} style={{ margin: "6px 0 0", fontSize: 13 }}>
                  +2 781 € vs plan 12 mois
                </p>
              </div>
              <div>
                <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                  Progression vers le cap
                </p>
                <p className={styles.tabular} style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>
                  36,1 %
                </p>
                <p className={styles.muted} style={{ margin: "6px 0 0", fontSize: 13 }}>
                  Cap 500 000 € · Horizon 2042
                </p>
              </div>
              <div>
                <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                  Verdict mensuel
                </p>
                <p className={styles.gain} style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                  Tu atteins ton cap en 2041
                </p>
                <p className={styles.muted} style={{ margin: "6px 0 0", fontSize: 13 }}>
                  Prochain palier : 250 000 € en 2031
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Pricing */}
        <section id="tarifs" className={styles.section} aria-labelledby="pricing-title">
          <h2 id="pricing-title" className={styles.sectionTitle}>
            Tarifs simples et transparents
          </h2>
          <p className={styles.sectionSub}>
            Commence gratuitement. L&apos;offre Fondateur est limitée aux 100 premiers abonnés — tarif
            garanti tant que ton abonnement reste actif.
          </p>
          <div className={styles.gridThree}>
            <div className={styles.card}>
              <p className={styles.muted} style={{ margin: "0 0 6px", fontSize: 13 }}>
                Gratuit
              </p>
              <p className={styles.tabular} style={{ margin: "0 0 16px", fontSize: 32, fontWeight: 600 }}>
                0 €
              </p>
              <ul style={{ margin: "0 0 24px", paddingLeft: 18, color: "var(--colorSecondary)", fontSize: 14, lineHeight: 1.7 }}>
                <li>1 cap financier et 2 paliers</li>
                <li>Saisie manuelle et import CSV</li>
                <li>Suivi portefeuille &amp; comptes</li>
                <li>Export JSON RGPD complet</li>
              </ul>
              <Link href="/signup" className={styles.secondaryPill} style={{ width: "100%" }}>
                Créer un compte gratuit
              </Link>
            </div>

            <div className={styles.cardElevated}>
              <p style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>
                Fondateur · 100 places
              </p>
              <p className={styles.tabular} style={{ margin: "0 0 4px", fontSize: 32, fontWeight: 600 }}>
                49 € <span className={styles.muted} style={{ fontSize: 15, fontWeight: 400 }}>/ an</span>
              </p>
              <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 12 }}>
                Tarif garanti à vie tant que l&apos;abonnement reste actif · Garantie 30 jours
              </p>
              <ul style={{ margin: "0 0 24px", paddingLeft: 18, color: "var(--colorSecondary)", fontSize: 14, lineHeight: 1.7 }}>
                <li>Tout Pekulo Plus inclus</li>
                <li>Synchronisation bancaire Bridge</li>
                <li>Paliers illimités &amp; immobilier net</li>
                <li>Clôture &amp; digest mensuel du cap</li>
                <li>Accès direct au fondateur</li>
              </ul>
              <Link href="#waitlist" className={styles.primaryPill} style={{ width: "100%" }}>
                Réserver ma place Fondateur
              </Link>
            </div>

            <div className={styles.card}>
              <p className={styles.muted} style={{ margin: "0 0 6px", fontSize: 13 }}>
                Plus
              </p>
              <p className={styles.tabular} style={{ margin: "0 0 4px", fontSize: 32, fontWeight: 600 }}>
                69 € <span className={styles.muted} style={{ fontSize: 15, fontWeight: 400 }}>/ an</span>
              </p>
              <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 12 }}>
                ou 7,99 € / mois · résiliation en 3 clics
              </p>
              <ul style={{ margin: "0 0 24px", paddingLeft: 18, color: "var(--colorSecondary)", fontSize: 14, lineHeight: 1.7 }}>
                <li>Synchronisation bancaire Bridge</li>
                <li>Paliers illimités &amp; immobilier net</li>
                <li>Clôture mensuelle &amp; digest du 1er</li>
                <li>Export JSON &amp; réversibilité totale</li>
              </ul>
              <Link href="#waitlist" className={styles.secondaryPill} style={{ width: "100%" }}>
                Rejoindre la liste d&apos;attente
              </Link>
            </div>
          </div>
        </section>

        {/* 6. Waitlist capture */}
        <section id="waitlist" className={styles.section} aria-labelledby="waitlist-title">
          <div className={styles.card}>
            <h2 id="waitlist-title" className={styles.sectionTitle}>
              Rejoins la liste d&apos;attente Fondateur
            </h2>
            <p className={styles.sectionSub}>
              Laisse ton e-mail pour être prévenu à l&apos;ouverture des 100 places à 49 €/an. Zéro
              spam, désinscription en un clic.
            </p>
            <WaitlistForm source="landing_waitlist" />
          </div>
        </section>

        {/* 7. FAQ */}
        <section className={styles.section} aria-labelledby="faq-title">
          <h2 id="faq-title" className={styles.sectionTitle}>
            Questions fréquentes
          </h2>
          <div className={styles.gridTwo}>
            {FAQ_ITEMS.map((item) => (
              <div key={item.q} className={styles.card}>
                <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>{item.q}</h3>
                <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                  {item.a}
                </p>
              </div>
            ))}
          </div>
          <p style={{ marginTop: 20, fontSize: 14 }}>
            <Link href="/securite" className={styles.navLink} style={{ textDecoration: "underline" }}>
              Lire la page Sécurité, neutralité et réversibilité →
            </Link>
          </p>
        </section>

        {/* 8. Founder */}
        <section className={styles.section} aria-labelledby="founder-title">
          <div className={styles.card}>
            <h2 id="founder-title" className={styles.sectionTitle}>
              Qui est derrière Pekulo ?
            </h2>
            <p style={{ margin: 0, color: "var(--colorSecondary)", fontSize: 15, lineHeight: 1.65 }}>
              Je m&apos;appelle Alex, développeur indépendant en France. J&apos;ai construit Pekulo
              d&apos;abord pour suivre mon propre cap financier sans tableur bricolé et sans me faire
              démarcher des placements. Si tu as une question ou un retour, écris-moi directement à{" "}
              <a href="mailto:contact@pekulo.app" className={styles.navLink} style={{ textDecoration: "underline" }}>
                contact@pekulo.app
              </a>
              .
            </p>
          </div>
        </section>
      </PublicShell>
    );
  }
  ```

  Create `apps/web/src/app/page.test.tsx`:
  ```tsx
  import { describe, expect, it } from "vitest";
  import { render, screen } from "@testing-library/react";
  import LandingPage from "./page";

  describe("Public landing page / (story 14-2, AC-1)", () => {
    it("renders the French promise, 3 tiers, founder block, and waitlist form without redirecting", () => {
      render(<LandingPage />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Fixe ton cap/i);
      expect(screen.getByText(/49 €/)).toBeInTheDocument();
      expect(screen.getByText(/69 €/)).toBeInTheDocument();
      expect(screen.getByText(/7,99 €/)).toBeInTheDocument();
      expect(screen.getByText(/100 places/i)).toBeInTheDocument();
      expect(screen.getByText(/Qui est derrière Pekulo/i)).toBeInTheDocument();
      expect(screen.getByLabelText("Adresse e-mail")).toBeInTheDocument();
    });
  });
  ```

  Run: `bun --filter=@pekulo/web run test -- src/app/page.test.tsx && bun --filter=@pekulo/web run typecheck`
  Expected: `1 passed`, typecheck exits 0.
  Commit: `git add apps/web/src/app/page.tsx apps/web/src/app/page.test.tsx && git commit -m "feat(#177): replace root redirect with public landing and pricing page"`

- [x] **T9 — Create `apps/web/src/app/(public)/securite/page.tsx` and `apps/web/src/app/(public)/securite/page.test.tsx`** [AC: AC-2]

  Create `apps/web/src/app/(public)/securite/page.tsx`:
  ```tsx
  import type { Metadata } from "next";
  import Link from "next/link";
  import { PublicShell } from "../_components/public-shell";
  import styles from "../_components/public.module.css";

  export const metadata: Metadata = {
    title: "Sécurité, neutralité et réversibilité — Pekulo",
    description:
      "Architecture de sécurité vérifiée de Pekulo : accès bancaire lecture seule ACPR via Bridge, chiffrement au repos, isolement par utilisateur, neutralité et engagement de réversibilité 90 jours.",
  };

  export default function SecurityPage() {
    return (
      <PublicShell>
        <section className={styles.section} aria-labelledby="security-title">
          <h1 id="security-title" className={styles.heroTitle}>
            Sécurité, neutralité et réversibilité
          </h1>
          <p className={styles.heroSub}>
            Voici exactement ce que Pekulo fait aujourd&apos;hui pour protéger tes données — sans
            jargon marketing ni promesse impossible.
          </p>
        </section>

        <section className={styles.section} aria-labelledby="controls-title">
          <h2 id="controls-title" className={styles.sectionTitle}>
            Ce qui est en place dans le code
          </h2>
          <div className={styles.gridTwo}>
            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
                Accès bancaire en lecture seule (Bridge · ACPR)
              </h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                La synchronisation bancaire passe par Bridge, établissement de paiement agréé par
                l&apos;ACPR. Pekulo ne peut jamais initier de virement ni passer d&apos;ordre, ne
                stocke aucun identifiant bancaire ni token OAuth bancaire, et te laisse révoquer une
                connexion en un clic.
              </p>
            </div>

            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
                Chiffrement en transit et au repos
              </h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                Toutes les communications passent en TLS 1.2+. La base Postgres est chiffrée au
                repos (AES-256), les IBAN ne sont jamais stockés en clair (index aveugle HMAC-SHA-256
                par utilisateur), et le cache hors-ligne de la PWA est chiffré localement puis effacé
                à la déconnexion.
              </p>
            </div>

            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
                Isolement strict par utilisateur
              </h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                Chaque table contenant des données utilisateur applique le Row-Level Security (RLS)
                audité automatiquement en intégration continue, complété par des règles de lint
                imposant le filtrage par utilisateur sur chaque requête API et des journaux
                d&apos;erreurs purgés de toute donnée personnelle (PII).
              </p>
            </div>

            <div className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
                Ce que Pekulo n&apos;est pas (transparence)
              </h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                Pekulo ne prétend pas au chiffrement de bout en bout (zero-knowledge) : les calculs
                de cap, la détection de virements internes et la synchronisation bancaire tournent
                côté serveur pour fonctionner même quand tu es hors ligne.
              </p>
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="neutrality-title">
          <div className={styles.gridTwo}>
            <div className={styles.card}>
              <h2 id="neutrality-title" className={styles.sectionTitle}>
                Neutralité totale
              </h2>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
                Pekulo ne vend aucun produit financier, ne touche aucune rétrocommission et ne revend
                jamais tes données. L&apos;application ne fournit aucun conseil en investissement et
                ne formule aucune promesse de rendement.
              </p>
            </div>

            <div className={styles.card}>
              <h2 className={styles.sectionTitle}>Engagement de réversibilité (90 jours)</h2>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
                À tout moment, tu peux exporter l&apos;intégralité de tes données en JSON ou supprimer
                ton compte en cascade en moins de 60 secondes. Si Pekulo devait fermer un jour :
                préavis de 90 jours, export complet garanti, remboursement au prorata des abonnements
                annuels en cours, et publication du code source en open-source.
              </p>
            </div>
          </div>
        </section>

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
      </PublicShell>
    );
  }
  ```

  Create `apps/web/src/app/(public)/securite/page.test.tsx`:
  ```tsx
  import { describe, expect, it } from "vitest";
  import { render, screen } from "@testing-library/react";
  import SecurityPage from "./page";

  describe("Public security page /securite (story 14-2, AC-2)", () => {
    it("documents verified controls, ACPR read-only Bridge, neutrality, and 90-day reversibility without false E2EE claims", () => {
      render(<SecurityPage />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Sécurité, neutralité/i);
      expect(screen.getByText(/Bridge, établissement de paiement agréé par l'ACPR/i)).toBeInTheDocument();
      expect(screen.getByText(/HMAC-SHA-256/i)).toBeInTheDocument();
      expect(screen.getByText(/ne prétend pas au chiffrement de bout en bout/i)).toBeInTheDocument();
      expect(screen.getByText(/préavis de 90 jours/i)).toBeInTheDocument();
      expect(screen.getByText(/ne vend aucun produit financier/i)).toBeInTheDocument();
    });
  });
  ```

  Run: `bun --filter=@pekulo/web run test -- src/app/\\(public\\)/securite/page.test.tsx && bun --filter=@pekulo/web run typecheck`
  Expected: `1 passed`, typecheck exits 0.
  Commit: `git add apps/web/src/app/\(public\)/securite && git commit -m "feat(#177): add public /securite security, neutrality, and reversibility page"`

- [x] **T10 — Update `apps/web/messages/fr.json`, `apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx`, and the affected a11y test labels** [AC: AC-5]

  In `apps/web/messages/fr.json`, update `settings.data`:
  ```json
    "data": {
      "title": "Tes données",
      "exportLabel": "Exporter mes données",
      "exportSub": "JSON complet · conforme RGPD",
      "exportAction": "Exporter",
      "deleteLabel": "Supprimer mon compte",
      "deleteSub": "Cascade sur toutes les tables · irréversible",
      "deleteAction": "Supprimer",
      "deleteTitle": "Supprimer définitivement ce compte ?",
      "deleteDescription": "Toutes tes données seront effacées : comptes, transactions, portefeuille, immobilier, objectifs et préférences. Tes connexions bancaires seront révoquées chez notre prestataire. Cette action est irréversible.",
      "deleteConfirmPrompt": "Saisis {email} pour confirmer.",
      "deleteConfirmLabel": "Adresse e-mail du compte",
      "deleteConfirm": "Supprimer définitivement",
      "deleteLoading": "Suppression…",
      "deleteProviderError": "Impossible de joindre notre prestataire bancaire. Aucune donnée n'a été supprimée — réessaie dans quelques minutes.",
      "deletePartialError": "Tes données ont été effacées, mais le compte n'a pas pu être fermé. Réessaie dans quelques instants ou contacte le support.",
      "deleteGenericError": "La suppression a échoué avant l'effacement de tes données. Rien n'a été supprimé — réessaie dans quelques instants."
    }
  ```

  In `apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx` (line 159), replace:
  ```tsx
            de votre cap
  ```
  with:
  ```tsx
            de ton cap
  ```

  Update `apps/web/src/app/(cap)/dashboard/_data/_components/export-data-row.a11y.test.tsx` (line 54): `"Vos données"` → `"Tes données"`. Check `delete-account-row.a11y.test.tsx` and any other test asserting `"Vos données"` or `"de votre cap"` and update to `"Tes données"` / `"de ton cap"`.

  Run: `bun --filter=@pekulo/web run test && bun --filter=@pekulo/web run typecheck && bun --filter=@pekulo/web run lint`
  Expected: all web tests pass, typecheck & lint exit 0.
  Commit: `git add apps/web/messages/fr.json apps/web/src/app/\(cap\)/dashboard/_compass/_components/compass-section.tsx apps/web/src/app/\(cap\)/dashboard/_data/_components/ && git commit -m "fix(#177): harmonize french tutoiement in settings and compass"`

## Dev Notes

- **Architecture:**
  - Commit prefix: `feat(#177): ...` / `fix(#177): ...` (per `.cadenz/cadenz-dev/references/ticket-git-workflow.md`).
  - **API perimeter (ADR-0022, story 13-3):** `POST /v1/waitlist` uses `createPublicIpRateLimiter` (`15 req / 60 s`, Caddy-pinned `TRUSTED_CLIENT_IP_HEADER`) and returns `rateLimitedResponse(decision)` on 429.
  - **CSP invariant (`apps/web/src/lib/security/headers.ts`):** `apps/api` stays excluded from `connect-src`. The browser submits to same-origin `POST /v1/waitlist` (`apps/web/src/app/v1/waitlist/route.ts`), which validates with `@pekulo/validators` and relays to `${API_BASE_URL}/v1/waitlist`.
  - **Non-user table RLS & guards (ADR-0012, ADR-0013, lessons 2026-06-02 / 2026-06-05):** `waitlist_entries` runs `ENABLE ROW LEVEL SECURITY` with **0 policies** (deny-all to PostgREST `anon`/`authenticated`; service-role bypasses RLS) and is registered in `ID_PREFIXES` (`"wle"`), `NON_USER_TABLES`, `NON_USER_MODELS` (both export and deletion guards), and `.oxlintrc.json` `unscopedModels`.
  - **Exact path match in `proxy.ts` (lesson 2026-06-02):** `/`, `/securite`, and `/v1/waitlist` are matched via `Set.has(...)`, never `startsWith`.
  - **Font class on plain DOM (lesson 2026-07-13):** `PublicShell` applies `font_body` so Geist renders everywhere on `/` and `/securite`.
  - **Scope discipline (lesson 2026-06-05):** `/mentions-legales` + `/cgv` (`14-3`), Stripe Checkout (`14-4`), `/demo` (`14-6`), and `/calculateur` (`14-7`) are strictly out of scope.
- **Testing:**
  - `@pekulo/validators`: `bun --filter=@pekulo/validators run test` (vitest)
  - `@pekulo/api`: `bun --filter=@pekulo/api test` (bun test) + `bun --filter=@pekulo/api run db:rls-migration-audit`
  - `@pekulo/web`: `bun --filter=@pekulo/web run test` (vitest + Testing Library)
  - Visual verification at GREEN (Cadenz rule): verify `/` and `/securite` in the browser (dark & light mode, mobile 375px & desktop 1280px) and run Lighthouse on `/` for Performance ≥ 90 (NFR-3).
- **Dependencies:** Depends on `13-3-api-cors-and-rate-limiting` (merged on `main`). Zero new npm dependencies required.

### Existing code at write time (Step-0 verbatim quotes)

`apps/web/src/app/page.tsx:1-11` (current):
```tsx
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");
  redirect("/login");
}
```
This story replaces the redirect with the public French landing + pricing page (`LandingPage`).

`apps/web/src/proxy.ts:9-12, 69-79` (current):
```ts
const PUBLIC_LEGAL_PATHS = new Set(["/privacy", "/terms", "/support", "/account-deletion"]);
```
```ts
  const requestPathname = request.nextUrl.pathname;
  if (requestPathname === "/v1/logos" || PUBLIC_LEGAL_PATHS.has(requestPathname)) {
    return withSecurity(response);
  }
  if (requestPathname.length > 1 && requestPathname.endsWith("/")) {
    const withoutTrailingSlash = requestPathname.slice(0, -1);
    if (PUBLIC_LEGAL_PATHS.has(withoutTrailingSlash)) {
      const canonicalUrl = new URL(`${withoutTrailingSlash}${request.nextUrl.search}`, request.url);
      return withSecurity(NextResponse.redirect(canonicalUrl, 308));
    }
  }
```
This story widens the exact-match sets to include `"/"`, `"/securite"`, and `"/v1/waitlist"`.

`apps/api/src/app.ts:26-37, 107-112` (current):
```ts
export interface CreateAppDeps {
  nodeEnv: Env["NODE_ENV"];
  corsOrigins: ReadonlySet<string>;
  healthRouter: AnyElysia;
  webhookRouter: AnyElysia;
  attestRouter: AnyElysia;
  logoRoutes: AnyElysia;
  exportRoutes: AnyElysia;
  jwtVerifier: JwtVerifier;
  orpcRouter: PekuloRpcRouter;
  userRateLimiter: UserRateLimiter;
}
```
```ts
    .use(deps.healthRouter)
    .use(deps.webhookRouter)
    .use(deps.attestRouter)
    .use(deps.logoRoutes)
    .use(deps.exportRoutes);
```
This story adds `waitlistRoutes: AnyElysia` and mounts `.use(deps.waitlistRoutes)` before `mountOrpc`.

`apps/api/src/database/id-prefixes.config.ts:88-91` (current):
```ts
  // WebhookInbox (story 13-4, ADR-0022) — durable Postgres webhook inbox
  // shared by Bridge (13-4), Stripe (14-4), and RevenueCat (15-4).
  WebhookInbox: "whk",
} as const satisfies Record<string, string | null>;
```
This story registers `WaitlistEntry: "wle"`.

`apps/api/scripts/rls-migration-audit.ts:34-38` (current):
```ts
const NON_USER_TABLES = new Set<string>([
  "merchant_logo_cache",
  "provider_logo_cache",
  "webhook_inbox",
]);
```
This story adds `"waitlist_entries"`.

`.oxlintrc.json:81-87` (current):
```json
        "pekulo/no-prisma-query-without-user-id": [
          "error",
          {
            "prismaIdentifier": ["prisma", "tx", "client"],
            "unscopedModels": ["merchantLogoCache", "providerLogoCache", "webhookInbox"]
          }
        ]
```
This story adds `"waitlistEntry"`.

`apps/web/messages/fr.json:31-48` (current):
```json
    "data": {
      "title": "Vos données",
      "exportLabel": "Exporter mes données",
      "exportSub": "JSON complet · conforme RGPD",
      "exportAction": "Exporter",
      "deleteLabel": "Supprimer mon compte",
      "deleteSub": "Cascade sur toutes les tables · irréversible",
      "deleteAction": "Supprimer",
      "deleteTitle": "Supprimer définitivement ce compte ?",
      "deleteDescription": "Toutes vos données seront effacées : comptes, transactions, portefeuille, immobilier, objectifs et préférences. Vos connexions bancaires seront révoquées chez notre prestataire. Cette action est irréversible.",
      "deleteConfirmPrompt": "Saisissez {email} pour confirmer.",
      "deleteConfirmLabel": "Adresse e-mail du compte",
      "deleteConfirm": "Supprimer définitivement",
      "deleteLoading": "Suppression…",
      "deleteProviderError": "Impossible de joindre notre prestataire bancaire. Aucune donnée n'a été supprimée — réessayez dans quelques minutes.",
      "deletePartialError": "Vos données ont été effacées, mais le compte n'a pas pu être fermé. Réessayez dans quelques instants ou contactez le support.",
      "deleteGenericError": "La suppression a échoué avant l'effacement de vos données. Rien n'a été supprimé — réessayez dans quelques instants."
    }
```

`apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx:157-161` (current):
```tsx
          <PekuloDonut pct={pct} size={208} stroke={6} centered ariaLabel={`Cap ${pctLabel}`} />
          <Text color="$colorTertiary" fontSize="$caption">
            de votre cap
          </Text>
```

### File Decision Templates (3-bullet format)

- **`packages/validators/src/waitlist/waitlist.schemas.ts`** (create)
  - Single responsibility: Define Zod input/output contracts for waitlist signup.
  - Inputs + outputs: Imports `zod`; exports `WAITLIST_SOURCES`, `WaitlistSource`, `joinWaitlistSchema`, `JoinWaitlistInput`, `joinWaitlistResponseSchema`, `JoinWaitlistResponse`.
- **`packages/validators/src/waitlist/index.ts`** & **`packages/validators/src/index.ts`** (create / modify)
  - Single responsibility: Expose waitlist schemas from `@pekulo/validators`.
  - Inputs + outputs: Re-exports `./waitlist.schemas` from the barrel.
- **`apps/api/prisma/schema/waitlist.prisma`** & **`apps/api/prisma/migrations/20261213160000_add_waitlist_entries/migration.sql`** (create)
  - Single responsibility: Declare the `waitlist_entries` table with unique email and 0-policy deny-all RLS.
  - Inputs + outputs: Prisma model `WaitlistEntry` mapped to `waitlist_entries` + forward-only SQL migration.
- **`apps/api/src/database/id-prefixes.config.ts`**, **`apps/api/scripts/rls-migration-audit.ts`**, **`apps/api/src/modules/settings/settings.{export,deletion}-map.guard.test.ts`**, **`.oxlintrc.json`** (modify)
  - Single responsibility: Register `WaitlistEntry` as a prefixed non-user model across prefix, RLS, GDPR, and lint gates.
  - Inputs + outputs: Adds `WaitlistEntry: "wle"`, `"waitlist_entries"`, `"WaitlistEntry"`, and `"waitlistEntry"`.
- **`apps/api/src/modules/waitlist/waitlist.repository.ts`** (create)
  - Single responsibility: Persist waitlist entries idempotently by normalized email.
  - Inputs + outputs: Depends on `PrismaService`; exports `createWaitlistRepository` returning `{ register }`.
- **`apps/api/src/modules/waitlist/waitlist.routes.ts`** (create)
  - Single responsibility: Expose IP-rate-limited `POST /v1/waitlist` HTTP endpoint on Elysia.
  - Inputs + outputs: Depends on `WaitlistRepository`, `PublicIpRateLimiter`, `joinWaitlistSchema`; exports `registerWaitlistRoutes`.
- **`apps/api/src/modules/waitlist/waitlist.module.ts`** (create)
  - Single responsibility: Wire waitlist repository and routes into an ADR-0009 module.
  - Inputs + outputs: Depends on `PrismaService` and `PublicIpRateLimiter`; exports `createWaitlistModule`.
- **`apps/api/src/bootstrap/runtime-dependencies.ts`** & **`apps/api/src/app.ts`** (modify)
  - Single responsibility: Mount `waitlistRoutes` with Caddy-pinned `waitlistIpRateLimiter` (15 req / 60 s).
  - Inputs + outputs: Instantiates `waitlistModule` and registers it in `createApp`.
- **`apps/web/src/proxy.ts`** (modify)
  - Single responsibility: Allow exact public routes `/`, `/securite`, and `/v1/waitlist` without Supabase auth round-trip while enforcing security headers.
  - Inputs + outputs: Updates exact-match sets and canonical 308 trailing-slash handling.
- **`apps/web/src/app/v1/waitlist/route.ts`** (create)
  - Single responsibility: Validate and proxy browser `POST /v1/waitlist` requests to `apps/api` on the same origin.
  - Inputs + outputs: Depends on `joinWaitlistSchema` and `process.env.API_BASE_URL`; exports `POST`.
- **`apps/web/src/app/(public)/_components/public.module.css`** & **`public-shell.tsx`** (create)
  - Single responsibility: Provide dark-first TR-minimalist public page shell (header, container, footer, `font_body`).
  - Inputs + outputs: Exports `PublicShell` and CSS module tokens.
- **`apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts`** (create)
  - Single responsibility: Orchestrate client-side validation and `POST /v1/waitlist` state transitions (ADR-0010 boundary).
  - Inputs + outputs: Depends on `joinWaitlistSchema`; exports `useWaitlistSignup`.
- **`apps/web/src/app/(public)/_components/waitlist-form.tsx`** (create)
  - Single responsibility: Render accessible email + explicit consent waitlist form.
  - Inputs + outputs: Depends on `useWaitlistSignup`; exports `WaitlistForm`.
- **`apps/web/src/app/page.tsx`** (modify)
  - Single responsibility: Render the public French landing + pricing page at `/`.
  - Inputs + outputs: Imports `PublicShell`, `WaitlistForm`, `public.module.css`; exports default `LandingPage` + `metadata`.
- **`apps/web/src/app/(public)/securite/page.tsx`** (create)
  - Single responsibility: Render the public `/securite` security, neutrality, and 90-day reversibility page.
  - Inputs + outputs: Imports `PublicShell`, `public.module.css`; exports default `SecurityPage` + `metadata`.
- **`apps/web/messages/fr.json`** & **`apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx`** (modify)
  - Single responsibility: Harmonize French *tutoiement* in Settings ("Tes données") and Compass ("de ton cap").
  - Inputs + outputs: Updates FR copy and matching unit/a11y test expectations.

## File List

- `packages/validators/src/waitlist/waitlist.schemas.ts`
- `packages/validators/src/waitlist/index.ts`
- `packages/validators/src/waitlist/waitlist.schemas.test.ts`
- `packages/validators/src/index.ts`
- `apps/api/prisma/schema/waitlist.prisma`
- `apps/api/prisma/migrations/20261213160000_add_waitlist_entries/migration.sql`
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `.oxlintrc.json`
- `apps/api/src/modules/waitlist/waitlist.repository.ts`
- `apps/api/src/modules/waitlist/waitlist.routes.ts`
- `apps/api/src/modules/waitlist/waitlist.module.ts`
- `apps/api/src/modules/waitlist/waitlist.routes.test.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/app.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/web/src/proxy.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/app/v1/waitlist/route.ts`
- `apps/web/src/app/v1/waitlist/route.test.ts`
- `apps/web/src/app/(public)/_components/public.module.css`
- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts`
- `apps/web/src/app/(public)/_components/waitlist-form.tsx`
- `apps/web/src/app/(public)/_components/waitlist-form.test.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/app/(public)/securite/page.tsx`
- `apps/web/src/app/(public)/securite/page.test.tsx`
- `apps/web/messages/fr.json`
- `apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx`
- `apps/web/src/app/(cap)/dashboard/_data/_components/export-data-row.a11y.test.tsx`

## Dev Agent Record

### Summary

Implemented story `14-2-landing-pricing-and-waitlist` (#177) end-to-end across `@pekulo/validators`, `@pekulo/api`, and `@pekulo/web` in 10 atomic TDD commits. Shipped the public French landing + pricing page (`/`), verified security/neutrality/reversibility page (`/securite`), exact-path edge proxy exemptions with canonical 308 handling, idempotent IP-rate-limited waitlist API (`POST /v1/waitlist`) backed by `waitlist_entries` with 0-policy deny-all RLS, and French *tutoiement* harmonization in Settings and Compass.

### Files changed

- `.oxlintrc.json`
- `apps/api/prisma/migrations/20261213160000_add_waitlist_entries/migration.sql`
- `apps/api/prisma/schema/waitlist.prisma`
- `apps/api/scripts/rls-migration-audit.ts`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/app.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/database/id-prefixes.config.test.ts`
- `apps/api/src/database/id-prefixes.config.ts`
- `apps/api/src/modules/settings/settings.deletion-map.guard.test.ts`
- `apps/api/src/modules/settings/settings.export-map.guard.test.ts`
- `apps/api/src/modules/waitlist/waitlist.module.ts`
- `apps/api/src/modules/waitlist/waitlist.repository.ts`
- `apps/api/src/modules/waitlist/waitlist.routes.test.ts`
- `apps/api/src/modules/waitlist/waitlist.routes.ts`
- `apps/web/messages/fr.json`
- `apps/web/src/app/(cap)/dashboard/_compass/_components/compass-section.tsx`
- `apps/web/src/app/(cap)/dashboard/_data/_components/delete-account-row.a11y.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_data/_components/export-data-row.a11y.test.tsx`
- `apps/web/src/app/(public)/_components/public-shell.tsx`
- `apps/web/src/app/(public)/_components/public.module.css`
- `apps/web/src/app/(public)/_components/waitlist-form.test.tsx`
- `apps/web/src/app/(public)/_components/waitlist-form.tsx`
- `apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts`
- `apps/web/src/app/(public)/securite/page.test.tsx`
- `apps/web/src/app/(public)/securite/page.tsx`
- `apps/web/src/app/page.test.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/v1/waitlist/route.test.ts`
- `apps/web/src/app/v1/waitlist/route.ts`
- `apps/web/src/proxy.legal.test.ts`
- `apps/web/src/proxy.ts`
- `bun.lock`
- `packages/validators/package.json`
- `packages/validators/src/index.ts`
- `packages/validators/src/waitlist/index.ts`
- `packages/validators/src/waitlist/waitlist.schemas.test.ts`
- `packages/validators/src/waitlist/waitlist.schemas.ts`

### Deviations

- **R1 (`@pekulo/zod`)**: Imported `z` from `@pekulo/zod` in `packages/validators/src/waitlist/waitlist.schemas.ts` instead of direct `"zod"`, per `docs/architecture.md` R1.
- **`packages/validators` test script**: Added `"test": "vitest run"` and workspace-already-installed `"vitest": "^3.2.6"` to `packages/validators/package.json` (zero new external packages in `bun.lock`) so `bun --filter=@pekulo/validators run test` and `typecheck` run cleanly, matching `packages/observability/package.json`.
- **Prefixed-ID create typing**: Cast `waitlistEntry.create` `data` via `as unknown as Parameters<typeof ...>[0]["data"]`, matching `accounts.repository.ts`, because `prefixed-ids.extension.ts` injects `id` at runtime.
- **Visual verification (React Grab MCP)**: React Grab MCP was not configured in this session; live visual inspection (dark/light, 375px/1280px, Lighthouse ≥ 90) is deferred to `cadenz-review` (Aria).

### Test output

- `bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck`: `1 passed (1) — 3 passed (3)`, typecheck exit 0.
- `(cd apps/api && bun test) && bun --filter=@pekulo/api run db:rls-migration-audit && bun --filter=@pekulo/api run typecheck`: `1308 pass, 0 fail` across 150 files; `[rls-migration-audit] OK — 23 user-data tables, all RLS-guarded and all reachable by the auth.users cascade.`; typecheck exit 0.
- `bun --filter=@pekulo/web run test && bun --filter=@pekulo/web run typecheck && bun --filter=@pekulo/web run lint`: `Test Files 132 passed (132) — Tests 472 passed (472)`; typecheck exit 0; lint 0 errors.
- `bun run format:check`: `All matched files use the correct format.`

## Review Record

**Date:** 2026-12-13
**Auditors:** Spec, Code, Edge & Hallucination, Aria
**Verdict:** done
- **Override:** AC gap accepted — reason: "Fix all findings directly inside the cadenz-review session (user: fix tout ici)"

### Findings

#### Resolved
- [CRITICAL] Per-IP rate limiting on `POST /v1/waitlist` collapsed into a single shared bucket through `apps/web/src/app/v1/waitlist/route.ts` [apps/web/src/app/v1/waitlist/route.ts:36-43]
  - Source: Code, Edge & Hallucination
  - Resolution: `b46f28e8` & `27a3c24f` — Added bounded-LRU per-IP rate limiter in `apps/web/src/lib/security/waitlist-rate-limit.ts` (15 req / 60 s, `x-real-ip`/`x-vercel-forwarded-for`, ignores `x-forwarded-for`) and authenticated `x-pekulo-proxy-secret` + `x-pekulo-client-ip` forwarding verified via `timingSafeEqual` in `apps/api/src/platform/http/rate-limit.ts`.
- [CRITICAL] `@pekulo/ui/reset.css` (`all: unset`) collapsed `<p>`, `<ul>`, `<li>` to `display: inline` and rendered the GDPR consent `<input type="checkbox">` invisible [apps/web/src/app/(public)/_components/public.module.css:1-249]
  - Source: Aria, Code
  - Resolution: `c009f5d3` — Restored `.page p`, `.page ul`, `.page li` block/list layout and `.checkbox` `appearance: auto; -webkit-appearance: checkbox; cursor: pointer;`.
- [HIGH] `createWaitlistRepository` had zero test coverage (`prefixed-ids` `wle_`, `P2002` race, lesson 2026-06-05) [apps/api/src/modules/waitlist/waitlist.repository.ts:16-57]
  - Source: Spec, Code
  - Resolution: `b46f28e8` — Added `apps/api/src/modules/waitlist/waitlist.repository.test.ts` exercising real `prefixedIdsHandlers.create`, duplicate idempotency, concurrent `P2002` catch, and error rethrow.
- [HIGH] Illegal non-route export `resetWaitlistWebRateLimiterForTests` in Next.js App Router `route.ts` (caught during Code re-verification) [apps/web/src/app/v1/waitlist/route.ts:61-63]
  - Source: Code
  - Resolution: `27a3c24f` — Extracted web rate limiter into `apps/web/src/lib/security/waitlist-rate-limit.ts`; `route.ts` exports only `POST`.
- [MAJOR] Missing `.checkbox:focus-visible`, `aria-invalid`/`aria-describedby`, `<44px` touch targets on `.brand`/`.navLink`, light-mode `.cardElevated` contrast, and skip-to-main link [apps/web/src/app/(public)/_components/]
  - Source: Aria
  - Resolution: `c009f5d3` — Added `.checkbox:focus-visible`, `errorId` + `aria-invalid`/`aria-describedby` + `.inputInvalid`, 44px touch targets + `.inlineLink`, light-mode `.cardElevated` override, and `#main-content` skip link.
- [MAJOR] `page.test.tsx` missing full AC-1 section and zero-AI assertions [apps/web/src/app/page.test.tsx:16-26]
  - Source: Spec
  - Resolution: `c009f5d3` — Expanded `page.test.tsx` to assert all AC-1 sections, DR-1..DR-3 disclaimer, skip link, and zero `IA`/`AI`/`intelligence artificielle` copy.
- [MEDIUM] `app.perimeter.test.ts` stubbed `/v1/waitlist` instead of mounting `registerWaitlistRoutes` [apps/api/src/app.perimeter.test.ts:140-142]
  - Source: Code
  - Resolution: `b46f28e8` — Mounted real `registerWaitlistRoutes` + `createPublicIpRateLimiter`, verifying 201, 400, and 429 + `Retry-After`.
- [MEDIUM] Non-JSON / malformed 2xx upstream response silently showed success, rapid double-submit race, ignored `Retry-After`, untrimmed `API_BASE_URL`, missing error-path tests [apps/web/src/app/v1/waitlist/route.ts:45, apps/web/src/app/(public)/_hooks/use-waitlist-signup.ts:15-55]
  - Source: Edge & Hallucination, Code
  - Resolution: `b46f28e8` — Validated 2xx payloads against `joinWaitlistResponseSchema` (502 on mismatch), added `submittingRef` guard, parsed `Retry-After` on 429, trimmed `API_BASE_URL`, and added full error-path tests in `route.test.ts`.
- [MEDIUM] Doc-debt in `docs/architecture.md` + dead `pathname !== "/"` in `proxy.ts` + `'nonce-'` CSP assertion + `@pekulo/types` waitlist mirror [docs/architecture.md:136,160,184]
  - Source: Spec, Edge & Hallucination, Code
  - Resolution: `4c362ae5` — Updated `docs/architecture.md`, cleaned `proxy.ts:144`, asserted `'nonce-'` in `proxy.legal.test.ts`, and exported waitlist types from `packages/types/src/waitlist/`.

#### Dismissed
- [HIGH] Live Lighthouse Performance ≥ 90 (NFR-3), React Grab MCP live visual pass, and live `prisma migrate deploy` smoke check [docs/stories/14-2-landing-pricing-and-waitlist.md:14]
  - Source: Spec, Aria
  - Rationale: Deferred to preview/CI verification with explicit user waiver (React Grab MCP unavailable in this session; static visual & CSS audit approved by Aria).

### Verification
- Test commands:
  - `bun --filter=@pekulo/types run typecheck && bun --filter=@pekulo/validators run test && bun --filter=@pekulo/validators run typecheck`
  - `(cd apps/api && bun test) && bun --filter=@pekulo/api run db:rls-migration-audit && bun --filter=@pekulo/api run typecheck`
  - `bun --filter=@pekulo/web run test -- src/app/page.test.tsx src/app/(public)/securite/page.test.tsx src/app/(public)/_components/waitlist-form.test.tsx src/app/v1/waitlist/route.test.ts src/proxy.legal.test.ts && bun --filter=@pekulo/web run typecheck`
  - `bun run format:check && bun run lint`
- Test output (final pass): `@pekulo/validators` 3/3 passed; `@pekulo/api` 1312 pass / 0 fail (151 files) + RLS audit OK (23 tables); `@pekulo/web` 31/31 passed on modified suites; all typechecks exit 0; `oxfmt --check` clean; `oxlint` 0 errors.
- Visual verification: Visual Review: deferred — React Grab MCP unavailable at 2026-12-13T15:37:00Z (static CSS/a11y/design-system audit APPROVED by Aria after `c009f5d3`; waived by user).

### Ticket sync
- Ticket comment posted: https://github.com/yabafre/pekulo/issues/177#issuecomment-7675151331
- PR opened/updated: https://github.com/yabafre/pekulo/pull/204

