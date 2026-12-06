// AC-2 (verbatim from story 13-4-durable-webhook-inbox:23-24):
//   replaying the same payload with a modified t= header computes the exact
//   same body-derived dedup_key and is deduplicated with no duplicate sync.
//   Refinement: non-actionable Bridge event types (anything other than
//   "item.refreshed", or missing content.item_id) return HTTP 204 with zero
//   DB writes, pinning event_type strictly to the server-legitimate subset.
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { parseBridgeWebhookEnvelope } from "./bridge-webhook-envelope";

const enc = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));

describe("parseBridgeWebhookEnvelope (story 13-4 / AC-2)", () => {
  test("uses top-level event_id (or id) as tier-1 dedup_key and strips extra PII fields", () => {
    const event = {
      event_id: "evt_bridge_123",
      type: "item.refreshed",
      timestamp: 1700000000000,
      content: {
        item_id: 42,
        status_code: 0,
        user_email: "should-not-persist@example.com",
        iban: "FR7630006000011234567890189",
      },
    };
    const envelope = parseBridgeWebhookEnvelope(event, enc(event));
    expect(envelope).toEqual({
      provider: "bridge",
      dedupKey: "evt:evt_bridge_123",
      eventType: "item.refreshed",
      resourceKey: "42",
      payloadMinimal: {
        type: "item.refreshed",
        itemId: "42",
        statusCode: 0,
      },
    });
  });

  test("uses verified body timestamp as tier-2 dedup_key and distinguishes status_code=0 vs 1010", () => {
    const evt0 = {
      type: "item.refreshed",
      timestamp: 1700000000000,
      content: { item_id: 42, status_code: 0 },
    };
    const evt1010 = {
      type: "item.refreshed",
      timestamp: 1700000000000,
      content: { item_id: 42, status_code: 1010 },
    };
    const env0 = parseBridgeWebhookEnvelope(evt0, enc(evt0));
    const env1010 = parseBridgeWebhookEnvelope(evt1010, enc(evt1010));

    expect(env0?.dedupKey).toBe("ts:item.refreshed:42:0:1700000000000");
    expect(env1010?.dedupKey).toBe("ts:item.refreshed:42:1010:1700000000000");
    expect(env0?.dedupKey).not.toBe(env1010?.dedupKey);
  });

  test("falls back to sha256(rawBody) when body carries neither event_id nor timestamp", () => {
    const rawBody = new TextEncoder().encode(
      '{"type":"item.refreshed","content":{"item_id":42,"status_code":0}}',
    );
    const event = JSON.parse(new TextDecoder().decode(rawBody));
    const expectedHash = createHash("sha256").update(rawBody).digest("hex");

    const envelope = parseBridgeWebhookEnvelope(event, rawBody);
    expect(envelope?.dedupKey).toBe(`sha256:${expectedHash}`);
  });

  test("pins event_type to item.refreshed and returns null for non-actionable or malformed payloads", () => {
    expect(
      parseBridgeWebhookEnvelope(
        { type: "item.created", content: { item_id: 42 } },
        enc({ type: "item.created" }),
      ),
    ).toBeNull();
    expect(
      parseBridgeWebhookEnvelope(
        { type: "item.refreshed", content: {} },
        enc({ type: "item.refreshed", content: {} }),
      ),
    ).toBeNull();
    expect(parseBridgeWebhookEnvelope(null, enc(null))).toBeNull();
    expect(parseBridgeWebhookEnvelope("raw", enc("raw"))).toBeNull();
  });
});
