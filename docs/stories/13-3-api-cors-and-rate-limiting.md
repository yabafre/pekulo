---
stepsCompleted: [1, 2, 3, 4, 5, 6]
---

# Story: 13-3-api-cors-and-rate-limiting — Enforce Elysia CORS allowlist and bounded per-user/IP rate limiting across API entry points

**Epic:** Epic 13 — Pre-sale security, GDPR & financial accuracy hardening
**Status:** done
**Source:** ticket
**Ticket:** #173
**Ticket URL:** https://github.com/yabafre/pekulo/issues/173
**Origin:** cadenz-story
**Branch:** feature/173-13-3-api-cors-and-rate-limiting
**Complexity:** M

## User Story

**As a** Pekulo operator, **I want** `apps/api` to enforce origin allowlists and per-user/IP request budgets across every endpoint, **so that** browser cross-origin abuse and runaway API traffic cannot degrade service for other users.

## Acceptance Criteria

- **AC-1 (Strict CORS allowlist + missing `Origin` allowed — ADR-0022)** — **Given** a browser request with a disallowed `Origin` (including a scheme downgrade such as `http://` when only `https://` is allowlisted), **When** it hits `apps/api` (simple request or `OPTIONS` preflight), **Then** no permissive `Access-Control-Allow-Origin` header is returned (neither `*` nor echoed origin) and `Access-Control-Allow-Credentials` is never emitted (`credentials: false`), while exact configured web origins receive `Access-Control-Allow-Origin: <origin>` + `Vary: Origin`, and requests without `Origin` (Next.js SSR Server Actions, native mobile `fetch`, Bridge webhooks) succeed without `Access-Control-Allow-Origin`.
  - Refinement: `API_CORS_ORIGINS` is validated at boot (comma-separated exact `http(s)://host[:port]` origins; wildcards `*`, paths, queries, fragments, or embedded credentials fail boot with a configuration error). When unset: defaults to local dev web origins (`http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:3002`, `http://127.0.0.1:3002`) in `development`/`test`, and to an empty allowlist (fail-closed for browser origins; server-to-server and mobile unaffected) in `production`.
- **AC-2 (Bounded-LRU per-user rate limiting across all authenticated entry points — ADR-0022, NFR-9, NFR-15)** — **Given** an authenticated user exceeding their per-minute quota on `/rpc/v1/*` (120/60s), `GET /v1/export` (5/60s), `/rpc/v1/advisory/*` (10/60s), `/rpc/v1/bankaggregator/refreshConnection` (10/60s), or `POST /internal/llm/attest` (60/60s), **When** the next request arrives, **Then** `apps/api` returns HTTP `429` with a `Retry-After` header (and canonical oRPC error body `code: "RATE_LIMITED"` on oRPC / `/v1/export`) without throttling other users sharing the same Vercel egress IP.
  - Refinement: (a) missing or invalid Bearer tokens still fail with HTTP `401` in `< 100 ms` (NFR-9) without consuming any rate-limit state; (b) `POST /internal/llm/attest` returns HTTP `429` + `Retry-After` (never `401`) on quota exhaustion; (c) structured oRPC request logs emit the 16-hex hashed user ID (never the raw UUID and never `"anonymous"`) on authenticated `429` responses (NFR-25); (d) all in-memory rate limiters cap stored keys at `10 000` via LRU eviction.
- **AC-3 (Bridge webhook raw payload integrity + rate-limit exemption — ADR-0022, NFR-33)** — **Given** a Bridge webhook `POST /internal/bridge/webhook` carrying raw JSON bytes and a valid HMAC signature while CORS middleware is active, **When** the request is handled, **Then** raw-byte HMAC verification succeeds (`204`), and rapid Bridge webhook deliveries are exempt from both user and IP rate limiters.
- **AC-4 (Bounded-LRU Caddy-pinned client-IP rate limiting on public routes — ADR-0022)** — **Given** unauthenticated requests hitting public routes (`GET /v1/logos` at 240/60s; `GET /health` and `GET /ready` at 120/60s), **When** a single client IP exceeds its quota, **Then** `apps/api` returns HTTP `429` with a `Retry-After` header without hitting upstream logo CDNs or DB readiness probes.
  - Refinement: client IP is read exclusively from the reverse-proxy header configured by `TRUSTED_CLIENT_IP_HEADER` (default `x-real-ip`); spoofable `X-Forwarded-For` values are ignored, and configuring `TRUSTED_CLIENT_IP_HEADER` to `x-forwarded-for` or `forwarded` fails boot with a configuration error.
- **AC-5 (Verification)** — **Given** the implementation, **When** `bun --filter='@pekulo/api' run test`, `bun --filter='@pekulo/api' run typecheck`, and `bun run lint` run from the repository root, **Then** each exits 0.

## Tasks

Every task is TDD: write the test block first, run it RED, write the implementation, run it GREEN, commit. All commands run from the repository root. Commit prefix: `feat(#173): …` / `chore(#173): …` / `docs(#173): …`.

- [x] **T1 — Install `@elysiajs/cors@1.4.3` in `apps/api`** [AC: AC-1]

  **1a. Add the dependency** from the repo root (do NOT use `bun --cwd apps/api`):

  ```bash
  cd apps/api && bun add --exact @elysiajs/cors@1.4.3
  ```

  Verify `apps/api/package.json` contains `"@elysiajs/cors": "1.4.3"` and `bun.lock` updated cleanly.

  Run: `bun --filter='@pekulo/api' run typecheck`
  Expected GREEN: exits 0 with no output.
  Commit: `git add apps/api/package.json bun.lock && git commit -m "chore(#173): install @elysiajs/cors 1.4.3 in @pekulo/api"`

