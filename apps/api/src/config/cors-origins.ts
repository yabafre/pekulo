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
  const parts = trimmed.split(",").map((part) => part.trim());
  for (const token of parts) {
    if (token === "") {
      return "empty origin segment in API_CORS_ORIGINS (remove leading, trailing, or repeated commas)";
    }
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
  const parts = raw
    .trim()
    .split(",")
    .map((part) => part.trim());
  const origins = new Set<string>();
  for (const token of parts) {
    if (token === "") {
      throw new Error(
        "Invalid API_CORS_ORIGINS: empty origin segment (remove leading, trailing, or repeated commas)",
      );
    }
    const parsed = parseSingleOrigin(token);
    if ("error" in parsed) {
      throw new Error(`Invalid API_CORS_ORIGINS: ${parsed.error}`);
    }
    origins.add(parsed.origin);
  }
  return origins;
}
