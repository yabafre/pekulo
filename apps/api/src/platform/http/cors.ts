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
