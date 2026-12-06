// apps/api/src/modules/bank-aggregator/services/bridge-webhook-envelope.ts
// Story 13-4 (ADR-0022). Extracts a strictly non-PII minimal envelope and a
// replay-resistant `dedupKey` from a verified Bridge webhook body.
//
// Lesson 2026-05-30 (pin client-controlled enums to the server-legitimate
// subset): only `item.refreshed` events carrying a non-empty `content.item_id`
// are enqueued; all other Bridge event types return `null` (204 no-op, zero
// DB writes).
//
// Replay defense (ADR-0022): Bridge's HMAC signs ONLY `rawBody`, not the `t=`
// signature header. Therefore `dedupKey` is NEVER derived from `t=`. Priority:
//   1. `event_id` or `id` inside the verified JSON body (`evt:<id>`)
//   2. `timestamp` inside the verified JSON body
//      (`ts:item.refreshed:<itemId>:<statusCode>:<timestamp>`)
//   3. SHA-256 of the raw verified body bytes (`sha256:<hex>`)

import { createHash } from "node:crypto";
import type { EnqueueWebhookInput } from "../../../platform/webhooks";

const BRIDGE_ACTIONABLE_EVENT_TYPE = "item.refreshed" as const;

interface BridgeWebhookMinimalPayload {
  type: typeof BRIDGE_ACTIONABLE_EVENT_TYPE;
  itemId: string;
  statusCode: number | null;
}

function readNonEmptyId(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

export function parseBridgeWebhookEnvelope(
  event: unknown,
  rawBody: Uint8Array,
): EnqueueWebhookInput | null {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const record = event as Record<string, unknown>;
  if (record.type !== BRIDGE_ACTIONABLE_EVENT_TYPE) return null;

  const content = record.content;
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  const contentRecord = content as Record<string, unknown>;

  const itemId = readNonEmptyId(contentRecord.item_id);
  if (!itemId) return null;

  const rawStatusCode = contentRecord.status_code;
  const statusCode =
    typeof rawStatusCode === "number" && Number.isFinite(rawStatusCode) ? rawStatusCode : null;

  const bodyEventId = readNonEmptyId(record.event_id) ?? readNonEmptyId(record.id);
  const bodyTimestamp = readNonEmptyId(record.timestamp);

  let dedupKey: string;
  if (bodyEventId !== null) {
    dedupKey = `evt:${bodyEventId}`;
  } else if (bodyTimestamp !== null) {
    dedupKey = `ts:${BRIDGE_ACTIONABLE_EVENT_TYPE}:${itemId}:${statusCode ?? "none"}:${bodyTimestamp}`;
  } else {
    const digest = createHash("sha256").update(rawBody).digest("hex");
    dedupKey = `sha256:${digest}`;
  }

  const payloadMinimal: BridgeWebhookMinimalPayload = {
    type: BRIDGE_ACTIONABLE_EVENT_TYPE,
    itemId,
    statusCode,
  };

  return {
    provider: "bridge",
    dedupKey,
    eventType: BRIDGE_ACTIONABLE_EVENT_TYPE,
    resourceKey: itemId,
    payloadMinimal: payloadMinimal as unknown as Record<string, unknown>,
  };
}
