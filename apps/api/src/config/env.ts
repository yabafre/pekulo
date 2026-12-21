import { z } from "@pekulo/zod";
import { ADVISORY_KEY_HEX_PATTERN, isStrongAdvisoryKeyHex } from "./advisory-encryption-key";
import { HEX_KEY_32_PATTERN, isStrongHexKey32 } from "./strong-hex-key";
import { validateCorsOriginsString } from "./cors-origins";

const HTTP_HEADER_NAME_RE = /^[a-z0-9-]+$/;
const SPOOFABLE_IP_HEADERS = new Set(["x-forwarded-for", "forwarded"]);

// Treat `KEY=` in .env as absent — brownfield reads process.env directly and
// `""` is falsy. Without this, optional URL / non-empty schemas reject the
// shell-truthy-but-content-empty pattern with a confusing validation error.

// Supabase issues the service-role credential in two shapes: the legacy JWT
// (`eyJ…`, payload `{ role: "service_role" }`) and the newer opaque
// `sb_secret_…` key. Both are accepted; anything else is a paste error.
export function looksLikeServiceRoleKey(value: string): boolean {
  if (value.startsWith("sb_secret_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      role?: unknown;
    };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

const optionalString = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim()) : v),
    schema.optional(),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().max(65535).default(3001),
  HOST: z.string().min(1).default("127.0.0.1"),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().max(60_000).default(10_000),
  DATABASE_URL: z.string().url(),
  SUPABASE_JWT_SECRET: z
    .string()
    .min(32, "SUPABASE_JWT_SECRET must be ≥ 32 chars (read it from `bunx supabase status`)"),
  // Supabase project URL — used to derive the JWT issuer
  // (`<SUPABASE_URL>/auth/v1`) for `iss` claim verification (ADR-0013
  // belt+suspenders). The value is the same as `NEXT_PUBLIC_SUPABASE_URL` on
  // the web tier; it lives here too so apps/api can run independently.
  SUPABASE_URL: z.string().url(),
  // Supabase Auth Admin API key (story 11-2, FR-50). REQUIRED — GDPR erasure
  // cannot complete without it, and a deployment that silently lacks it would
  // only surface as a failed deletion after the user's data is already gone.
  // Boot fails fast instead, same posture as the Bridge credentials below.
  //
  // This is NOT the Postgres connection in DATABASE_URL and NOT
  // SUPABASE_JWT_SECRET: it is the `service_role` API key from the Supabase
  // dashboard (Project Settings -> API), and it is the only credential that
  // can call auth.admin.deleteUser. It lives ONLY in Dokploy env — never on
  // apps/web (docs/security.md: the service-role key is never read on the web
  // side), never in a committed file.
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(
      20,
      "SUPABASE_SERVICE_ROLE_KEY is required (Supabase dashboard -> Project Settings -> API -> service_role)",
    )
    // Fail at BOOT, not at the first deletion. A pasted anon key or JWT secret
    // clears `min(20)` and only fails inside auth.admin.deleteUser — after the
    // Bridge user and every local row are already gone (aped-review 11-2).
    .refine(looksLikeServiceRoleKey, {
      message:
        "SUPABASE_SERVICE_ROLE_KEY must be the service_role key: a JWT whose `role` claim is service_role, or an sb_secret_… key — not the anon key and not the JWT secret",
    }),
  // Price-chain providers (story 3-2). All optional — when unset, the
  // corresponding tier throws a typed `not-configured` / `missing-key`
  // error and the orchestrator falls back to the next tier.
  PRICES_SERVICE_URL: optionalString(z.string().url()),
  PRICES_SERVICE_TOKEN: optionalString(z.string().min(1)),
  TWELVE_DATA_API_KEY: optionalString(z.string().min(1)),
  // FX provider (story 3-3, FR-18). Best-effort: when unset, the snapshot
  // computes with `fxSource: 'fallback'` (1:1 identity, per NFR-19). No
  // default URL — explicit opt-in mirrors PRICES_SERVICE_URL.
  FRANKFURTER_BASE_URL: optionalString(z.string().url()),
  // LLM providers (story 6-1, FR-31 ; provider config extended in 6-4 on
  // 2026-05-31). All optional. Ollama defaults to the localhost Dokploy bind +
  // qwen2.5:3b. The third-party route is OpenAI-compatible and defaults to
  // Mistral La Plateforme (EU-hosted, RGPD-friendly); its key lives ONLY in
  // Dokploy env (unset → LLM_PROVIDER_UNAVAILABLE). For dev/test model
  // comparison, point THIRD_PARTY_LLM_BASE_URL at OpenRouter
  // (https://openrouter.ai/api/v1/chat/completions) and swap THIRD_PARTY_LLM_MODEL.
  OLLAMA_BASE_URL: optionalString(z.string().url()),
  OLLAMA_MODEL: optionalString(z.string().min(1)),
  THIRD_PARTY_LLM_API_KEY: optionalString(z.string().min(1)),
  THIRD_PARTY_LLM_BASE_URL: optionalString(z.string().url()),
  THIRD_PARTY_LLM_MODEL: optionalString(z.string().min(1)),
  // OTel SDK config (story 0-7 — ADR-0005). All three are optional with
  // safe defaults so brownfield .env files keep working.
  OTEL_SERVICE_NAME: z.string().min(1).default("pekulo-api"),
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalString(z.string().url()),
  OTEL_LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("error"),
  // GlitchTip error capture (story 11-6 — NFR-27). Optional: when unset the
  // capture wrapper is a no-op and OTel stdout stays the only sink, which
  // keeps V1 (a) local dev identical to today. The DSN is a write credential
  // for the GlitchTip project — Dokploy env only, never a committed file.
  // GlitchTip is Sentry-compatible but ships no OTLP trace receiver (6.2),
  // so errors travel through @sentry/bun while OTel keeps the trace spine.
  GLITCHTIP_DSN: optionalString(z.string().url()),
  // Bridge bank-aggregator (story 5-6 — ADR-0015). The three credentials are
  // REQUIRED — boot fails fast when missing (post-review aped-review: silent
  // start-without-credentials would only surface as 503 on the first user
  // click, by which point the deploy is live). BRIDGE_CLIENT_SECRET lives
  // ONLY in Dokploy env — never on apps/web.
  //
  // Local dev / NODE_ENV=test: set placeholder values in .env or pass them
  // via process.env when running `bun test` ; the spec test
  // `apps/api/src/config/env.test.ts` documents the required surface.
  // PREVIOUS_SECRET stays optional — only set during the 24h rotation overlap.
  BRIDGE_CLIENT_ID: z.string().min(1, "BRIDGE_CLIENT_ID is required (Bridge developer Client-Id)"),
  BRIDGE_CLIENT_SECRET: z.string().min(1, "BRIDGE_CLIENT_SECRET is required (Dokploy env only)"),
  BRIDGE_WEBHOOK_SIGNING_SECRET: z
    .string()
    .min(1, "BRIDGE_WEBHOOK_SIGNING_SECRET is required (HMAC-SHA256 webhook secret)"),
  BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS: optionalString(z.string().min(1)),
  BRIDGE_API_BASE: z.string().url().default("https://api.bridgeapi.io"),
  BRIDGE_API_VERSION: z.string().min(1).default("2025-01-15"),
  BRIDGE_REFRESH_CRON_HOURS: z.coerce.number().int().positive().max(168).default(6),
  // Backfill (épic 6) — hourly LLM-categorisation sweep cadence. Optional;
  // default 1h. The safety net behind the post-sync backfill.
  SUGGESTION_BACKFILL_CRON_HOURS: z.coerce.number().int().positive().max(168).default(1),
  // Story 6-10 (FR-65) — Brandfetch Brand Search + Logo Link. SERVER-SIDE ONLY:
  // BRANDFETCH_API_KEY lives in Dokploy env (apps/api), never apps/web, never
  // fixtures (gitleaks covers leaks). Unconfigured → the merchant tier is a
  // no-op (bank logo / category icon still render).
  BRANDFETCH_API_KEY: optionalString(z.string().min(1)),
  BRANDFETCH_SEARCH_BASE: z.string().url().default("https://api.brandfetch.io/v2/search"),
  BRANDFETCH_LOGO_BASE: z.string().url().default("https://cdn.brandfetch.io"),
  BRANDFETCH_LOGO_CLIENT_ID: optionalString(z.string().min(1)),
  // Private advisory surface (story 12-1 — ADR-0016 §4). Comma-separated
  // Supabase user IDs that own the surface: they are implicitly allowlisted
  // and are the only callers allowed to grant/ban. Optional — unset locks
  // the owner set down and leaves only explicit advisory_access rows.
  // Parsed into a Set at boot by config/advisory-owner-ids.ts; an invalid
  // UUID fails boot rather than silently dropping an owner.
  ADVISORY_OWNER_USER_IDS: optionalString(z.string()),
  // Story 13-1 (ADR-0019 Step 1, NFR-14). Dedicated AES-256-GCM key for
  // advisory_sessions.encrypted_payload. REQUIRED in every environment:
  // there is no fallback key anywhere (the story 12-3 literal and the
  // SUPABASE_SERVICE_ROLE_KEY reuse are gone). Exactly 64 hex characters
  // (32 random bytes — `openssl rand -hex 32`), at least 8 distinct hex
  // digits. Dokploy env only — never apps/web, never a committed file.
  ADVISORY_ENCRYPTION_KEY: z
    // Zod 4 (`@pekulo/zod` pins 4.3.6): the custom message key is `error`, not `required_error`.
    .string({ error: "ADVISORY_ENCRYPTION_KEY is required (`openssl rand -hex 32`)" })
    .trim()
    .regex(
      ADVISORY_KEY_HEX_PATTERN,
      "ADVISORY_ENCRYPTION_KEY must be exactly 64 hex characters (`openssl rand -hex 32`)",
    )
    .refine(isStrongAdvisoryKeyHex, {
      message: "ADVISORY_ENCRYPTION_KEY is too weak: use 32 random bytes (`openssl rand -hex 32`)",
    }),
  // Story 13-1 — READ-ONLY migration key: the secret that encrypted the
  // pre-13-1 rows (the old SUPABASE_SERVICE_ROLE_KEY value). It only decrypts
  // legacy `iv:tag:ct` payloads and never encrypts. Remove it once
  // `db:advisory-reencrypt --apply` reports 0 legacy rows.
  ADVISORY_LEGACY_DECRYPTION_KEY: optionalString(z.string().min(1)),
  // Story 13-2 (ADR-0019 Step 1, NFR-14). HMAC-SHA-256 key for the IBAN
  // blind index stored in accounts.provider_account_key (`iban_hmac:<hex>`).
  // REQUIRED in every environment — there is no fallback. NEVER rotate it
  // outside a planned re-index: a new key orphans every stored index, so the
  // next Bridge refresh would create duplicate accounts. Exactly 64 hex
  // characters (`openssl rand -hex 32`). Dokploy env only — never apps/web.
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
  // Stories 14-2 (#177) & 14-3 (#178) — shared secret authenticating the
  // same-origin apps/web /v1/waitlist and /v1/analytics/funnel proxies so
  // apps/api can key public IP rate limiters on the real visitor IP
  // (`x-pekulo-client-ip`) instead of Vercel's shared NAT egress IP.
  WAITLIST_PROXY_SECRET: optionalString(z.string().min(16)),
  // Story 14-4 (#179, ADR-0021) — Stripe web billing. Optional at boot so
  // local dev / preview environments without Stripe keys still start; billing
  // checkout/portal/cancel endpoints fail closed with BILLING_NOT_CONFIGURED
  // and webhook verification rejects with 401 when unset.
  STRIPE_SECRET_KEY: optionalString(z.string().min(1)),
  STRIPE_WEBHOOK_SECRET: optionalString(z.string().min(1)),
  STRIPE_WEBHOOK_SECRET_PREVIOUS: optionalString(z.string().min(1)),
  STRIPE_API_BASE: z.string().url().default("https://api.stripe.com"),
  STRIPE_PRICE_FOUNDER_ANNUAL: optionalString(z.string().min(1)),
  STRIPE_PRICE_PLUS_ANNUAL: optionalString(z.string().min(1)),
  STRIPE_PRICE_PLUS_MONTHLY: optionalString(z.string().min(1)),
  STRIPE_APP_BASE_URL: optionalString(z.string().url()),
  STRIPE_PAST_DUE_GRACE_DAYS: z.coerce.number().int().min(7).max(14).default(10),
  FOUNDER_RESERVATION_SWEEP_MINUTES: z.coerce.number().int().positive().max(60).default(5),
});

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  override readonly name = "ConfigError";
  readonly fieldErrors: Record<string, string[] | undefined>;
  constructor(fieldErrors: Record<string, string[] | undefined>) {
    super(`invalid env: ${JSON.stringify(fieldErrors)}`);
    this.fieldErrors = fieldErrors;
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.flatten().fieldErrors);
  }
  return parsed.data;
}
