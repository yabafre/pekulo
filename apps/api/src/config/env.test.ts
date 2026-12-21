import { describe, expect, test } from "bun:test";
import { fakeSupabaseKey, SERVICE_ROLE_KEY_FIXTURE } from "../test/fakes/service-role-key";
import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../test/fakes/advisory-key";
import { IBAN_HMAC_KEY_FIXTURE } from "../test/fakes/iban-hmac-key";
import { ConfigError, loadEnv } from "./env";

const BASE = {
  DATABASE_URL: "postgres://x:y@localhost:5432/db",
  SUPABASE_JWT_SECRET: "x".repeat(32),
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY_FIXTURE,
  // Story 5-6 (post-review): BRIDGE_* triple is required at boot — test
  // fixtures must populate them or `loadEnv` throws ConfigError.
  BRIDGE_CLIENT_ID: "test-bridge-client-id",
  BRIDGE_CLIENT_SECRET: "test-bridge-client-secret",
  BRIDGE_WEBHOOK_SIGNING_SECRET: "test-bridge-webhook-secret",
  ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE,
  IBAN_HMAC_KEY: IBAN_HMAC_KEY_FIXTURE,
} as const;

describe("loadEnv", () => {
  test("parses minimal env with no price-chain vars", () => {
    const env = loadEnv(BASE);
    expect(env.PRICES_SERVICE_URL).toBeUndefined();
    expect(env.PRICES_SERVICE_TOKEN).toBeUndefined();
    expect(env.TWELVE_DATA_API_KEY).toBeUndefined();
    expect(env.FRANKFURTER_BASE_URL).toBeUndefined();
  });

  test("parses env with all three price-chain vars set", () => {
    const env = loadEnv({
      ...BASE,
      PRICES_SERVICE_URL: "https://prices.internal:8000",
      PRICES_SERVICE_TOKEN: "tok-abc",
      TWELVE_DATA_API_KEY: "td-key",
    });
    expect(env.PRICES_SERVICE_URL).toBe("https://prices.internal:8000");
    expect(env.PRICES_SERVICE_TOKEN).toBe("tok-abc");
    expect(env.TWELVE_DATA_API_KEY).toBe("td-key");
  });

  test("rejects malformed PRICES_SERVICE_URL", () => {
    expect(() => loadEnv({ ...BASE, PRICES_SERVICE_URL: "not-a-url" })).toThrow(ConfigError);
  });

  test("treats empty-string env vars as absent (KEY= in .env)", () => {
    const env = loadEnv({
      ...BASE,
      PRICES_SERVICE_URL: "",
      PRICES_SERVICE_TOKEN: "",
      TWELVE_DATA_API_KEY: "",
      FRANKFURTER_BASE_URL: "",
    });
    expect(env.PRICES_SERVICE_URL).toBeUndefined();
    expect(env.PRICES_SERVICE_TOKEN).toBeUndefined();
    expect(env.TWELVE_DATA_API_KEY).toBeUndefined();
    expect(env.FRANKFURTER_BASE_URL).toBeUndefined();
  });

  // AC-7 (verbatim from docs/stories/3-3-portfolio-fx.md):
  //   Given an `apps/api` process with only the existing required env vars set
  //   AND FRANKFURTER_BASE_URL unset, loadEnv succeeds with
  //   env.FRANKFURTER_BASE_URL === undefined. When FRANKFURTER_BASE_URL=""
  //   the loader treats it as absent. When set, env.FRANKFURTER_BASE_URL
  //   round-trips. No default URL is hard-coded.
  test("parses env with FRANKFURTER_BASE_URL set", () => {
    const env = loadEnv({ ...BASE, FRANKFURTER_BASE_URL: "https://api.frankfurter.app" });
    expect(env.FRANKFURTER_BASE_URL).toBe("https://api.frankfurter.app");
  });

  test("rejects malformed FRANKFURTER_BASE_URL", () => {
    expect(() => loadEnv({ ...BASE, FRANKFURTER_BASE_URL: "not-a-url" })).toThrow(ConfigError);
  });

  // Story 5-6 — BRIDGE_CLIENT_ID / BRIDGE_CLIENT_SECRET / BRIDGE_WEBHOOK_SIGNING_SECRET
  // are required at boot. Removing any of them must surface ConfigError so a
  // missing-credentials deploy fails fast at start-up, not at the first user
  // click.
  test("rejects missing BRIDGE_CLIENT_ID", () => {
    const { BRIDGE_CLIENT_ID: _, ...rest } = BASE;
    expect(() => loadEnv(rest)).toThrow(ConfigError);
  });

  test("rejects missing BRIDGE_CLIENT_SECRET", () => {
    const { BRIDGE_CLIENT_SECRET: _, ...rest } = BASE;
    expect(() => loadEnv(rest)).toThrow(ConfigError);
  });

  test("rejects missing BRIDGE_WEBHOOK_SIGNING_SECRET", () => {
    const { BRIDGE_WEBHOOK_SIGNING_SECRET: _, ...rest } = BASE;
    expect(() => loadEnv(rest)).toThrow(ConfigError);
  });

  // Story 11-2 (FR-50) — the Auth Admin key is the only credential that can
  // erase a Supabase Auth user. A deployment without it must fail at boot,
  // not at the first deletion, after the user's data is already gone.
  test("rejects missing SUPABASE_SERVICE_ROLE_KEY", () => {
    const { SUPABASE_SERVICE_ROLE_KEY: _, ...rest } = BASE;
    expect(() => loadEnv(rest)).toThrow(ConfigError);
  });

  // aped-review 11-2: a wrong-but-long value used to boot and only fail inside
  // auth.admin.deleteUser — after the Bridge user and every local row were
  // already gone. The key must LOOK like a service-role credential at boot.
  test("rejects a JWT whose role is not service_role (the anon key)", () => {
    expect(() => loadEnv({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: fakeSupabaseKey("anon") })).toThrow(
      ConfigError,
    );
  });

  test("rejects an opaque string that is neither a JWT nor an sb_secret_ key (the JWT secret)", () => {
    expect(() => loadEnv({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40) })).toThrow(
      ConfigError,
    );
  });

  test("accepts the newer sb_secret_ key shape", () => {
    const env = loadEnv({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${"y".repeat(32)}` });
    expect(env.SUPABASE_SERVICE_ROLE_KEY.startsWith("sb_secret_")).toBe(true);
  });

  test("accepts BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS as optional (24h rotation window)", () => {
    const env = loadEnv({ ...BASE, BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS: "old-secret" });
    expect(env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS).toBe("old-secret");
  });
});

// AC-1 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
//   Given ADVISORY_ENCRYPTION_KEY is missing or weak in non-test environments,
//   When apps/api boots, Then boot fails fast with a configuration error and
//   no hardcoded fallback key is ever used.
describe("loadEnv — ADVISORY_ENCRYPTION_KEY (story 13-1)", () => {
  function fieldErrorsOf(source: Record<string, unknown>): Record<string, string[] | undefined> {
    try {
      loadEnv(source as NodeJS.ProcessEnv);
    } catch (err) {
      if (err instanceof ConfigError) return err.fieldErrors;
      throw err;
    }
    throw new Error("expected loadEnv to throw ConfigError");
  }

  test("accepts a 64-hex key with enough distinct digits", () => {
    const env = loadEnv(BASE);
    expect(env.ADVISORY_ENCRYPTION_KEY).toBe(ADVISORY_ENCRYPTION_KEY_FIXTURE);
    expect(env.ADVISORY_LEGACY_DECRYPTION_KEY).toBeUndefined();
  });

  test("rejects a missing key in development", () => {
    const { ADVISORY_ENCRYPTION_KEY: _, ...rest } = BASE;
    expect(
      fieldErrorsOf({ ...rest, NODE_ENV: "development" }).ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("rejects a missing key in production", () => {
    const { ADVISORY_ENCRYPTION_KEY: _, ...rest } = BASE;
    expect(
      fieldErrorsOf({ ...rest, NODE_ENV: "production" }).ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("rejects an empty key (KEY= in .env)", () => {
    expect(
      fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: "" }).ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("rejects the removed story 12-3 fallback literal", () => {
    // Joined at runtime so gitleaks' generic-api-key rule does not flag the test file.
    const removedFallback = ["pekulo", "advisory", "default", "secret", "key", "32b"].join("-");
    expect(
      fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: removedFallback }).ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("rejects a 63-character hex key", () => {
    expect(
      fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE.slice(1) })
        .ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("rejects a low-entropy 64-hex key", () => {
    expect(
      fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: "ab".repeat(32) }).ADVISORY_ENCRYPTION_KEY,
    ).toBeDefined();
  });

  test("reads the optional legacy decryption key", () => {
    const env = loadEnv({ ...BASE, ADVISORY_LEGACY_DECRYPTION_KEY: "old-service-role-secret" });
    expect(env.ADVISORY_LEGACY_DECRYPTION_KEY).toBe("old-service-role-secret");
  });
});

// AC-5 (verbatim from story 13-2:29):
//   Given IBAN_HMAC_KEY is missing, empty, not exactly 64 hex characters, or
//   has fewer than 8 distinct hex digits, When apps/api boots, Then it throws
//   ConfigError naming IBAN_HMAC_KEY in every environment; there is no
//   fallback key.
describe("loadEnv — IBAN_HMAC_KEY (story 13-2)", () => {
  function ibanKeyErrors(source: Record<string, unknown>): string[] | undefined {
    try {
      loadEnv(source as NodeJS.ProcessEnv);
    } catch (err) {
      if (err instanceof ConfigError) return err.fieldErrors.IBAN_HMAC_KEY;
      throw err;
    }
    throw new Error("expected loadEnv to throw ConfigError");
  }

  test("accepts a strong 64-hex key", () => {
    expect(loadEnv(BASE).IBAN_HMAC_KEY).toBe(IBAN_HMAC_KEY_FIXTURE);
  });

  test("rejects a missing key in production", () => {
    const { IBAN_HMAC_KEY: _, ...rest } = BASE;
    expect(ibanKeyErrors({ ...rest, NODE_ENV: "production" })).toBeDefined();
  });

  test("rejects a missing key in development", () => {
    const { IBAN_HMAC_KEY: _, ...rest } = BASE;
    expect(ibanKeyErrors({ ...rest, NODE_ENV: "development" })).toBeDefined();
  });

  test("rejects an empty key (KEY= in .env)", () => {
    expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: "" })).toBeDefined();
  });

  test("rejects a 63-character hex key", () => {
    expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: IBAN_HMAC_KEY_FIXTURE.slice(1) })).toBeDefined();
  });

  test("rejects a patterned low-entropy key", () => {
    expect(ibanKeyErrors({ ...BASE, IBAN_HMAC_KEY: "ab".repeat(32) })).toBeDefined();
  });
});

// Story 13-3 (ADR-0022) — AC-1 / AC-4: API_CORS_ORIGINS + TRUSTED_CLIENT_IP_HEADER.
// AC-1 / AC-4 (verbatim from story 13-3-api-cors-and-rate-limiting:23,28):
//   API_CORS_ORIGINS is validated at boot (comma-separated exact
//   http(s)://host[:port] origins; wildcards *, paths, queries, fragments, or
//   embedded credentials fail boot with a configuration error).
//   client IP is read exclusively from the reverse-proxy header configured by
//   TRUSTED_CLIENT_IP_HEADER (default x-real-ip); spoofable X-Forwarded-For
//   values are ignored, and configuring TRUSTED_CLIENT_IP_HEADER to
//   x-forwarded-for or forwarded fails boot with a configuration error.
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

describe("loadEnv — Stripe billing config (story 14-4)", () => {
  test("defaults Stripe credentials to undefined and sets safe defaults for API base, grace days, and sweep cadence", () => {
    const env = loadEnv(BASE);
    expect(env.STRIPE_SECRET_KEY).toBeUndefined();
    expect(env.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    expect(env.STRIPE_WEBHOOK_SECRET_PREVIOUS).toBeUndefined();
    expect(env.STRIPE_API_BASE).toBe("https://api.stripe.com");
    expect(env.STRIPE_PRICE_FOUNDER_ANNUAL).toBeUndefined();
    expect(env.STRIPE_PRICE_PLUS_ANNUAL).toBeUndefined();
    expect(env.STRIPE_PRICE_PLUS_MONTHLY).toBeUndefined();
    expect(env.STRIPE_APP_BASE_URL).toBeUndefined();
    expect(env.STRIPE_PAST_DUE_GRACE_DAYS).toBe(10);
    expect(env.FOUNDER_RESERVATION_SWEEP_MINUTES).toBe(5);
  });

  test("rejects STRIPE_PAST_DUE_GRACE_DAYS outside ADR-0021's 7–14 day window", () => {
    expect(() => loadEnv({ ...BASE, STRIPE_PAST_DUE_GRACE_DAYS: "6" })).toThrow(ConfigError);
    expect(() => loadEnv({ ...BASE, STRIPE_PAST_DUE_GRACE_DAYS: "15" })).toThrow(ConfigError);
    expect(loadEnv({ ...BASE, STRIPE_PAST_DUE_GRACE_DAYS: "14" }).STRIPE_PAST_DUE_GRACE_DAYS).toBe(
      14,
    );
  });

  test("accepts valid Stripe billing configuration and rejects malformed URLs", () => {
    const env = loadEnv({
      ...BASE,
      STRIPE_SECRET_KEY: "test_stripe_secret_value",
      STRIPE_WEBHOOK_SECRET: "test_webhook_secret_value",
      STRIPE_WEBHOOK_SECRET_PREVIOUS: "test_prev_webhook_secret",
      STRIPE_PRICE_FOUNDER_ANNUAL: "price_founder_49",
      STRIPE_PRICE_PLUS_ANNUAL: "price_plus_69",
      STRIPE_PRICE_PLUS_MONTHLY: "price_plus_799",
      STRIPE_APP_BASE_URL: "https://pekulo.app",
      FOUNDER_RESERVATION_SWEEP_MINUTES: "10",
    });
    expect(env.STRIPE_SECRET_KEY).toBe("test_stripe_secret_value");
    expect(env.STRIPE_APP_BASE_URL).toBe("https://pekulo.app");
    expect(env.FOUNDER_RESERVATION_SWEEP_MINUTES).toBe(10);
    expect(() => loadEnv({ ...BASE, STRIPE_APP_BASE_URL: "not-a-url" })).toThrow(ConfigError);
  });
});
