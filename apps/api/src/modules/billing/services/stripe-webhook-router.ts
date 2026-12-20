// apps/api/src/modules/billing/services/stripe-webhook-router.ts
// Story 14-4 (ADR-0021, ADR-0022, NFR-33). Elysia router for
// `POST /internal/stripe/webhook`. Mirrors `bridge-webhook-router.ts`:
//   - Hard 256 KB streaming body cap -> 413 before HMAC verification.
//   - Raw unparsed `Uint8Array` body captured via local `onParse`.
//   - HMAC-SHA256 + timestamp freshness verified FIRST -> 401 < 100 ms,
//     0 DB writes, 0 payload bytes in logs.
//   - Actionable non-PII envelope persisted to `webhook_inbox` BEFORE returning
//     HTTP 204, then drainer kicked. Returns 503 if DB enqueue fails so Stripe retries.

import { Elysia } from "elysia";
import type { Env } from "../../../config/env";
import type { WebhookInboxEnqueuer } from "../../../platform/webhooks";
import { parseStripeWebhookEnvelope } from "./stripe-webhook-envelope";
import { verifyStripeSignature } from "./stripe-webhook-verifier";

const MAX_WEBHOOK_BYTES = 256_000;
const OVERSIZED_BODY_SENTINEL = Symbol("stripe-webhook-oversized");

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
      // oxlint-disable-next-line no-await-in-loop -- bounded streaming read to cap allocation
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

export function createStripeWebhookRouter(args: {
  env: Env;
  inbox: WebhookInboxEnqueuer;
  onEnqueued?: () => void;
}) {
  const { env, inbox, onEnqueued } = args;
  const secrets: string[] = [];
  if (env.STRIPE_WEBHOOK_SECRET) secrets.push(env.STRIPE_WEBHOOK_SECRET);
  if (env.STRIPE_WEBHOOK_SECRET_PREVIOUS) secrets.push(env.STRIPE_WEBHOOK_SECRET_PREVIOUS);

  return new Elysia({ name: "stripe-webhook" })
    .onParse(async ({ request }) => {
      // Always capture raw bytes with a hard 256 KB streaming cap regardless of
      // Content-Type so unauthenticated callers cannot bypass the size cap.
      return readBoundedBytes(request, MAX_WEBHOOK_BYTES);
    })
    .post("/internal/stripe/webhook", async ({ body, headers, set }) => {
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

      const result = verifyStripeSignature({
        rawBody,
        header: headers["stripe-signature"] ?? null,
        secrets,
      });

      if (!result.valid) {
        set.status = 401;
        const elapsed = performance.now() - startedAt;
        console.warn(`[stripe-webhook] reject ${result.reason} in ${elapsed.toFixed(2)} ms`);
        return new Response(null, { status: 401 });
      }

      let event: unknown;
      try {
        event = JSON.parse(new TextDecoder().decode(rawBody));
      } catch {
        set.status = 400;
        return new Response(null, { status: 400 });
      }

      const envelope = parseStripeWebhookEnvelope(event);
      if (!envelope) {
        return new Response(null, { status: 204 });
      }

      let enqueued: { inserted: boolean; id: string | null };
      try {
        enqueued = await inbox.enqueue(envelope);
      } catch (err) {
        console.error(
          `[stripe-webhook] inbox persist failed: ${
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
            `[stripe-webhook] drainer wakeup failed after commit: ${
              err instanceof Error ? err.message : "unknown"
            }`,
          );
        }
      }

      return new Response(null, { status: 204 });
    });
}