- [x] **T2 — Strict CORS origins parser + `env.ts` validation (`API_CORS_ORIGINS`, `TRUSTED_CLIENT_IP_HEADER`)** [AC: AC-1, AC-4]

  **2a. Write the RED test** `apps/api/src/config/cors-origins.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-1: strict exact-origin allowlist parsing.
  import { describe, expect, test } from "bun:test";
  import {
    DEV_DEFAULT_CORS_ORIGINS,
    parseCorsOrigins,
    validateCorsOriginsString,
  } from "./cors-origins";

  describe("validateCorsOriginsString", () => {
    test("accepts valid comma-separated http/https origins", () => {
      expect(
        validateCorsOriginsString("https://pekulo.app, https://app.pekulo.app, http://localhost:3002"),
      ).toBeNull();
    });

    test("accepts empty or whitespace-only input", () => {
      expect(validateCorsOriginsString("")).toBeNull();
      expect(validateCorsOriginsString("   ")).toBeNull();
    });

    test("rejects wildcard * and subdomain wildcards", () => {
      expect(validateCorsOriginsString("*")).not.toBeNull();
      expect(validateCorsOriginsString("https://*.pekulo.app")).not.toBeNull();
    });

    test("rejects origins with trailing slash, path, query, hash, or credentials", () => {
      expect(validateCorsOriginsString("https://pekulo.app/")).not.toBeNull();
      expect(validateCorsOriginsString("https://pekulo.app/dashboard")).not.toBeNull();
      expect(validateCorsOriginsString("https://pekulo.app?foo=1")).not.toBeNull();
      expect(validateCorsOriginsString("https://pekulo.app#frag")).not.toBeNull();
      expect(validateCorsOriginsString("https://user:pass@pekulo.app")).not.toBeNull();
    });

    test("rejects non-http(s) schemes and malformed URLs", () => {
      expect(validateCorsOriginsString("ftp://pekulo.app")).not.toBeNull();
      expect(validateCorsOriginsString("not-a-url")).not.toBeNull();
    });
  });

  describe("parseCorsOrigins", () => {
    test("defaults to local web dev origins when unset in development or test", () => {
      const devSet = parseCorsOrigins(undefined, "development");
      const testSet = parseCorsOrigins("", "test");
      for (const origin of DEV_DEFAULT_CORS_ORIGINS) {
        expect(devSet.has(origin)).toBe(true);
        expect(testSet.has(origin)).toBe(true);
      }
    });

    test("defaults to empty set (fail-closed) when unset in production", () => {
      const prodSet = parseCorsOrigins(undefined, "production");
      expect(prodSet.size).toBe(0);
    });

    test("normalizes valid origins to canonical lowercase origin strings", () => {
      const parsed = parseCorsOrigins("https://PEKULO.APP, http://localhost:3002", "production");
      expect([...parsed]).toEqual(["https://pekulo.app", "http://localhost:3002"]);
    });

    test("throws on invalid origin", () => {
      expect(() => parseCorsOrigins("*", "production")).toThrow();
    });
  });
  ```

  **2b. Append RED tests to** `apps/api/src/config/env.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-1 / AC-4: API_CORS_ORIGINS + TRUSTED_CLIENT_IP_HEADER.
  describe("loadEnv — API_CORS_ORIGINS & TRUSTED_CLIENT_IP_HEADER (story 13-3)", () => {
    function fieldErrorsOf(source: Record<string, unknown>): Record<string, string[] | undefined> {
      try {
        loadEnv(source as NodeJS.ProcessEnv);
      } catch (err) {
        if (err instanceof ConfigError) return err.fieldErrors;
        throw err;
      }
      throw new Error("expected loadEnv to throw ConfigError");
    }

    test("defaults API_CORS_ORIGINS to undefined and TRUSTED_CLIENT_IP_HEADER to x-real-ip", () => {
      const env = loadEnv(BASE);
      expect(env.API_CORS_ORIGINS).toBeUndefined();
      expect(env.TRUSTED_CLIENT_IP_HEADER).toBe("x-real-ip");
    });

    test("accepts comma-separated exact API_CORS_ORIGINS", () => {
      const env = loadEnv({
        ...BASE,
        API_CORS_ORIGINS: "https://pekulo.app,https://preview.pekulo.app",
      });
      expect(env.API_CORS_ORIGINS).toBe("https://pekulo.app,https://preview.pekulo.app");
    });

    test("rejects wildcard API_CORS_ORIGINS at boot", () => {
      expect(fieldErrorsOf({ ...BASE, API_CORS_ORIGINS: "*" }).API_CORS_ORIGINS).toBeDefined();
    });

    test("rejects trailing-slash or path in API_CORS_ORIGINS at boot", () => {
      expect(
        fieldErrorsOf({ ...BASE, API_CORS_ORIGINS: "https://pekulo.app/" }).API_CORS_ORIGINS,
      ).toBeDefined();
    });

    test("accepts custom Caddy client-IP header name and lowercases it", () => {
      const env = loadEnv({ ...BASE, TRUSTED_CLIENT_IP_HEADER: "X-Caddy-Client-IP" });
      expect(env.TRUSTED_CLIENT_IP_HEADER).toBe("x-caddy-client-ip");
    });

    test("rejects spoofable x-forwarded-for or forwarded as TRUSTED_CLIENT_IP_HEADER", () => {
      expect(
        fieldErrorsOf({ ...BASE, TRUSTED_CLIENT_IP_HEADER: "X-Forwarded-For" })
          .TRUSTED_CLIENT_IP_HEADER,
      ).toBeDefined();
      expect(
        fieldErrorsOf({ ...BASE, TRUSTED_CLIENT_IP_HEADER: "forwarded" }).TRUSTED_CLIENT_IP_HEADER,
      ).toBeDefined();
    });
  });
  ```

  Run: `cd apps/api && bun test src/config/cors-origins.test.ts src/config/env.test.ts`
  Expected RED: `Cannot find module './cors-origins'` and `env.test.ts` fails on the 6 new story 13-3 tests.

  **2c. Create** `apps/api/src/config/cors-origins.ts`:

  ```ts
  // apps/api/src/config/cors-origins.ts
  // Story 13-3 (ADR-0022). Strict exact-origin allowlist parser for
  // API_CORS_ORIGINS. Zero imports from env.ts so env.ts can validate at boot
  // without a circular dependency.

  export const DEV_DEFAULT_CORS_ORIGINS: readonly string[] = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3002",
    "http://127.0.0.1:3002",
  ];

  function parseSingleOrigin(rawToken: string): { origin: string } | { error: string } {
    if (rawToken.includes("*")) {
      return { error: `wildcard origin "${rawToken}" is forbidden` };
    }
    let url: URL;
    try {
      url = new URL(rawToken);
    } catch {
      return { error: `invalid origin URL "${rawToken}"` };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { error: `origin "${rawToken}" must use http: or https:` };
    }
    if (url.username !== "" || url.password !== "") {
      return { error: `origin "${rawToken}" must not contain credentials` };
    }
    // Exact origin only: no trailing slash, path, query, or hash.
    if (
      url.pathname !== "/" ||
      url.search !== "" ||
      url.hash !== "" ||
      rawToken.toLowerCase() !== url.origin
    ) {
      return {
        error: `origin "${rawToken}" must be a bare scheme://host[:port] with no trailing slash or path`,
      };
    }
    return { origin: url.origin };
  }

  /**
   * Validate a comma-separated API_CORS_ORIGINS value. Returns null when valid,
   * or a human-readable error message for ConfigError.
   */
  export function validateCorsOriginsString(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const tokens = trimmed
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
    for (const token of tokens) {
      const parsed = parseSingleOrigin(token);
      if ("error" in parsed) return parsed.error;
    }
    return null;
  }

  /**
   * Parse API_CORS_ORIGINS into an immutable Set of canonical origins.
   * - Unset/empty in development or test → local web dev origins.
   * - Unset/empty in production → empty Set (fail-closed for browser origins;
   *   SSR Server Actions, native mobile, and webhooks carry no Origin header).
   */
  export function parseCorsOrigins(
    raw: string | undefined,
    nodeEnv: "development" | "production" | "test",
  ): ReadonlySet<string> {
    if (!raw || raw.trim() === "") {
      return nodeEnv === "production" ? new Set() : new Set(DEV_DEFAULT_CORS_ORIGINS);
    }
    const tokens = raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
    const origins = new Set<string>();
    for (const token of tokens) {
      const parsed = parseSingleOrigin(token);
      if ("error" in parsed) {
        throw new Error(`Invalid API_CORS_ORIGINS: ${parsed.error}`);
      }
      origins.add(parsed.origin);
    }
    return origins;
  }
  ```

  **2d. Modify** `apps/api/src/config/env.ts`:
  - Directly under `import { HEX_KEY_32_PATTERN, isStrongHexKey32 } from "./strong-hex-key";`, add:

    ```ts
    import { validateCorsOriginsString } from "./cors-origins";

    const HTTP_HEADER_NAME_RE = /^[a-z0-9-]+$/;
    const SPOOFABLE_IP_HEADERS = new Set(["x-forwarded-for", "forwarded"]);
    ```

  - Inside `envSchema`, directly after the `IBAN_HMAC_KEY` entry (before `});`), add:

    ```ts
      // Story 13-3 (ADR-0022). Comma-separated exact browser origins allowed by
      // @elysiajs/cors (e.g. "https://pekulo.app,https://www.pekulo.app").
      // Wildcards, paths, and trailing slashes fail boot. Unset → local dev
      // defaults in development/test, empty allowlist (fail-closed) in prod.
      API_CORS_ORIGINS: optionalString(
        z.string().superRefine((val, ctx) => {
          const error = validateCorsOriginsString(val);
          if (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
          }
        }),
      ),
      // Story 13-3 (ADR-0022). Single HTTP header overwritten (never appended) by
      // Caddy with the peer IP (e.g. `header_up X-Real-IP {remote_host}`). Used by
      // the public-route IP rate limiter (/v1/logos, /health, /ready, future
      // /v1/waitlist). Spoofable append-chain headers (x-forwarded-for, forwarded)
      // are rejected at boot.
      TRUSTED_CLIENT_IP_HEADER: z.preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
        z
          .string()
          .trim()
          .transform((v) => v.toLowerCase())
          .refine((v) => HTTP_HEADER_NAME_RE.test(v), {
            message: "TRUSTED_CLIENT_IP_HEADER must be a valid HTTP header token (a-z, 0-9, -)",
          })
          .refine((v) => !SPOOFABLE_IP_HEADERS.has(v), {
            message:
              "TRUSTED_CLIENT_IP_HEADER must not be x-forwarded-for or forwarded (use a Caddy-overwritten header such as x-real-ip)",
          })
          .default("x-real-ip"),
      ),
    ```

  Run: `cd apps/api && bun test src/config/cors-origins.test.ts src/config/env.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/config/cors-origins.ts apps/api/src/config/cors-origins.test.ts apps/api/src/config/env.ts apps/api/src/config/env.test.ts && git commit -m "feat(#173): validate API_CORS_ORIGINS and TRUSTED_CLIENT_IP_HEADER at boot"`

- [x] **T3 — Strict `@elysiajs/cors` plugin (`apps/api/src/platform/http/cors.ts`)** [AC: AC-1]

  **3a. Write the RED test** `apps/api/src/platform/http/cors.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-1: strict exact-origin CORS plugin.
  import { describe, expect, test } from "bun:test";
  import { Elysia } from "elysia";
  import { createCorsPlugin } from "./cors";

  function buildApp(origins: string[]) {
    return new Elysia()
      .use(createCorsPlugin(new Set(origins)))
      .get("/ping", () => ({ ok: true }))
      .post("/echo", async ({ request }) => ({ text: await request.text() }));
  }

  describe("createCorsPlugin (story 13-3 / AC-1)", () => {
    test("allows exact configured origin with credentials: false and Vary: Origin", async () => {
      const app = buildApp(["https://pekulo.app"]);
      const res = await app.handle(
        new Request("http://localhost/ping", {
          headers: { origin: "https://pekulo.app" },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      expect(res.headers.get("vary")).toContain("Origin");
    });

    test("preflight OPTIONS from allowed origin returns 204 with explicit headers", async () => {
      const app = buildApp(["https://pekulo.app"]);
      const res = await app.handle(
        new Request("http://localhost/ping", {
          method: "OPTIONS",
          headers: {
            origin: "https://pekulo.app",
            "access-control-request-method": "POST",
            "access-control-request-headers": "authorization, content-type",
          },
        }),
      );
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      const allowedHeaders = (res.headers.get("access-control-allow-headers") ?? "").toLowerCase();
      expect(allowedHeaders).toContain("authorization");
      expect(allowedHeaders).toContain("content-type");
      expect(allowedHeaders).toContain("traceparent");
    });

    test("omits Access-Control-Allow-Origin for disallowed origin (GET and OPTIONS)", async () => {
      const app = buildApp(["https://pekulo.app"]);
      const getRes = await app.handle(
        new Request("http://localhost/ping", {
          headers: { origin: "https://evil.example" },
        }),
      );
      expect(getRes.headers.get("access-control-allow-origin")).toBeNull();
      expect(getRes.headers.get("access-control-allow-credentials")).toBeNull();

      const optRes = await app.handle(
        new Request("http://localhost/ping", {
          method: "OPTIONS",
          headers: {
            origin: "https://evil.example",
            "access-control-request-method": "POST",
          },
        }),
      );
      expect(optRes.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("does not downgrade https allowlist to http (exact scheme match)", async () => {
      const app = buildApp(["https://pekulo.app"]);
      const res = await app.handle(
        new Request("http://localhost/ping", {
          headers: { origin: "http://pekulo.app" },
        }),
      );
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("permits requests with no Origin header (SSR Server Actions, mobile, webhooks)", async () => {
      const app = buildApp(["https://pekulo.app"]);
      const res = await app.handle(
        new Request("http://localhost/echo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hello: "world" }),
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(await res.json()).toEqual({ text: '{"hello":"world"}' });
    });

    test("empty allowlist (production default before env set) blocks all browser origins", async () => {
      const app = buildApp([]);
      const browserRes = await app.handle(
        new Request("http://localhost/ping", {
          headers: { origin: "https://pekulo.app" },
        }),
      );
      expect(browserRes.headers.get("access-control-allow-origin")).toBeNull();

      const ssrRes = await app.handle(new Request("http://localhost/ping"));
      expect(ssrRes.status).toBe(200);
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/http/cors.test.ts`
  Expected RED: `Cannot find module './cors'`.

  **3b. Create** `apps/api/src/platform/http/cors.ts`:

  ```ts
  // apps/api/src/platform/http/cors.ts
  // Story 13-3 (ADR-0022). Strict @elysiajs/cors wrapper for apps/api.
  //
  // Why a function predicate instead of passing string[] directly to @elysiajs/cors:
  // @elysiajs/cors@1.4.3's string matcher strips the protocol (`http://` vs
  // `https://`) when comparing `origin2 === from`, which would allow an `http://`
  // downgrade for an `https://` allowlist entry. The `(request: Request) => boolean`
  // callback enforces exact scheme + host + port equality against the Set, never
  // reflects `*`, and returns `false` when `Origin` is absent (so SSR Server
  // Actions, native mobile `fetch`, and webhooks pass through cleanly with no
  // `Access-Control-Allow-Origin` header).
  //
  // Lesson 2026-05-04: return type is INFERRED (never annotate bare `: Elysia`).
  import { cors } from "@elysiajs/cors";

  export function createCorsPlugin(allowedOrigins: ReadonlySet<string>) {
    return cors({
      origin: (request: Request): boolean => {
        const rawOrigin = request.headers.get("origin");
        if (!rawOrigin) return false;
        return allowedOrigins.has(rawOrigin);
      },
      credentials: false,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type", "traceparent", "tracestate"],
      exposeHeaders: ["Retry-After", "X-Request-Id"],
      preflight: true,
      maxAge: 600,
    });
  }
  ```

  Run: `cd apps/api && bun test src/platform/http/cors.test.ts`
  Expected GREEN: `6 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/platform/http/cors.ts apps/api/src/platform/http/cors.test.ts && git commit -m "feat(#173): add strict exact-origin @elysiajs/cors plugin"`

- [x] **T4 — Bounded-LRU rate limiter primitives (`apps/api/src/platform/http/rate-limit.ts`)** [AC: AC-2, AC-4]

  **4a. Write the RED test** `apps/api/src/platform/http/rate-limit.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-2 / AC-4: bounded-LRU fixed-window rate limiters,
  // per-user multi-bucket limiter, and Caddy-pinned client-IP extraction.
  // Lesson 2026-06-02: window expiry is tested with an injected clock, never sleep.
  import { describe, expect, test } from "bun:test";
  import { isPekuloError } from "../../common/errors";
  import {
    RateLimitedError,
    createBoundedRateLimiter,
    createPublicIpRateLimiter,
    createUserRateLimiter,
    extractTrustedClientIp,
  } from "./rate-limit";

  describe("RateLimitedError", () => {
    test("extends PekuloError with RATE_LIMITED code and Retry-After seconds", () => {
      const err = new RateLimitedError("too many requests", {
        retryAfterSeconds: 42,
        userId: "user-1",
      });
      expect(isPekuloError(err)).toBe(true);
      expect(err.code).toBe("RATE_LIMITED");
      expect(err.retryAfterSeconds).toBe(42);
      expect(err.userId).toBe("user-1");
    });
  });

  describe("createBoundedRateLimiter", () => {
    test("allows up to maxRequests within the window and rejects the next with retryAfterSeconds", () => {
      let nowMs = 1_000_000;
      const limiter = createBoundedRateLimiter({
        maxRequests: 3,
        windowMs: 60_000,
        maxEntries: 100,
        now: () => nowMs,
      });

      expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 2 });
      expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 1 });
      expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 0 });

      nowMs += 15_000;
      const blocked = limiter.check("u1");
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.retryAfterSeconds).toBe(45);
    });

    test("resets quota once the window elapses (injected clock)", () => {
      let nowMs = 1_000_000;
      const limiter = createBoundedRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        maxEntries: 100,
        now: () => nowMs,
      });

      expect(limiter.check("u1").allowed).toBe(true);
      expect(limiter.check("u1").allowed).toBe(true);
      expect(limiter.check("u1").allowed).toBe(false);

      nowMs += 60_000;
      expect(limiter.check("u1")).toMatchObject({ allowed: true, remaining: 1 });
    });

    test("isolates keys independently", () => {
      const limiter = createBoundedRateLimiter({
        maxRequests: 1,
        windowMs: 60_000,
        maxEntries: 100,
      });
      expect(limiter.check("user-a").allowed).toBe(true);
      expect(limiter.check("user-a").allowed).toBe(false);
      expect(limiter.check("user-b").allowed).toBe(true);
    });

    test("enforces maxEntries via LRU eviction (memory bounded)", () => {
      const limiter = createBoundedRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        maxEntries: 2,
      });
      limiter.check("k1"); // [k1]
      limiter.check("k2"); // [k1, k2]
      limiter.check("k1"); // touch k1 → [k2, k1] (k1 at 2/2)
      limiter.check("k3"); // evicts LRU k2 → [k1, k3]

      expect(limiter.size()).toBe(2);
      // k1 was MRU and stayed evicted-free → still blocked at 2/2
      expect(limiter.check("k1").allowed).toBe(false);
      // k2 was evicted → fresh window (also evicts k3)
      expect(limiter.check("k2").allowed).toBe(true);
      expect(limiter.size()).toBe(2);
    });

    test("rejects non-positive config values", () => {
      expect(() =>
        createBoundedRateLimiter({ maxRequests: 0, windowMs: 60_000, maxEntries: 10 }),
      ).toThrow(RangeError);
      expect(() =>
        createBoundedRateLimiter({ maxRequests: 1, windowMs: 0, maxEntries: 10 }),
      ).toThrow(RangeError);
      expect(() =>
        createBoundedRateLimiter({ maxRequests: 1, windowMs: 60_000, maxEntries: 0 }),
      ).toThrow(RangeError);
    });
  });

  describe("createUserRateLimiter", () => {
    test("applies tighter route bucket caps while enforcing the global per-user cap", () => {
      let nowMs = 5_000_000;
      const limiter = createUserRateLimiter({
        now: () => nowMs,
        budgets: {
          default: { maxRequests: 4, windowMs: 60_000 },
          export: { maxRequests: 2, windowMs: 60_000 },
          advisory: { maxRequests: 2, windowMs: 60_000 },
          bank_refresh: { maxRequests: 2, windowMs: 60_000 },
          llm_attest: { maxRequests: 3, windowMs: 60_000 },
        },
      });

      // Two export calls succeed (export 2/2, default 2/4).
      expect(limiter.consume("user-a", "export").allowed).toBe(true);
      expect(limiter.consume("user-a", "export").allowed).toBe(true);
      // 3rd export call fails export cap without consuming default quota.
      expect(limiter.consume("user-a", "export").allowed).toBe(false);
      // user-a still has 2 remaining default calls.
      expect(limiter.consume("user-a", "default").allowed).toBe(true);
      expect(limiter.consume("user-a", "default").allowed).toBe(true);
      // 5th total call hits global default cap even on a different bucket.
      expect(limiter.consume("user-a", "advisory").allowed).toBe(false);
      // user-b is completely unaffected.
      expect(limiter.consume("user-b", "export").allowed).toBe(true);

      nowMs += 60_000;
      expect(limiter.consume("user-a", "export").allowed).toBe(true);
    });
  });

  describe("extractTrustedClientIp & createPublicIpRateLimiter", () => {
    test("reads exclusively the configured Caddy header and ignores spoofed X-Forwarded-For", () => {
      const headers = new Headers({
        "x-real-ip": "203.0.113.5",
        "x-forwarded-for": "198.51.100.99, 10.0.0.1",
      });
      expect(extractTrustedClientIp(headers, "x-real-ip")).toBe("203.0.113.5");
    });

    test("falls back to 'direct' when trusted header is absent — never reads X-Forwarded-For", () => {
      const headers = new Headers({ "x-forwarded-for": "198.51.100.99" });
      expect(extractTrustedClientIp(headers, "x-real-ip")).toBe("direct");
    });

    test("rate-limits by trusted Caddy IP and ignores rotating X-Forwarded-For values", () => {
      const limiter = createPublicIpRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        trustedIpHeader: "x-real-ip",
      });
      const req1 = new Request("http://localhost/v1/logos?ref=a", {
        headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "1.1.1.1" },
      });
      const req2 = new Request("http://localhost/v1/logos?ref=a", {
        headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "2.2.2.2" },
      });
      const req3 = new Request("http://localhost/v1/logos?ref=a", {
        headers: { "x-real-ip": "203.0.113.5", "x-forwarded-for": "3.3.3.3" },
      });
      const otherIp = new Request("http://localhost/v1/logos?ref=a", {
        headers: { "x-real-ip": "203.0.113.6" },
      });

      expect(limiter.checkRequest(req1).allowed).toBe(true);
      expect(limiter.checkRequest(req2).allowed).toBe(true);
      expect(limiter.checkRequest(req3).allowed).toBe(false);
      expect(limiter.checkRequest(otherIp).allowed).toBe(true);
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/http/rate-limit.test.ts`
  Expected RED: `Cannot find module './rate-limit'`.

  **4b. Create** `apps/api/src/platform/http/rate-limit.ts`:

  ```ts
  // apps/api/src/platform/http/rate-limit.ts
  // Story 13-3 (ADR-0022). Single-container bounded-LRU in-memory rate limiters:
  //   1. createBoundedRateLimiter — fixed-window LRU Map (O(1) hit + eviction).
  //   2. createUserRateLimiter    — per-userId multi-bucket limiter invoked inside
  //      requireUserContext (avoids shared Vercel NAT IP false positives).
  //   3. createPublicIpRateLimiter — Caddy-pinned client-IP limiter for public
  //      routes (/v1/logos, /health, /ready, future 14-2 /v1/waitlist).
  //
  // Single-container Dokploy assumption (ADR-0022 §Consequences / §Pivot):
  // if apps/api ever scales to >= 2 replicas, swap the backing store for shared
  // Redis/Valkey behind these exact interfaces.

  import { PekuloError } from "../../common/errors";

  export const DEFAULT_RATE_LIMIT_MAX_ENTRIES = 10_000;

  export class RateLimitedError extends PekuloError {
    readonly retryAfterSeconds: number;
    readonly userId?: string;

    constructor(message: string, options: { retryAfterSeconds: number; userId?: string }) {
      super("RATE_LIMITED", message);
      this.retryAfterSeconds = Math.max(1, Math.ceil(options.retryAfterSeconds));
      this.userId = options.userId;
    }
  }

  export interface RateLimitDecision {
    allowed: boolean;
    remaining: number;
    resetAtMs: number;
    retryAfterSeconds: number;
  }

  export interface RateLimitBudget {
    maxRequests: number;
    windowMs: number;
  }

  export interface BoundedRateLimiter {
    check(key: string): RateLimitDecision;
    reset(): void;
    size(): number;
  }

  export function createBoundedRateLimiter(config: {
    maxRequests: number;
    windowMs: number;
    maxEntries?: number;
    now?: () => number;
  }): BoundedRateLimiter {
    const maxEntries = config.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES;
    if (!Number.isInteger(config.maxRequests) || config.maxRequests <= 0) {
      throw new RangeError("maxRequests must be a positive integer");
    }
    if (!Number.isFinite(config.windowMs) || config.windowMs <= 0) {
      throw new RangeError("windowMs must be a positive number");
    }
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new RangeError("maxEntries must be a positive integer");
    }

    const now = config.now ?? Date.now;
    const entries = new Map<string, { count: number; resetAtMs: number }>();

    return {
      check(key: string): RateLimitDecision {
        const nowMs = now();
        const existing = entries.get(key);
        if (existing) {
          // Promote to MRU tail (JS Map preserves insertion order).
          entries.delete(key);
          if (existing.resetAtMs <= nowMs) {
            const resetAtMs = nowMs + config.windowMs;
            entries.set(key, { count: 1, resetAtMs });
            return {
              allowed: true,
              remaining: config.maxRequests - 1,
              resetAtMs,
              retryAfterSeconds: 0,
            };
          }
          entries.set(key, existing);
          if (existing.count >= config.maxRequests) {
            const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
            return {
              allowed: false,
              remaining: 0,
              resetAtMs: existing.resetAtMs,
              retryAfterSeconds,
            };
          }
          existing.count += 1;
          return {
            allowed: true,
            remaining: config.maxRequests - existing.count,
            resetAtMs: existing.resetAtMs,
            retryAfterSeconds: 0,
          };
        }

        if (entries.size >= maxEntries) {
          const oldestKey = entries.keys().next().value;
          if (oldestKey !== undefined) entries.delete(oldestKey);
        }
        const resetAtMs = nowMs + config.windowMs;
        entries.set(key, { count: 1, resetAtMs });
        return {
          allowed: true,
          remaining: config.maxRequests - 1,
          resetAtMs,
          retryAfterSeconds: 0,
        };
      },
      reset(): void {
        entries.clear();
      },
      size(): number {
        return entries.size;
      },
    };
  }

  export type UserRateLimitBucket =
    | "default"
    | "export"
    | "advisory"
    | "bank_refresh"
    | "llm_attest";

  export const DEFAULT_USER_RATE_LIMIT_BUDGETS: Record<UserRateLimitBucket, RateLimitBudget> = {
    default: { maxRequests: 120, windowMs: 60_000 },
    export: { maxRequests: 5, windowMs: 60_000 },
    advisory: { maxRequests: 10, windowMs: 60_000 },
    bank_refresh: { maxRequests: 10, windowMs: 60_000 },
    llm_attest: { maxRequests: 60, windowMs: 60_000 },
  };

  export interface UserRateLimiter {
    consume(userId: string, bucket?: UserRateLimitBucket): RateLimitDecision;
    reset(): void;
  }

  export function createUserRateLimiter(options?: {
    budgets?: Partial<Record<UserRateLimitBucket, RateLimitBudget>>;
    maxEntries?: number;
    now?: () => number;
  }): UserRateLimiter {
    const merged: Record<UserRateLimitBucket, RateLimitBudget> = {
      ...DEFAULT_USER_RATE_LIMIT_BUDGETS,
      ...options?.budgets,
    };
    const maxEntries = options?.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES;
    const now = options?.now;

    const limiters: Record<UserRateLimitBucket, BoundedRateLimiter> = {
      default: createBoundedRateLimiter({ ...merged.default, maxEntries, now }),
      export: createBoundedRateLimiter({ ...merged.export, maxEntries, now }),
      advisory: createBoundedRateLimiter({ ...merged.advisory, maxEntries, now }),
      bank_refresh: createBoundedRateLimiter({ ...merged.bank_refresh, maxEntries, now }),
      llm_attest: createBoundedRateLimiter({ ...merged.llm_attest, maxEntries, now }),
    };

    return {
      consume(userId: string, bucket: UserRateLimitBucket = "default"): RateLimitDecision {
        if (bucket !== "default") {
          const bucketDecision = limiters[bucket].check(userId);
          if (!bucketDecision.allowed) return bucketDecision;
        }
        return limiters.default.check(userId);
      },
      reset(): void {
        for (const limiter of Object.values(limiters)) {
          limiter.reset();
        }
      },
    };
  }

  /**
   * Read the client IP exclusively from the Caddy-overwritten header
   * (TRUSTED_CLIENT_IP_HEADER, default `x-real-ip`). Never reads
   * `x-forwarded-for`. Falls back to `"direct"` in local dev / tests where no
   * reverse proxy sets the header.
   */
  export function extractTrustedClientIp(headers: Headers, trustedIpHeader: string): string {
    const raw = headers.get(trustedIpHeader)?.trim();
    if (!raw) return "direct";
    return raw;
  }

  export interface PublicIpRateLimiter {
    checkRequest(request: Request): RateLimitDecision;
    reset(): void;
  }

  export function createPublicIpRateLimiter(config: {
    maxRequests: number;
    windowMs: number;
    trustedIpHeader: string;
    maxEntries?: number;
    now?: () => number;
  }): PublicIpRateLimiter {
    const limiter = createBoundedRateLimiter({
      maxRequests: config.maxRequests,
      windowMs: config.windowMs,
      maxEntries: config.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES,
      now: config.now,
    });

    return {
      checkRequest(request: Request): RateLimitDecision {
        const ip = extractTrustedClientIp(request.headers, config.trustedIpHeader);
        return limiter.check(ip);
      },
      reset(): void {
        limiter.reset();
      },
    };
  }

  export function rateLimitedResponse(decision: RateLimitDecision): Response {
    return new Response(
      JSON.stringify({
        defined: false,
        code: "RATE_LIMITED",
        status: 429,
        message: `rate limit exceeded — retry in ${decision.retryAfterSeconds}s`,
        data: { requestId: crypto.randomUUID() },
      }),
      {
        status: 429,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "retry-after": String(decision.retryAfterSeconds),
        },
      },
    );
  }
  ```

  Run: `cd apps/api && bun test src/platform/http/rate-limit.test.ts`
  Expected GREEN: `10 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/platform/http/rate-limit.ts apps/api/src/platform/http/rate-limit.test.ts && git commit -m "feat(#173): add bounded-LRU per-user and Caddy-IP rate limiter primitives"`

- [x] **T5 — Enforce per-`userId` rate limit inside `requireUserContext`** [AC: AC-2]

  **5a. Append RED tests to** `apps/api/src/platform/security/require-user-context.test.ts`:
  - Add this import at the top under `import { requireUserContext } from "./require-user-context";`:

    ```ts
    import { RateLimitedError, createUserRateLimiter } from "../http/rate-limit";
    ```

  - Append at the end of the file:

    ```ts
    describe("requireUserContext — per-user rate limiting (story 13-3 / AC-2)", () => {
      function verifierFor(userId: string): JwtVerifier {
        return {
          verify: async () => ({
            sub: userId,
            email: `${userId}@pekulo.app`,
            exp: Math.floor(Date.now() / 1000) + 3600,
          }),
        };
      }

      test("throws RateLimitedError with userId and retryAfterSeconds when quota exceeded", async () => {
        const rateLimiter = createUserRateLimiter({
          budgets: { default: { maxRequests: 2, windowMs: 60_000 } },
        });
        const headers = new Headers({ authorization: "Bearer valid" });
        const verifier = verifierFor("11111111-1111-4111-8111-111111111111");

        await requireUserContext(headers, verifier, { rateLimiter });
        await requireUserContext(headers, verifier, { rateLimiter });

        let caught: unknown;
        try {
          await requireUserContext(headers, verifier, { rateLimiter });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(RateLimitedError);
        const rateErr = caught as RateLimitedError;
        expect(rateErr.code).toBe("RATE_LIMITED");
        expect(rateErr.userId).toBe("11111111-1111-4111-8111-111111111111");
        expect(rateErr.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      });

      test("isolates quotas across distinct users on the same bucket", async () => {
        const rateLimiter = createUserRateLimiter({
          budgets: { export: { maxRequests: 1, windowMs: 60_000 } },
        });
        const headers = new Headers({ authorization: "Bearer valid" });

        await requireUserContext(headers, verifierFor("user-a"), {
          rateLimiter,
          bucket: "export",
        });
        await expect(
          requireUserContext(headers, verifierFor("user-a"), {
            rateLimiter,
            bucket: "export",
          }),
        ).rejects.toMatchObject({ code: "RATE_LIMITED" });

        const ctxB = await requireUserContext(headers, verifierFor("user-b"), {
          rateLimiter,
          bucket: "export",
        });
        expect(ctxB.userId).toBe("user-b");
      });

      test("rejects invalid JWT with UNAUTHORIZED without consuming any rate-limit slot", async () => {
        let consumed = false;
        const rateLimiter = {
          consume: () => {
            consumed = true;
            return { allowed: true, remaining: 10, resetAtMs: Date.now() + 60_000, retryAfterSeconds: 0 };
          },
          reset: () => {},
        };
        const headers = new Headers({ authorization: "Bearer bad" });
        await expect(
          requireUserContext(headers, fakeVerifier("throw"), { rateLimiter }),
        ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
        expect(consumed).toBe(false);
      });
    });
    ```

  Run: `cd apps/api && bun test src/platform/security/require-user-context.test.ts`
  Expected RED: `requireUserContext` ignores the 3rd argument so quota tests fail.

  **5b. Replace the contents of** `apps/api/src/platform/security/require-user-context.ts`:

  ```ts
  // apps/api/src/platform/security/require-user-context.ts
  // Single chokepoint mapping `Headers → { userId, email }` for the apps/api
  // request path. Throws PekuloError("UNAUTHORIZED", ...) on every auth failure
  // mode (missing header, malformed scheme, invalid token) BEFORE touching any
  // rate-limit state (NFR-9: 401 < 100 ms). Once verified, enforces the injected
  // per-userId bounded-LRU rate limiter (story 13-3, ADR-0022), throwing
  // RateLimitedError (HTTP 429) on overflow.

  import { PekuloError } from "../../common/errors";
  import {
    RateLimitedError,
    type UserRateLimitBucket,
    type UserRateLimiter,
  } from "../http/rate-limit";
  import type { JwtVerifier } from "./jwt-verifier";

  export interface UserContext {
    userId: string;
    email: string | null;
  }

  export interface RequireUserContextOptions {
    rateLimiter?: UserRateLimiter;
    bucket?: UserRateLimitBucket;
  }

  export async function requireUserContext(
    headers: Headers,
    verifier: JwtVerifier,
    options?: RequireUserContextOptions,
  ): Promise<UserContext> {
    const auth = headers.get("authorization") ?? "";
    if (!auth) {
      throw new PekuloError("UNAUTHORIZED", "missing Authorization header");
    }
    // RFC 7235 §2.1: auth-scheme is case-insensitive.
    const sep = auth.indexOf(" ");
    const scheme = sep > 0 ? auth.slice(0, sep) : auth;
    if (scheme.toLowerCase() !== "bearer") {
      throw new PekuloError("UNAUTHORIZED", "Authorization header must use Bearer scheme");
    }
    const token = auth.slice(sep + 1).trim();
    if (token.length === 0) {
      throw new PekuloError("UNAUTHORIZED", "Bearer token is empty");
    }
    let payload;
    try {
      payload = await verifier.verify(token);
    } catch (err) {
      throw new PekuloError("UNAUTHORIZED", "invalid Bearer token", { cause: err });
    }

    if (options?.rateLimiter) {
      const decision = options.rateLimiter.consume(payload.sub, options.bucket ?? "default");
      if (!decision.allowed) {
        throw new RateLimitedError(
          `rate limit exceeded — retry in ${decision.retryAfterSeconds}s`,
          {
            retryAfterSeconds: decision.retryAfterSeconds,
            userId: payload.sub,
          },
        );
      }
    }

    return { userId: payload.sub, email: payload.email };
  }
  ```

  Run: `cd apps/api && bun test src/platform/security/require-user-context.test.ts`
  Expected GREEN: `7 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/platform/security/require-user-context.ts apps/api/src/platform/security/require-user-context.test.ts && git commit -m "feat(#173): enforce per-user rate limit inside requireUserContext"`

- [x] **T6 — Wire per-user rate limiting in `orpc-mount.ts` and bound `bank-aggregator.routes.ts`** [AC: AC-2]

  **6a. Write the RED test** `apps/api/src/platform/http/orpc-mount.rate-limit.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-2: route → bucket resolution and hashed userId
  // logging on 429 inside mountOrpc.
  import { describe, expect, test } from "bun:test";
  import { Elysia } from "elysia";
  import { implement } from "@orpc/server";
  import { advisoryContract, bankAggregatorContract, hypothesisContract } from "@pekulo/contracts";
  import { hashUserId } from "../../common/security-primitives/hash-user-id";
  import type { JwtVerifier } from "../security";
  import { mapErrorToOrpcResponse } from "./error-mapper";
  import { mountOrpc, resolveRpcRateLimitBucket, type PekuloRpcRouter } from "./orpc-mount";
  import { RateLimitedError, createUserRateLimiter } from "./rate-limit";

  describe("resolveRpcRateLimitBucket", () => {
    test("maps sensitive procedures to tighter buckets and others to default", () => {
      expect(resolveRpcRateLimitBucket("bankaggregator.refreshConnection")).toBe("bank_refresh");
      expect(resolveRpcRateLimitBucket("advisory.generateAnalysis")).toBe("advisory");
      expect(resolveRpcRateLimitBucket("advisory.snapshot")).toBe("advisory");
      expect(resolveRpcRateLimitBucket("hypothesis.get")).toBe("default");
      expect(resolveRpcRateLimitBucket("bankaggregator.listConnections")).toBe("default");
    });
  });

  describe("mountOrpc rate limiting (story 13-3 / AC-2)", () => {
    test("returns 429 + Retry-After for user A while user B passes, and logs hashed userId", async () => {
      const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

      const jwtVerifier: JwtVerifier = {
        verify: async (token) => ({
          sub: token === "tok-a" ? USER_A : USER_B,
          email: `${token}@pekulo.app`,
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      };

      const hypImpl = implement(hypothesisContract).$context<{ userId: string; email: string | null }>();
      const advImpl = implement(advisoryContract).$context<{ userId: string; email: string | null }>();
      const bankImpl = implement(bankAggregatorContract).$context<{ userId: string; email: string | null }>();

      const orpcRouter: PekuloRpcRouter = {
        hypothesis: hypImpl.router({
          get: hypImpl.get.handler(async () => ({
            salaireNet: 0,
            autresRevenus: 0,
            loyer: 0,
            chargesFixes: 0,
            variablesEstimees: 0,
            tauxRendement: 0.05,
            horizonYears: 10,
            objectif: 100_000,
            monthlyContribution: 500,
          })),
          save: hypImpl.save.handler(async () => {
            throw new Error("unused");
          }),
          recordProjection: hypImpl.recordProjection.handler(async () => {
            throw new Error("unused");
          }),
          getProjection: hypImpl.getProjection.handler(async () => {
            throw new Error("unused");
          }),
        }),
        advisory: advImpl.router({
          status: advImpl.status.handler(async () => ({
            allowed: true,
            isOwner: false,
            status: "active" as const,
          })),
          grant: advImpl.grant.handler(async () => {
            throw new Error("unused");
          }),
          ban: advImpl.ban.handler(async () => {
            throw new Error("unused");
          }),
          list: advImpl.list.handler(async () => []),
          snapshot: advImpl.snapshot.handler(async () => {
            throw new Error("unused");
          }),
          generateAnalysis: advImpl.generateAnalysis.handler(async () => {
            throw new Error("unused");
          }),
          getLatestSession: advImpl.getLatestSession.handler(async () => null),
          listSessions: advImpl.listSessions.handler(async () => []),
        }),
        bankaggregator: bankImpl.router({
          initiateConnection: bankImpl.initiateConnection.handler(async () => {
            throw new Error("unused");
          }),
          completeConnection: bankImpl.completeConnection.handler(async () => {
            throw new Error("unused");
          }),
          listConnections: bankImpl.listConnections.handler(async () => []),
          refreshConnection: bankImpl.refreshConnection.handler(async () => ({
            fetched: 0,
            persisted: 0,
            skipped: 0,
            lastRefreshedAt: new Date().toISOString(),
          })),
          renameConnection: bankImpl.renameConnection.handler(async () => {
            throw new Error("unused");
          }),
          revokeConnection: bankImpl.revokeConnection.handler(async () => ({ ok: true as const })),
          reconnectConnection: bankImpl.reconnectConnection.handler(async () => ({
            connectUrl: "https://example.com",
          })),
        }),
      };

      const userRateLimiter = createUserRateLimiter({
        budgets: {
          default: { maxRequests: 10, windowMs: 60_000 },
          advisory: { maxRequests: 1, windowMs: 60_000 },
        },
      });

      const app = new Elysia().onError(({ error, set }) => {
        const mapped = mapErrorToOrpcResponse(error, "req-test");
        if (error instanceof RateLimitedError) {
          set.headers["retry-after"] = String(error.retryAfterSeconds);
        }
        set.status = mapped.status;
        return mapped.body;
      });
      mountOrpc(app, { jwtVerifier, orpcRouter, userRateLimiter });

      const logs: string[] = [];
      const realLog = console.log;
      console.log = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
      try {
        const firstA = await app.handle(
          new Request("http://localhost/rpc/v1/advisory/status", {
            method: "POST",
            headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
            body: JSON.stringify({ json: {} }),
          }),
        );
        expect(firstA.status).toBe(200);

        const secondA = await app.handle(
          new Request("http://localhost/rpc/v1/advisory/status", {
            method: "POST",
            headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
            body: JSON.stringify({ json: {} }),
          }),
        );
        expect(secondA.status).toBe(429);
        expect(Number(secondA.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
        const body429 = (await secondA.json()) as { code: string; status: number };
        expect(body429.code).toBe("RATE_LIMITED");
        expect(body429.status).toBe(429);

        // User B on the same IP is unaffected.
        const firstB = await app.handle(
          new Request("http://localhost/rpc/v1/advisory/status", {
            method: "POST",
            headers: { authorization: "Bearer tok-b", "content-type": "application/json" },
            body: JSON.stringify({ json: {} }),
          }),
        );
        expect(firstB.status).toBe(200);
      } finally {
        console.log = realLog;
      }

      const log429 = logs
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .find((entry) => entry?.status === 429);
      expect(log429).toBeDefined();
      expect(log429?.errorCode).toBe("RATE_LIMITED");
      expect(log429?.userId).toBe(hashUserId(USER_A));
      expect(JSON.stringify(log429)).not.toContain(USER_A);
    });
  });
  ```

  Run: `cd apps/api && bun test src/platform/http/orpc-mount.rate-limit.test.ts`
  Expected RED: `resolveRpcRateLimitBucket` is not exported from `./orpc-mount`.

  **6b. Replace the contents of** `apps/api/src/platform/http/orpc-mount.ts`:

  ```ts
  // apps/api/src/platform/http/orpc-mount.ts
  // Mount the oRPC fetch handler at /rpc/v1/* on an Elysia app. Builds a fresh
  // RPCHandler from the assembled router (one per process), threads the JWT
  // verification + per-user rate limit (story 13-3, ADR-0022) + structured
  // request log timer around handler.handle.

  import type { AnyElysia } from "elysia";
  import { RPCHandler } from "@orpc/server/fetch";

  import { PekuloError, attachRequestId } from "../../common/errors";
  import { mapErrorToOrpcResponse } from "./error-mapper";
  import {
    RateLimitedError,
    type UserRateLimitBucket,
    type UserRateLimiter,
  } from "./rate-limit";
  import { ANONYMOUS_USER, logRpcRequest } from "./request-log";
  import { requireUserContext, type JwtVerifier, type UserContext } from "../security";

  export type PekuloRpcContext = UserContext;
  export type PekuloRpcRouter = ConstructorParameters<typeof RPCHandler<PekuloRpcContext>>[0];

  export interface MountOrpcDeps {
    jwtVerifier: JwtVerifier;
    orpcRouter: PekuloRpcRouter;
    userRateLimiter?: UserRateLimiter;
  }

  /**
   * Map a `<module>.<method>` oRPC route key to its per-user rate-limit bucket
   * (story 13-3, ADR-0022): tighter budgets for sensitive endpoints, baseline
   * default for all other procedures.
   */
  export function resolveRpcRateLimitBucket(route: string): UserRateLimitBucket {
    if (route === "bankaggregator.refreshConnection") return "bank_refresh";
    if (route.startsWith("advisory.")) return "advisory";
    return "default";
  }

  function createPekuloRpcHandler(router: PekuloRpcRouter): RPCHandler<PekuloRpcContext> {
    return new RPCHandler(router);
  }

  /**
   * Mount /rpc/v1/* on the provided Elysia app and return the app for chaining.
   *
   * L2 enforcement: `app: AnyElysia` (no bare `Elysia`), return type INFERRED
   * (no annotation).
   */
  export function mountOrpc(app: AnyElysia, deps: MountOrpcDeps) {
    const handler = createPekuloRpcHandler(deps.orpcRouter);

    return app.all("/rpc/v1/*", async ({ request }) => {
      const requestId = crypto.randomUUID();
      const startedAt = performance.now();
      const url = new URL(request.url);
      const routeSegments = url.pathname.replace(/^\/rpc\/v1\//, "").split("/");
      const route =
        routeSegments.length >= 2 ? `${routeSegments[0]}.${routeSegments[1]}` : url.pathname;
      const bucket = resolveRpcRateLimitBucket(route);

      let userContext: UserContext | undefined;
      try {
        userContext = await requireUserContext(request.headers, deps.jwtVerifier, {
          rateLimiter: deps.userRateLimiter,
          bucket,
        });
        const { matched, response } = await handler.handle(request, {
          prefix: "/rpc/v1",
          context: userContext,
        });
        if (!matched) {
          throw new PekuloError("NOT_FOUND", `no oRPC procedure matched ${url.pathname}`);
        }
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        logRpcRequest({
          requestId,
          route,
          userId: userContext.userId,
          durationMs,
          status: response.status,
        });
        return response;
      } catch (err) {
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const mapped = mapErrorToOrpcResponse(err, requestId);
        // For UNAUTHORIZED the user is unknown (auth failed), so log
        // ANONYMOUS_USER. For RateLimitedError thrown inside requireUserContext
        // the JWT was already verified, so recover err.userId for hashed audit
        // logging (NFR-25, story 13-2 / 13-3).
        const errorCode = mapped.body.code;
        const resolvedUserId =
          userContext?.userId ?? (err instanceof RateLimitedError ? err.userId : undefined);
        const userId =
          errorCode === "UNAUTHORIZED" ? ANONYMOUS_USER : (resolvedUserId ?? ANONYMOUS_USER);
        const cause =
          err && typeof err === "object" && "cause" in err
            ? (err as { cause?: unknown }).cause
            : undefined;
        const reasonClass =
          cause && typeof cause === "object" && cause.constructor?.name
            ? cause.constructor.name
            : undefined;
        logRpcRequest({
          requestId,
          route,
          userId,
          durationMs,
          status: mapped.status,
          errorCode,
          reasonClass,
        });
        attachRequestId(err, requestId);
        throw err;
      }
    });
  }
  ```

  **6c. Bound the local refresh limiter in** `apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts`:
  - Add this import under `import { PekuloError } from "../../common/errors";`:

    ```ts
    import { createBoundedRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Replace lines 35–59 (`REFRESH_WINDOW_MS`, `REFRESH_MAX_PER_WINDOW`, `refreshRateLimit`, `checkRefreshRate`, `__resetRefreshRateLimitForTests`) with:

    ```ts
    // Per-user refresh rate limit (defense-in-depth behind mountOrpc's
    // requireUserContext bank_refresh bucket; bounded-LRU since story 13-3 so no
    // unbounded Map exists in apps/api).
    const REFRESH_WINDOW_MS = 60_000;
    const REFRESH_MAX_PER_WINDOW = 10;
    const refreshRateLimit = createBoundedRateLimiter({
      maxRequests: REFRESH_MAX_PER_WINDOW,
      windowMs: REFRESH_WINDOW_MS,
    });

    export function checkRefreshRate(userId: string): boolean {
      return refreshRateLimit.check(userId).allowed;
    }

    // Test-only helper — reset the rate-limit map between runs so the > 10
    // calls / 60s assertion in routes.test.ts starts from a clean slot.
    // oxlint-disable-next-line no-underscore-dangle -- deliberate test-only export marker (__ prefix); imported only by routes.test.ts
    export function __resetRefreshRateLimitForTests(): void {
      refreshRateLimit.reset();
    }
    ```

  Run: `cd apps/api && bun test src/platform/http/orpc-mount.rate-limit.test.ts src/modules/bank-aggregator/bank-aggregator.routes.test.ts`
  Expected GREEN: `6 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/platform/http/orpc-mount.ts apps/api/src/platform/http/orpc-mount.rate-limit.test.ts apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts && git commit -m "feat(#173): wire per-user rate limiting in mountOrpc and bound bank refresh limiter"`

- [x] **T7 — Wire per-user rate limiting in `settings.export-routes.ts` and `llm.attest-router.ts` (fix 429-as-401)** [AC: AC-2]

  **7a. Append RED test to** `apps/api/src/modules/llm/llm.attest-router.test.ts`:
  - Add this import under `import { createLlmAttestRouter } from "./llm.attest-router";`:

    ```ts
    import { createUserRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Append at the end of the file:

    ```ts
    test("429 + Retry-After when the user exceeds the llm_attest rate limit (story 13-3 / AC-2)", async () => {
      const { service, events } = makeService();
      const userRateLimiter = createUserRateLimiter({
        budgets: { llm_attest: { maxRequests: 2, windowMs: 60_000 } },
      });
      const app = createLlmAttestRouter({ jwtVerifier: okVerifier, service, userRateLimiter });

      const send = () =>
        app.handle(
          new Request("http://localhost/internal/llm/attest", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: "Bearer good" },
            body: JSON.stringify(validBody),
          }),
        );

      expect((await send()).status).toBe(204);
      expect((await send()).status).toBe(204);

      const third = await send();
      expect(third.status).toBe(429);
      expect(Number(third.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      // Only the 2 allowed requests wrote intent+outcome pairs (4 events total).
      expect(events).toHaveLength(4);
    });
    ```

  **7b. Append RED test to** `apps/api/src/modules/settings/settings.export.integration.test.ts`:
  - Add this import under `import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../../test/fakes/advisory-key";`:

    ```ts
    import { RateLimitedError, createUserRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Append at the end of the file:

    ```ts
    describe("GET /v1/export — per-user rate limit (story 13-3 / AC-2)", () => {
      test("returns 429 + Retry-After after export bucket exhaustion without throttling user B", async () => {
        const userRateLimiter = createUserRateLimiter({
          budgets: { export: { maxRequests: 1, windowMs: 60_000 } },
        });
        const app = new Elysia()
          .onError(({ error, set }) => {
            const mapped = mapErrorToOrpcResponse(error, "req-export-rl");
            if (error instanceof RateLimitedError) {
              set.headers["retry-after"] = String(error.retryAfterSeconds);
            }
            set.status = mapped.status;
            return mapped.body;
          })
          .use(
            registerSettingsExportRoutes({
              client: twoTenantClient(),
              jwtVerifier: createJwtVerifier({
                secret: SECRET,
                issuer: ISSUER,
                audience: AUDIENCE,
              }),
              advisoryDecryptor: advisoryEncryptor,
              userRateLimiter,
            }),
          );

        const tokenA = await signFor(USER_A);
        const tokenB = await signFor(USER_B);

        const firstA = await app.handle(
          new Request("http://localhost/v1/export", {
            headers: { authorization: `Bearer ${tokenA}` },
          }),
        );
        expect(firstA.status).toBe(200);
        await firstA.text();

        const secondA = await app.handle(
          new Request("http://localhost/v1/export", {
            headers: { authorization: `Bearer ${tokenA}` },
          }),
        );
        expect(secondA.status).toBe(429);
        expect(Number(secondA.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

        const firstB = await app.handle(
          new Request("http://localhost/v1/export", {
            headers: { authorization: `Bearer ${tokenB}` },
          }),
        );
        expect(firstB.status).toBe(200);
        await firstB.text();
      });
    });
    ```

  Run: `cd apps/api && bun test src/modules/llm/llm.attest-router.test.ts src/modules/settings/settings.export.integration.test.ts`
  Expected RED: both new story 13-3 tests fail (`userRateLimiter` not wired yet).

  **7c. Replace the contents of** `apps/api/src/modules/llm/llm.attest-router.ts`:

  ```ts
  // apps/api/src/modules/llm/llm.attest-router.ts
  // Elysia-native private listener for iOS FoundationModels attestation
  // (ADR-0008). JWT-verified (NOT oRPC). Story 13-3 (ADR-0022) wires the
  // per-userId rate limiter via requireUserContext (bucket: "llm_attest") and
  // maps RateLimitedError to HTTP 429 + Retry-After instead of swallowing it as 401.
  import { Elysia } from "elysia";
  import { attestLlmCallSchema } from "@pekulo/validators";
  import { RateLimitedError, type UserRateLimiter } from "../../platform/http/rate-limit";
  import { requireUserContext, type JwtVerifier } from "../../platform/security";
  import type { LlmService } from "./llm.service";

  export function createLlmAttestRouter(deps: {
    jwtVerifier: JwtVerifier;
    service: LlmService;
    userRateLimiter?: UserRateLimiter;
  }) {
    return new Elysia({ name: "llm-attest" }).post(
      "/internal/llm/attest",
      async ({ request, body, set }) => {
        let ctx;
        try {
          ctx = await requireUserContext(request.headers, deps.jwtVerifier, {
            rateLimiter: deps.userRateLimiter,
            bucket: "llm_attest",
          });
        } catch (err) {
          if (err instanceof RateLimitedError) {
            set.status = 429;
            set.headers["retry-after"] = String(err.retryAfterSeconds);
            return new Response(null, {
              status: 429,
              headers: { "retry-after": String(err.retryAfterSeconds) },
            });
          }
          set.status = 401;
          return new Response(null, { status: 401 });
        }
        const parsed = attestLlmCallSchema.safeParse(body);
        if (!parsed.success) {
          set.status = 400;
          return new Response(null, { status: 400 });
        }
        const { callId, route, latencyMs, outcome, labelHash } = parsed.data;
        await deps.service.recordLlmCallPair(ctx.userId, [
          { phase: "intent", callId, route, labelHash },
          { phase: "outcome", callId, route, labelHash, latencyMs, outcome },
        ]);
        set.status = 204;
        return new Response(null, { status: 204 });
      },
    );
  }
  ```

  **7d. Modify** `apps/api/src/modules/llm/llm.module.ts`:
  - Add this import under `import type { JwtVerifier } from "../../platform/security";`:

    ```ts
    import type { UserRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Update `createLlmModule` signature + `createLlmAttestRouter` call:

    ```ts
    export function createLlmModule(deps: {
      prismaService: PrismaService;
      env: Env;
      jwtVerifier: JwtVerifier;
      userRateLimiter?: UserRateLimiter;
    }) {
      const repository = createLlmRepository({ prismaService: deps.prismaService });
      const ollamaClient = createOllamaClient({ env: deps.env });
      const thirdPartyClient = createThirdPartyClient({ env: deps.env });
      const service = createLlmService({
        repository,
        ollamaClient,
        thirdPartyClient,
        optInReader: repository,
        generateCallId: () => generateBase62Id(21),
      });
      const attestRouter = createLlmAttestRouter({
        jwtVerifier: deps.jwtVerifier,
        service,
        userRateLimiter: deps.userRateLimiter,
      });
      const router = createLlmRouter({ service });
      return { service, repository, attestRouter, router };
    }
    ```

  **7e. Modify** `apps/api/src/modules/settings/settings.export-routes.ts`:
  - Add this import under `import { requireUserContext, type JwtVerifier } from "../../platform/security";`:

    ```ts
    import type { UserRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Update `registerSettingsExportRoutes` deps and `requireUserContext` call (lines 15–23):

    ```ts
    export function registerSettingsExportRoutes(deps: {
      client: ExtendedPrismaClient;
      jwtVerifier: JwtVerifier;
      advisoryDecryptor: AdvisoryPayloadDecryptor;
      userRateLimiter?: UserRateLimiter;
    }) {
      return new Elysia({ name: "settings-export" }).get("/v1/export", async ({ request }) => {
        // Throws UNAUTHORIZED before a single row is read, or RATE_LIMITED (429)
        // when the user exceeds the tighter export bucket (story 13-3, ADR-0022).
        const { userId, email } = await requireUserContext(request.headers, deps.jwtVerifier, {
          rateLimiter: deps.userRateLimiter,
          bucket: "export",
        });
    ```

  **7f. Modify** `apps/api/src/modules/settings/settings.module.ts`:
  - Add this import under `import type { JwtVerifier } from "../../platform/security";`:

    ```ts
    import type { UserRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Add `userRateLimiter?: UserRateLimiter;` to `createSettingsModule`'s `deps` and forward it into `registerSettingsExportRoutes`:

    ```ts
    export function createSettingsModule(deps: {
      prismaService: PrismaService;
      jwtVerifier: JwtVerifier;
      advisoryDecryptor: AdvisoryPayloadDecryptor;
      providerErasure: ProviderErasurePort;
      authAdmin: IdentityErasurePort;
      userRateLimiter?: UserRateLimiter;
    }): SettingsModule {
      const repository = createSettingsRepository({ client: deps.prismaService.client });
      const service = createSettingsService({
        repository,
        providerErasure: deps.providerErasure,
        localData: { erase: (userId) => deleteUserData(deps.prismaService.client, userId) },
        authAdmin: deps.authAdmin,
      });
      const router = createSettingsRouter({ service });
      const exportRoutes = registerSettingsExportRoutes({
        client: deps.prismaService.client,
        jwtVerifier: deps.jwtVerifier,
        advisoryDecryptor: deps.advisoryDecryptor,
        userRateLimiter: deps.userRateLimiter,
      });
      return { service, router, exportRoutes };
    }
    ```

  Run: `cd apps/api && bun test src/modules/llm/llm.attest-router.test.ts src/modules/settings/settings.export.integration.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/llm/llm.attest-router.ts apps/api/src/modules/llm/llm.attest-router.test.ts apps/api/src/modules/llm/llm.module.ts apps/api/src/modules/settings/settings.export-routes.ts apps/api/src/modules/settings/settings.export.integration.test.ts apps/api/src/modules/settings/settings.module.ts && git commit -m "feat(#173): enforce per-user rate limiting on /v1/export and /internal/llm/attest"`

- [x] **T8 — Wire Caddy-pinned public IP rate limiting in `logos.routes.ts` and `health.routes.ts`** [AC: AC-4]

  **8a. Append RED test to** `apps/api/src/modules/logos/logos.routes.test.ts`:
  - Add this import under `import type { LogosService } from "./logos.service";`:

    ```ts
    import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
    ```

  - Append at the end of the file:

    ```ts
    describe("logos.routes — Caddy-pinned IP rate limit (story 13-3 / AC-4)", () => {
      test("returns 429 + Retry-After before any cache/upstream fetch and ignores X-Forwarded-For", async () => {
        let resolves = 0;
        const ipRateLimiter = createPublicIpRateLimiter({
          maxRequests: 2,
          windowMs: 60_000,
          trustedIpHeader: "x-real-ip",
        });
        const app = registerLogoRoutes({
          service: svcWith(async () => {
            resolves += 1;
            return null;
          }),
          ipRateLimiter,
        });

        const req = (xff: string) =>
          new Request("http://localhost/v1/logos?ref=YjU3NA", {
            headers: { "x-real-ip": "203.0.113.10", "x-forwarded-for": xff },
          });

        expect((await app.handle(req("1.1.1.1"))).status).toBe(404);
        expect((await app.handle(req("2.2.2.2"))).status).toBe(404);
        expect(resolves).toBe(2);

        const blocked = await app.handle(req("3.3.3.3"));
        expect(blocked.status).toBe(429);
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
        // Rejected before touching the service / DB cache.
        expect(resolves).toBe(2);

        // Distinct Caddy IP still allowed.
        const other = await app.handle(
          new Request("http://localhost/v1/logos?ref=YjU3NA", {
            headers: { "x-real-ip": "203.0.113.11" },
          }),
        );
        expect(other.status).toBe(404);
        expect(resolves).toBe(3);
      });
    });
    ```

  **8b. Write the RED test** `apps/api/src/modules/health/health.routes.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — AC-4: public IP rate limiting on /health and /ready.
  import { describe, expect, test } from "bun:test";
  import { createReadiness } from "../../bootstrap/readiness";
  import { createPublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { healthRoutes } from "./health.routes";

  describe("healthRoutes — Caddy-pinned IP rate limit (story 13-3 / AC-4)", () => {
    test("returns 429 + Retry-After on /health and /ready when IP quota is exceeded", async () => {
      let probeCalls = 0;
      const readiness = createReadiness();
      readiness.register("prisma", async () => {
        probeCalls += 1;
        return { ok: true };
      });
      const ipRateLimiter = createPublicIpRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        trustedIpHeader: "x-real-ip",
      });
      const app = healthRoutes({ readiness, ipRateLimiter });

      const headers = { "x-real-ip": "203.0.113.20" };
      expect((await app.handle(new Request("http://localhost/health", { headers }))).status).toBe(200);
      expect((await app.handle(new Request("http://localhost/ready", { headers }))).status).toBe(200);
      expect(probeCalls).toBe(1);

      const blockedReady = await app.handle(new Request("http://localhost/ready", { headers }));
      expect(blockedReady.status).toBe(429);
      expect(Number(blockedReady.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      // DB readiness probe was NOT executed for the throttled request.
      expect(probeCalls).toBe(1);

      const blockedHealth = await app.handle(new Request("http://localhost/health", { headers }));
      expect(blockedHealth.status).toBe(429);
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/logos/logos.routes.test.ts src/modules/health/health.routes.test.ts`
  Expected RED: both new story 13-3 tests fail (`ipRateLimiter` not wired yet).

  **8c. Modify** `apps/api/src/modules/logos/logos.routes.ts`:
  - Add this import under `import type { LogosService } from "./logos.service";`:

    ```ts
    import {
      rateLimitedResponse,
      type PublicIpRateLimiter,
    } from "../../platform/http/rate-limit";
    ```

  - Update `registerLogoRoutes` signature and add the IP rate-limit check as the first lines of the handler:

    ```ts
    export function registerLogoRoutes(deps: {
      service: LogosService;
      ipRateLimiter?: PublicIpRateLimiter;
    }) {
      return new Elysia({ name: "logos" }).get(
        "/v1/logos",
        async ({ query, request }) => {
          if (deps.ipRateLimiter) {
            const decision = deps.ipRateLimiter.checkRequest(request);
            if (!decision.allowed) return rateLimitedResponse(decision);
          }
          const upstream = await deps.service.refToUpstreamUrl(query.ref);
    ```

  **8d. Replace the contents of** `apps/api/src/modules/logos/logos.module.ts`:

  ```ts
  // apps/api/src/modules/logos/logos.module.ts
  // Story 6-10. Factory wiring the logos module. Returns an INFERRED shape (no
  // `: Elysia` annotation — lesson 2026-05-04). Mirrors createBankAggregatorModule.

  import type { PrismaService } from "../../database";
  import type { Env } from "../../config/env";
  import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { createBrandfetchClient } from "./services/brandfetch-client";
  import { createLogosRepository } from "./logos.repository";
  import { createLogosService } from "./logos.service";
  import { registerLogoRoutes } from "./logos.routes";

  export function createLogosModule(deps: {
    prismaService: PrismaService;
    env: Env;
    getBankLogo: (providerId: string) => Promise<string | null>;
    ipRateLimiter?: PublicIpRateLimiter;
  }) {
    const repository = createLogosRepository({ client: deps.prismaService.client });
    const brandfetch = createBrandfetchClient({ env: deps.env });
    const service = createLogosService({ repository, brandfetch, getBankLogo: deps.getBankLogo });
    const routes = registerLogoRoutes({ service, ipRateLimiter: deps.ipRateLimiter });
    return { service, routes };
  }
  ```

  **8e. Modify** `apps/api/src/modules/health/health.module.ts`:

  ```ts
  import type { Readiness } from "../../bootstrap/readiness";
  import type { PublicIpRateLimiter } from "../../platform/http/rate-limit";
  import { healthRoutes } from "./health.routes";

  export interface HealthModuleDeps {
    readiness: Readiness;
    ipRateLimiter?: PublicIpRateLimiter;
  }

  // ADR-0009 module factory contract: returns `{ router, service? }`.
  export function createHealthModule(deps: HealthModuleDeps) {
    return {
      router: healthRoutes(deps),
    };
  }
  ```

  **8f. Modify** `apps/api/src/modules/health/health.routes.ts`:

  ```ts
  import { Elysia } from "elysia";
  import type { ProbeResult } from "../../bootstrap/readiness";
  import { rateLimitedResponse } from "../../platform/http/rate-limit";
  import type { HealthModuleDeps } from "./health.module";

  function publicProbeView(probes: Record<string, ProbeResult>): Record<string, { ok: boolean }> {
    return Object.fromEntries(Object.entries(probes).map(([name, r]) => [name, { ok: r.ok }]));
  }

  export function healthRoutes(deps: HealthModuleDeps) {
    return new Elysia({ name: "health" })
      .get("/health", ({ request }) => {
        if (deps.ipRateLimiter) {
          const decision = deps.ipRateLimiter.checkRequest(request);
          if (!decision.allowed) return rateLimitedResponse(decision);
        }
        return { status: "ok" };
      })
      .get("/ready", async ({ request, set }) => {
        if (deps.ipRateLimiter) {
          const decision = deps.ipRateLimiter.checkRequest(request);
          if (!decision.allowed) return rateLimitedResponse(decision);
        }
        const report = await deps.readiness.check();
        const probes = publicProbeView(report.probes);
        if (!report.ready) {
          set.status = 503;
          return { ready: false, probes };
        }
        return { ready: true, probes };
      });
  }
  ```

  Run: `cd apps/api && bun test src/modules/logos/logos.routes.test.ts src/modules/health/health.routes.test.ts`
  Expected GREEN: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/logos/logos.routes.ts apps/api/src/modules/logos/logos.routes.test.ts apps/api/src/modules/logos/logos.module.ts apps/api/src/modules/health/health.module.ts apps/api/src/modules/health/health.routes.ts apps/api/src/modules/health/health.routes.test.ts && git commit -m "feat(#173): enforce Caddy-pinned IP rate limiting on public /v1/logos and /health routes"`

- [x] **T9 — Extract `createApp` in `app.ts`, wire runtime dependencies, and add full-stack perimeter integration test** [AC: AC-1, AC-2, AC-3, AC-4]

  **9a. Write the RED integration test** `apps/api/src/app.perimeter.test.ts`:

  ```ts
  // Story 13-3 (ADR-0022) — Full-stack HTTP perimeter proof over the real
  // createApp() chain: @elysiajs/cors + elysiaOtelHttpPlugin + .onError +
  // health + bridge-webhook (onParse raw Uint8Array) + llm-attest + logos +
  // settings-export + mountOrpc.
  import { describe, expect, test } from "bun:test";
  import { createHmac } from "node:crypto";
  import { implement } from "@orpc/server";
  import { hypothesisContract } from "@pekulo/contracts";
  import { createApp } from "./app";
  import { createReadiness } from "./bootstrap/readiness";
  import type { Env } from "./config/env";
  import type { ExtendedPrismaClient } from "./database";
  import type { BankAggregatorService } from "./modules/bank-aggregator/bank-aggregator.service";
  import { createBridgeWebhookRouter } from "./modules/bank-aggregator/services/bridge-webhook-router";
  import { createHealthModule } from "./modules/health/health.module";
  import { createLlmAttestRouter } from "./modules/llm/llm.attest-router";
  import type { LlmService } from "./modules/llm/llm.service";
  import { registerLogoRoutes } from "./modules/logos/logos.routes";
  import type { LogosService } from "./modules/logos/logos.service";
  import { registerSettingsExportRoutes } from "./modules/settings/settings.export-routes";
  import type { PekuloRpcRouter } from "./platform/http/orpc-mount";
  import {
    createPublicIpRateLimiter,
    createUserRateLimiter,
  } from "./platform/http/rate-limit";
  import type { JwtVerifier } from "./platform/security";

  const WEBHOOK_SECRET = "fake-webhook-secret-for-13-3-perimeter";
  const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  function buildPerimeterApp() {
    const userRateLimiter = createUserRateLimiter({
      budgets: {
        default: { maxRequests: 3, windowMs: 60_000 },
        export: { maxRequests: 1, windowMs: 60_000 },
        llm_attest: { maxRequests: 1, windowMs: 60_000 },
      },
    });
    const logosIpRateLimiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });
    const healthIpRateLimiter = createPublicIpRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      trustedIpHeader: "x-real-ip",
    });

    const jwtVerifier: JwtVerifier = {
      verify: async (token) => {
        if (token === "tok-a") {
          return { sub: USER_A, email: "a@pekulo.app", exp: Math.floor(Date.now() / 1000) + 3600 };
        }
        if (token === "tok-b") {
          return { sub: USER_B, email: "b@pekulo.app", exp: Math.floor(Date.now() / 1000) + 3600 };
        }
        throw new Error("bad token");
      },
    };

    const readiness = createReadiness();
    readiness.register("prisma", async () => ({ ok: true }));
    const healthModule = createHealthModule({ readiness, ipRateLimiter: healthIpRateLimiter });

    let webhookDispatches = 0;
    const bankService = {
      handleWebhookEvent: async () => {
        webhookDispatches += 1;
      },
    } as unknown as BankAggregatorService;
    const webhookRouter = createBridgeWebhookRouter({
      env: { BRIDGE_WEBHOOK_SIGNING_SECRET: WEBHOOK_SECRET } as unknown as Env,
      service: bankService,
    });

    const llmService = {
      recordLlmCallPair: async () => {},
    } as unknown as LlmService;
    const attestRouter = createLlmAttestRouter({
      jwtVerifier,
      service: llmService,
      userRateLimiter,
    });

    const logosService = {
      refToUpstreamUrl: async () => null,
    } as unknown as LogosService;
    const logoRoutes = registerLogoRoutes({
      service: logosService,
      ipRateLimiter: logosIpRateLimiter,
    });

    const emptyClient = new Proxy(
      {},
      { get: () => ({ findMany: async () => [] }) },
    ) as unknown as ExtendedPrismaClient;
    const exportRoutes = registerSettingsExportRoutes({
      client: emptyClient,
      jwtVerifier,
      advisoryDecryptor: { decrypt: () => "{}" },
      userRateLimiter,
    });

    const hypImpl = implement(hypothesisContract).$context<{ userId: string; email: string | null }>();
    const orpcRouter: PekuloRpcRouter = {
      hypothesis: hypImpl.router({
        get: hypImpl.get.handler(async () => ({
          salaireNet: 0,
          autresRevenus: 0,
          loyer: 0,
          chargesFixes: 0,
          variablesEstimees: 0,
          tauxRendement: 0.05,
          horizonYears: 10,
          objectif: 100_000,
          monthlyContribution: 500,
        })),
        save: hypImpl.save.handler(async () => {
          throw new Error("unused");
        }),
        recordProjection: hypImpl.recordProjection.handler(async () => {
          throw new Error("unused");
        }),
        getProjection: hypImpl.getProjection.handler(async () => {
          throw new Error("unused");
        }),
      }),
    };

    const app = createApp({
      nodeEnv: "production",
      corsOrigins: new Set(["https://pekulo.app"]),
      healthRouter: healthModule.router,
      webhookRouter,
      attestRouter,
      logoRoutes,
      exportRoutes,
      jwtVerifier,
      orpcRouter,
      userRateLimiter,
    });

    return { app, getWebhookDispatches: () => webhookDispatches };
  }

  describe("apps/api full perimeter (story 13-3)", () => {
    test("AC-1: CORS allows https://pekulo.app, withholds header for evil origin, allows missing Origin", async () => {
      const { app } = buildPerimeterApp();

      const allowed = await app.handle(
        new Request("http://localhost/health", {
          headers: { origin: "https://pekulo.app", "x-real-ip": "198.51.100.1" },
        }),
      );
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("access-control-allow-origin")).toBe("https://pekulo.app");
      expect(allowed.headers.get("access-control-allow-credentials")).toBeNull();

      const disallowed = await app.handle(
        new Request("http://localhost/health", {
          headers: { origin: "https://evil.example", "x-real-ip": "198.51.100.2" },
        }),
      );
      expect(disallowed.headers.get("access-control-allow-origin")).toBeNull();

      const noOrigin = await app.handle(
        new Request("http://localhost/rpc/v1/hypothesis/get", {
          method: "POST",
          headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(noOrigin.status).toBe(200);
      expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("AC-2: throttles user A across /rpc/v1/*, /v1/export, /internal/llm/attest without affecting user B", async () => {
      const { app } = buildPerimeterApp();

      // /v1/export bucket = 1/60s for user A
      const exp1 = await app.handle(
        new Request("http://localhost/v1/export", {
          headers: { authorization: "Bearer tok-a", "x-real-ip": "203.0.113.50" },
        }),
      );
      expect(exp1.status).toBe(200);
      await exp1.text();

      const exp2 = await app.handle(
        new Request("http://localhost/v1/export", {
          headers: { authorization: "Bearer tok-a", "x-real-ip": "203.0.113.50" },
        }),
      );
      expect(exp2.status).toBe(429);
      expect(Number(exp2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

      // /internal/llm/attest bucket = 1/60s for user A
      const attestBody = JSON.stringify({
        callId: "c1",
        route: "foundation_models",
        latencyMs: 120,
        outcome: "success",
        labelHash: "abcd1234",
      });
      const att1 = await app.handle(
        new Request("http://localhost/internal/llm/attest", {
          method: "POST",
          headers: {
            authorization: "Bearer tok-a",
            "content-type": "application/json",
            "x-real-ip": "203.0.113.50",
          },
          body: attestBody,
        }),
      );
      expect(att1.status).toBe(204);

      const att2 = await app.handle(
        new Request("http://localhost/internal/llm/attest", {
          method: "POST",
          headers: {
            authorization: "Bearer tok-a",
            "content-type": "application/json",
            "x-real-ip": "203.0.113.50",
          },
          body: attestBody,
        }),
      );
      expect(att2.status).toBe(429);
      expect(Number(att2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

      // /rpc/v1/* default bucket = 3/60s (user A already used 2 via exp1 + att1)
      const rpc1 = await app.handle(
        new Request("http://localhost/rpc/v1/hypothesis/get", {
          method: "POST",
          headers: {
            authorization: "Bearer tok-a",
            "content-type": "application/json",
            "x-real-ip": "203.0.113.50",
          },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(rpc1.status).toBe(200);

      const rpc2 = await app.handle(
        new Request("http://localhost/rpc/v1/hypothesis/get", {
          method: "POST",
          headers: {
            authorization: "Bearer tok-a",
            "content-type": "application/json",
            "x-real-ip": "203.0.113.50",
          },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(rpc2.status).toBe(429);
      expect(Number(rpc2.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

      // User B sharing the EXACT same Vercel NAT egress IP still succeeds on every route!
      const bRpc = await app.handle(
        new Request("http://localhost/rpc/v1/hypothesis/get", {
          method: "POST",
          headers: {
            authorization: "Bearer tok-b",
            "content-type": "application/json",
            "x-real-ip": "203.0.113.50",
          },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(bRpc.status).toBe(200);

      const bExp = await app.handle(
        new Request("http://localhost/v1/export", {
          headers: { authorization: "Bearer tok-b", "x-real-ip": "203.0.113.50" },
        }),
      );
      expect(bExp.status).toBe(200);
      await bExp.text();
    });

    test("AC-3: Bridge webhook POST preserves raw Uint8Array HMAC capture under CORS and is exempt from rate limits", async () => {
      const { app, getWebhookDispatches } = buildPerimeterApp();
      // Non-canonical whitespace in raw JSON bytes proves onParse passed raw bytes,
      // not a re-serialized JSON object.
      const rawBody = '{  "type": "item.refreshed" , "content": { "item_id": 42, "status_code": 0 } }';
      const hex = createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
      const nowSec = Math.floor(Date.now() / 1000);

      // Send 6 rapid webhooks from the same IP (> any public IP cap of 2) — all succeed.
      for (let i = 0; i < 6; i++) {
        const res = await app.handle(
          new Request("http://localhost/internal/bridge/webhook", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "bridgeapi-signature": `t=${nowSec},v1=${hex}`,
              "x-real-ip": "198.51.100.77",
            },
            body: rawBody,
          }),
        );
        expect(res.status).toBe(204);
      }
      expect(getWebhookDispatches()).toBe(6);
    });

    test("AC-4: /v1/logos enforces Caddy-pinned IP cap and ignores X-Forwarded-For", async () => {
      const { app } = buildPerimeterApp();
      const send = (xff: string) =>
        app.handle(
          new Request("http://localhost/v1/logos?ref=YjU3NA", {
            headers: { "x-real-ip": "198.51.100.88", "x-forwarded-for": xff },
          }),
        );

      expect((await send("10.0.0.1")).status).toBe(404);
      expect((await send("10.0.0.2")).status).toBe(404);
      const blocked = await send("10.0.0.3");
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    });
  });
  ```

  Run: `cd apps/api && bun test src/app.perimeter.test.ts`
  Expected RED: `createApp` is not exported from `./app`.

  **9b. Modify** `apps/api/src/bootstrap/runtime-dependencies.ts`:
  - Add imports under `import type { Env } from "../config/env";`:

    ```ts
    import { parseCorsOrigins } from "../config/cors-origins";
    import {
      createPublicIpRateLimiter,
      createUserRateLimiter,
      type PublicIpRateLimiter,
      type UserRateLimiter,
    } from "../platform/http/rate-limit";
    ```

  - Add to `export interface RuntimeDeps`:

    ```ts
      corsOrigins: ReadonlySet<string>;
      userRateLimiter: UserRateLimiter;
      healthIpRateLimiter: PublicIpRateLimiter;
    ```

  - Inside `createRuntimeDependencies`, directly after `const readiness = createReadiness();`:

    ```ts
      // Story 13-3 (ADR-0022) — API security perimeter: exact CORS allowlist +
      // bounded-LRU per-userId limiter (shared across oRPC, /v1/export,
      // /internal/llm/attest) + Caddy-pinned IP limiters for public routes.
      const corsOrigins = parseCorsOrigins(input.env.API_CORS_ORIGINS, input.env.NODE_ENV);
      const userRateLimiter = createUserRateLimiter();
      const logosIpRateLimiter = createPublicIpRateLimiter({
        maxRequests: 240,
        windowMs: 60_000,
        trustedIpHeader: input.env.TRUSTED_CLIENT_IP_HEADER,
      });
      const healthIpRateLimiter = createPublicIpRateLimiter({
        maxRequests: 120,
        windowMs: 60_000,
        trustedIpHeader: input.env.TRUSTED_CLIENT_IP_HEADER,
      });
    ```

  - Replace the `createLlmModule`, `createLogosModule`, `createSettingsModule` calls and the final `return { ... };` block with:

    ```ts
      const llmModule = createLlmModule({
        prismaService,
        env: input.env,
        jwtVerifier,
        userRateLimiter,
      });
    ```

    ```ts
      const logosModule = createLogosModule({
        prismaService,
        env: input.env,
        getBankLogo: async (providerId) => (await bankProvider.getProviderLogo(providerId)).logoUrl,
        ipRateLimiter: logosIpRateLimiter,
      });
    ```

    ```ts
      const settingsModule = createSettingsModule({
        prismaService,
        jwtVerifier,
        advisoryDecryptor: advisoryEncryptor,
        userRateLimiter,
        providerErasure: {
          eraseUser: (userId) => bankAggregatorModule.service.eraseUserAtProvider(userId),
        },
        authAdmin: createSupabaseAuthAdmin({
          supabaseUrl: input.env.SUPABASE_URL,
          serviceRoleKey: input.env.SUPABASE_SERVICE_ROLE_KEY,
        }),
      });
    ```

    ```ts
      return {
        env: input.env,
        readiness,
        prismaService,
        jwtVerifier,
        orpcRouter,
        milestonePresenceProbe,
        bankAggregatorModule,
        llmModule,
        transactionsModule,
        logosModule,
        settingsModule,
        advisoryModule,
        suggestionBackfillTask,
        corsOrigins,
        userRateLimiter,
        healthIpRateLimiter,
      };
    ```

  **9c. Replace the contents of** `apps/api/src/app.ts`:

  ```ts
  import { trace } from "@opentelemetry/api";
  import { openapi } from "@elysiajs/openapi";
  import { Elysia, type AnyElysia } from "elysia";
  import { loadEnv, type Env } from "./config/env";
  import { createRuntimeDependencies } from "./bootstrap/runtime-dependencies";
  import { registerLifecycle } from "./bootstrap/lifecycle";
  import { startSchedulers, stopSchedulers } from "./bootstrap/schedulers";
  import { createHealthModule } from "./modules/health/health.module";
  import { createCorsPlugin } from "./platform/http/cors";
  import { mapErrorToOrpcResponse } from "./platform/http/error-mapper";
  import { mountOrpc, type PekuloRpcRouter } from "./platform/http/orpc-mount";
  import { RateLimitedError, type UserRateLimiter } from "./platform/http/rate-limit";
  import type { JwtVerifier } from "./platform/security";
  import { extractRequestId } from "./common/errors";
  import {
    captureApiError,
    elysiaOtelHttpPlugin,
    endHttpServerSpan,
    shutdownOtel,
  } from "./platform/observability";

  export interface ServerHandle {
    stop: () => Promise<void>;
  }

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

  /**
   * Assemble the Elysia HTTP pipeline without binding a socket or starting
   * schedulers. Inferred return type (lesson 2026-05-04 — never annotate bare
   * `: Elysia`).
   *
   * Hook order (load-bearing):
   *   1. `createCorsPlugin` FIRST — handles OPTIONS preflights cleanly before
   *      OTel starts a SERVER span (avoids un-ended spans on preflight) and
   *      attaches CORS headers to every normal + error response without reading
   *      request bodies (preserves `bridge-webhook-router.ts` `onParse` raw
   *      `Uint8Array` capture — AC-3).
   *   2. `elysiaOtelHttpPlugin` — opens SERVER span for non-preflight requests.
   *   3. Global `.onError` — shapes oRPC error body, attaches `Retry-After` on
   *      `RateLimitedError` (429), captures 5xx to GlitchTip, closes OTel span.
   *   4. Elysia-native routers BEFORE `mountOrpc` so `/rpc/v1/*` never shadows them.
   */
  export function createApp(deps: CreateAppDeps) {
    const app = new Elysia()
      .use(createCorsPlugin(deps.corsOrigins))
      .use(
        openapi({
          enabled: deps.nodeEnv === "development",
          path: "/openapi",
          provider: "scalar",
          documentation: {
            info: {
              title: "Pekulo API",
              version: "v1",
              description:
                "Pekulo domain API — Bun + Elysia + oRPC. Direct REST routes documented here ; per-procedure oRPC docs via /rpc/v1/* not yet generated (see ADR-0009).",
            },
          },
          exclude: { methods: ["options", "head"] },
        }),
      )
      .use(elysiaOtelHttpPlugin())
      .onError(({ error, set, request, route }) => {
        const requestId =
          extractRequestId(error) ??
          trace.getActiveSpan()?.spanContext().traceId ??
          crypto.randomUUID();
        const mapped = mapErrorToOrpcResponse(error, requestId);
        const status = typeof mapped.status === "number" ? mapped.status : 500;
        if (error instanceof RateLimitedError) {
          set.headers["retry-after"] = String(error.retryAfterSeconds);
        }
        if (status >= 500) {
          console.error("[api] error", {
            requestId,
            code: mapped.body.code,
            name: error instanceof Error ? error.name : typeof error,
            message: error instanceof Error ? error.message : String(error),
          });
        }
        try {
          captureApiError({ error, request, route, statusCode: status, requestId });
        } catch (captureErr) {
          console.error("[observability] captureApiError failed fail-open", captureErr);
        }
        set.status = mapped.status;
        endHttpServerSpan({
          request,
          error,
          route,
          statusCode: status,
        });
        return mapped.body;
      })
      .use(deps.healthRouter)
      .use(deps.webhookRouter)
      .use(deps.attestRouter)
      .use(deps.logoRoutes)
      .use(deps.exportRoutes);

    mountOrpc(app, {
      jwtVerifier: deps.jwtVerifier,
      orpcRouter: deps.orpcRouter,
      userRateLimiter: deps.userRateLimiter,
    });

    return app;
  }

  export async function startServer(): Promise<ServerHandle> {
    const env = loadEnv();
    const deps = await createRuntimeDependencies({ env });
    const healthModule = createHealthModule({
      readiness: deps.readiness,
      ipRateLimiter: deps.healthIpRateLimiter,
    });

    const app = createApp({
      nodeEnv: env.NODE_ENV,
      corsOrigins: deps.corsOrigins,
      healthRouter: healthModule.router,
      webhookRouter: deps.bankAggregatorModule.webhookRouter,
      attestRouter: deps.llmModule.attestRouter,
      logoRoutes: deps.logosModule.routes,
      exportRoutes: deps.settingsModule.exportRoutes,
      jwtVerifier: deps.jwtVerifier,
      orpcRouter: deps.orpcRouter,
      userRateLimiter: deps.userRateLimiter,
    });

    startSchedulers(deps);

    await registerLifecycle(
      app,
      { shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS },
      {
        prismaService: deps.prismaService,
        shutdownOtel,
        onShutdown: async () => {
          stopSchedulers(deps);
        },
      },
    );

    app.listen({ port: env.PORT, hostname: env.HOST }, (server) => {
      console.log(`[api] listening on http://${server.hostname}:${server.port}`);
    });

    return {
      stop: async () => {
        await app.stop();
      },
    };
  }
  ```

  Run: `cd apps/api && bun test src/app.perimeter.test.ts`
  Expected GREEN: `4 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/app.ts apps/api/src/bootstrap/runtime-dependencies.ts apps/api/src/app.perimeter.test.ts && git commit -m "feat(#173): mount CORS and rate limiters across apps/api with full perimeter tests"`

- [x] **T10 — Document env vars & API perimeter in `.env.example` and `docs/security.md` + full verification** [AC: AC-1, AC-4, AC-5]

  **10a. Modify** `.env.example` — directly after `SHUTDOWN_TIMEOUT_MS=10000` (line 72), add:

  ```dotenv
  # Story 13-3 (ADR-0022) — API CORS allowlist and Caddy-pinned client IP header.
  # Comma-separated exact browser origins (scheme://host[:port], no trailing slash,
  # NEVER "*"). Unset in dev/test defaults to localhost:3000/3002 + 127.0.0.1; unset
  # in production defaults to empty (no browser origins allowed; SSR/mobile/webhooks
  # carry no Origin header and still work). Set e.g. https://pekulo.app on Dokploy.
  API_CORS_ORIGINS=
  # Single HTTP header overwritten (never appended) by Caddy with the peer IP:
  #   header_up X-Real-IP {remote_host}
  # Used only by public-route IP rate limiters (/v1/logos, /health, /ready).
  # x-forwarded-for and forwarded are rejected at boot. Default: x-real-ip.
  TRUSTED_CLIENT_IP_HEADER=x-real-ip
  ```

  **10b. Modify** `docs/security.md` — directly after the `## Web perimeter` section (around line 92), add:

  ```markdown
  ## API perimeter — CORS & rate limiting (story 13-3, ADR-0022, NFR-9, NFR-15)

  - **Strict CORS allowlist (`@elysiajs/cors`):** `apps/api/src/platform/http/cors.ts` enforces exact scheme + host + port equality against `API_CORS_ORIGINS` with `credentials: false` (Bearer-token API, never cookies). Wildcards (`*`), paths, trailing slashes, and credentials fail boot (`ConfigError`). Requests with no `Origin` header (Next.js SSR Server Actions, native mobile `fetch`, Bridge webhooks) pass through without an `Access-Control-Allow-Origin` header. Unset `API_CORS_ORIGINS` defaults to local web dev ports in `development`/`test` and to an empty allowlist (fail-closed) in `production`. Mounted ahead of `elysiaOtelHttpPlugin` so `OPTIONS` preflights never leak open OTel spans and `bridge-webhook-router.ts`'s `onParse` raw `Uint8Array` body capture stays intact.
  - **Per-`userId` bounded-LRU rate limiting (`requireUserContext`):** All three authenticated entry points (`/rpc/v1/*`, `GET /v1/export`, `POST /internal/llm/attest`) share one LRU-capped (`maxEntries = 10 000`) per-`userId` limiter enforced after JWT verification (so unauthenticated requests still 401 in `< 100 ms` with zero limiter state consumed, and users behind shared Vercel NAT egress IPs never throttle one another). Per-60 s budgets: baseline `default = 120`, `GET /v1/export = 5`, `advisory.* = 10`, `bankaggregator.refreshConnection = 10`, `POST /internal/llm/attest = 60`. Exceeded requests return HTTP `429` with `Retry-After` and hashed `userId` logging (NFR-25).
  - **Public-route IP rate limiting (Caddy-pinned):** Unauthenticated public routes enforce a bounded-LRU per-IP cap (`GET /v1/logos = 240/60s`, `GET /health` + `GET /ready = 120/60s`), reading exclusively `TRUSTED_CLIENT_IP_HEADER` (default `x-real-ip`; `x-forwarded-for` and `forwarded` are rejected at boot). Dokploy's Caddy config MUST overwrite (not append) this header: `header_up X-Real-IP {remote_host}`.
  - **Webhook exemption:** HMAC-verified webhooks (`/internal/bridge/webhook`) are exempt from user and IP caps (protected by the 256 KB cap + HMAC fast-path in < 100 ms and the story 13-4 durable inbox).
  - **Single-container assumption:** Limiters are process-local in the single Dokploy Bun container; horizontal scaling (`>= 2` replicas) triggers the ADR-0022 pivot to shared Redis/Valkey.
  ```

  **10c. Run full verification gates** from the repository root (lesson 2026-05-19: always use the fully-qualified workspace name `@pekulo/api`; lesson 2026-06-01: `tsc` is not in lefthook so run it explicitly):

  ```bash
  bun --filter='@pekulo/api' run test
  bun --filter='@pekulo/api' run typecheck
  bun run lint
  ```

  Expected GREEN: all three commands exit `0` (`0 fail`, zero type errors, zero lint errors).
  Commit: `git add .env.example docs/security.md && git commit -m "docs(#173): document API CORS allowlist, rate limits, and Caddy X-Real-IP requirement"`

## Dev Notes

- **Architecture:** Implements ADR-0022 §Decision 2 (`docs/adr/0022-webhook-inbox-durability-and-api-security-perimeter.md`) and `docs/architecture.md` §Authentication & Security (lines 179–185). Reuses the existing `RATE_LIMITED: 429` code in `apps/api/src/common/errors/pekulo-error.ts` and `apps/api/src/platform/http/error-mapper.ts`, keeping canonical oRPC error JSON shape `{ defined, code, status, message, data: { requestId } }`.
- **Dependencies:** `@elysiajs/cors@1.4.3` (exact version compatible with `elysia@1.4.28`, peerDep `>= 1.4.0`). Verified from the published tarball that `@elysiajs/cors@1.4.3` passes `request: Request` directly to `origin` callbacks (`origin2(request) === true`) and only hooks `.onRequest` / `.options` (never `.onParse` or request body streams).
- **Lessons applied:**
  - Lesson 2026-05-19: every workspace command uses `bun --filter='@pekulo/api' run …` (never `--filter=api` or `bun --cwd <relative>`).
  - Lesson 2026-05-04: never annotate Elysia returns with bare `: Elysia` (use inferred returns; `AnyElysia` at boundaries).
  - Lesson 2026-06-02: test window expiry with an injected clock, never `sleep`.
  - Lesson 2026-06-01: run `bun --filter='@pekulo/api' run typecheck` explicitly before committing.
- **Commit prefix:** `feat(#173): …`, `chore(#173): …`, `docs(#173): …` (per `.cadenz/cadenz-dev/references/ticket-git-workflow.md`).

### File Structure Decisions

- **`apps/api/src/config/cors-origins.ts`** (+ `.test.ts`)
  - **Single responsibility:** Parse and validate `API_CORS_ORIGINS` into an immutable `ReadonlySet<string>` of exact canonical origins.
  - **Inputs + outputs:** Zero internal imports → exports `DEV_DEFAULT_CORS_ORIGINS`, `validateCorsOriginsString`, `parseCorsOrigins`.
- **`apps/api/src/config/env.ts`** (+ `env.test.ts`)
  - **Single responsibility:** Boot-time Zod validation of process environment variables.
  - **Inputs + outputs:** Imports `validateCorsOriginsString` from `./cors-origins` → adds `API_CORS_ORIGINS` and `TRUSTED_CLIENT_IP_HEADER` to `Env`.
- **`apps/api/src/platform/http/cors.ts`** (+ `.test.ts`)
  - **Single responsibility:** Construct the strict `@elysiajs/cors` plugin for `apps/api`.
  - **Inputs + outputs:** Imports `cors` from `@elysiajs/cors` → exports `createCorsPlugin(allowedOrigins)` with inferred Elysia return type.
- **`apps/api/src/platform/http/rate-limit.ts`** (+ `.test.ts`)
  - **Single responsibility:** Provide bounded-LRU rate-limiting primitives, per-user multi-bucket limiter, Caddy-pinned public IP limiter, and `RateLimitedError`.
  - **Inputs + outputs:** Imports `PekuloError` from `../../common/errors` → exports `RateLimitedError`, `createBoundedRateLimiter`, `createUserRateLimiter`, `extractTrustedClientIp`, `createPublicIpRateLimiter`, `rateLimitedResponse`, and their interfaces.
- **`apps/api/src/platform/security/require-user-context.ts`** (+ `.test.ts`)
  - **Single responsibility:** Verify the Bearer JWT and enforce per-`userId` rate limiting at the single authenticated chokepoint.
  - **Inputs + outputs:** Imports `RateLimitedError`, `UserRateLimiter`, `UserRateLimitBucket` from `../http/rate-limit` → returns `Promise<UserContext>` or throws `PekuloError("UNAUTHORIZED")` / `RateLimitedError`.
- **`apps/api/src/platform/http/orpc-mount.ts`** (+ `orpc-mount.rate-limit.test.ts`)
  - **Single responsibility:** Mount `/rpc/v1/*`, resolve per-procedure rate-limit buckets, invoke `requireUserContext`, and emit hashed-`userId` request logs.
  - **Inputs + outputs:** Accepts optional `userRateLimiter` on `MountOrpcDeps` → exports `resolveRpcRateLimitBucket` and `mountOrpc`.
- **`apps/api/src/modules/settings/settings.export-routes.ts`** & **`settings.module.ts`**
  - **Single responsibility:** Serve `GET /v1/export` gated by `requireUserContext` with the `"export"` bucket.
  - **Inputs + outputs:** Accepts optional `userRateLimiter` → returns inferred Elysia route chain.
- **`apps/api/src/modules/llm/llm.attest-router.ts`** (+ `.test.ts`) & **`llm.module.ts`**
  - **Single responsibility:** Serve `POST /internal/llm/attest` gated by `requireUserContext` with `"llm_attest"` bucket and explicit `429` vs `401` handling.
  - **Inputs + outputs:** Accepts optional `userRateLimiter` → returns inferred Elysia route chain.
- **`apps/api/src/modules/logos/logos.routes.ts`** (+ `.test.ts`) & **`logos.module.ts`**
  - **Single responsibility:** Serve public `GET /v1/logos` protected by the Caddy-pinned IP rate limiter.
  - **Inputs + outputs:** Accepts optional `ipRateLimiter` → returns inferred Elysia route chain.
- **`apps/api/src/modules/health/health.routes.ts`** (+ `.test.ts`) & **`health.module.ts`**
  - **Single responsibility:** Serve public `GET /health` and `GET /ready` protected by the Caddy-pinned IP rate limiter.
  - **Inputs + outputs:** Accepts optional `ipRateLimiter` on `HealthModuleDeps` → returns `{ router }`.
- **`apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts`**
  - **Single responsibility:** Implement oRPC bank-aggregator handlers with a bounded-LRU defense-in-depth refresh limiter.
  - **Inputs + outputs:** Replaces local `new Map()` with `createBoundedRateLimiter` while preserving `checkRefreshRate` and `__resetRefreshRateLimitForTests`.
- **`apps/api/src/bootstrap/runtime-dependencies.ts`**
  - **Single responsibility:** Composition root constructing shared `corsOrigins`, `userRateLimiter`, `logosIpRateLimiter`, and `healthIpRateLimiter`.
  - **Inputs + outputs:** Reads `env.API_CORS_ORIGINS`, `env.NODE_ENV`, `env.TRUSTED_CLIENT_IP_HEADER` → injects limiters into modules and exposes perimeter deps on `RuntimeDeps`.
- **`apps/api/src/app.ts`** (+ `app.perimeter.test.ts`)
  - **Single responsibility:** Assemble the Elysia HTTP pipeline (`createApp`) with CORS ahead of OTel and `Retry-After` error propagation, and boot the HTTP listener (`startServer`).
  - **Inputs + outputs:** Imports `createCorsPlugin`, `RateLimitedError` → exports `createApp` and `startServer`.
- **`.env.example`** & **`docs/security.md`**
  - **Single responsibility:** Operator configuration reference and live security posture documentation for CORS, rate limits, and Caddy `X-Real-IP`.
  - **Inputs + outputs:** Documents `API_CORS_ORIGINS`, `TRUSTED_CLIENT_IP_HEADER`, budgets, and webhook exemption.

### Existing code at write time

`apps/api/src/platform/security/require-user-context.ts:15-40` (current):

```ts
export async function requireUserContext(
  headers: Headers,
  verifier: JwtVerifier,
): Promise<UserContext> {
  const auth = headers.get("authorization") ?? "";
  if (!auth) {
    throw new PekuloError("UNAUTHORIZED", "missing Authorization header");
  }
  // RFC 7235 §2.1: auth-scheme is case-insensitive.
  const sep = auth.indexOf(" ");
  const scheme = sep > 0 ? auth.slice(0, sep) : auth;
  if (scheme.toLowerCase() !== "bearer") {
    throw new PekuloError("UNAUTHORIZED", "Authorization header must use Bearer scheme");
  }
  const token = auth.slice(sep + 1).trim();
  if (token.length === 0) {
    throw new PekuloError("UNAUTHORIZED", "Bearer token is empty");
  }
  let payload;
  try {
    payload = await verifier.verify(token);
  } catch (err) {
    throw new PekuloError("UNAUTHORIZED", "invalid Bearer token", { cause: err });
  }
  return { userId: payload.sub, email: payload.email };
}
```

This story adds an optional 3rd parameter `options?: { rateLimiter?: UserRateLimiter; bucket?: UserRateLimitBucket }` and enforces `options.rateLimiter.consume(payload.sub, options.bucket ?? "default")` after JWT verification.

`apps/api/src/platform/http/orpc-mount.ts:21-24,60-89` (current):

```ts
export interface MountOrpcDeps {
  jwtVerifier: JwtVerifier;
  orpcRouter: PekuloRpcRouter;
}
```

```ts
    let userContext: UserContext | undefined;
    try {
      userContext = await requireUserContext(request.headers, deps.jwtVerifier);
      const { matched, response } = await handler.handle(request, {
        prefix: "/rpc/v1",
        context: userContext,
      });
      if (!matched) {
        throw new PekuloError("NOT_FOUND", `no oRPC procedure matched ${url.pathname}`);
      }
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      logRpcRequest({
        requestId,
        route,
        userId: userContext.userId,
        durationMs,
        status: response.status,
      });
      return response;
    } catch (err) {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      const mapped = mapErrorToOrpcResponse(err, requestId);
      const errorCode = mapped.body.code;
      const userId =
        errorCode === "UNAUTHORIZED" ? ANONYMOUS_USER : (userContext?.userId ?? ANONYMOUS_USER);
```

This story adds `userRateLimiter?: UserRateLimiter` to `MountOrpcDeps`, resolves the per-route bucket via `resolveRpcRateLimitBucket(route)`, and recovers `err.userId` from `RateLimitedError` so `logRpcRequest` logs the hashed user id on 429.

`apps/api/src/modules/llm/llm.attest-router.ts:12-23` (current):

```ts
export function createLlmAttestRouter(deps: { jwtVerifier: JwtVerifier; service: LlmService }) {
  return new Elysia({ name: "llm-attest" }).post(
    "/internal/llm/attest",
    async ({ request, body, set }) => {
      let ctx;
      try {
        ctx = await requireUserContext(request.headers, deps.jwtVerifier);
      } catch {
        set.status = 401;
        return new Response(null, { status: 401 });
      }
```

This story adds `userRateLimiter?: UserRateLimiter` with `bucket: "llm_attest"` and returns `429` + `Retry-After` when `err instanceof RateLimitedError` instead of collapsing it into `401`.

`apps/api/src/modules/settings/settings.export-routes.ts:15-23` (current):

```ts
export function registerSettingsExportRoutes(deps: {
  client: ExtendedPrismaClient;
  jwtVerifier: JwtVerifier;
  advisoryDecryptor: AdvisoryPayloadDecryptor;
}) {
  return new Elysia({ name: "settings-export" }).get("/v1/export", async ({ request }) => {
    // Throws UNAUTHORIZED before a single row is read.
    const { userId, email } = await requireUserContext(request.headers, deps.jwtVerifier);
```

This story adds `userRateLimiter?: UserRateLimiter` and passes `{ rateLimiter: deps.userRateLimiter, bucket: "export" }` into `requireUserContext`.

`apps/api/src/modules/logos/logos.routes.ts:40-49` (current):

```ts
export function registerLogoRoutes(deps: { service: LogosService }) {
  return new Elysia({ name: "logos" }).get(
    "/v1/logos",
    async ({ query }) => {
      const upstream = await deps.service.refToUpstreamUrl(query.ref);
```

This story adds `ipRateLimiter?: PublicIpRateLimiter` and checks `ipRateLimiter.checkRequest(request)` before calling `deps.service.refToUpstreamUrl`.

`apps/api/src/modules/health/health.routes.ts:9-21` (current):

```ts
export function healthRoutes(deps: HealthModuleDeps) {
  return new Elysia({ name: "health" })
    .get("/health", () => ({ status: "ok" }))
    .get("/ready", async ({ set }) => {
      const report = await deps.readiness.check();
      const probes = publicProbeView(report.probes);
      if (!report.ready) {
        set.status = 503;
        return { ready: false, probes };
      }
      return { ready: true, probes };
    });
}
```

This story adds `ipRateLimiter?: PublicIpRateLimiter` on `HealthModuleDeps` and checks `deps.ipRateLimiter.checkRequest(request)` on both `/health` and `/ready`.

`apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts:38-59` (current):

```ts
const REFRESH_WINDOW_MS = 60_000;
const REFRESH_MAX_PER_WINDOW = 10;
const refreshRateLimit = new Map<string, { count: number; resetAt: number }>();

export function checkRefreshRate(userId: string): boolean {
  const now = Date.now();
  const slot = refreshRateLimit.get(userId);
  if (!slot || slot.resetAt < now) {
    refreshRateLimit.set(userId, { count: 1, resetAt: now + REFRESH_WINDOW_MS });
    return true;
  }
  if (slot.count >= REFRESH_MAX_PER_WINDOW) return false;
  slot.count++;
  return true;
}

export function __resetRefreshRateLimitForTests(): void {
  refreshRateLimit.clear();
}
```

This story replaces the unbounded `Map` with `createBoundedRateLimiter({ maxRequests: REFRESH_MAX_PER_WINDOW, windowMs: REFRESH_WINDOW_MS })`.

`apps/api/src/app.ts:23-35,105-136` (current):

```ts
export async function startServer(): Promise<ServerHandle> {
  const env = loadEnv();
  const deps = await createRuntimeDependencies({ env });
  const healthModule = createHealthModule({ readiness: deps.readiness });

  const app = new Elysia()
    .use(
      openapi({
        enabled: env.NODE_ENV === "development",
```

```ts
      set.status = mapped.status;
      endHttpServerSpan({
        request,
        error,
        route,
        statusCode: status,
      });
      return mapped.body;
    })
    .use(healthModule.router)
    .use(deps.bankAggregatorModule.webhookRouter)
    .use(deps.llmModule.attestRouter)
    .use(deps.logosModule.routes)
    .use(deps.settingsModule.exportRoutes);

  mountOrpc(app, { jwtVerifier: deps.jwtVerifier, orpcRouter: deps.orpcRouter });
```

This story extracts `createApp(deps)` (inferred return type), mounts `createCorsPlugin(deps.corsOrigins)` BEFORE `elysiaOtelHttpPlugin()`, sets `set.headers["retry-after"]` when `error instanceof RateLimitedError`, and passes `userRateLimiter` to `mountOrpc` and `healthIpRateLimiter` to `createHealthModule`.

`apps/api/src/config/env.ts:169-180` (current tail of `envSchema`):

```ts
  IBAN_HMAC_KEY: z
    .string({ error: "IBAN_HMAC_KEY is required (`openssl rand -hex 32`)" })
    .trim()
    .regex(
      HEX_KEY_32_PATTERN,
      "IBAN_HMAC_KEY must be exactly 64 hex characters (`openssl rand -hex 32`)",
    )
    .refine(isStrongHexKey32, {
      message: "IBAN_HMAC_KEY is too weak: use 32 random bytes (`openssl rand -hex 32`)",
    }),
});
```

This story appends optional `API_CORS_ORIGINS` and defaulted `TRUSTED_CLIENT_IP_HEADER` (`"x-real-ip"`).

## File List

- **Create:**
  - `apps/api/src/config/cors-origins.ts`
  - `apps/api/src/config/cors-origins.test.ts`
  - `apps/api/src/platform/http/cors.ts`
  - `apps/api/src/platform/http/cors.test.ts`
  - `apps/api/src/platform/http/rate-limit.ts`
  - `apps/api/src/platform/http/rate-limit.test.ts`
  - `apps/api/src/platform/http/orpc-mount.rate-limit.test.ts`
  - `apps/api/src/modules/health/health.routes.test.ts`
  - `apps/api/src/app.perimeter.test.ts`
- **Modify:**
  - `apps/api/package.json`
  - `bun.lock`
  - `apps/api/src/config/env.ts`
  - `apps/api/src/config/env.test.ts`
  - `apps/api/src/platform/observability/otel-sdk.test.ts`
  - `apps/api/src/platform/security/require-user-context.ts`
  - `apps/api/src/platform/security/require-user-context.test.ts`
  - `apps/api/src/platform/http/orpc-mount.ts`
  - `apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts`
  - `apps/api/src/modules/llm/llm.attest-router.ts`
  - `apps/api/src/modules/llm/llm.attest-router.test.ts`
  - `apps/api/src/modules/llm/llm.module.ts`
  - `apps/api/src/modules/settings/settings.export-routes.ts`
  - `apps/api/src/modules/settings/settings.export.integration.test.ts`
  - `apps/api/src/modules/settings/settings.module.ts`
  - `apps/api/src/modules/logos/logos.routes.ts`
  - `apps/api/src/modules/logos/logos.routes.test.ts`
  - `apps/api/src/modules/logos/logos.module.ts`
  - `apps/api/src/modules/health/health.module.ts`
  - `apps/api/src/modules/health/health.routes.ts`
  - `apps/api/src/bootstrap/runtime-dependencies.ts`
  - `apps/api/src/app.ts`
  - `.env.example`
  - `docs/security.md`

## Dev Agent Record

- **Model:** Gemini 4 Neon (Medium)
- **Started:** 2026-12-05T12:02:00Z
- **Completed:** 2026-12-05T12:12:00Z

### Summary

Enforced the single-container API security perimeter from ADR-0022 across `apps/api`: strict exact-origin `@elysiajs/cors` allowlist (`credentials: false`, missing `Origin` allowed, fail-closed in production when unset) mounted ahead of OTel while preserving raw-body HMAC capture on Bridge webhooks, bounded-LRU (`maxEntries = 10 000`) per-`userId` multi-bucket rate limiting inside `requireUserContext` across `/rpc/v1/*`, `GET /v1/export`, and `POST /internal/llm/attest` (returning `429` + `Retry-After` and hashed `userId` logs without throttling sibling users on shared NAT IPs), and Caddy-pinned (`TRUSTED_CLIENT_IP_HEADER`, default `x-real-ip`, spoofable `x-forwarded-for`/`forwarded` rejected at boot) IP rate limiting on public `/v1/logos`, `/health`, and `/ready` routes.

### Files changed

- `.env.example`
- `apps/api/package.json`
- `apps/api/src/app.perimeter.test.ts`
- `apps/api/src/app.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/config/cors-origins.test.ts`
- `apps/api/src/config/cors-origins.ts`
- `apps/api/src/config/env.test.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts`
- `apps/api/src/modules/health/health.module.ts`
- `apps/api/src/modules/health/health.routes.test.ts`
- `apps/api/src/modules/health/health.routes.ts`
- `apps/api/src/modules/llm/llm.attest-router.test.ts`
- `apps/api/src/modules/llm/llm.attest-router.ts`
- `apps/api/src/modules/llm/llm.module.ts`
- `apps/api/src/modules/logos/logos.module.ts`
- `apps/api/src/modules/logos/logos.routes.test.ts`
- `apps/api/src/modules/logos/logos.routes.ts`
- `apps/api/src/modules/settings/settings.export-routes.ts`
- `apps/api/src/modules/settings/settings.export.integration.test.ts`
- `apps/api/src/modules/settings/settings.module.ts`
- `apps/api/src/platform/http/cors.test.ts`
- `apps/api/src/platform/http/cors.ts`
- `apps/api/src/platform/http/orpc-mount.rate-limit.test.ts`
- `apps/api/src/platform/http/orpc-mount.ts`
- `apps/api/src/platform/http/rate-limit.test.ts`
- `apps/api/src/platform/http/rate-limit.ts`
- `apps/api/src/platform/observability/otel-sdk.test.ts`
- `apps/api/src/platform/security/require-user-context.test.ts`
- `apps/api/src/platform/security/require-user-context.ts`
- `bun.lock`
- `docs/security.md`
- `docs/state.yaml`
- `docs/stories/13-3-api-cors-and-rate-limiting.md`

### Deviations

- `apps/api/src/platform/observability/otel-sdk.test.ts` (not in the original story File List) constructs a typed `Env` literal in `makeEnv()`; added `TRUSTED_CLIENT_IP_HEADER: "x-real-ip"` so `tsc --noEmit` stays green.
- `apps/api/src/platform/http/rate-limit.ts` kept internal default constants (`DEFAULT_RATE_LIMIT_MAX_ENTRIES`, `DEFAULT_USER_RATE_LIMIT_BUDGETS`) unexported per architecture R8 (visibility-by-default).
- `apps/api/src/platform/http/orpc-mount.rate-limit.test.ts` and `apps/api/src/app.perimeter.test.ts` aligned their oRPC handler stubs with the live `@pekulo/validators` schemas (`advisoryStatusSchema` uses `{ access, owner }`, `advisorySessionListSchema` uses `{ sessions, totalCount }`, and `hypothesis.get` returns `defaultHypotheses`).
- Step 04 sub-agents were skipped because the story's Dev Notes already carried verbatim file snapshots (re-verified directly against disk) and the `@elysiajs/cors@1.4.3` API surface was verified in the story.

### Test output

```
bun --filter='@pekulo/api' run test      → 1251 pass, 0 fail, 3503 expect() calls, 145 files, Exited with code 0 (3.24 s)
bun --filter='@pekulo/api' run typecheck → Exited with code 0 (3.29 s)
bun run lint                             → Found 3 warnings and 0 errors (pre-existing warnings in apps/web, exit 0)
bun run format:check                     → All matched files use the correct format (4558 files, exit 0)
```

## Review Record

**Date:** 2026-12-05
**Auditors:** Spec, Code, Edge & Hallucination
**Verdict:** done

### Findings

#### Resolved
- [MINOR] OTel HTTP server spans recorded `http.response.status_code = 200` on `429` responses from `/health`, `/ready`, and `/v1/logos` [`apps/api/src/modules/health/health.routes.ts:12-23`, `apps/api/src/modules/logos/logos.routes.ts:47-51`]
  - Source: Code
  - Resolution: `8ff7ddc7` — set `set.status = 429` before returning `rateLimitedResponse(decision)` on `/health`, `/ready`, and `/v1/logos`.
- [MINOR] `createUserRateLimiter.consume` consumed stricter bucket quota even when the global `default` bucket was already exhausted [`apps/api/src/platform/http/rate-limit.ts:160-166`]
  - Source: Edge & Hallucination, Code
  - Resolution: `8ff7ddc7` — added non-mutating `peek(key)` to `BoundedRateLimiter`, checked both `bucket` and `default` before mutating either counter, and added an injected-clock regression test in `rate-limit.test.ts`.
- [NIT] `GET /v1/export` 429 integration tests did not assert canonical JSON error body `code: "RATE_LIMITED"` [`apps/api/src/modules/settings/settings.export.integration.test.ts:356-362`, `apps/api/src/app.perimeter.test.ts:199-205`]
  - Source: Spec
  - Resolution: `8ff7ddc7` — asserted `toMatchObject({ code: "RATE_LIMITED", status: 429 })` in both tests.
- [NIT] Double fixed-window 10/60s rate limiting on `bankaggregator.refreshConnection` risked millisecond desync and a `429` without `Retry-After` [`apps/api/src/modules/bank-aggregator/bank-aggregator.routes.ts:41-48,97-101`]
  - Source: Edge & Hallucination
  - Resolution: `8ff7ddc7` — added `rateLimitEnforcedUpstream?: boolean` on `createBankAggregatorRouter`/`createBankAggregatorModule` and enabled it in `runtime-dependencies.ts` so `mountOrpc`'s `bank_refresh` bucket (with `Retry-After`) is the single runtime authority while preserving standalone fallback for unit callers.
- [NIT] Comma-only `API_CORS_ORIGINS` (e.g. `","`) passed boot validation and silently bypassed dev defaults [`apps/api/src/config/cors-origins.ts:47-77`]
  - Source: Edge & Hallucination
  - Resolution: `8ff7ddc7` — rejected empty comma segments in both `validateCorsOriginsString` and `parseCorsOrigins` with unit tests.
- [NIT] Missing explicit `Origin: null` regression test in CORS test suite [`apps/api/src/platform/http/cors.test.ts:58-88`]
  - Source: Code
  - Resolution: `8ff7ddc7` — added explicit `Origin: null` test asserting omission of `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`.

#### Dismissed
None.

### Verification
- Test command: `bun --filter='@pekulo/api' run test && bun --filter='@pekulo/api' run typecheck && bun run lint && bun run format:check`
- Test output (final pass): `1254 pass, 0 fail, 3518 expect() calls` (145 files, exit 0); `typecheck` exit 0; `lint` 0 errors (3 pre-existing warnings in `apps/web`, exit 0); `format:check` exit 0 (4558 files).
- Visual verification: N/A (backend-only story).

### Ticket sync
- Ticket comment posted: https://github.com/yabafre/pekulo/issues/173#issuecomment-7437140633
- PR opened/updated: https://github.com/yabafre/pekulo/pull/201
