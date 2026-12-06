// apps/api/src/modules/bank-aggregator/services/bridge-webhook-router.ts
// Elysia router for /internal/bridge/webhook. Raw body capture via onParse so
// HMAC verification operates on unparsed bytes (Bridge docs are explicit:
// "It is mandatory to use the raw request body").
//
// AC-1 / NFR-33: 401 within 100 ms on invalid signature, zero DB writes,
// zero payload bytes in logs. Body > 256 KB → 413 fast-path before HMAC.
// AC-2 / ADR-0022: persist minimal non-PII envelope to Postgres `webhook_inbox`
// via ON CONFLICT DO NOTHING BEFORE returning 204, then kick the drainer.
// Return 503 if DB persistence fails so Bridge retries instead of losing events.

import { Elysia } from "elysia";
import type { Env } from "../../../config/env";
import type { WebhookInboxEnqueuer } from "../../../platform/webhooks";
import { parseBridgeWebhookEnvelope } from "./bridge-webhook-envelope";
import { verifyBridgeSignature } from "./webhook-verifier";

const MAX_WEBHOOK_BYTES = 256_000;
const OVERSIZED_BODY_SENTINEL = Symbol("bridge-webhook-oversized");

async function readBoundedBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | typeof OVERSIZED_BODY_SENTINEL> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return OVERSIZED_BODY_SENTINEL;
    }
  }
  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let oversized = false;
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- bounded streaming read to cap per-request allocation
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        oversized = true;
        break;
      }
      chunks.push(value);
    }
    if (oversized) {
      await reader.cancel().catch(() => {});
      return OVERSIZED_BODY_SENTINEL;
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function createBridgeWebhookRouter(args: {
  env: Env;
  inbox: WebhookInboxEnqueuer;
  onEnqueued?: () => void;
}) {
  const { env, inbox, onEnqueued } = args;
  const secrets: string[] = [];
  if (env.BRIDGE_WEBHOOK_SIGNING_SECRET) secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET);
  if (env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS) {
    secrets.push(env.BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS);
  }

  return new Elysia({ name: "bridge-webhook" })
    .onParse(async ({ request, contentType }) => {
      // Capture raw body for HMAC with a hard 256 KB streaming cap so an
      // unauthenticated caller cannot force unbounded memory allocation.
      if (contentType?.startsWith("application/json")) {
        return readBoundedBytes(request, MAX_WEBHOOK_BYTES);
      }
    })
    .post("/internal/bridge/webhook", async ({ body, headers, set }) => {
      const startedAt = performance.now();
      if (body === OVERSIZED_BODY_SENTINEL) {
        set.status = 413;
        return new Response(null, { status: 413 });
      }
      const rawBody = body instanceof Uint8Array ? body : new Uint8Array();

      if (rawBody.byteLength > MAX_WEBHOOK_BYTES) {
        set.status = 413;
        return new Response(null, { status: 413 });
      }

      const result = verifyBridgeSignature({
        rawBody,
        header: headers["bridgeapi-signature"] ?? null,
        secrets,
      });

      if (!result.valid) {
        set.status = 401;
        const elapsed = performance.now() - startedAt;
        console.warn(`[bridge-webhook] reject ${result.reason} in ${elapsed.toFixed(2)} ms`);
        return new Response(null, { status: 401 });
      }

      // Parse JSON AFTER verify. A valid HMAC over malformed JSON is a Bridge
      // bug — return 400 so they retry rather than silently failing the dispatch.
      let event: unknown;
      try {
        event = JSON.parse(new TextDecoder().decode(rawBody));
      } catch {
        set.status = 400;
        return new Response(null, { status: 400 });
      }

      // Pin event_type to server-legitimate subset (lesson 2026-05-30).
      // Non-actionable events return 204 without bloating webhook_inbox.
      const envelope = parseBridgeWebhookEnvelope(event, rawBody);
      if (!envelope) {
        return new Response(null, { status: 204 });
      }

      let enqueued: { inserted: boolean; id: string | null };
      try {
        enqueued = await inbox.enqueue(envelope);
      } catch (err) {
        console.error(
          `[bridge-webhook] inbox persist failed: ${
            err instanceof Error ? err.message : "unknown"
          }`,
        );
        set.status = 503;
        return new Response(null, { status: 503 });
      }

      if (enqueued.inserted) {
        try {
          onEnqueued?.();
        } catch (err) {
          console.warn(
            `[bridge-webhook] drainer wakeup failed after commit: ${
              err instanceof Error ? err.message : "unknown"
            }`,
          );
        }
      }

      return new Response(null, { status: 204 });
    });
}
