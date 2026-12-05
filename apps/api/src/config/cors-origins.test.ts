// Story 13-3 (ADR-0022) — AC-1: strict exact-origin allowlist parsing.
// AC-1 (verbatim from story 13-3-api-cors-and-rate-limiting:23):
//   API_CORS_ORIGINS is validated at boot (comma-separated exact
//   http(s)://host[:port] origins; wildcards *, paths, queries, fragments, or
//   embedded credentials fail boot with a configuration error). When unset:
//   defaults to local dev web origins (http://localhost:3000,
//   http://127.0.0.1:3000, http://localhost:3002, http://127.0.0.1:3002) in
//   development/test, and to an empty allowlist (fail-closed for browser
//   origins; server-to-server and mobile unaffected) in production.
import { describe, expect, test } from "bun:test";
import {
  DEV_DEFAULT_CORS_ORIGINS,
  parseCorsOrigins,
  validateCorsOriginsString,
} from "./cors-origins";

describe("validateCorsOriginsString", () => {
  test("accepts valid comma-separated http/https origins", () => {
    expect(
      validateCorsOriginsString(
        "https://pekulo.app, https://app.pekulo.app, http://localhost:3002",
      ),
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

  test("rejects comma-only and empty-segment lists", () => {
    expect(validateCorsOriginsString(",")).not.toBeNull();
    expect(validateCorsOriginsString(" , ")).not.toBeNull();
    expect(validateCorsOriginsString("https://pekulo.app,")).not.toBeNull();
    expect(validateCorsOriginsString("https://pekulo.app,,https://app.pekulo.app")).not.toBeNull();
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

  test("throws on invalid origin or empty comma segments", () => {
    expect(() => parseCorsOrigins("*", "production")).toThrow();
    expect(() => parseCorsOrigins(",", "development")).toThrow();
  });
});
